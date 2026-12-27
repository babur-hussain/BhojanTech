import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { Branch } from '../models/Branch';
import { Invoice } from '../models/Invoice';
import { Restaurant } from '../models/Restaurant';
import { PrintJob, PrintPairing, PrintTerminal } from '../models/PrintBridge';
import { emitToRoom } from '../utils/socket';
import {
  buildReceiptDataForInvoice,
  buildSignedPairQrPayload,
  broadcastTerminalStatusToPairings,
  computeMobileBridgeStatus,
  generatePairNonce,
  generateUniquePairCode,
  isTerminalLive,
  verifySignedPairQrPayload,
} from '../services/printBridgeService';

async function canAccessBranch(
  user: NonNullable<AuthRequest['user']>,
  branchId: string
): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(branchId)) return false;
  if (!user.restaurantId) return false;
  const exists = await Branch.exists({ _id: branchId, restaurantId: user.restaurantId });
  if (!exists) return false;

  if (user.role === 'SUPER_OWNER' || user.role === 'OWNER') return true;
  if (user.role === 'BRANCH_MANAGER') {
    return Array.isArray(user.accessibleBranches) && user.accessibleBranches.includes(branchId);
  }
  return user.branchId === branchId;
}

export const setupWebTerminal = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const restaurantId = user.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ error: 'Restaurant context required' });
    }

    const {
      terminalId,
      branchId: bodyBranchId,
      printerName,
      terminalLabel,
      qzConnected,
      availablePrinters,
    } = req.body || {};

    if (typeof terminalId !== 'string' || terminalId.trim().length < 8 || terminalId.length > 100) {
      return res.status(400).json({ error: 'Valid terminalId is required' });
    }

    const candidateBranchId =
      typeof bodyBranchId === 'string' && bodyBranchId && bodyBranchId !== 'all'
        ? bodyBranchId
        : user.branchId;

    if (!candidateBranchId || candidateBranchId === 'all') {
      return res.status(400).json({
        error: 'Please select a specific branch for this counter computer before pairing.',
        code: 'BRANCH_REQUIRED',
      });
    }

    const branchAllowed = await canAccessBranch(user, candidateBranchId);
    if (!branchAllowed) {
      return res.status(403).json({ error: 'Forbidden: No access to the selected branch' });
    }

    const cleanTerminalId = terminalId.trim();
    const cleanPrinterName = typeof printerName === 'string' ? printerName.trim().slice(0, 180) : '';
    const cleanLabel =
      typeof terminalLabel === 'string' && terminalLabel.trim()
        ? terminalLabel.trim().slice(0, 60)
        : 'Counter Computer';
    const cleanPrinters = Array.isArray(availablePrinters)
      ? availablePrinters
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim())
          .slice(0, 50)
      : [];

    let terminal = await PrintTerminal.findOne({ restaurantId, terminalId: cleanTerminalId });
    let printerOrBranchChanged = false;

    if (!terminal) {
      const pairCode = await generateUniquePairCode();
      const pairNonce = generatePairNonce();
      terminal = await PrintTerminal.create({
        restaurantId,
        branchId: candidateBranchId,
        terminalId: cleanTerminalId,
        terminalLabel: cleanLabel,
        printerName: cleanPrinterName,
        pairCode,
        pairNonce,
        pairingEnabled: true,
        isActive: true,
        qzConnected: Boolean(qzConnected),
        availablePrinters: cleanPrinters,
        createdByUserId: user.userId,
      });
    } else {
      const oldBranch = terminal.branchId.toString();
      const oldPrinter = terminal.printerName || '';
      printerOrBranchChanged =
        oldBranch !== candidateBranchId || (oldPrinter !== '' && cleanPrinterName !== '' && oldPrinter !== cleanPrinterName);

      terminal.branchId = candidateBranchId as any;
      terminal.terminalLabel = cleanLabel;
      if (typeof printerName === 'string') {
        terminal.printerName = cleanPrinterName;
      }
      if (typeof qzConnected === 'boolean') {
        terminal.qzConnected = qzConnected;
      }
      if (Array.isArray(availablePrinters)) {
        terminal.availablePrinters = cleanPrinters;
      }
      terminal.isActive = true;

      if (printerOrBranchChanged || !terminal.pairNonce) {
        terminal.pairCode = await generateUniquePairCode();
        terminal.pairNonce = generatePairNonce();
      }
      await terminal.save();
    }

    // Security invariant: if bound branch or bound printer changed, disconnect old pairings
    // so mobile invoices can NEVER print to a different printer or branch without re-pairing.
    if (printerOrBranchChanged) {
      const affected = await PrintPairing.find({
        terminalDocId: terminal._id,
        isActive: true,
      });
      if (affected.length > 0) {
        await PrintPairing.updateMany(
          { terminalDocId: terminal._id, isActive: true },
          { $set: { isActive: false, revokedAt: new Date() } }
        );
        for (const p of affected) {
          emitToRoom(`print_pairing_${p._id}`, 'print_bridge:unpaired', {
            pairingId: p._id.toString(),
            reason: 'Printer or branch changed on the counter computer. Re-pair with the new code.',
          });
        }
      }
    } else {
      await broadcastTerminalStatusToPairings(terminal);
    }

    const payload = await buildTerminalResponse(terminal);
    return res.json(payload);
  } catch (err) {
    console.error('[PrintBridge] setupWebTerminal error:', err);
    return res.status(500).json({ error: 'Failed to configure web print terminal' });
  }
};

