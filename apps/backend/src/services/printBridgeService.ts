import crypto from 'crypto';
import {
  DEFAULT_INDIA_TAX_CONFIG,
  getCountryPreset,
  getCurrencyMeta,
  normalizeTaxConfig,
} from '@restaurant/types';
import { redis } from '../config/redis';
import {
  PrintTerminal,
  PrintPairing,
  type IPrintTerminal,
  type IPrintPairing,
} from '../models/PrintBridge';
import { Branch } from '../models/Branch';
import { emitToRoom } from '../utils/socket';
import { amountInWords } from '../utils/numberToWords';
import { sanitizeTimezone } from '../utils/timezoneDate';

const TERMINAL_PRESENCE_TTL_MS = 75_000;
const TERMINAL_REDIS_EXPIRE_SEC = 120;

export type BridgeConnectionStatus =
  | 'READY'
  | 'PRINTER_OFFLINE'
  | 'PRINTER_MISMATCH'
  | 'QZ_OFFLINE'
  | 'WEB_OFFLINE'
  | 'UNPAIRED';

export interface MobileBridgeStatusPayload {
  paired: boolean;
  connected: boolean;
  status: BridgeConnectionStatus;
  pairingId?: string;
  terminalDocId?: string;
  terminalId?: string;
  terminalLabel?: string;
  printerName?: string;
  branchId?: string;
  branchName?: string;
  webOnline: boolean;
  qzConnected: boolean;
  printerReady: boolean;
  reason?: string;
}

function presenceHashKey(terminalDocId: string): string {
  return `print_bridge:term_socks:${terminalDocId}`;
}

function getPairQrSecret(): string {
  const base =
    process.env.PRINT_BRIDGE_QR_SECRET ||
    process.env.JWT_SECRET ||
    'bhojantech-print-bridge-fallback';
  return crypto.createHmac('sha256', base).update('print-bridge-pair-qr-v1').digest('hex');
}

export function generatePairNonce(): string {
  return crypto.randomBytes(16).toString('hex');
}

export interface SignedPairQrData {
  v: 1;
  r: string;   // restaurantId
  b: string;   // branchId
  tid: string; // terminalDocId
  c: string;   // pairCode
  n: string;   // pairNonce
  p: string;   // printerName
}

export function buildSignedPairQrPayload(terminal: {
  _id: any;
  restaurantId: any;
  branchId: any;
  pairCode: string;
  pairNonce?: string;
  printerName?: string;
}): string {
  if (!terminal.pairCode || !terminal.pairNonce || !terminal.printerName?.trim()) {
    return '';
  }
  const dataObj: SignedPairQrData = {
    v: 1,
    r: terminal.restaurantId.toString(),
    b: terminal.branchId.toString(),
    tid: terminal._id.toString(),
    c: terminal.pairCode,
    n: terminal.pairNonce,
    p: terminal.printerName.trim(),
  };
  const encoded = Buffer.from(JSON.stringify(dataObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getPairQrSecret())
    .update(encoded)
    .digest('base64url');
  return `bhojantech://pair-printer?d=${encoded}&s=${sig}`;
}

export function verifySignedPairQrPayload(
  rawQr: string
): { valid: true; data: SignedPairQrData } | { valid: false; error: string } {
  try {
    const trimmed = String(rawQr || '').trim();
    if (!trimmed.startsWith('bhojantech://pair-printer?')) {
      return { valid: false, error: 'Not a valid BhojanTech counter printer QR code.' };
    }
    const query = trimmed.slice('bhojantech://pair-printer?'.length);
    const params = new URLSearchParams(query);
    const d = params.get('d') || '';
    const s = params.get('s') || '';
    if (!d || !s) {
      return { valid: false, error: 'Incomplete printer pairing QR code.' };
    }
    const expectedSig = crypto
      .createHmac('sha256', getPairQrSecret())
      .update(d)
      .digest('base64url');
    const actualBuf = Buffer.from(s, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
      actualBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(actualBuf, expectedBuf)
    ) {
      return { valid: false, error: 'Printer QR signature could not be verified.' };
    }
    const parsed = JSON.parse(Buffer.from(d, 'base64url').toString('utf8')) as SignedPairQrData;
    if (
      parsed?.v !== 1 ||
      !parsed.r ||
      !parsed.b ||
      !parsed.tid ||
      !parsed.c ||
      !parsed.n ||
      !parsed.p
    ) {
      return { valid: false, error: 'Invalid printer QR payload.' };
    }
    return { valid: true, data: parsed };
  } catch {
    return { valid: false, error: 'Could not read printer pairing QR code.' };
  }
}

export async function generateUniquePairCode(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const code = crypto.randomInt(100000, 1000000).toString();
    const exists = await PrintTerminal.exists({ pairCode: code });
    if (!exists) return code;
  }
  throw new Error('Could not generate unique pair code');
}

