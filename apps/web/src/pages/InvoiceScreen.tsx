import React, { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Printer, ArrowLeft, CheckCircle } from 'lucide-react';
import { api } from '../utils/api';
import PageLoader from '../components/PageLoader';
import InvoicePrint from '../components/Billing/InvoicePrint';
import { printReceipt, toWordsEN, type ReceiptData } from '../utils/thermalPrint';
import { toast } from '../utils/feedback';
import { useCurrency } from '../context/CurrencyContext';

export default function InvoiceScreen() {
  const { invoiceId } = useParams();
  const navigate = useNavigate();
  const receiptRef = useRef<HTMLDivElement>(null);
  const { currencyCode, decimals, locale, timezone, taxConfig } = useCurrency();

  const [invoice, setInvoice] = useState<any>(null);
  const [restaurant, setRestaurant] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!invoiceId) return;
    (async () => {
      try {
        const [invRes, restRes] = await Promise.all([
          api.get(`/billing/invoice/${invoiceId}`), // We need to add this endpoint if it doesn't exist!
          api.get('/restaurant/print-info'),
        ]);
        setInvoice(invRes.data.invoice || invRes.data);
        setRestaurant(restRes.data);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    })();
  }, [invoiceId]);

  if (loading) return <PageLoader message="Loading Invoice..." />;
  if (!invoice) return <div className="p-8 text-center text-red-500 font-bold">Invoice not found!</div>;

  const handlePrint = async () => {
    const now = new Date(invoice.createdAt || Date.now());
    const printerName = restaurant?.printerName || localStorage.getItem('qz_receipt_printer') || '';
    const invCur = invoice.currencyCode || currencyCode;
    const invTaxLabel = invoice.taxLabel || taxConfig.taxLabel || 'GST';
    const invTaxIdLabel = invoice.taxIdLabel || taxConfig.taxIdLabel || 'GSTIN';
    const receiptData: ReceiptData = {
      restaurantName: restaurant?.name || '',
      address: restaurant?.address || '',
      contactNumber: restaurant?.contactNumber || '',
      gstin: invoice.taxRegistrationNumber || restaurant?.gstin || '',
      fssai: restaurant?.fssaiNumber || '',
      upiId: restaurant?.upiId || '',
      invoiceNumber: invoice.invoiceNumber,
      tableNumber: invoice.tableNumber || 'Takeaway',
      waiterName: invoice.waiterName || 'Staff',
      paymentMode: invoice.paymentMode || 'CASH',
      date: now.toLocaleDateString(locale, { timeZone: timezone, day: '2-digit', month: 'short', year: 'numeric' }),
      time: now.toLocaleTimeString(locale, { timeZone: timezone, hour: '2-digit', minute: '2-digit' }),
      items: (invoice.lineItems || []).map((li: any) => ({
        name: li.name,
        variantName: li.variantName,
        quantity: li.quantity,
        unitPrice: li.unitPrice,
        lineTotal: li.lineTotal,
        gstSlab: li.gstSlab,
      })),
      subtotal: invoice.subtotalINR,
      discountFlat: invoice.discount?.flatAmount || 0,
      roundOff: invoice.roundOff || 0,
      grandTotal: invoice.grandTotalINR,
      gstBreakup: invoice.gstBreakup || [],
      taxBreakup: invoice.taxBreakup,
      totalGST: invoice.totalGSTINR || 0,
      serviceCharge: invoice.serviceChargeINR || 0,
      serviceChargeLabel: invoice.serviceChargeLabel,
      currencyCode: invCur,
      decimals,
      taxLabel: invTaxLabel,
      taxIdLabel: invTaxIdLabel,
      taxMode: invoice.taxMode || taxConfig.mode,
      amountInWords: invoice.totalInWords || toWordsEN(invoice.grandTotalINR, invCur),
      customerName: invoice.customerName,
      customerPhone: invoice.customerPhone,
    };
    try {
      await printReceipt({
        receiptData,
        receiptContainerRef: receiptRef.current,
        printerName,
      });
    } catch (err: any) {
      console.error('Print error:', err);
      toast.error(err.message || 'Failed to print receipt.');
    }
  };

  return (
    <div className="min-h-[100dvh] bg-gray-50 flex flex-col items-center py-6 sm:py-8 px-3 sm:px-4">
      <div className="flex flex-col items-center mb-6 sm:mb-8 text-center w-full max-w-lg">
        <CheckCircle size={56} className="text-green-500 mb-2 sm:w-16 sm:h-16" />
        <h2 className="text-xl sm:text-2xl font-black text-gray-800">Invoice Generated!</h2>
        <p className="text-sm text-gray-500 mt-1">Invoice {invoice.invoiceNumber} — Table {invoice.tableNumber || 'Takeaway'} cleared.</p>
        <div className="flex flex-wrap justify-center gap-2.5 sm:gap-4 mt-5 sm:mt-6 w-full">
          <button
            onClick={handlePrint}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 sm:px-8 py-3 bg-maroon text-white rounded-xl font-bold shadow-lg hover:bg-opacity-90 transition-transform active:scale-95 text-sm sm:text-base"
          >
            <Printer size={18} /> Print Receipt
          </button>
          <button 
            onClick={() => navigate(`/pos?edit=${invoice._id}`)} 
            className="flex-1 sm:flex-none px-5 sm:px-8 py-3 border-2 border-orange-300 text-orange-600 rounded-xl font-bold bg-white shadow-sm hover:bg-orange-50 transition-transform active:scale-95 text-sm sm:text-base"
          >
            Edit Invoice
          </button>
          <button onClick={() => navigate('/pos')} className="w-full sm:w-auto px-5 sm:px-8 py-3 border-2 border-gray-300 rounded-xl font-bold text-gray-700 bg-white shadow-sm hover:bg-gray-50 transition-transform active:scale-95 text-sm sm:text-base">
            Close
          </button>
        </div>
      </div>

      <div className="relative w-full max-w-full overflow-x-auto flex justify-center">
        <div className="absolute -inset-4 bg-gradient-to-b from-gray-200/50 to-transparent blur-xl -z-10 rounded-full"></div>
        <div ref={receiptRef}>
          <InvoicePrint
            preview={{
              order: { tableNumber: invoice.tableNumber, waiterName: invoice.waiterName },
              lineItems: invoice.lineItems,
              subtotalINR: invoice.subtotalINR,
              gstBreakup: invoice.gstBreakup,
              taxBreakup: invoice.taxBreakup,
              totalGSTINR: invoice.totalGSTINR,
              serviceChargeINR: invoice.serviceChargeINR,
              serviceChargeLabel: invoice.serviceChargeLabel,
              currencyCode: invoice.currencyCode || currencyCode,
              taxLabel: invoice.taxLabel || taxConfig.taxLabel,
              taxIdLabel: invoice.taxIdLabel || taxConfig.taxIdLabel,
              taxMode: invoice.taxMode || taxConfig.mode,
              taxPricingMode: invoice.taxPricingMode || taxConfig.pricingMode,
              totalInWords: invoice.totalInWords,
            }}
            finalTotal={invoice.grandTotalINR}
            discountFlat={invoice.discount?.flatAmount || 0}
            roundOff={invoice.roundOff || 0}
            paymentMode={invoice.paymentMode || 'CASH'}
            invoiceNumber={invoice.invoiceNumber}
            restaurant={{
              name: restaurant?.name || '',
              address: restaurant?.address || '',
              contactNumber: restaurant?.contactNumber || '',
              gstin: restaurant?.gstin || '',
              fssai: restaurant?.fssaiNumber || '',
              upiId: restaurant?.upiId || '',
            }}
            customerName={invoice.customerName}
            customerPhone={invoice.customerPhone}
          />
        </div>
      </div>
    </div>
  );
}