async function buildTerminalResponse(terminal: any) {
  if (!terminal.pairNonce) {
    terminal.pairNonce = generatePairNonce();
    await terminal.save().catch(() => {});
  }
  const [branch, pairings, recentJobs, webOnline] = await Promise.all([
    Branch.findById(terminal.branchId).select('name').lean() as Promise<any>,
    PrintPairing.find({ terminalDocId: terminal._id, isActive: true })
      .sort({ pairedAt: -1 })
      .lean(),
    PrintJob.find({ terminalDocId: terminal._id })
      .sort({ createdAt: -1 })
      .limit(8)
      .lean(),
    isTerminalLive(terminal),
  ]);

  return {
    terminal: {
      id: terminal._id.toString(),
      terminalId: terminal.terminalId,
      terminalLabel: terminal.terminalLabel,
      branchId: terminal.branchId.toString(),
      branchName: branch?.name || 'Branch',
      printerName: terminal.printerName,
      pairCode: terminal.pairCode,
      qrPayload: buildSignedPairQrPayload(terminal),
      pairingEnabled: terminal.pairingEnabled,
      qzConnected: Boolean(webOnline && terminal.qzConnected),
      availablePrinters: terminal.availablePrinters || [],
      isOnline: webOnline,
      lastSeenAt: terminal.lastSeenAt,
    },
    pairedDevices: pairings.map((p: any) => ({
      id: p._id.toString(),
      userId: p.userId.toString(),
      userName: p.userName,
      userRole: p.userRole,
      deviceLabel: p.deviceLabel,
      printerName: p.printerName,
      pairedAt: p.pairedAt,
      lastPrintAt: p.lastPrintAt,
    })),
    recentJobs: recentJobs.map((j: any) => ({
      id: j._id.toString(),
      invoiceNumber: j.invoiceNumber,
      printerName: j.printerName,
      requestedByName: j.requestedByName,
      status: j.status,
      errorMessage: j.errorMessage,
      createdAt: j.createdAt,
      completedAt: j.completedAt,
    })),
  };
}

