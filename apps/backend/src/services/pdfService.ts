import PDFDocument from 'pdfkit';
import axios from 'axios';
import sharp from 'sharp';
import { IInvoice } from '../models/Invoice';
import { IRestaurant } from '../models/Restaurant';

import { IBranch } from '../models/Branch';
import { extractS3Key, getS3Object } from '../utils/s3';
import { getCurrencyMeta } from '@restaurant/types';
import { sanitizeTimezone } from '../utils/timezoneDate';

function formatPdfMoney(amount: number, currencyCode: string, decimals: number): string {
    const val = Number.isFinite(amount) ? amount : 0;
    const formatted = val.toFixed(decimals);
    if (currencyCode === 'INR') return `Rs. ${formatted}`;
    const meta = getCurrencyMeta(currencyCode);
    const asciiSafeSymbols = new Set(['$', '£', '€', '¥', 'CHF ', 'kr ']);
    if (asciiSafeSymbols.has(meta.symbol)) return `${meta.symbol}${formatted}`;
    return `${currencyCode} ${formatted}`;
}

function isSafeExternalLogoUrl(rawUrl: string): boolean {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        if (
            host === 'localhost' ||
            host.endsWith('.local') ||
            host.endsWith('.internal') ||
            /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
            host === '::1'
        ) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

export const generateInvoicePDF = (invoice: IInvoice, restaurant: IRestaurant, branch?: IBranch | null): Promise<Buffer> => {
    return new Promise(async (resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
            const buffers: Buffer[] = [];

            doc.on('data', buffers.push.bind(buffers));
            doc.on('end', () => resolve(Buffer.concat(buffers)));
            doc.on('error', reject);

            const pageWidth = 595.28;
            const rightMargin = 50;
            const width = pageWidth - 100; // 495.28

            // helper for page breaks
            const checkPageBreak = (requiredHeight: number) => {
                if (doc.y + requiredHeight > 780) {
                    doc.addPage();
                    doc.y = 50;
                }
            };

            // --- Header Section ---
            let startY = 50;
            let logoBuffer: Buffer | null = null;
            
            if (restaurant.logoUrl) {
                try {
                    const s3Key = extractS3Key(restaurant.logoUrl);
                    let rawBuffer: Buffer | null = null;
                    if (s3Key) {
                        const s3Obj = await getS3Object(s3Key);
                        const chunks: Buffer[] = [];
                        for await (const chunk of s3Obj.body) {
                            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                        }
                        rawBuffer = Buffer.concat(chunks);
                    } else if (isSafeExternalLogoUrl(restaurant.logoUrl)) {
                        const response = await axios.get(restaurant.logoUrl, {
                            responseType: 'arraybuffer',
                            timeout: 5000,
                            maxRedirects: 2,
                        });
                        rawBuffer = Buffer.from(response.data, 'binary');
                    }
                    if (rawBuffer) {
                        logoBuffer = await sharp(rawBuffer).png().toBuffer();
                    }
                } catch (e: any) {
                    console.error("Failed to load logo for PDF from url:", restaurant.logoUrl, e.message);
                }
            }

            if (logoBuffer) {
                // center the logo
                doc.image(logoBuffer, 50, startY, { fit: [width, 60], align: 'center' });
                doc.y = startY + 75;
            } else {
                doc.y = startY;
                doc.font('Helvetica-Bold').fontSize(24).fillColor('#111827');
                doc.text(restaurant.name.toUpperCase(), 50, doc.y, { align: 'center', characterSpacing: 2 });
                doc.moveDown(0.5);
            }

            const displayName = branch ? `${restaurant.name} - ${branch.name}` : `${restaurant.name} - ${invoice.branchId ? 'Branch' : 'HQ'}`;
            const displayAddress = branch?.address || restaurant.address || 'Address Not Available';
            const displayPhone = branch?.phone || restaurant.contactNumber || 'NA';

            doc.font('Helvetica-Bold').fontSize(12).fillColor('#374151');
            doc.text(displayName, 50, doc.y, { align: 'center' });
            doc.moveDown(0.2);
            doc.font('Helvetica').fontSize(9).fillColor('#6B7280');
            doc.text(displayAddress, 50, doc.y, { align: 'center' });
            doc.moveDown(0.2);
            doc.text(`Contact: ${displayPhone}`, 50, doc.y, { align: 'center' });

            const invAny = invoice as any;
            const currencyCode = (invAny.currencyCode || branch?.currencyCode || (restaurant as any).currencyCode || 'INR').toUpperCase();
            const currencyMeta = getCurrencyMeta(currencyCode);
            const decimals = currencyMeta.decimals;
            const locale = branch?.locale || (restaurant as any).locale || currencyMeta.locale || 'en-IN';
            const timezone = sanitizeTimezone(branch?.timezone || (restaurant as any).timezone || 'Asia/Kolkata');
            const taxMode = invAny.taxMode || branch?.taxConfig?.mode || (restaurant as any).taxConfig?.mode || 'INDIA_GST';
            const taxPricingMode = invAny.taxPricingMode || branch?.taxConfig?.pricingMode || (restaurant as any).taxConfig?.pricingMode || 'INCLUSIVE';
            const taxLabel = invAny.taxLabel || branch?.taxConfig?.taxLabel || (restaurant as any).taxConfig?.taxLabel || 'GST';
            const taxIdLabel = invAny.taxIdLabel || branch?.taxConfig?.taxIdLabel || (restaurant as any).taxConfig?.taxIdLabel || 'GSTIN';
            const taxRegNo = invAny.taxRegistrationNumber || branch?.gstin || branch?.taxConfig?.registrationNumber || (restaurant as any).taxConfig?.registrationNumber || restaurant.gstin;
            const secondaryRegLabel = branch?.taxConfig?.secondaryRegLabel || (restaurant as any).taxConfig?.secondaryRegLabel || 'FSSAI';
            const secondaryRegNo = branch?.fssaiNumber || branch?.taxConfig?.secondaryRegNumber || (restaurant as any).taxConfig?.secondaryRegNumber || restaurant.fssaiNumber;
            const isIndiaGst = taxMode === 'INDIA_GST';
            const fmtPdf = (v: number) => formatPdfMoney(v, currencyCode, decimals);

            if (taxRegNo) {
                 doc.moveDown(0.1);
                 doc.text(`${taxIdLabel}: ${taxRegNo}`, 50, doc.y, { align: 'center' });
            }
            if (secondaryRegNo) {
                 doc.moveDown(0.1);
                 doc.text(`${secondaryRegLabel}: ${secondaryRegNo}`, 50, doc.y, { align: 'center' });
            }

            // --- Black Banner ---
            doc.moveDown(1.5);
            const bannerY = doc.y;
            doc.rect(50, bannerY, width, 60).fill('#000000');
            doc.link(50, bannerY, width, 60, 'https://review-flow-seven.vercel.app/review/celebration-point');
            doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11);
            doc.text('WE ARE NEVER HAPPY, TILL YOU ARE HAPPY.', 50, bannerY + 15, { align: 'center', width: width });
            doc.text('TELL US HOW WE DID.', 50, bannerY + 28, { align: 'center', width: width });
            doc.font('Helvetica').fontSize(9);
            doc.text('TAP TO GIVE FEEDBACK', 50, bannerY + 42, { align: 'center', width: width });
            
            // --- Title ---
            doc.y = bannerY + 80;
            doc.fillColor('#000000').font('Helvetica-Bold').fontSize(11);
            doc.text(taxMode === 'NONE' ? 'INVOICE' : 'TAX INVOICE', 50, doc.y, { align: 'center', width: width });

            // --- Metadata Columns ---
            doc.moveDown(2);
            const metaY = doc.y;
            
            // Left Column
            doc.font('Helvetica-Bold').fontSize(9);
            const dateStr = invoice.createdAt ? new Date(invoice.createdAt).toLocaleString(locale, { timeZone: timezone, dateStyle: 'short', timeStyle: 'medium' }) : 'NA';
            
            doc.text('Date & Time : ', 50, metaY);
            doc.font('Helvetica').text(dateStr, 120, metaY);
            
            doc.font('Helvetica-Bold').text('Bill : ', 50, metaY + 15);
            doc.font('Helvetica').text(invoice.invoiceNumber, 80, metaY + 15);
            
            doc.font('Helvetica-Bold').text('Cashier : ', 50, metaY + 30);
            doc.font('Helvetica').text(invoice.waiterName || 'NA', 95, metaY + 30);

            doc.moveDown(1.5);
            const customerY = doc.y;
            doc.font('Helvetica-Bold').text('Customer ID : ', 50, customerY);
            doc.font('Helvetica').text(invoice.customerName ? invoice.customerName.toUpperCase() : 'WALK-IN', 120, customerY);
            
            doc.font('Helvetica-Bold').text('Mobile No : ', 50, customerY + 15);
            doc.font('Helvetica');
            const mobileX = 105;
            const mobileText = invoice.customerPhone || 'NA';
            doc.text(mobileText, mobileX, customerY + 15);
            doc.underline(mobileX, customerY + 15, doc.widthOfString(mobileText), 9);

            // Right Column
            doc.font('Helvetica-Bold').text('POS : ', 400, metaY);
            doc.font('Helvetica').text(invoice.tableNumber || '1', 435, metaY);

            // --- Line Items Table Header ---
            doc.y = customerY + 45;
            const headerY = doc.y;
            doc.font('Helvetica-Bold').fontSize(9);
            doc.text('Description', 50, headerY);
            doc.text('QTY', 250, headerY);
            doc.text('Unit Amt', 350, headerY, { width: 145, align: 'right' });
            
            doc.text(isIndiaGst ? 'Item Code | HSN' : 'Variant / Item Code', 50, headerY + 15);
            doc.text('Total Amt', 350, headerY + 15, { width: 145, align: 'right' });
            
            doc.text(isIndiaGst ? 'Tax (CGST & SGST)' : `Tax (${taxLabel})`, 50, headerY + 30);
            doc.text('Taxable Amt', 350, headerY + 30, { width: 145, align: 'right' });
            
            doc.y = headerY + 55;

            // --- Line Items ---
            let totalQty = 0;
            const compConfig = branch?.taxConfig?.components || (restaurant as any).taxConfig?.components || [];
            invoice.lineItems.forEach((item) => {
                checkPageBreak(50);
                const currentY = doc.y;
                totalQty += item.quantity;
                
                doc.font('Helvetica').fontSize(9);
                doc.text(item.name.toUpperCase(), 50, currentY, { width: 180 });
                doc.text(`${item.quantity} PC`, 250, currentY);
                doc.text(fmtPdf(item.unitPrice), 350, currentY, { width: 145, align: 'right' });
                
                // item code & hsn
                const itemCode = item.variantName || 'NA';
                const hsnCode = item.hsnCode || 'NA';
                doc.text(isIndiaGst ? `${itemCode} | HSN: ${hsnCode}` : itemCode, 50, currentY + 15);
                doc.text(fmtPdf(item.lineTotal), 350, currentY + 15, { width: 145, align: 'right' });
                
                // taxes & taxable amount
                const rate = Number(item.gstSlab || 0);
                const isExclusive = taxPricingMode === 'EXCLUSIVE';
                const taxableAmt = taxMode === 'NONE' || rate === 0
                    ? item.lineTotal
                    : isExclusive
                        ? item.lineTotal
                        : item.lineTotal / (1 + (rate / 100));
                const totalTax = taxMode === 'NONE' || rate === 0
                    ? 0
                    : isExclusive
                        ? item.lineTotal * (rate / 100)
                        : item.lineTotal - taxableAmt;

                doc.font('Helvetica').fontSize(8.5).fillColor('#4B5563');
                if (taxMode === 'NONE' || rate === 0) {
                    doc.text('Tax Exempt (0%)', 50, currentY + 30);
                } else if (isIndiaGst && (!compConfig.length || compConfig.length === 2)) {
                    const halfSlab = (rate / 2).toFixed(1);
                    const halfTax = totalTax / 2;
                    doc.text(`CGST: ${halfSlab}% (${fmtPdf(halfTax)}) | SGST: ${halfSlab}% (${fmtPdf(halfTax)})`, 50, currentY + 30);
                } else if (compConfig.length > 0) {
                    const compText = compConfig
                        .map((c: any) => {
                            const cRate = +((rate * Number(c.sharePercent || 0)) / 100).toFixed(2);
                            const cTax = (totalTax * Number(c.sharePercent || 0)) / 100;
                            return `${c.name}: ${cRate}% (${fmtPdf(cTax)})`;
                        })
                        .join(' | ');
                    doc.text(compText, 50, currentY + 30, { width: 280 });
                } else {
                    doc.text(`${taxLabel}: ${rate}% (${fmtPdf(totalTax)})`, 50, currentY + 30);
                }
                doc.font('Helvetica').fontSize(9).fillColor('#000000');
                doc.text(fmtPdf(taxableAmt), 350, currentY + 30, { width: 145, align: 'right' });
                
                doc.y = currentY + 55;
            });

            // --- Totals Section ---
            checkPageBreak(100);
            doc.moveDown(1);
            let summaryY = doc.y;
            doc.font('Helvetica-Bold').fontSize(9);
            
            doc.text(`Total QTY : ${totalQty}`, 50, summaryY);
            doc.text(`Total Items : ${invoice.lineItems.length}`, 200, summaryY);
            doc.text(`Grand Total : ${fmtPdf(invoice.grandTotalINR)}`, 350, summaryY, { width: 145, align: 'right' });

            if ((invAny.serviceChargeINR || 0) > 0) {
                summaryY += 16;
                doc.font('Helvetica');
                doc.text(`${invAny.serviceChargeLabel || 'Service Charge'} (${invAny.serviceChargeRate || 0}%)`, 50, summaryY);
                doc.text(fmtPdf(invAny.serviceChargeINR), 350, summaryY, { width: 145, align: 'right' });
            }

            if ((invoice.totalGSTINR || 0) > 0) {
                summaryY += 16;
                doc.font('Helvetica');
                doc.text(`Total ${taxLabel}`, 50, summaryY);
                doc.text(fmtPdf(invoice.totalGSTINR), 350, summaryY, { width: 145, align: 'right' });
            }

            summaryY += 20;
            doc.font('Helvetica-Bold');
            doc.text('Total Discount', 50, summaryY);
            doc.font('Helvetica').text(fmtPdf(invoice.discount?.flatAmount || 0), 350, summaryY, { width: 145, align: 'right' });
            
            summaryY += 15;
            doc.font('Helvetica-Bold');
            doc.text('Net Payable', 50, summaryY);
            doc.text(fmtPdf(invoice.grandTotalINR), 350, summaryY, { width: 145, align: 'right' });

            // --- Payment Methods ---
            checkPageBreak(50);
            summaryY += 25;
            doc.font('Helvetica-Bold').text('Payment Methods', 50, summaryY);
            
            let paymentY = summaryY + 15;
            doc.font('Helvetica');
            if (invoice.payments && invoice.payments.length > 0) {
                invoice.payments.forEach(p => {
                    doc.text(p.mode, 50, paymentY);
                    if (p.mode === 'CARD') {
                        doc.text('************9999', 200, paymentY);
                    }
                    doc.text(fmtPdf(p.amountINR), 350, paymentY, { width: 145, align: 'right' });
                    paymentY += 15;
                });
            } else {
                doc.text(invoice.paymentMode, 50, paymentY);
                if (invoice.paymentMode === 'CARD') {
                    doc.text('************9999', 200, paymentY);
                }
                doc.text(fmtPdf(invoice.amountPaidINR), 350, paymentY, { width: 145, align: 'right' });
                paymentY += 15;
            }

            doc.end();
        } catch (error) {
            reject(error);
        }
    });
};
