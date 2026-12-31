import React, { useState } from 'react';
import {
  Copy,
  Check,
  FileText,
  Download,
  Printer,
  MessageCircle,
  ExternalLink,
  Clock,
  User,
  Phone,
  MapPin,
  CreditCard,
  ChefHat,
  Tag,
  Truck,
  Receipt,
  Loader2,
  StickyNote,
} from 'lucide-react';
import { formatMoney, formatOutletDateTime } from '../../utils/format';
import { useCurrency } from '../../context/CurrencyContext';

export interface OrderDetailsData {
  order: any;
  invoice: any | null;
  kots: any[];
}

interface Props {
  order: any;
  detailsState?: {
    loading: boolean;
    data?: OrderDetailsData;
    error?: string;
  };
  onPrint: (orderId: string) => void;
  onResendWhatsApp: (orderId: string, phone: string) => void;
  onNavigate: (path: string) => void;
  printingId: string | null;
  sendingWaId: string | null;
}

const API_ORIGIN = (
  import.meta.env.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api'
).replace(/\/api\/?$/, '');

const formatINR = (val: number | undefined | null) =>
  formatMoney(Number(val || 0));

const formatDateTime = (d?: string | Date | null) => {
  if (!d) return '—';
  return formatOutletDateTime(d);
};