export const getWebTerminalStatus = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const terminalId = String(req.query.terminalId || '').trim();
    if (!terminalId) {
      return res.status(400).json({ error: 'terminalId query parameter is required' });
    }

    const terminal = await PrintTerminal.findOne({
      restaurantId: user.restaurantId,
      terminalId,
      isActive: true,
    });
    if (!terminal) {
      return res.json({ terminal: null, pairedDevices: [], recentJobs: [] });
    }

    const branchAllowed = await canAccessBranch(user, terminal.branchId.toString());
    if (!branchAllowed) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    return res.json(await buildTerminalResponse(terminal));
  } catch (err) {
    console.error('[PrintBridge] getWebTerminalStatus error:', err);
    return res.status(500).json({ error: 'Failed to load print terminal status' });
  }
};

export const rotatePairCode = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { terminalId, revokeExisting } = req.body || {};
    if (typeof terminalId !== 'string' || !terminalId.trim()) {
      return res.status(400).json({ error: 'terminalId is required' });
    }

    const terminal = await PrintTerminal.findOne({
      restaurantId: user.restaurantId,
      terminalId: terminalId.trim(),
      isActive: true,
    });
    if (!terminal) return res.status(404).json({ error: 'Terminal not found' });

    const branchAllowed = await canAccessBranch(user, terminal.branchId.toString());
    if (!branchAllowed) return res.status(403).json({ error: 'Forbidden' });

    terminal.pairCode = await generateUniquePairCode();
    terminal.pairNonce = generatePairNonce();
    await terminal.save();

    if (revokeExisting) {
      const affected = await PrintPairing.find({ terminalDocId: terminal._id, isActive: true });
      await PrintPairing.updateMany(
        { terminalDocId: terminal._id, isActive: true },
        { $set: { isActive: false, revokedAt: new Date() } }
      );
      for (const p of affected) {
        emitToRoom(`print_pairing_${p._id}`, 'print_bridge:unpaired', {
          pairingId: p._id.toString(),
          reason: 'Pair code was reset with disconnect on the counter computer.',
        });
      }
    }

    return res.json(await buildTerminalResponse(terminal));
  } catch (err) {
    console.error('[PrintBridge] rotatePairCode error:', err);
    return res.status(500).json({ error: 'Failed to rotate pair code' });
  }
};

export const toggleTerminalPairing = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { terminalId, pairingEnabled } = req.body || {};
    if (typeof terminalId !== 'string' || !terminalId.trim()) {
      return res.status(400).json({ error: 'terminalId is required' });
    }

    const terminal = await PrintTerminal.findOne({
      restaurantId: user.restaurantId,
      terminalId: terminalId.trim(),
      isActive: true,
    });
    if (!terminal) return res.status(404).json({ error: 'Terminal not found' });

    const branchAllowed = await canAccessBranch(user, terminal.branchId.toString());
    if (!branchAllowed) return res.status(403).json({ error: 'Forbidden' });

    terminal.pairingEnabled = Boolean(pairingEnabled);
    await terminal.save();

    return res.json(await buildTerminalResponse(terminal));
  } catch (err) {
    console.error('[PrintBridge] toggleTerminalPairing error:', err);
    return res.status(500).json({ error: 'Failed to update pairing state' });
  }
};

export const revokeMobilePairing = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { pairingId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(pairingId)) {
      return res.status(400).json({ error: 'Invalid pairingId' });
    }

    const pairing = await PrintPairing.findOne({
      _id: pairingId,
      restaurantId: user.restaurantId,
      isActive: true,
    });
    if (!pairing) return res.status(404).json({ error: 'Pairing not found' });

    const branchAllowed = await canAccessBranch(user, pairing.branchId.toString());
    if (!branchAllowed) return res.status(403).json({ error: 'Forbidden' });

    pairing.isActive = false;
    pairing.revokedAt = new Date();
    await pairing.save();

    emitToRoom(`print_pairing_${pairing._id}`, 'print_bridge:unpaired', {
      pairingId: pairing._id.toString(),
      reason: 'Disconnected from the counter computer.',
    });
    emitToRoom(`print_terminal_${pairing.terminalDocId}`, 'print_bridge:terminal_updated', {
      terminalDocId: pairing.terminalDocId.toString(),
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[PrintBridge] revokeMobilePairing error:', err);
    return res.status(500).json({ error: 'Failed to unpair mobile device' });
  }
};

