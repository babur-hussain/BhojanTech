import { Request, Response } from 'express';
import { Invoice } from '../models/Invoice';
import { Restaurant } from '../models/Restaurant';
import { generateInvoicePDF } from '../services/pdfService';
import { Branch } from '../models/Branch';
import { verifyInvoicePdfToken } from '../utils/security';

/**
 * Public route to download an invoice as a PDF.
 * Requires a valid HMAC-SHA256 signed token & expiration timestamp.
 */
export const downloadInvoicePDF = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const token = req.query.token as string | undefined;
        const exp = req.query.exp as string | undefined;

        if (!id || !id.match(/^[0-9a-fA-F]{24}$/)) {
            return res.status(400).json({ error: 'Invalid invoice ID' });
        }

        if (!verifyInvoicePdfToken(id, token, exp)) {
            return res.status(403).json({ error: 'Invalid or expired invoice link' });
        }

        const invoice = await Invoice.findById(id);
        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found' });
        }

        const restaurant = await Restaurant.findById(invoice.restaurantId);
        if (!restaurant) {
            return res.status(404).json({ error: 'Restaurant not found' });
        }

        let branch = null;
        if (invoice.branchId) {
            branch = await Branch.findById(invoice.branchId);
        }

        const pdfBuffer = await generateInvoicePDF(invoice, restaurant, branch);

        const safeInvoiceNum = String(invoice.invoiceNumber || id).replace(/[^a-zA-Z0-9_-]/g, '');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="Invoice-${safeInvoiceNum}.pdf"`);
        res.setHeader('Content-Length', pdfBuffer.length);
        
        return res.send(pdfBuffer);
    } catch (error) {
        console.error('Error generating PDF:', error);
        return res.status(500).json({ error: 'Server error while generating PDF' });
    }
};