export async function markTerminalSocketOnline(
  terminalDocId: string,
  socketId: string
): Promise<void> {
  const expiresAt = String(Date.now() + TERMINAL_PRESENCE_TTL_MS);
  try {
    const key = presenceHashKey(terminalDocId);
    await redis
      .multi()
      .hset(key, socketId, expiresAt)
      .expire(key, TERMINAL_REDIS_EXPIRE_SEC)
      .exec();
  } catch {
    // Fallback cleanly to DB lastSeenAt
  }
  await PrintTerminal.updateOne(
    { _id: terminalDocId },
    { $set: { isOnline: true, lastSeenAt: new Date() } }
  ).catch(() => {});
}

export async function removeTerminalSocket(
  terminalDocId: string,
  socketId: string
): Promise<number> {
  let activeCount = 0;
  try {
    const key = presenceHashKey(terminalDocId);
    await redis.hdel(key, socketId);
    const entries = await redis.hgetall(key);
    const now = Date.now();
    const stale: string[] = [];
    for (const [sid, exp] of Object.entries(entries)) {
      if (Number(exp) > now) {
        activeCount++;
      } else {
        stale.push(sid);
      }
    }
    if (stale.length > 0) {
      await redis.hdel(key, ...stale);
    }
  } catch {
    activeCount = 0;
  }

  if (activeCount === 0) {
    await PrintTerminal.updateOne(
      { _id: terminalDocId },
      { $set: { isOnline: false, qzConnected: false, lastSeenAt: new Date() } }
    ).catch(() => {});
  }
  return activeCount;
}

export async function isTerminalLive(terminal: IPrintTerminal): Promise<boolean> {
  const tid = terminal._id.toString();
  try {
    const key = presenceHashKey(tid);
    const entries = await redis.hgetall(key);
    const now = Date.now();
    const stale: string[] = [];
    let liveCount = 0;
    for (const [sid, exp] of Object.entries(entries)) {
      if (Number(exp) > now) {
        liveCount++;
      } else {
        stale.push(sid);
      }
    }
    if (stale.length > 0) {
      redis.hdel(key, ...stale).catch(() => {});
    }
    if (liveCount > 0) return true;
    // If Redis key exists and has 0 valid sockets, double check if updated within last 20s only when offline
    if (Object.keys(entries).length > 0) return false;
  } catch {
    // Redis unavailable — fall back to DB heartbeat timestamp
  }
  return Boolean(
    terminal.isOnline &&
      terminal.lastSeenAt &&
      Date.now() - new Date(terminal.lastSeenAt).getTime() < TERMINAL_PRESENCE_TTL_MS
  );
}