export const claimPrintJob = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { jobId } = req.params;
    const { terminalId, socketId } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(jobId)) {
      return res.status(400).json({ error: 'Invalid jobId' });
    }
    if (typeof terminalId !== 'string' || !terminalId.trim()) {
      return res.status(400).json({ error: 'terminalId is required' });
    }

    // Atomic transition DISPATCHED -> PRINTING guarantees zero duplicate prints across tabs
    const claimed = await PrintJob.findOneAndUpdate(
      {
        _id: jobId,
        restaurantId: user.restaurantId,
        terminalId: terminalId.trim(),
        status: 'DISPATCHED',
      },
      {
        $set: {
          status: 'PRINTING',
          claimedBySocketId: typeof socketId === 'string' ? socketId.slice(0, 100) : 'web',
          claimedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!claimed) {
      return res.status(409).json({ error: 'Print job already claimed or expired', alreadyClaimed: true });
    }

    const branchAllowed = await canAccessBranch(user, claimed.branchId.toString());
    if (!branchAllowed) {
      return res.status(403).json({ error: 'Forbidden: branch access denied' });
    }

    // Verify terminal still strictly binds to this exact printer
    const terminal = await PrintTerminal.findById(claimed.terminalDocId).lean() as any;
    if (!terminal || !terminal.isActive || (terminal.printerName || '').trim() !== (claimed.printerName || '').trim()) {
      await PrintJob.updateOne(
        { _id: claimed._id },
        {
          $set: {
            status: 'FAILED',
            completedAt: new Date(),
            errorMessage: 'Paired printer mismatch on counter computer',
          },
        }
      );
      return res.status(409).json({ error: 'Paired printer mismatch on counter computer' });
    }

    return res.json({ claimed: true, jobId: claimed._id.toString(), printerName: claimed.printerName });
  } catch (err) {
    console.error('[PrintBridge] claimPrintJob error:', err);
    return res.status(500).json({ error: 'Failed to claim print job' });
  }
};

export const getPendingPrintJobs = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const restaurantId = user.restaurantId;
    const terminalId = String(req.query.terminalId || '').trim();
    if (!restaurantId || !terminalId) {
      return res.json({ jobs: [] });
    }

    const terminal = await PrintTerminal.findOne({
      restaurantId,
      terminalId,
      isActive: true,
    }).lean() as any;
    if (!terminal) {
      return res.json({ jobs: [] });
    }

    const branchAllowed = await canAccessBranch(user, terminal.branchId.toString());
    if (!branchAllowed) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const cutoff = new Date(Date.now() - 2 * 60 * 1000);
    const pendingJobs = await PrintJob.find({
      restaurantId,
      terminalDocId: terminal._id,
      status: 'DISPATCHED',
      createdAt: { $gte: cutoff },
    })
      .sort({ createdAt: 1 })
      .limit(5)
      .lean();

    if (pendingJobs.length === 0) {
      return res.json({ jobs: [] });
    }

    const [restaurant, branch] = await Promise.all([
      Restaurant.findById(restaurantId).lean(),
      Branch.findById(terminal.branchId).lean(),
    ]);
    if (!restaurant) {
      return res.json({ jobs: [] });
    }

    const invoiceIds = pendingJobs.map((j: any) => j.invoiceId);
    const invoices = await Invoice.find({ _id: { $in: invoiceIds }, restaurantId }).lean();
    const invoiceMap = new Map(invoices.map((inv: any) => [inv._id.toString(), inv]));

    const jobs = pendingJobs
      .map((j: any) => {
        const inv = invoiceMap.get(j.invoiceId.toString());
        if (!inv) return null;
        return {
          jobId: j._id.toString(),
          restaurantId: restaurantId.toString(),
          branchId: terminal.branchId.toString(),
          terminalId: terminal.terminalId,
          terminalDocId: terminal._id.toString(),
          printerName: j.printerName,
          invoiceId: inv._id.toString(),
          invoiceNumber: j.invoiceNumber,
          requestedByName: j.requestedByName || 'Staff',
          receiptData: buildReceiptDataForInvoice(inv, restaurant, branch),
        };
      })
      .filter(Boolean);

    return res.json({ jobs });
  } catch (err) {
    console.error('[PrintBridge] getPendingPrintJobs error:', err);
    return res.status(500).json({ error: 'Failed to load pending print jobs' });
  }
};

