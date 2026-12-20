import { Request, Response } from 'express';
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { Table } from '../models/Table';
import { buildSignedTableQrUrl } from '../utils/security';
import { getIO } from '../utils/socket';

function getTableQrLabel(tableNumber: string | number | undefined | null): string {
    const raw = String(tableNumber ?? '').trim();
    if (!raw) return 'Table';
    if (/^\d+$/.test(raw)) return `Table ${raw}`;
    if (/^table\b/i.test(raw)) return raw;
    return raw;
}

function isUserAllowedForTableBranch(user: any, branchId: any): boolean {
    if (!user) return false;
    if (user.role === 'SUPER_OWNER' || user.role === 'OWNER') return true;
    const targetBranch = branchId ? String(branchId) : '';
    if (user.role === 'BRANCH_MANAGER') {
        return Array.isArray(user.accessibleBranches) && user.accessibleBranches.map(String).includes(targetBranch);
    }
    if (user.branchId) {
        return String(user.branchId) === targetBranch;
    }
    return true;
}

// Generate raw SVG string (authenticated staff only)
export const generateTableQrCodeSVG = async (req: Request, res: Response) => {
    try {
        const { tableId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(tableId)) {
            return res.status(400).json({ error: 'Invalid table ID' });
        }
        const table = await Table.findById(tableId).lean();

        if (!table) {
            return res.status(404).json({ error: 'Table not found' });
        }

        const user = (req as any).user;
        if (!user || (user.role !== 'SUPER_OWNER' && String(user.restaurantId) !== String(table.restaurantId))) {
            return res.status(403).json({ error: 'Forbidden: Cannot access QR code for another restaurant' });
        }
        if (!isUserAllowedForTableBranch(user, table.branchId)) {
            return res.status(403).json({ error: 'Forbidden: Cannot access QR code for this branch' });
        }

        const baseUrl = process.env.CUSTOMER_APP_URL || 'https://customer.lfvs.in';
        const orderUrl = buildSignedTableQrUrl(
            baseUrl,
            String(table.restaurantId),
            String(tableId),
            table.qrVersion ?? 1
        );

        // Generate high resolution SVG
        const svgString = await QRCode.toString(orderUrl, {
            type: 'svg',
            color: {
                dark: '#000000',
                light: '#ffffff'
            },
            margin: 1,
        });

        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        res.status(200).send(svgString);
    } catch (error) {
        console.error('QR Generate Error:', error);
        res.status(500).json({ error: 'Failed to generate QR code' });
    }
};

// Rotate a table's QR version to immediately revoke all previously printed/copied QR links & active table tokens
export const rotateTableQr = async (req: Request, res: Response) => {
    try {
        const { tableId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(tableId)) {
            return res.status(400).json({ error: 'Invalid table ID' });
        }
        const user = (req as any).user;
        const table = await Table.findById(tableId);
        if (!table) {
            return res.status(404).json({ error: 'Table not found' });
        }
        if (!user || (user.role !== 'SUPER_OWNER' && String(user.restaurantId) !== String(table.restaurantId))) {
            return res.status(403).json({ error: 'Forbidden: Cannot rotate QR code for another restaurant' });
        }
        if (!isUserAllowedForTableBranch(user, table.branchId)) {
            return res.status(403).json({ error: 'Forbidden: Cannot rotate QR code for this branch' });
        }

        const nextVersion = Math.max(1, Number(table.qrVersion ?? 1)) + 1;
        table.qrVersion = nextVersion;
        await table.save();

        getIO()?.to(`restaurant_${table.restaurantId}_branch_${table.branchId}`).emit('table_update', {
            type: 'TABLE_QR_ROTATED',
            tableId: table._id,
            qrVersion: nextVersion,
        });

        return res.json({
            success: true,
            tableId: table._id,
            qrVersion: nextVersion,
            message: `QR regenerated for ${getTableQrLabel(table.number)}. Previous QR links are now invalid.`,
        });
    } catch (error) {
        console.error('QR Rotate Error:', error);
        return res.status(500).json({ error: 'Failed to rotate QR code' });
    }
};

// Generate a full PDF grid of all tables for a restaurant
export const downloadAllTableQRsPDF = async (req: Request, res: Response) => {
    try {
        const PDFDocument = require('pdfkit');
        const { restaurantId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
            return res.status(400).json({ error: 'Invalid restaurant ID' });
        }
        const user = (req as any).user;

        if (!user || (user.role !== 'SUPER_OWNER' && String(user.restaurantId) !== String(restaurantId))) {
            return res.status(403).json({ error: 'Forbidden: Cannot access QR codes for another restaurant' });
        }

        const query: Record<string, any> = { restaurantId };
        const requestedBranch = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
        if (requestedBranch && requestedBranch !== 'all') {
            if (!mongoose.Types.ObjectId.isValid(requestedBranch)) {
                return res.status(400).json({ error: 'Invalid branch ID' });
            }
            if (!isUserAllowedForTableBranch(user, requestedBranch)) {
                return res.status(403).json({ error: 'Forbidden: Branch access denied' });
            }
            query.branchId = requestedBranch;
        } else if (user.role === 'BRANCH_MANAGER') {
            query.branchId = { $in: Array.isArray(user.accessibleBranches) ? user.accessibleBranches : [] };
        } else if (user.role !== 'SUPER_OWNER' && user.role !== 'OWNER' && user.branchId) {
            query.branchId = user.branchId;
        }

        const tables = await Table.find(query).sort({ section: 1, number: 1 }).lean();

        if (tables.length === 0) {
            return res.status(404).json({ error: 'No tables found for this restaurant' });
        }

        const doc = new PDFDocument({ margin: 30, size: 'A4' });
        const safeRestaurantId = String(restaurantId).replace(/[^a-zA-Z0-9_-]/g, '');

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `attachment; filename="Table-QRs-${safeRestaurantId}.pdf"`);

        doc.pipe(res);

        // Simple Grid PDF Layout (A4 size approx 595 x 842 points)
        const margin = 30;
        const qrSize = 150;
        const spacing = 30;
        const startX = margin;
        const startY = margin;

        let x = startX;
        let y = startY;
        const baseUrl = process.env.CUSTOMER_APP_URL || 'https://customer.lfvs.in';

        for (let i = 0; i < tables.length; i++) {
            const table = tables[i];
            const url = buildSignedTableQrUrl(
                baseUrl,
                String(table.restaurantId),
                String(table._id),
                table.qrVersion ?? 1
            );

            const qrDataUrl = await QRCode.toDataURL(url, { margin: 1, width: qrSize });

            doc.rect(x - 10, y - 10, qrSize + 20, qrSize + 60).stroke();

            doc.fontSize(12).text(table.section ? `${table.section} · Scan to Order` : 'Scan to Order', x, y + qrSize + 8, { width: qrSize, align: 'center' });
            doc.fontSize(16).text(getTableQrLabel(table.number), x, y + qrSize + 28, { width: qrSize, align: 'center' });

            doc.image(qrDataUrl, x, y, { width: qrSize });

            x += qrSize + spacing + 20;

            if (x + qrSize > 595 - margin) {
                x = startX;
                y += qrSize + spacing + 60;
            }

            if (y + qrSize + 60 > 842 - margin) {
                doc.addPage();
                x = startX;
                y = startY;
            }
        }

        doc.end();

    } catch (error) {
        console.error('PDF Generate Error:', error);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Failed to generate PDF' });
        }
    }
};