export async function computeMobileBridgeStatus(
  pairing: IPrintPairing | null,
  terminal: IPrintTerminal | null,
  branchName?: string
): Promise<MobileBridgeStatusPayload> {
  if (!pairing || !pairing.isActive) {
    return {
      paired: false,
      connected: false,
      status: 'UNPAIRED',
      webOnline: false,
      qzConnected: false,
      printerReady: false,
      reason: 'Not paired to a web counter computer',
    };
  }

  if (!terminal || !terminal.isActive) {
    return {
      paired: false,
      connected: false,
      status: 'UNPAIRED',
      webOnline: false,
      qzConnected: false,
      printerReady: false,
      reason: 'Paired computer was deactivated',
    };
  }

  const resolvedBranchName =
    branchName ||
    ((await Branch.findById(pairing.branchId).select('name').lean()) as any)?.name ||
    'Branch';

  const webOnline = await isTerminalLive(terminal);
  const qzConnected = Boolean(webOnline && terminal.qzConnected);
  const pairingPrinter = (pairing.printerName || '').trim();
  const terminalPrinter = (terminal.printerName || '').trim();
  const normalizedAvailable = Array.isArray(terminal.availablePrinters)
    ? terminal.availablePrinters.map((p) => String(p || '').trim()).filter(Boolean)
    : [];

  const printerMatch = Boolean(
    pairingPrinter &&
      terminalPrinter &&
      pairingPrinter === terminalPrinter
  );
  const printerInstalled = Boolean(
    qzConnected &&
      printerMatch &&
      normalizedAvailable.includes(pairingPrinter)
  );

  let status: BridgeConnectionStatus = 'READY';
  let reason: string | undefined;

  if (!printerMatch) {
    status = 'PRINTER_MISMATCH';
    reason = `Counter PC switched printer to "${terminal.printerName || 'none'}". Re-pair to confirm.`;
  } else if (!webOnline) {
    status = 'WEB_OFFLINE';
    reason = `${terminal.terminalLabel} is offline on web`;
  } else if (!qzConnected) {
    status = 'QZ_OFFLINE';
    reason = `QZ Tray is disconnected on ${terminal.terminalLabel}`;
  } else if (!printerInstalled) {
    status = 'PRINTER_OFFLINE';
    reason = `Printer "${pairing.printerName}" is not detected on ${terminal.terminalLabel}`;
  }

  const connected = status === 'READY';

  return {
    paired: true,
    connected,
    status,
    pairingId: pairing._id.toString(),
    terminalDocId: terminal._id.toString(),
    terminalId: terminal.terminalId,
    terminalLabel: terminal.terminalLabel,
    printerName: pairingPrinter,
    branchId: pairing.branchId.toString(),
    branchName: resolvedBranchName,
    webOnline,
    qzConnected,
    printerReady: connected,
    ...(reason ? { reason } : {}),
  };
}

export async function broadcastTerminalStatusToPairings(
  terminal: IPrintTerminal
): Promise<void> {
  const pairings = await PrintPairing.find({
    terminalDocId: terminal._id,
    isActive: true,
  });
  if (pairings.length === 0) return;

  const branchDoc: any = await Branch.findById(terminal.branchId)
    .select('name')
    .lean();
  const branchName = branchDoc?.name || 'Branch';

  for (const pairing of pairings) {
    const payload = await computeMobileBridgeStatus(pairing, terminal, branchName);
    emitToRoom(`print_pairing_${pairing._id}`, 'print_bridge:status', payload);
  }
}