export const completePrintJob = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { jobId } = req.params;
    const { terminalId, success, errorMessage } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(jobId)) {
      return res.status(400).json({ error: 'Invalid jobId' });
    }
    if (typeof terminalId !== 'string' || !terminalId.trim()) {
      return res.status(400).json({ error: 'terminalId is required' });
    }

    const status = success ? 'COMPLETED' : 'FAILED';
    const job = await PrintJob.findOneAndUpdate(
      {
        _id: jobId,
        restaurantId: user.restaurantId,
        terminalId: terminalId.trim(),
        status: { $in: ['DISPATCHED', 'PRINTING'] },
      },
      {
        $set: {
          status,
          completedAt: new Date(),
          ...(errorMessage && !success ? { errorMessage: String(errorMessage).slice(0, 300) } : {}),
        },
      },
      { new: true }
    );

    if (!job) {
      return res.status(404).json({ error: 'Active print job not found' });
    }

    emitToRoom(`print_pairing_${job.pairingId}`, 'print_bridge:job_result', {
      jobId: job._id.toString(),
      invoiceId: job.invoiceId.toString(),
      invoiceNumber: job.invoiceNumber,
      printerName: job.printerName,
      status: job.status,
      errorMessage: job.errorMessage,
    });
    emitToRoom(`print_terminal_${job.terminalDocId}`, 'print_bridge:terminal_updated', {
      terminalDocId: job.terminalDocId.toString(),
    });

    return res.json({ jobId: job._id.toString(), status: job.status });
  } catch (err) {
    console.error('[PrintBridge] completePrintJob error:', err);
    return res.status(500).json({ error: 'Failed to record print job result' });
  }
};

// ─── Mobile App Endpoints ────────────────────────────────────────────────────

