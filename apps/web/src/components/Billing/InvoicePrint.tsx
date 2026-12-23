import React from 'react';
import { GSTSlabBreakup, InvoiceLineItem, PaymentMode, TaxRateBreakup, formatCurrencyAmount, getCurrencyMeta } from '@restaurant/types';
import { getMediaUrl } from '../../utils/api';
import { UpiQrCode } from '../UpiQrCode';
import { useCurrency } from '../../context/CurrencyContext';

interface RestaurantInfo {
  name: string;
  address: string;
  contactNumber?: string;
  gstin: string;
  fssai: string;
  logoUrl?: string;
  upiId?: string;
}

interface Props {
  preview: {
    order: { tableNumber: string; waiterName: string };
    lineItems: InvoiceLineItem[];
    gstBreakup: GSTSlabBreakup[];
    taxBreakup?: TaxRateBreakup[];
    subtotalINR: number;
    totalGSTINR: number;
    serviceChargeINR?: number;
    serviceChargeLabel?: string;
    currencyCode?: string;
    taxLabel?: string;
    taxIdLabel?: string;
    taxMode?: string;
    taxPricingMode?: string;
    totalInWords?: string;
  };
  finalTotal: number;
  discountFlat: number;
  roundOff: number;
  paymentMode: PaymentMode;
  invoiceNumber: string;
  restaurant: RestaurantInfo;
  customerName?: string;
  customerPhone?: string;
}