export function buildReceiptDataForInvoice(
  invoice: any,
  restaurant: any,
  branch?: any | null
) {
  const effectiveName = restaurant?.name || 'Restaurant';
  const effectiveAddress = branch?.address || restaurant?.address || '';
  const effectivePhone = branch?.phone || restaurant?.contactNumber || '';
  const branchOverridesTax = Boolean(
    branch && branch.useRestaurantTaxConfig === false && branch.taxConfig
  );
  const countryCode = (
    (branchOverridesTax ? branch?.countryCode : undefined) ||
    branch?.countryCode ||
    restaurant?.countryCode ||
    'IN'
  ).toUpperCase();
  const preset = getCountryPreset(countryCode);
  const currencyCode = (
    invoice?.currencyCode ||
    branch?.currencyCode ||
    restaurant?.currencyCode ||
    preset.currencyCode ||
    'INR'
  ).toUpperCase();
  const meta = getCurrencyMeta(currencyCode);
  const locale = branch?.locale || restaurant?.locale || meta.locale;
  const timezone = sanitizeTimezone(
    branch?.timezone || restaurant?.timezone || preset.timezone
  );

  const taxConfig = branchOverridesTax
    ? normalizeTaxConfig(branch.taxConfig, countryCode)
    : restaurant?.taxConfig
      ? normalizeTaxConfig(restaurant.taxConfig, countryCode)
      : restaurant?.countryCode || branch?.countryCode
        ? normalizeTaxConfig(null, countryCode)
        : DEFAULT_INDIA_TAX_CONFIG;

  const invDate = new Date(invoice?.createdAt || Date.now());
  let formattedDate = '';
  let formattedTime = '';
  try {
    formattedDate = invDate.toLocaleDateString(locale, {
      timeZone: timezone,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    formattedTime = invDate.toLocaleTimeString(locale, {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    formattedDate = invDate.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    formattedTime = invDate.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  const gstin =
    invoice?.taxRegistrationNumber ||
    (branchOverridesTax ? branch?.taxConfig?.registrationNumber : undefined) ||
    branch?.gstin ||
    taxConfig.registrationNumber ||
    restaurant?.gstin ||
    '';

  const fssai =
    (branchOverridesTax ? branch?.taxConfig?.secondaryRegNumber : undefined) ||
    branch?.fssaiNumber ||
    taxConfig.secondaryRegNumber ||
    restaurant?.fssaiNumber ||
    '';

  const grandTotal = Number(invoice?.grandTotalINR || 0);
  const inWords =
    invoice?.totalInWords || amountInWords(grandTotal, currencyCode).english;

  return {
    restaurantName: effectiveName,
    address: effectiveAddress,
    contactNumber: effectivePhone,
    gstin,
    fssai,
    upiId: restaurant?.upiId || '',
    invoiceNumber: invoice.invoiceNumber,
    tableNumber: invoice.tableNumber || (invoice.orderType === 'TAKEAWAY' ? 'Takeaway' : 'Counter'),
    waiterName: invoice.waiterName || 'Staff',
    paymentMode: invoice.paymentMode || 'CASH',
    date: formattedDate,
    time: formattedTime,
    items: (invoice.lineItems || []).map((li: any) => ({
      name: li.name,
      variantName: li.variantName,
      quantity: li.quantity,
      unitPrice: li.unitPrice,
      lineTotal: li.lineTotal,
      gstSlab: li.gstSlab,
    })),
    subtotal: Number(invoice.subtotalINR || 0),
    discountFlat: Number(invoice.discount?.flatAmount || 0),
    roundOff: Number(invoice.roundOff || 0),
    grandTotal,
    gstBreakup: invoice.gstBreakup || [],
    taxBreakup: invoice.taxBreakup,
    totalGST: Number(invoice.totalGSTINR || 0),
    serviceCharge: Number(invoice.serviceChargeINR || 0),
    serviceChargeLabel: invoice.serviceChargeLabel,
    currencyCode,
    decimals: meta.decimals,
    taxLabel: invoice.taxLabel || taxConfig.taxLabel || 'GST',
    taxIdLabel: invoice.taxIdLabel || taxConfig.taxIdLabel || 'GSTIN',
    taxMode: invoice.taxMode || taxConfig.mode,
    amountInWords: inWords,
    customerName: invoice.customerName || undefined,
    customerPhone:
      invoice.customerPhone && invoice.customerPhone !== '9999999999'
        ? invoice.customerPhone
        : undefined,
  };
}