export const pairMobileDevice = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const restaurantId = user.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ error: 'Restaurant context required' });
    }

    const { pairCode, qrPayload, mobileDeviceId, deviceLabel } = req.body || {};
    if (typeof mobileDeviceId !== 'string' || mobileDeviceId.trim().length < 8 || mobileDeviceId.length > 100) {
      return res.status(400).json({ error: 'Valid mobileDeviceId is required.' });
    }

    let terminal: any = null;

    if (typeof qrPayload === 'string' && qrPayload.trim()) {
      const verified = verifySignedPairQrPayload(qrPayload);
      if (!verified.valid) {
        return res.status(400).json({ error: verified.error });
      }
      const qrData = verified.data;
      if (qrData.r !== restaurantId.toString()) {
        return res.status(403).json({
          error: 'This QR code belongs to a different restaurant account.',
        });
      }

      terminal = await PrintTerminal.findOne({
        _id: qrData.tid,
        restaurantId,
        isActive: true,
      });

      if (!terminal) {
        return res.status(404).json({
          error: 'Counter computer pairing session was not found or has been disabled.',
        });
      }
      if (terminal.pairCode !== qrData.c || terminal.pairNonce !== qrData.n) {
        return res.status(409).json({
          error: 'This QR code has expired or was replaced. Please scan the latest QR on the counter screen.',
        });
      }
      if (terminal.branchId.toString() !== qrData.b) {
        return res.status(409).json({
          error: 'Counter branch changed. Please scan the updated QR code.',
        });
      }
      if ((terminal.printerName || '').trim() !== qrData.p.trim()) {
        return res.status(409).json({
          error: 'Counter printer changed. Please scan the updated QR code on the counter computer.',
        });
      }
    } else {
      const normalizedCode = String(pairCode || '').replace(/\D/g, '');
      if (normalizedCode.length !== 6) {
        return res.status(400).json({ error: 'Scan a valid QR code or enter the 6-digit pair code.' });
      }

      terminal = await PrintTerminal.findOne({
        restaurantId,
        pairCode: normalizedCode,
        isActive: true,
      });

      if (!terminal) {
        return res.status(404).json({
          error: 'Invalid pair code. Check the 6-digit code shown on the web counter computer.',
        });
      }
    }

    if (!terminal.pairingEnabled) {
      return res.status(403).json({
        error: 'Pairing is currently paused on that counter computer.',
      });
    }

    if (!terminal.printerName || !terminal.printerName.trim()) {
      return res.status(400).json({
        error: 'The counter computer has not selected a receipt printer yet.',
      });
    }

    const terminalBranchId = terminal.branchId.toString();
    const branchAllowed = await canAccessBranch(user, terminalBranchId);
    if (!branchAllowed) {
      return res.status(403).json({
        error: 'This pair code belongs to another branch you do not have access to.',
      });
    }

    // If the mobile user explicitly selected a branch (x-branch-id), prevent cross-branch pairing
    const headerBranchId = req.headers['x-branch-id'] as string | undefined;
    if (
      headerBranchId &&
      headerBranchId !== 'all' &&
      mongoose.Types.ObjectId.isValid(headerBranchId) &&
      headerBranchId !== terminalBranchId
    ) {
      return res.status(403).json({
        error: 'This pair code belongs to a different branch than the one currently selected in your app.',
      });
    }

    const cleanDeviceId = mobileDeviceId.trim();
    const cleanDeviceLabel =
      typeof deviceLabel === 'string' && deviceLabel.trim()
        ? deviceLabel.trim().slice(0, 80)
        : `${user.name || 'Staff'} Phone`;

    // Enforce 1 active pairing per (restaurant, user, mobileDeviceId)
    const oldPairings = await PrintPairing.find({
      restaurantId,
      userId: user.userId,
      mobileDeviceId: cleanDeviceId,
      isActive: true,
    });
    if (oldPairings.length > 0) {
      await PrintPairing.updateMany(
        { restaurantId, userId: user.userId, mobileDeviceId: cleanDeviceId, isActive: true },
        { $set: { isActive: false, revokedAt: new Date() } }
      );
      for (const old of oldPairings) {
        emitToRoom(`print_terminal_${old.terminalDocId}`, 'print_bridge:terminal_updated', {
          terminalDocId: old.terminalDocId.toString(),
        });
      }
    }

    const pairing = await PrintPairing.create({
      restaurantId,
      branchId: terminal.branchId,
      terminalDocId: terminal._id,
      terminalId: terminal.terminalId,
      printerName: terminal.printerName,
      userId: user.userId,
      userName: user.name || 'Staff',
      userRole: user.role,
      mobileDeviceId: cleanDeviceId,
      deviceLabel: cleanDeviceLabel,
      isActive: true,
      pairedAt: new Date(),
    });

    emitToRoom(`print_terminal_${terminal._id}`, 'print_bridge:terminal_updated', {
      terminalDocId: terminal._id.toString(),
    });

    const statusPayload = await computeMobileBridgeStatus(pairing, terminal);
    return res.status(201).json(statusPayload);
  } catch (err) {
    console.error('[PrintBridge] pairMobileDevice error:', err);
    return res.status(500).json({ error: 'Failed to pair with counter printer' });
  }
};