export default function InvoicePrint({
  preview, finalTotal, discountFlat, roundOff, paymentMode, invoiceNumber, restaurant, customerName, customerPhone
}: Props) {
  const { currencyCode: ctxCurrencyCode, locale: ctxLocale, timezone: ctxTimezone, taxConfig } = useCurrency();
  const curCode = (preview.currencyCode || ctxCurrencyCode || 'INR').toUpperCase();
  const curMeta = getCurrencyMeta(curCode);
  const dec = curMeta.decimals;
  const fmt = (v: number) => formatCurrencyAmount(v, curCode, { decimals: dec, locale: curCode === ctxCurrencyCode ? ctxLocale : curMeta.locale });
  const taxLabel = preview.taxLabel || taxConfig.taxLabel || 'GST';
  const taxIdLabel = preview.taxIdLabel || taxConfig.taxIdLabel || 'GSTIN';
  const taxMode = preview.taxMode || taxConfig.mode || 'INDIA_GST';
  const taxPricingMode = preview.taxPricingMode || taxConfig.pricingMode || 'INCLUSIVE';

  const now = new Date();
  const dateStr = now.toLocaleDateString(curCode === ctxCurrencyCode ? ctxLocale : curMeta.locale, { timeZone: ctxTimezone, day:'2-digit', month:'short', year:'numeric' });
  const timeStr = now.toLocaleTimeString(curCode === ctxCurrencyCode ? ctxLocale : curMeta.locale, { timeZone: ctxTimezone, hour:'2-digit', minute:'2-digit' });

  const totalWords = preview.totalInWords || toWordsEN(finalTotal, curCode);
  const totalHindi = curCode === 'INR' ? toWordsHI(finalTotal) : '';

  const totalGST = preview.totalGSTINR ?? preview.gstBreakup.reduce((s, g) => s + g.cgst + g.sgst, 0);
  const useGenericTaxBreakup = Array.isArray(preview.taxBreakup) && preview.taxBreakup.length > 0 && taxMode !== 'INDIA_GST';

  return (
    <div className="bg-white shadow-2xl rounded-sm border border-gray-200 mx-auto relative overflow-hidden" style={{ width: '302px' }}>
      <style>{`
        @page {
          margin: 0;
          size: 80mm auto;
        }
        @media print {
          body * {
            visibility: hidden;
          }
          #invoice-print, #invoice-print * {
            visibility: visible;
          }
          #invoice-print {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%; /* Use 100% of 80mm */
            padding: 0;
            margin: 0;
            box-shadow: none;
            border: none;
          }
        }
      `}</style>
      
      {/* Zig-zag top border for realistic receipt look (optional CSS trick) */}
      <div className="absolute top-0 left-0 w-full h-2 bg-repeat-x" style={{ backgroundImage: 'radial-gradient(circle at 50% 0, transparent 4px, white 5px)', backgroundSize: '10px 10px' }}></div>

      <div
        id="invoice-print"
        className="text-black bg-white pt-6 pb-8 px-5"
        style={{ fontFamily: '"Courier New", Courier, monospace', fontSize: '12px', lineHeight: 1.4 }}
      >
        {/* ── Header ──────────────────────────────────────────────────── */}
        <div className="text-center mb-4">
          {restaurant.logoUrl && (
            <img src={getMediaUrl(restaurant.logoUrl)} alt="logo" className="mx-auto object-contain mb-2" style={{ height: '48px' }} />
          )}
          <div className="text-xl font-bold uppercase tracking-wider mb-1 leading-tight">{restaurant.name}</div>
          <div className="text-xs text-gray-700 leading-snug max-w-[250px] mx-auto">{restaurant.address}</div>
          {restaurant.contactNumber && (
            <div className="text-xs text-gray-700 font-semibold mt-0.5">Ph: {restaurant.contactNumber}</div>
          )}
          {restaurant.gstin && <div className="text-xs text-gray-700 mt-1">{taxIdLabel}: {restaurant.gstin}</div>}
          {restaurant.fssai && <div className="text-xs text-gray-700">{curCode === 'INR' ? 'FSSAI' : 'License'}: {restaurant.fssai}</div>}
        </div>

        <DottedLine />

        {/* ── Meta ────────────────────────────────────────────────────── */}
        <div className="flex justify-between items-start text-xs my-3">
          <div className="space-y-0.5">
            <div><span className="font-bold text-gray-600">INV:</span> {invoiceNumber}</div>
            <div><span className="font-bold text-gray-600">TBL:</span> {preview.order.tableNumber || 'Takeaway'}</div>
            <div><span className="font-bold text-gray-600">USR:</span> {preview.order.waiterName || 'Staff'}</div>
          </div>
          <div className="text-right space-y-0.5">
            <div>{dateStr}</div>
            <div>{timeStr}</div>
            <div className="border border-gray-400 px-1 py-0.5 inline-block text-[10px] font-bold rounded mt-0.5">{paymentMode}</div>
          </div>
        </div>

        {/* ── Customer Details ────────────────────────────────────────── */}
        {(customerName || customerPhone) && (
          <>
            <DottedLine />
            <div className="text-xs my-2 space-y-0.5">
              {customerName && <div><span className="font-bold text-gray-600">CUST:</span> {customerName}</div>}
              {customerPhone && <div><span className="font-bold text-gray-600">MOB:</span> {customerPhone}</div>}
            </div>
          </>
        )}
        
        <DottedLine />

        {/* ── Column Headings ─────────────────────────────────────────── */}
        <div className="flex font-bold text-xs my-2 uppercase tracking-wide border-b border-black pb-1">
          <span className="flex-[3]">Item</span>
          <span className="flex-1 text-center">Qty</span>
          <span className="flex-1 text-right">Rate</span>
          <span className="flex-1 text-right">Amt</span>
        </div>

        {/* ── Line Items ──────────────────────────────────────────────── */}
        <div className="py-1 space-y-2">
          {preview.lineItems.map((item, i) => (
            <div key={i} className="flex flex-col">
              <div className="flex items-start text-xs font-semibold">
                <span className="flex-[3] pr-1">
                  {item.name}
                  {item.variantName && item.variantName !== 'Regular' ? ` (${item.variantName})` : ''}
                </span>
                <span className="flex-1 text-center">{item.quantity}</span>
                <span className="flex-1 text-right pr-2">{item.unitPrice}</span>
                <span className="flex-1 text-right">{item.lineTotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-[10px] text-gray-500 pl-1 mt-0.5">
                <span>{item.hindiName || ''}</span>
                <span>
                  {curCode === 'INR' && item.hsnCode ? `HSN:${item.hsnCode} | ` : ''}
                  {taxMode !== 'NONE' ? `${taxLabel}:${item.gstSlab}%` : 'Tax Exempt'}
                </span>
              </div>
            </div>
          ))}
        </div>

        <DottedLine />

        {/* ── Subtotal / Discount / Totals ────────────────────────────── */}
        <div className="my-2 space-y-1">
          <Row label="Sub-total" value={fmt(preview.subtotalINR)} />
          {discountFlat > 0 && <Row label="Discount" value={`-${fmt(discountFlat)}`} />}
          {preview.serviceChargeINR && preview.serviceChargeINR > 0 ? (
            <Row label={preview.serviceChargeLabel || 'Service Charge'} value={fmt(preview.serviceChargeINR)} />
          ) : null}
          {taxPricingMode === 'EXCLUSIVE' && totalGST > 0 ? (
            <Row label={taxLabel} value={fmt(totalGST)} />
          ) : null}
          {roundOff !== 0 && <Row label="Round-off" value={`${roundOff > 0 ? '+' : ''}${fmt(roundOff)}`} small />}
        </div>
        
        <div className="border-t-2 border-black border-dashed pt-2 pb-1 mt-1">
          <div className="flex justify-between items-center font-black text-lg">
            <span>TOTAL PAYABLE</span>
            <span>{fmt(finalTotal)}</span>
          </div>
        </div>

        <DottedLine />

        {/* ── Tax Breakup ─────────────────────────────────────────────── */}
        {taxMode !== 'NONE' && totalGST > 0 && (
          <>
            <div className="mt-3">
              <div className="text-[11px] font-bold uppercase tracking-wider mb-1 text-center">
                {taxLabel} Summary
              </div>
              {useGenericTaxBreakup ? (
                <>
                  <div className="flex text-[9px] font-bold border-b border-gray-400 pb-1 mb-1">
                    <span className="flex-1">Rate</span>
                    <span className="flex-[1.5] text-right">Taxable</span>
                    <span className="flex-[2] text-right">Breakdown</span>
                    <span className="flex-[1.5] text-right">Total Tax</span>
                  </div>
                  {(preview.taxBreakup || []).map((tb, i) => (
                    <div key={i} className="flex text-[10px] my-0.5">
                      <span className="flex-1 font-semibold">{tb.rate}%</span>
                      <span className="flex-[1.5] text-right">{tb.taxableAmount.toFixed(dec)}</span>
                      <span className="flex-[2] text-right truncate">
                        {(tb.components || []).map((c) => `${c.name} ${c.amount.toFixed(dec)}`).join(' · ')}
                      </span>
                      <span className="flex-[1.5] text-right">{tb.taxAmount.toFixed(dec)}</span>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <div className="flex text-[9px] font-bold border-b border-gray-400 pb-1 mb-1">
                    <span className="flex-1">Slab</span>
                    <span className="flex-[1.5] text-right">Taxable</span>
                    <span className="flex-1 text-right">CGST</span>
                    <span className="flex-1 text-right">SGST</span>
                    <span className="flex-[1.5] text-right">Total Tax</span>
                  </div>
                  {preview.gstBreakup.map((g, i) => (
                    <div key={i} className="flex text-[10px] my-0.5">
                      <span className="flex-1 font-semibold">{g.slab}%</span>
                      <span className="flex-[1.5] text-right">{g.taxableAmount.toFixed(dec)}</span>
                      <span className="flex-1 text-right">{g.cgst.toFixed(dec)}</span>
                      <span className="flex-1 text-right">{g.sgst.toFixed(dec)}</span>
                      <span className="flex-[1.5] text-right">{(g.cgst + g.sgst).toFixed(dec)}</span>
                    </div>
                  ))}
                </>
              )}
              <div className="flex justify-between text-[10px] font-bold mt-1 pt-1 border-t border-gray-300">
                <span>Total {taxLabel} {taxPricingMode === 'INCLUSIVE' ? 'Included' : 'Added'}</span>
                <span>{fmt(totalGST)}</span>
              </div>
            </div>

            <DottedLine />
          </>
        )}

        {/* ── Total in Words ──────────────────────────────────────────── */}
        <div className="text-[10px] italic text-center text-gray-700 my-3 leading-tight space-y-1">
          <div>{totalWords}</div>
          {totalHindi && <div>{totalHindi}</div>}
        </div>

        <DottedLine />

        {/* ── UPI QR & Footer ─────────────────────────────────────────── */}
        <div className="text-center mt-4 space-y-1">
          {/* Live UPI QR Code (India / INR) */}
          {curCode === 'INR' && (
            <div className="mb-4">
              {restaurant.upiId ? (
                <>
                  <div className="inline-block p-1 bg-white border-2 border-black rounded-lg">
                    <UpiQrCode
                      upiId={restaurant.upiId}
                      payeeName={restaurant.name}
                      amountINR={Number(finalTotal)}
                      size={96}
                      className="w-24 h-24"
                    />
                  </div>
                  <div className="text-[10px] font-bold mt-1">Scan to Pay via UPI</div>
                  <div className="text-[9px] text-gray-500 font-mono">{restaurant.upiId}</div>
                </>
              ) : (
                <div className="text-[10px] text-gray-400 italic">UPI not configured</div>
              )}
            </div>
          )}

          <div className="font-bold text-sm tracking-wide">THANK YOU!</div>
          <div className="font-bold text-sm tracking-wide">
            {curCode === 'INR' ? 'धन्यवाद, फिर पधारें! 🙏' : 'Please visit us again!'}
          </div>
          
          <div className="mt-4 flex flex-col items-center">
             {/* Mock Barcode using a font or border trick */}
             <div className="w-48 h-10 border-l-2 border-r-4 border-black bg-[repeating-linear-gradient(90deg,#000,#000_2px,transparent_2px,transparent_4px)]"></div>
             <div className="text-[9px] tracking-[0.2em] mt-1">{invoiceNumber}</div>
          </div>
          
          <div className="text-[9px] text-gray-500 mt-4">
            ~ Powered by RestoOS ~
          </div>
        </div>

      </div>
      
      {/* Zig-zag bottom border */}
      <div className="absolute bottom-0 left-0 w-full h-2 bg-repeat-x" style={{ backgroundImage: 'radial-gradient(circle at 50% 100%, transparent 4px, white 5px)', backgroundSize: '10px 10px', backgroundPosition: 'bottom' }}></div>
    </div>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
const DottedLine = () => (
  <div className="w-full border-t border-dashed border-gray-400 my-3" />
);

const Row = ({ label, value, bold, small }: { label: string; value: string; bold?: boolean; small?: boolean }) => (
  <div className={`flex justify-between ${bold ? 'font-black text-sm' : 'font-semibold text-xs'} ${small ? 'text-[10px] text-gray-600' : ''}`}>
    <span>{label}</span>
    <span>{value}</span>
  </div>
);

// ─── Mini number-to-words ───────────────────────────
const ones_en = ['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
const tens_en = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];

function twoEn(n: number): string {
  if (!n) return '';
  if (n < 20) return ones_en[n];
  return tens_en[Math.floor(n/10)] + (n%10 ? ' '+ones_en[n%10] : '');
}
function threeEn(n: number): string {
  if (!n) return '';
  const h = Math.floor(n/100), r = n%100;
  return (h ? ones_en[h]+' Hundred ' : '') + twoEn(r);
}
function toWordsEN(n: number, currencyCode = 'INR'): string {
  const code = (currencyCode || 'INR').toUpperCase();
  const meta = getCurrencyMeta(code);
  const intVal = Math.round(n);
  if (!intVal) return `Zero ${meta.wordPlural} Only`;
  let r = '';
  let rem = intVal;
  if (meta.shortScale === 'INDIAN') {
    if (rem >= 1e7) { r += threeEn(Math.floor(rem / 1e7)) + ' Crore '; rem %= 1e7; }
    if (rem >= 1e5) { r += threeEn(Math.floor(rem / 1e5)) + ' Lakh '; rem %= 1e5; }
  } else {
    if (rem >= 1e9) { r += threeEn(Math.floor(rem / 1e9)) + ' Billion '; rem %= 1e9; }
    if (rem >= 1e6) { r += threeEn(Math.floor(rem / 1e6)) + ' Million '; rem %= 1e6; }
  }
  if (rem >= 1e3) { r += threeEn(Math.floor(rem / 1e3)) + ' Thousand '; rem %= 1e3; }
  const unitWord = intVal === 1 ? meta.wordSingular : meta.wordPlural;
  return (r + threeEn(rem)).trim() + ` ${unitWord} Only`;
}

const ones_hi = ['','एक','दो','तीन','चार','पाँच','छह','सात','आठ','नौ','दस','ग्यारह','बारह','तेरह','चौदह','पंद्रह','सोलह','सत्रह','अठारह','उन्नीस'];
const tens_hi = ['','','बीस','तीस','चालीस','पचास','साठ','सत्तर','अस्सी','नब्बे'];
function twoHi(n: number): string {
  if (!n) return '';
  if (n < 20) return ones_hi[n];
  return tens_hi[Math.floor(n/10)] + (n%10 ? ' '+ones_hi[n%10] : '');
}
function threeHi(n: number): string {
  if (!n) return '';
  const h = Math.floor(n/100), r = n%100;
  return (h ? ones_hi[h]+' सौ ' : '') + twoHi(r);
}
function toWordsHI(n: number): string {
  n = Math.round(n);
  if (!n) return 'शून्य रुपये मात्र';
  let r = '';
  if (n >= 1e7) { r += threeHi(Math.floor(n/1e7))+' करोड़ '; n %= 1e7; }
  if (n >= 1e5) { r += threeHi(Math.floor(n/1e5))+' लाख '; n %= 1e5; }
  if (n >= 1e3) { r += threeHi(Math.floor(n/1e3))+' हज़ार '; n %= 1e3; }
  return (r + threeHi(n)).trim() + ' रुपये मात्र';
}