const KOT_STATUS_STYLE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  PREPARING: 'bg-blue-50 text-blue-700 border-blue-200',
  READY: 'bg-green-50 text-green-700 border-green-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export default function OrderDetailsPanel({
  order: listOrder,
  detailsState,
  onPrint,
  onResendWhatsApp,
  onNavigate,
  printingId,
  sendingWaId,
}: Props) {
  const { taxConfig } = useCurrency();
  const taxLabel = taxConfig.taxLabel || 'Tax';
  const [copiedId, setCopiedId] = useState(false);

  const detailedOrder = detailsState?.data?.order || listOrder;
  const invoice = detailsState?.data?.invoice || null;
  const kots = detailsState?.data?.kots || [];
  const isLoading = Boolean(detailsState?.loading);

  const branchObj =
    detailedOrder.branchId && typeof detailedOrder.branchId === 'object'
      ? detailedOrder.branchId
      : listOrder.branchId && typeof listOrder.branchId === 'object'
      ? listOrder.branchId
      : null;

  const tableObj =
    detailedOrder.tableId && typeof detailedOrder.tableId === 'object'
      ? detailedOrder.tableId
      : null;

  const items: any[] = detailedOrder.items || [];
  const totalQty = items.reduce((sum, item) => sum + (item.quantity || 0), 0);

  // Build lookup from invoice.lineItems to enrich items with HSN / Hindi name / exact lineTotal if available
  const invoiceLineItems: any[] = invoice?.lineItems || [];
  const findInvoiceLine = (item: any, idx: number) => {
    if (invoiceLineItems[idx] && invoiceLineItems[idx].name === item.name) {
      return invoiceLineItems[idx];
    }
    return invoiceLineItems.find(
      (li) =>
        li.name === item.name &&
        (li.variantName || '') === (item.variantName || '')
    );
  };

  const customerName =
    detailedOrder.customerName || invoice?.customerName || 'Walk-in Customer';
  const customerPhone =
    detailedOrder.customerPhone || invoice?.customerPhone || '';
  const waiterName =
    detailedOrder.waiterName || invoice?.waiterName || 'Staff';
  const paymentMode = invoice?.paymentMode || detailedOrder.paymentMode;

  const orderTypeLabel = detailedOrder.isOnlineOrder
    ? `Online${detailedOrder.deliveryPlatform ? ` • ${detailedOrder.deliveryPlatform}` : ''}`
    : detailedOrder.tableNumber === 'TAKEAWAY'
    ? 'Takeaway'
    : `Dine-In • Table ${detailedOrder.tableNumber || '—'}`;

  const hasDeliveryMeta = Boolean(
    detailedOrder.deliveryPlatform ||
      detailedOrder.externalOrderId ||
      detailedOrder.deliveryPartner?.name ||
      detailedOrder.deliveryPartner?.phone ||
      detailedOrder.estimatedDeliveryTime ||
      detailedOrder.pickupTime ||
      (detailedOrder.commissionEstimated && detailedOrder.commissionEstimated > 0)
  );

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(detailedOrder._id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const canSendWa =
    detailedOrder.status === 'PAID' ||
    detailedOrder.status === 'BILLED' ||
    detailedOrder.status === 'COMPLETED';
  const canBill =
    detailedOrder.status === 'OPEN' || detailedOrder.status === 'BILLED';

  return (
    <div className="bg-gradient-to-br from-[#FFF8F0] via-white to-[#FFF8F0]/70 border-t border-brand-100 px-5 py-5 space-y-4">
      {/* ── Top Meta Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-brand-100">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyId}
            title="Copy full Order ID"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-brand-200 text-xs font-mono text-gray-700 hover:border-maroon hover:text-maroon transition"
          >
            <span className="text-gray-400 font-sans font-semibold">ID:</span>
            <span>{detailedOrder._id}</span>
            {copiedId ? (
              <Check size={12} className="text-emerald-600" />
            ) : (
              <Copy size={12} className="text-gray-400" />
            )}
          </button>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand-50 border border-brand-200 text-xs font-semibold text-maroon">
            {orderTypeLabel}
          </span>

          {branchObj?.name && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-gray-200 text-xs font-medium text-gray-700">
              <MapPin size={12} className="text-saffron" />
              {branchObj.name}
            </span>
          )}

          {invoice?.invoiceNumber && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700 font-mono">
              <Receipt size={12} />
              {invoice.invoiceNumber}
            </span>
          )}

          {paymentMode && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-xs font-bold text-blue-700">
              <CreditCard size={12} />
              {paymentMode}
              {detailedOrder.paymentStatus ? ` (${detailedOrder.paymentStatus})` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isLoading && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-saffron bg-brand-50 px-2.5 py-1 rounded-full border border-brand-100">
              <Loader2 size={12} className="animate-spin" />
              Loading full details...
            </span>
          )}
          {detailsState?.error && (
            <span className="text-xs text-red-600 bg-red-50 px-2.5 py-1 rounded-full border border-red-200">
              {detailsState.error}
            </span>
          )}
        </div>
      </div>

      {/* ── Customer, Staff & Timestamps Summary Cards ── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-gray-200/80 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
            <User size={12} className="text-maroon" />
            Customer
          </div>
          <p className="text-sm font-bold text-gray-900">{customerName}</p>
          {customerPhone ? (
            <a
              href={`tel:${customerPhone}`}
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-maroon hover:text-saffron transition"
            >
              <Phone size={11} />
              {customerPhone}
            </a>
          ) : (
            <p className="mt-1 text-xs text-gray-400 italic">No phone saved</p>
          )}
        </div>

        <div className="bg-white rounded-xl border border-gray-200/80 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
            <ChefHat size={12} className="text-saffron" />
            Service &amp; Outlet
          </div>
          <p className="text-sm font-bold text-gray-900">Waiter: {waiterName}</p>
          <p className="mt-1 text-xs text-gray-500">
            {tableObj?.name || (detailedOrder.tableNumber === 'TAKEAWAY' ? 'Counter / Takeaway' : `Table ${detailedOrder.tableNumber || '—'}`)}
            {tableObj?.section ? ` • ${tableObj.section}` : ''}
            {typeof detailedOrder.guestCount === 'number' && detailedOrder.guestCount > 0
              ? ` • ${detailedOrder.guestCount} guest${detailedOrder.guestCount !== 1 ? 's' : ''}`
              : ''}
            {invoice?.orderType ? ` (${invoice.orderType.replace('_', ' ')})` : ''}
          </p>
          {detailedOrder.billRequested && (
            <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200">
              Bill Requested · Table {detailedOrder.tableNumber}
            </span>
          )}
        </div>

        <div className="bg-white rounded-xl border border-gray-200/80 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
            <Clock size={12} className="text-maroon" />
            Timeline
          </div>
          <p className="text-xs text-gray-700">
            <span className="font-semibold text-gray-500">Placed:</span>{' '}
            {formatDateTime(detailedOrder.createdAt)}
          </p>
          <p className="mt-1 text-xs text-gray-700">
            <span className="font-semibold text-gray-500">
              {invoice ? 'Invoiced:' : 'Updated:'}
            </span>{' '}
            {formatDateTime(invoice?.createdAt || detailedOrder.updatedAt)}
          </p>
        </div>
      </div>

      {/* ── Main Two-Column Details ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Line Items, KOTs, Delivery Metadata */}
        <div className="lg:col-span-7 space-y-3">
          <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm overflow-hidden">
            <div className="px-4 py-2.5 bg-brand-50/60 border-b border-brand-100 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-maroon">
                Ordered Items ({items.length})
              </span>
              <span className="text-xs font-semibold text-gray-500">
                Total Qty: {totalQty}
              </span>
            </div>

            <div className="divide-y divide-gray-100">
              {items.map((item: any, idx: number) => {
                const invLine = findInvoiceLine(item, idx);
                const lineTotal =
                  invLine?.lineTotal ?? item.priceAtOrderTime * item.quantity;
                return (
                  <div
                    key={item._id || idx}
                    className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-brand-50/20 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="mt-0.5 w-6 h-6 rounded-lg bg-maroon/10 text-maroon text-xs font-black flex items-center justify-center shrink-0">
                        {item.quantity}×
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-bold text-gray-900">
                            {item.name}
                          </p>
                          {item.variantName && item.variantName !== 'Regular' && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-50 text-maroon border border-brand-200">
                              {item.variantName}
                            </span>
                          )}
                          {item.isRetailItem && (
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                              Retail
                            </span>
                          )}
                          {item.sentToKitchen && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              KOT Sent
                            </span>
                          )}
                          {(item.gstSlab ?? invLine?.gstSlab ?? 0) > 0 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
                              {taxLabel} {item.gstSlab ?? invLine?.gstSlab}%
                            </span>
                          )}
                          {invLine?.hsnCode && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-50 text-gray-500 border border-gray-200">
                              HSN {invLine.hsnCode}
                            </span>
                          )}
                        </div>
                        {invLine?.hindiName && (
                          <p className="text-xs text-gray-400 mt-0.5">
                            {invLine.hindiName}
                          </p>
                        )}
                        {item.notes && (
                          <p className="mt-1 inline-flex items-center gap-1 text-xs text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                            <StickyNote size={11} />
                            {item.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-sm font-extrabold text-gray-900">
                        {formatINR(lineTotal)}
                      </p>
                      <p className="text-[11px] text-gray-400">
                        {formatINR(item.priceAtOrderTime)} each
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Kitchen Order Tickets (KOTs) */}
          {kots.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-gray-600 flex items-center gap-1.5">
                  <ChefHat size={13} className="text-saffron" />
                  Kitchen Tickets ({kots.length})
                </span>
              </div>
              <div className="divide-y divide-gray-100">
                {kots.map((kot: any, i: number) => (
                  <div
                    key={kot._id || i}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-gray-700">
                        KOT #{i + 1}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold border ${
                          KOT_STATUS_STYLE[kot.status] ||
                          'bg-gray-100 text-gray-700 border-gray-200'
                        }`}
                      >
                        {kot.status}
                      </span>
                      <span className="text-gray-500">
                        {(kot.items || []).length} item(s)
                      </span>
                    </div>
                    <span className="text-gray-400">
                      {formatDateTime(kot.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Delivery / Online Metadata */}
          {hasDeliveryMeta && (
            <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-600">
                <Truck size={13} className="text-blue-600" />
                Delivery &amp; Schedule Details
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {detailedOrder.deliveryPlatform && (
                  <div>
                    <span className="text-gray-400">Platform:</span>{' '}
                    <span className="font-bold text-gray-800">
                      {detailedOrder.deliveryPlatform}
                    </span>
                  </div>
                )}
                {detailedOrder.externalOrderId && (
                  <div>
                    <span className="text-gray-400">External ID:</span>{' '}
                    <span className="font-mono font-semibold text-gray-800">
                      {detailedOrder.externalOrderId}
                    </span>
                  </div>
                )}
                {detailedOrder.deliveryPartner?.name && (
                  <div>
                    <span className="text-gray-400">Partner:</span>{' '}
                    <span className="font-semibold text-gray-800">
                      {detailedOrder.deliveryPartner.name}
                    </span>
                  </div>
                )}
                {detailedOrder.deliveryPartner?.phone && (
                  <div>
                    <span className="text-gray-400">Partner Phone:</span>{' '}
                    <span className="font-semibold text-gray-800">
                      {detailedOrder.deliveryPartner.phone}
                    </span>
                  </div>
                )}
                {detailedOrder.pickupTime && (
                  <div>
                    <span className="text-gray-400">Pickup Time:</span>{' '}
                    <span className="font-semibold text-gray-800">
                      {formatDateTime(detailedOrder.pickupTime)}
                    </span>
                  </div>
                )}
                {detailedOrder.estimatedDeliveryTime && (
                  <div>
                    <span className="text-gray-400">Est. Delivery:</span>{' '}
                    <span className="font-semibold text-gray-800">
                      {formatDateTime(detailedOrder.estimatedDeliveryTime)}
                    </span>
                  </div>
                )}
                {detailedOrder.commissionEstimated > 0 && (
                  <div>
                    <span className="text-gray-400">Est. Commission:</span>{' '}
                    <span className="font-semibold text-gray-800">
                      {formatINR(detailedOrder.commissionEstimated)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Bill Summary, GST Breakup & Payment Breakdown */}
        <div className="lg:col-span-5 space-y-3">
          <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm overflow-hidden">
            <div className="px-4 py-2.5 bg-brand-50/60 border-b border-brand-100 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-maroon">
                Bill &amp; Tax Summary
              </span>
              {invoice?.dailySequence != null && (
                <span className="text-[11px] font-mono text-gray-500">
                  Seq #{invoice.dailySequence}
                </span>
              )}
            </div>

            {invoice ? (
              <div className="p-4 space-y-2.5 text-sm">
                <div className="flex justify-between text-gray-600">
                  <span>Subtotal</span>
                  <span className="font-semibold text-gray-900">
                    {formatINR(invoice.subtotalINR)}
                  </span>
                </div>

                {invoice.discount && invoice.discount.flatAmount > 0 && (
                  <div className="flex justify-between text-emerald-700 bg-emerald-50/70 px-2.5 py-1.5 rounded-lg border border-emerald-100 text-xs">
                    <span className="flex items-center gap-1 font-semibold">
                      <Tag size={12} />
                      Discount (
                      {invoice.discount.type === 'PERCENT'
                        ? `${invoice.discount.value}%`
                        : 'Flat'}
                      )
                      {invoice.discount.approvedBy
                        ? ` • ${invoice.discount.approvedBy}`
                        : ''}
                    </span>
                    <span className="font-bold">
                      -{formatINR(invoice.discount.flatAmount)}
                    </span>
                  </div>
                )}

                {Array.isArray(invoice.taxBreakup) && invoice.taxBreakup.length > 0 ? (
                    <div className="border-t border-dashed border-gray-200 pt-2 space-y-1">
                      {invoice.taxBreakup.map((tb: any, i: number) => (
                        <div
                          key={i}
                          className="flex justify-between text-xs text-gray-500"
                        >
                          <span>
                            {tb.label || `${taxLabel} ${tb.rate}%`}
                            {Array.isArray(tb.components) && tb.components.length > 0
                              ? ` (${tb.components.map((c: any) => `${c.name} ${formatINR(c.amount)}`).join(' + ')})`
                              : ''}
                          </span>
                          <span className="font-semibold text-gray-700">
                            {formatINR(tb.total)}
                          </span>
                        </div>
                      ))}
                      <div className="flex justify-between text-xs font-semibold text-gray-700 pt-0.5">
                        <span>Total {taxLabel}</span>
                        <span>{formatINR(invoice.totalGSTINR)}</span>
                      </div>
                    </div>
                  ) : Array.isArray(invoice.gstBreakup) &&
                  invoice.gstBreakup.length > 0 && (
                    <div className="border-t border-dashed border-gray-200 pt-2 space-y-1">
                      {invoice.gstBreakup.map((g: any, i: number) => (
                        <div
                          key={i}
                          className="flex justify-between text-xs text-gray-500"
                        >
                          <span>
                            {taxLabel} {g.slab}% (CGST {formatINR(g.cgst)} + SGST{' '}
                            {formatINR(g.sgst)})
                          </span>
                          <span className="font-semibold text-gray-700">
                            {formatINR(g.total)}
                          </span>
                        </div>
                      ))}
                      <div className="flex justify-between text-xs font-semibold text-gray-700 pt-0.5">
                        <span>Total {taxLabel}</span>
                        <span>{formatINR(invoice.totalGSTINR)}</span>
                      </div>
                    </div>
                  )}

                {invoice.roundOff !== 0 && invoice.roundOff != null && (
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>Round Off</span>
                    <span>
                      {invoice.roundOff > 0 ? '+' : ''}
                      {invoice.roundOff.toFixed(2)}
                    </span>
                  </div>
                )}

                <div className="border-t border-gray-200 pt-2.5 flex justify-between items-baseline">
                  <span className="font-bold text-gray-900">Grand Total</span>
                  <span className="text-lg font-black text-maroon">
                    {formatINR(invoice.grandTotalINR)}
                  </span>
                </div>

                {invoice.totalInWords && (
                  <p className="text-[11px] text-gray-400 italic leading-snug">
                    {invoice.totalInWords}
                  </p>
                )}
              </div>
            ) : (
              <div className="p-4 space-y-2 text-sm">
                <div className="flex justify-between items-baseline">
                  <span className="text-gray-600 font-medium">Order Total</span>
                  <span className="text-lg font-black text-maroon">
                    {formatINR(detailedOrder.totalAmountINR)}
                  </span>
                </div>
                {!isLoading && (
                  <p className="text-xs text-gray-400 italic">
                    No finalized invoice found for this order yet.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Payment Details Card */}
          {invoice && (
            <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-gray-600 flex items-center gap-1.5">
                  <CreditCard size={13} className="text-maroon" />
                  Payment Breakdown
                </span>
                <span className="text-xs font-bold text-maroon bg-brand-50 px-2 py-0.5 rounded-full border border-brand-200">
                  {invoice.paymentMode}
                </span>
              </div>

              {Array.isArray(invoice.payments) && invoice.payments.length > 0 && (
                <div className="space-y-1 pt-1">
                  {invoice.payments.map((p: any, i: number) => (
                    <div
                      key={i}
                      className="flex items-center justify-between text-xs bg-gray-50 px-2.5 py-1.5 rounded-lg"
                    >
                      <span className="font-semibold text-gray-700">
                        {p.mode}
                        {p.transactionRef ? ` (${p.transactionRef})` : ''}
                      </span>
                      <span className="font-bold text-gray-900">
                        {formatINR(p.amountINR)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="border-t border-gray-100 pt-2 flex justify-between text-xs text-gray-600">
                <span>Amount Paid</span>
                <span className="font-bold text-gray-900">
                  {formatINR(invoice.amountPaidINR)}
                </span>
              </div>
              {invoice.changeINR > 0 && (
                <div className="flex justify-between text-xs text-gray-500">
                  <span>Change Returned</span>
                  <span className="font-semibold text-gray-700">
                    {formatINR(invoice.changeINR)}
                  </span>
                </div>
              )}
              {invoice.razorpayPaymentId && (
                <p className="text-[11px] font-mono text-gray-400 break-all pt-1">
                  Razorpay: {invoice.razorpayPaymentId}
                </p>
              )}
            </div>
          )}

          {/* Quick Actions inside Expanded Panel */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {invoice && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate(`/invoice/${invoice._id}`)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg bg-white border border-brand-200 text-maroon hover:bg-brand-50 transition shadow-sm"
                >
                  <FileText size={13} />
                  View Invoice
                </button>
                <a
                  href={`${API_ORIGIN}/api/v1/public/invoice/${invoice._id}/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 transition shadow-sm"
                >
                  <Download size={13} />
                  PDF
                </a>
              </>
            )}

            <button
              type="button"
              onClick={() => onPrint(detailedOrder._id)}
              disabled={printingId === detailedOrder._id}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 transition shadow-sm disabled:opacity-50"
            >
              {printingId === detailedOrder._id ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Printer size={13} />
              )}
              Print
            </button>

            {canBill && (
              <button
                type="button"
                onClick={() => onNavigate(`/bill/${detailedOrder._id}`)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg bg-maroon text-white hover:bg-opacity-90 transition shadow-sm"
              >
                <ExternalLink size={13} />
                Bill Order
              </button>
            )}

            {canSendWa && (
              <button
                type="button"
                onClick={() =>
                  onResendWhatsApp(detailedOrder._id, customerPhone)
                }
                disabled={sendingWaId === detailedOrder._id}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg bg-green-500 text-white hover:bg-green-600 transition shadow-sm disabled:opacity-50"
              >
                {sendingWaId === detailedOrder._id ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <MessageCircle size={13} />
                )}
                Send WA
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