export const getMobileBridgeStatus = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const mobileDeviceId = String(req.query.mobileDeviceId || '').trim();
    if (!mobileDeviceId) {
      return res.json(await computeMobileBridgeStatus(null, null));
    }

    const pairing = await PrintPairing.findOne({
      restaurantId: user.restaurantId,
      userId: user.userId,
      mobileDeviceId,
      isActive: true,
    });

    if (!pairing) {
      return res.json(await computeMobileBridgeStatus(null, null));
    }

    // Re-check branch permission in case staff was moved to another branch
    const branchAllowed = await canAccessBranch(user, pairing.branchId.toString());
    if (!branchAllowed) {
      pairing.isActive = false;
      pairing.revokedAt = new Date();
      await pairing.save();
      return res.json(await computeMobileBridgeStatus(null, null));
    }

    const terminal = await PrintTerminal.findById(pairing.terminalDocId);
    const statusPayload = await computeMobileBridgeStatus(pairing, terminal);
    return res.json(statusPayload);
  } catch (err) {
    console.error('[PrintBridge] getMobileBridgeStatus error:', err);
    return res.status(500).json({ error: 'Failed to check paired printer status' });
  }
};

export const unpairMobileDevice = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const mobileDeviceId = String(req.body?.mobileDeviceId || req.query.mobileDeviceId || '').trim();
    if (!mobileDeviceId) {
      return res.status(400).json({ error: 'mobileDeviceId is required' });
    }

    const active = await PrintPairing.find({
      restaurantId: user.restaurantId,
      userId: user.userId,
      mobileDeviceId,
      isActive: true,
    });

    if (active.length > 0) {
      await PrintPairing.updateMany(
        {
          restaurantId: user.restaurantId,
          userId: user.userId,
          mobileDeviceId,
          isActive: true,
        },
        { $set: { isActive: false, revokedAt: new Date() } }
      );
      for (const p of active) {
        emitToRoom(`print_terminal_${p.terminalDocId}`, 'print_bridge:terminal_updated', {
          terminalDocId: p.terminalDocId.toString(),
        });
      }
    }

    return res.json(await computeMobileBridgeStatus(null, null));
  } catch (err) {
    console.error('[PrintBridge] unpairMobileDevice error:', err);
    return res.status(500).json({ error: 'Failed to unpair printer' });
  }
};

export const requestRemoteInvoicePrint = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const restaurantId = user.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ error: 'Restaurant context required' });
    }

    const { invoiceId, pairingId, mobileDeviceId, idempotencyKey: rawIdem } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
      return res.status(400).json({ error: 'Valid invoiceId is required' });
    }
    if (!mongoose.Types.ObjectId.isValid(pairingId)) {
      return res.status(400).json({ error: 'Valid pairingId is required' });
    }
    if (typeof mobileDeviceId !== 'string' || !mobileDeviceId.trim()) {
      return res.status(400).json({ error: 'mobileDeviceId is required' });
    }

    const pairing = await PrintPairing.findOne({
      _id: pairingId,
      restaurantId,
      userId: user.userId,
      mobileDeviceId: mobileDeviceId.trim(),
      isActive: true,
    });
    if (!pairing) {
      return res.status(404).json({
        error: 'This device is not paired to a web counter printer.',
        code: 'UNPAIRED',
      });
    }

    const invoice: any = await Invoice.findOne({
      _id: invoiceId,
      restaurantId,
    }).lean();
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    // Strict cross-branch lock: NEVER allow printing an invoice from Branch B on a Branch A printer
    const invoiceBranchId = invoice.branchId?.toString();
    const pairingBranchId = pairing.branchId?.toString();
    if (!invoiceBranchId || invoiceBranchId !== pairingBranchId) {
      return res.status(403).json({
        error: 'Branch mismatch: This invoice belongs to another branch than your paired printer.',
        code: 'BRANCH_MISMATCH',
      });
    }

    const branchAllowed = await canAccessBranch(user, invoiceBranchId);
    if (!branchAllowed) {
      return res.status(403).json({ error: 'Forbidden: No access to invoice branch' });
    }

    const terminal = await PrintTerminal.findById(pairing.terminalDocId);
    const bridgeStatus = await computeMobileBridgeStatus(pairing, terminal);

    if (!terminal || !bridgeStatus.connected) {
      return res.status(409).json({
        error: bridgeStatus.reason || 'Paired web counter printer is not ready.',
        code: bridgeStatus.status,
        bridgeStatus,
      });
    }

    const idempotencyKey =
      typeof rawIdem === 'string' && rawIdem.trim()
        ? rawIdem.trim().slice(0, 120)
        : `print_${invoiceId}_${pairingId}_${Date.now()}`;

    const existingJob = await PrintJob.findOne({ restaurantId, idempotencyKey }).lean() as any;
    if (existingJob) {
      return res.json({
        jobId: existingJob._id.toString(),
        status: existingJob.status,
        invoiceNumber: existingJob.invoiceNumber,
        printerName: existingJob.printerName,
        terminalLabel: terminal.terminalLabel,
        errorMessage: existingJob.errorMessage,
      });
    }

    const [restaurant, branch] = await Promise.all([
      Restaurant.findById(restaurantId).lean(),
      Branch.findById(invoiceBranchId).lean(),
    ]);
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    const receiptData = buildReceiptDataForInvoice(invoice, restaurant, branch);

    const job = await PrintJob.create({
      restaurantId,
      branchId: terminal.branchId,
      invoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      terminalDocId: terminal._id,
      terminalId: terminal.terminalId,
      printerName: pairing.printerName,
      pairingId: pairing._id,
      requestedByUserId: user.userId,
      requestedByName: user.name || 'Staff',
      mobileDeviceId: mobileDeviceId.trim(),
      idempotencyKey,
      status: 'DISPATCHED',
    });

    pairing.lastPrintAt = new Date();
    await pairing.save();

    // Emit strictly to the single paired computer room (`print_terminal_<terminalDocId>`)
    emitToRoom(`print_terminal_${terminal._id}`, 'print_bridge:job', {
      jobId: job._id.toString(),
      restaurantId,
      branchId: terminal.branchId.toString(),
      terminalId: terminal.terminalId,
      terminalDocId: terminal._id.toString(),
      printerName: pairing.printerName,
      invoiceId: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      requestedByName: user.name || 'Staff',
      receiptData,
    });

    return res.status(201).json({
      jobId: job._id.toString(),
      status: 'DISPATCHED',
      invoiceNumber: invoice.invoiceNumber,
      printerName: pairing.printerName,
      terminalLabel: terminal.terminalLabel,
    });
  } catch (err) {
    console.error('[PrintBridge] requestRemoteInvoicePrint error:', err);
    return res.status(500).json({ error: 'Failed to send invoice to paired web printer' });
  }
};

export const getPrintJobStatus = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { jobId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(jobId)) {
      return res.status(400).json({ error: 'Invalid jobId' });
    }

    const job: any = await PrintJob.findOne({
      _id: jobId,
      restaurantId: user.restaurantId,
    }).lean();
    if (!job) return res.status(404).json({ error: 'Print job not found' });

    const branchAllowed = await canAccessBranch(user, job.branchId.toString());
    if (!branchAllowed) return res.status(403).json({ error: 'Forbidden' });

    return res.json({
      jobId: job._id.toString(),
      invoiceNumber: job.invoiceNumber,
      printerName: job.printerName,
      status: job.status,
      errorMessage: job.errorMessage,
      completedAt: job.completedAt,
    });
  } catch (err) {
    console.error('[PrintBridge] getPrintJobStatus error:', err);
    return res.status(500).json({ error: 'Failed to load print job status' });
  }
};
