import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MenuCategory,
  MenuItem,
  PaymentMode,
  PaymentSplit,
} from '@restaurant/types';
import {
  X,
  Search,
  Plus,
  Minus,
  Send,
  Receipt,
  ChefHat,
  ArrowRightLeft,
  Clock,
  CheckCircle2,
  Loader2,
  Maximize2,
  Trash2,
  MessageSquare,
  Printer,
  PauseCircle,
  Ban,
  Users,
  BellRing,
} from 'lucide-react';
import { api } from '../../utils/api';
import { toast, confirmDialog } from '../../utils/feedback';
import { useCurrency } from '../../context/CurrencyContext';
import { useSocket } from '../../hooks/useSocket';
import type { OrderUpdatePayload, TableWithOrder, WaiterNotificationPayload, WebOrder } from '../../types/order';

export type { TableWithOrder };

interface DraftItem {
  localId: string;
  menuItemId: string;
  name: string;
  variantName: string;
  priceAtOrderTime: number;
  quantity: number;
  gstSlab: number;
  notes: string;
}

interface TablePosDrawerProps {
  table: TableWithOrder;
  allTables: TableWithOrder[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  initialTab?: 'order' | 'bill' | 'kots';
  onClose: () => void;
  onRefreshFloor: () => Promise<void> | void;
}

type DrawerTab = 'order' | 'bill' | 'kots';

const createIdempotencyKey = () =>
  `tbl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

export default function TablePosDrawer({
  table,
  allTables,
  categories,
  menuItems,
  initialTab = 'order',
  onClose,
  onRefreshFloor,
}: TablePosDrawerProps) {
  const navigate = useNavigate();
  const { currencySymbol, formatMoney, taxConfig, computeTaxPreview } = useCurrency();
  const { subscribe } = useSocket();
  const tableId = (table as any)._id || table.id;

  const [activeTab, setActiveTab] = useState<DrawerTab>(initialTab);
  const [mobilePane, setMobilePane] = useState<'menu' | 'ticket'>(initialTab === 'order' ? 'menu' : 'ticket');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [vegOnly, setVegOnly] = useState(false);

  // Live order state for this table
  const [activeOrder, setActiveOrder] = useState<WebOrder | null>(
    table.currentOrderId && typeof table.currentOrderId === 'object' ? table.currentOrderId : null
  );
  const [kots, setKots] = useState<any[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Quick Billing state
  const [billPreview, setBillPreview] = useState<any>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [lookingUpCust, setLookingUpCust] = useState(false);
  const [discountType, setDiscountType] = useState<'PERCENT' | 'FLAT'>('PERCENT');
  const [discountVal, setDiscountVal] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [splits, setSplits] = useState<PaymentSplit[]>([]);
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [idempotencyKey] = useState(createIdempotencyKey);

  // Shift Table state
  const [shiftTargetId, setShiftTargetId] = useState('');

  const orderId = activeOrder?._id || activeOrder?.id || (typeof table.currentOrderId === 'string' ? table.currentOrderId : undefined);

  const loadOrderAndKots = useCallback(async (targetOrderId?: string) => {
    const idToLoad = targetOrderId || orderId;
    if (!idToLoad) {
      setActiveOrder(null);
      setKots([]);
      return;
    }
    setLoadingDetails(true);
    try {
      const res = await api.get(`/orders/${idToLoad}/details`);
      if (res.data?.order) {
        setActiveOrder(res.data.order);
        if (res.data.order.customerPhone && !customerPhone) {
          setCustomerPhone(res.data.order.customerPhone);
        }
        if (res.data.order.customerName && !customerName) {
          setCustomerName(res.data.order.customerName);
        }
      }
      if (Array.isArray(res.data?.kots)) {
        setKots(res.data.kots);
      }
    } catch {
      // Fallback: leave existing populated order
    } finally {
      setLoadingDetails(false);
    }
  }, [orderId]);

  useEffect(() => {
    if (orderId) {
      loadOrderAndKots(orderId);
    } else {
      setActiveOrder(null);
      setKots([]);
    }
  }, [tableId]);

  useEffect(() => {
    const unsubOrder = subscribe('order_update', (payload: OrderUpdatePayload) => {
      const incoming = payload?.order;
      const incomingOrderId = String(incoming?._id || incoming?.id || payload?.orderId || '');
      const incomingTableId = incoming?.tableId ? String(incoming.tableId) : '';
      const matchesOrder = Boolean(orderId && incomingOrderId === String(orderId));
      const matchesTable = Boolean(incomingTableId && incomingTableId === String(tableId));

      if (!matchesOrder && !matchesTable) return;

      if (payload?.type === 'ORDER_COMPLETED' || payload?.type === 'ORDER_CANCELLED') {
        setActiveOrder(null);
        setKots([]);
        return;
      }

      if (payload?.type === 'ORDER_TRANSFERRED' && incoming && incomingTableId !== String(tableId)) {
        setActiveOrder(null);
        setKots([]);
        return;
      }

      if (incoming) {
        setActiveOrder(incoming);
        loadOrderAndKots(String(incoming._id || incoming.id || orderId));
      } else if (orderId) {
        loadOrderAndKots(String(orderId));
      }
    });

    const unsubWaiter = subscribe('waiter_notification', (payload: WaiterNotificationPayload) => {
      if (payload?.type !== 'BILL_REQUESTED') return;
      const matchesOrder = Boolean(orderId && payload.orderId && String(payload.orderId) === String(orderId));
      const matchesTable = Boolean(payload.tableId && String(payload.tableId) === String(tableId));
      if (!matchesOrder && !matchesTable) return;

      setActiveOrder((prev) =>
        prev
          ? {
              ...prev,
              billRequested: true,
              billRequestedAt: new Date().toISOString(),
              billRequestedBy: payload.waiterName || prev.billRequestedBy,
            }
          : prev
      );
    });

    return () => {
      unsubOrder();
      unsubWaiter();
    };
  }, [subscribe, orderId, tableId, loadOrderAndKots]);

  const loadBillPreview = useCallback(async (targetOrderId: string) => {
    setLoadingPreview(true);
    try {
      const res = await api.get(`/billing/preview/${targetOrderId}`);
      setBillPreview(res.data);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not load bill preview');
    } finally {
      setLoadingPreview(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'bill' && orderId) {
      loadBillPreview(orderId);
    }
  }, [activeTab, orderId, loadBillPreview]);

  // Customer auto-lookup on 10-digit phone
  useEffect(() => {
    const clean = customerPhone.replace(/\D/g, '');
    if (clean.length !== 10) return;
    let cancelled = false;
    setLookingUpCust(true);
    api
      .get(`/billing/customer/${clean}`)
      .then((res) => {
        if (!cancelled && res.data?.customer?.name) {
          setCustomerName(res.data.customer.name);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLookingUpCust(false);
      });
    return () => {
      cancelled = true;
    };
  }, [customerPhone]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (item.isAvailable === false) return false;
      if (vegOnly && !item.isVeg) return false;
      if (selectedCategoryId !== 'ALL') {
        const catId = (item.categoryId as any)?._id || item.categoryId;
        if (String(catId) !== String(selectedCategoryId)) return false;
      }
      if (q) {
        const nameMatch = item.name.toLowerCase().includes(q);
        const hindiMatch = item.hindiName?.toLowerCase().includes(q);
        const codeMatch = (item as any).shortCode?.toLowerCase().includes(q);
        if (!nameMatch && !hindiMatch && !codeMatch) return false;
      }
      return true;
    });
  }, [menuItems, vegOnly, selectedCategoryId, searchQuery]);

  const addDraftItem = (item: MenuItem, variantIdx = 0) => {
    const variant = item.variants?.[variantIdx] || item.variants?.[0];
    if (!variant) return;
    const menuItemId = String((item as any)._id || item.id);
    const price = Number((variant as any).specialPriceINR ?? variant.priceINR ?? 0);

    setDraftItems((prev) => {
      const existingIdx = prev.findIndex(
        (d) => d.menuItemId === menuItemId && d.variantName === variant.name && !d.notes
      );
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = {
          ...updated[existingIdx],
          quantity: updated[existingIdx].quantity + 1,
        };
        return updated;
      }
      return [
        ...prev,
        {
          localId: `${menuItemId}_${variant.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          menuItemId,
          name: item.name,
          variantName: variant.name,
          priceAtOrderTime: price,
          quantity: 1,
          gstSlab: item.gstSlab ?? 5,
          notes: '',
        },
      ];
    });
  };

  const updateDraftQty = (localId: string, delta: number) => {
    setDraftItems((prev) =>
      prev
        .map((d) => (d.localId === localId ? { ...d, quantity: d.quantity + delta } : d))
        .filter((d) => d.quantity > 0)
    );
  };

  const updateDraftNotes = (localId: string, notes: string) => {
    setDraftItems((prev) =>
      prev.map((d) => (d.localId === localId ? { ...d, notes } : d))
    );
  };

  const savedItems: any[] = Array.isArray(activeOrder?.items) ? activeOrder.items : [];
  const savedUnsentItems = savedItems.filter((i) => !i.sentToKitchen);
  const draftTotal = draftItems.reduce((sum, i) => sum + i.priceAtOrderTime * i.quantity, 0);
  const savedTotal = Number(activeOrder?.totalAmountINR || 0);
  const combinedTotal = +(savedTotal + draftTotal).toFixed(2);
  const totalUnsentCount =
    draftItems.reduce((s, d) => s + d.quantity, 0) +
    savedUnsentItems.reduce((s, i) => s + Number(i.quantity || 1), 0);

  // Persist draft items (and optionally send KOT in one call)
  const commitDraftItems = async (sendToKitchen: boolean): Promise<string | null> => {
    if (draftItems.length === 0 && savedUnsentItems.length === 0) {
      return orderId || null;
    }

    setSubmitting(true);
    try {
      let currentOrdId = orderId;
      let latestOrder = activeOrder;

      if (draftItems.length > 0) {
        const payloadItems = draftItems.map((d) => ({
          menuItemId: d.menuItemId,
          name: d.name,
          variantName: d.variantName,
          quantity: d.quantity,
          priceAtOrderTime: d.priceAtOrderTime,
          notes: d.notes.trim() || undefined,
          gstSlab: d.gstSlab,
        }));

        if (!currentOrdId) {
          const res = await api.post('/orders', {
            tableId,
            items: payloadItems,
            sendToKitchen,
          });
          latestOrder = res.data;
          currentOrdId = res.data._id || res.data.id;
        } else {
          const res = await api.post(`/orders/${currentOrdId}/items`, {
            items: payloadItems,
            sendToKitchen,
          });
          latestOrder = res.data;
        }
        setDraftItems([]);
      }

      // If sending KOT and there were previously held unsent items on the order, fire KOT for those too
      if (sendToKitchen && currentOrdId && latestOrder?.items) {
        const remainingUnsentIds = latestOrder.items
          .filter((i: any) => !i.sentToKitchen && !i.isRetailItem)
          .map((i: any) => i._id || i.id);
        if (remainingUnsentIds.length > 0) {
          await api.post(`/orders/${currentOrdId}/kot`, { itemIds: remainingUnsentIds });
        }
      }

      await Promise.all([loadOrderAndKots(currentOrdId), onRefreshFloor()]);
      toast.success(sendToKitchen ? 'KOT sent to kitchen' : 'Order saved to table');
      return currentOrdId || null;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not update table order');
      return null;
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoToBilling = async () => {
    if (draftItems.length > 0) {
      const savedId = await commitDraftItems(false);
      if (!savedId) return;
      setActiveTab('bill');
      await loadBillPreview(savedId);
      return;
    }
    if (!orderId) {
      toast.info('Add at least one item before generating an invoice.');
      return;
    }
    setActiveTab('bill');
  };

  // Discount & Total Calculation for Quick Invoice
  const baseSubtotal = Number(billPreview?.subtotalINR || 0);
  const baseItemsForTax = (billPreview?.lineItems || []).map((li: any) => ({
    unitPrice: li.unitPrice,
    quantity: li.quantity,
    taxRate: li.gstSlab ?? taxConfig.defaultRate,
  }));
  const numericDiscount = Math.max(0, Number(discountVal) || 0);
  const flatDiscount =
    discountType === 'PERCENT'
      ? Math.min(baseSubtotal, +((baseSubtotal * numericDiscount) / 100).toFixed(2))
      : Math.min(baseSubtotal, numericDiscount);
  const drawerTaxPreview = computeTaxPreview(baseItemsForTax, flatDiscount);
  const baseGst = baseItemsForTax.length > 0 ? drawerTaxPreview.totalTax : Number(billPreview?.totalGSTINR || 0);
  const effectivePayable = baseItemsForTax.length > 0 ? drawerTaxPreview.grandTotal : Math.max(0, Math.round(Number(billPreview?.grandTotalINR || 0) - flatDiscount));

  const handlePrintProvisionalBill = async () => {
    if (!orderId) return;
    setSubmitting(true);
    try {
      const cleanPhone = customerPhone.replace(/\D/g, '');
      await api.post(`/billing/generate/${orderId}`, {
        ...(cleanPhone.length === 10 ? { customerPhone: cleanPhone } : {}),
        ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
      });
      await Promise.all([loadOrderAndKots(orderId), onRefreshFloor()]);
      toast.success('Provisional bill generated — table marked BILLED (can still add items before payment)');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not generate provisional bill');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectPayment = async () => {
    if (!orderId) return;
    const cleanPhone = customerPhone.replace(/[^\d+]/g, '');
    if (cleanPhone.length < 7 || !customerName.trim()) {
      toast.warning(`Enter valid customer mobile number and guest name to create ${taxConfig.taxLabel || 'tax'} invoice.`);
      return;
    }

    let finalSplits = splits;
    if (paymentMode === 'SPLIT') {
      const splitSum = splits.reduce((s, p) => s + Number(p.amountINR || 0), 0);
      if (splits.length === 0 || Math.abs(splitSum - effectivePayable) > 1) {
        toast.warning(`Split amounts must add up to ${formatMoney(effectivePayable)}`);
        return;
      }
      finalSplits = splits.filter((s) => s.amountINR > 0);
    }

    setSubmitting(true);
    try {
      const body: any = {
        orderId,
        orderType: 'DINE_IN',
        paymentMode,
        amountPaidINR: effectivePayable,
        payments:
          paymentMode === 'SPLIT'
            ? finalSplits
            : [{ mode: paymentMode, amountINR: effectivePayable }],
        customerPhone: cleanPhone,
        customerName: customerName.trim(),
        sendWhatsApp,
      };
      if (flatDiscount > 0 && discountVal) {
        body.discount = { type: discountType, value: numericDiscount };
      }

      const res = await api.post('/billing/pay', body, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      const invoiceId = res.data?.invoice?._id;
      await onRefreshFloor();
      toast.success(`Payment collected & ${taxConfig.taxLabel || 'Tax'} Invoice created`);
      onClose();
      if (invoiceId) {
        navigate(`/invoice/${invoiceId}`);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Payment settlement failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferTable = async () => {
    if (!orderId || !shiftTargetId) return;
    setSubmitting(true);
    try {
      await api.post(`/orders/${orderId}/transfer`, { targetTableId: shiftTargetId });
      await onRefreshFloor();
      toast.success('Order transferred to new table');
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Table transfer failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!orderId) return;
    const ok = await confirmDialog(
      `Cancel active order on Table ${table.number}? This will release the table and close pending KOTs.`,
      { title: 'Cancel Table Order', confirmText: 'Cancel Order', destructive: true }
    );
    if (!ok) return;

    setSubmitting(true);
    try {
      await api.put(`/orders/${orderId}/cancel`);
      await onRefreshFloor();
      toast.success(`Order on Table ${table.number} cancelled`);
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to cancel order');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleTableStatus = async (status: 'AVAILABLE' | 'RESERVED') => {
    setSubmitting(true);
    try {
      await api.patch(`/tables/${tableId}/status`, { status });
      await onRefreshFloor();
      toast.success(`Table ${table.number} marked ${status.toLowerCase()}`);
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not update table status');
    } finally {
      setSubmitting(false);
    }
  };

  const availableShiftTargets = allTables.filter(
    (t) => ((t as any)._id || t.id) !== tableId && t.status !== 'OCCUPIED'
  );

  const isBilled = activeOrder?.status === 'BILLED';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl bg-white h-full flex flex-col shadow-2xl border-l border-black/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Drawer Bar */}
        <header className="px-5 py-3.5 border-b border-gray-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm border ${
                isBilled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                  : table.status === 'OCCUPIED'
                  ? 'bg-sky-50 text-sky-700 border-sky-300'
                  : table.status === 'RESERVED'
                  ? 'bg-amber-50 text-amber-700 border-amber-300'
                  : 'bg-gray-50 text-gray-800 border-gray-200'
              }`}
            >
              T{table.number}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-[#1D1D1F] truncate">
                  Table {table.number}
                </h2>
                <span className="text-xs text-gray-500">
                  {table.section || 'Main Hall'} · {table.capacity} seats
                </span>
                {activeOrder?.billRequested && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-600 text-white animate-pulse">
                    <BellRing size={11} />
                    Bill Requested · Table {table.number}
                  </span>
                )}
                {isBilled ? (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-100 text-emerald-800">
                    Bill Printed (Unpaid)
                  </span>
                ) : activeOrder ? (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-sky-100 text-sky-800">
                    Running Order
                  </span>
                ) : table.status === 'RESERVED' ? (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-100 text-amber-800">
                    Reserved
                  </span>
                ) : (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-gray-100 text-gray-700">
                    Available
                  </span>
                )}
              </div>
              {(activeOrder?.waiterName || activeOrder?.guestCount || table.seatedAt) && (
                <div className="text-xs text-gray-500 flex items-center gap-2 flex-wrap mt-0.5">
                  {typeof activeOrder?.guestCount === 'number' && activeOrder.guestCount > 0 && (
                    <span className="inline-flex items-center gap-1 font-medium text-gray-700">
                      <Users size={11} /> {activeOrder.guestCount} guest{activeOrder.guestCount !== 1 ? 's' : ''}
                    </span>
                  )}
                  {activeOrder?.waiterName && (
                    <span>
                      {activeOrder?.guestCount ? '· ' : ''}Staff: {activeOrder.waiterName}
                    </span>
                  )}
                  {table.seatedAt && (
                    <span className="inline-flex items-center gap-1">
                      · <Clock size={11} /> Seated {new Date(table.seatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {orderId && activeOrder?.billRequested && (
              <button
                type="button"
                onClick={() => navigate(`/bill/${orderId}`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-maroon hover:bg-maroon/90 rounded-lg shadow-xs transition-colors"
              >
                <Receipt size={13} />
                Generate / Print Bill
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate(`/order/${tableId}`)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors"
              title="Open full-screen table order view"
            >
              <Maximize2 size={13} />
              Full Screen
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
              aria-label="Close table POS drawer"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Mobile Pane Switcher */}
        <div className="lg:hidden grid grid-cols-2 gap-1.5 p-2 bg-[#F5F5F7] border-b border-gray-200 shrink-0">
          <button
            type="button"
            onClick={() => setMobilePane('menu')}
            className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
              mobilePane === 'menu' ? 'bg-maroon text-white shadow-sm' : 'bg-white text-gray-700 border border-gray-200'
            }`}
          >
            Add Dishes
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('ticket')}
            className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
              mobilePane === 'ticket' ? 'bg-maroon text-white shadow-sm' : 'bg-white text-gray-700 border border-gray-200'
            }`}
          >
            Ticket & Bill ({savedItems.length + draftItems.length})
          </button>
        </div>

        {/* Main Split Body */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
          {/* Left: Fast Menu Picker */}
          <div className={`${mobilePane === 'menu' ? 'flex' : 'hidden lg:flex'} lg:col-span-7 flex-col border-b lg:border-b-0 lg:border-r border-gray-200 bg-[#F5F5F7] min-h-0`}>
            {/* Search & Veg Filter */}
            <div className="p-3.5 bg-white border-b border-gray-200 space-y-2.5 shrink-0">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search dish, short code, or Hindi name..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:bg-white focus:border-maroon"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setVegOnly((v) => !v)}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                    vegOnly
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  Veg Only
                </button>
              </div>

              {/* Category Tabs */}
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('ALL')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap border transition-colors ${
                    selectedCategoryId === 'ALL'
                      ? 'bg-maroon text-white border-maroon'
                      : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  All ({menuItems.filter((m) => m.isAvailable !== false).length})
                </button>
                {categories.map((cat) => {
                  const cid = String((cat as any)._id || cat.id);
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => setSelectedCategoryId(cid)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap border transition-colors ${
                        selectedCategoryId === cid
                          ? 'bg-maroon text-white border-maroon'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dish Grid */}
            <div className="flex-1 overflow-y-auto p-3.5">
              {filteredMenu.length === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-gray-500">
                  No matching dishes available.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {filteredMenu.map((item) => {
                    const variants = item.variants || [];
                    const firstPrice = Number((variants[0] as any)?.specialPriceINR ?? variants[0]?.priceINR ?? 0);
                    return (
                      <div
                        key={(item as any)._id || item.id}
                        className="bg-white rounded-xl border border-gray-200 p-3 flex flex-col justify-between hover:border-maroon/40 transition-colors"
                      >
                        <div>
                          <div className="flex items-start gap-2">
                            <span
                              className={`mt-1 w-2.5 h-2.5 rounded-sm border shrink-0 flex items-center justify-center ${
                                item.isVeg ? 'border-emerald-600' : 'border-red-600'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                                }`}
                              />
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-gray-900 leading-snug line-clamp-2">
                                {item.name}
                              </div>
                              {item.hindiName && (
                                <div className="text-[11px] text-gray-400 truncate">{item.hindiName}</div>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 pt-2 border-t border-gray-100">
                          {variants.length <= 1 ? (
                            <button
                              type="button"
                              onClick={() => addDraftItem(item, 0)}
                              className="w-full flex items-center justify-between text-xs font-semibold text-maroon hover:bg-maroon/5 px-2 py-1 rounded-md transition-colors"
                            >
                              <span className="tabular-nums text-gray-900">{formatMoney(firstPrice)}</span>
                              <span className="inline-flex items-center gap-1">
                                <Plus size={13} /> Add
                              </span>
                            </button>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {variants.map((v, idx) => (
                                <button
                                  key={v.name}
                                  type="button"
                                  onClick={() => addDraftItem(item, idx)}
                                  className="px-2 py-1 text-[11px] font-medium bg-gray-50 hover:bg-maroon hover:text-white text-gray-800 rounded border border-gray-200 transition-colors"
                                >
                                  {v.name} {formatMoney((v as any).specialPriceINR ?? v.priceINR)}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Order / KOT / Quick Invoice */}
          <div className={`${mobilePane === 'ticket' ? 'flex' : 'hidden lg:flex'} lg:col-span-5 flex-col bg-white min-h-0`}>
            {/* Sub-Tabs */}
            <div className="flex border-b border-gray-200 px-3 pt-2 gap-1 bg-gray-50/70 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('order')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
                  activeTab === 'order'
                    ? 'border-maroon text-maroon bg-white'
                    : 'border-transparent text-gray-600 hover:text-gray-900'
                }`}
              >
                Order & KOT ({savedItems.length + draftItems.length})
              </button>
              <button
                type="button"
                onClick={handleGoToBilling}
                className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
                  activeTab === 'bill'
                    ? 'border-maroon text-maroon bg-white'
                    : 'border-transparent text-gray-600 hover:text-gray-900'
                }`}
              >
                Bill & Pay
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('kots')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
                  activeTab === 'kots'
                    ? 'border-maroon text-maroon bg-white'
                    : 'border-transparent text-gray-600 hover:text-gray-900'
                }`}
              >
                KOTs ({kots.length}) & Shift
              </button>
            </div>

            {/* Tab 1: Order & KOT */}
            {activeTab === 'order' && (
              <>
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {loadingDetails && !activeOrder ? (
                    <div className="py-12 flex justify-center text-gray-400">
                      <Loader2 className="animate-spin" size={22} />
                    </div>
                  ) : draftItems.length === 0 && savedItems.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-gray-400 py-12">
                      <ChefHat size={32} className="mb-2 opacity-50" />
                      <p className="text-sm font-medium text-gray-600">No items on Table {table.number} yet</p>
                      <p className="text-xs text-gray-400 mt-1">
                        Tap dishes on the left to start an order, fire KOTs, or create an invoice.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* New Unsent Draft Items */}
                      {draftItems.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                              New Items (Pending Save / KOT)
                            </span>
                            <button
                              type="button"
                              onClick={() => setDraftItems([])}
                              className="text-[11px] text-gray-500 hover:text-red-600"
                            >
                              Clear Draft
                            </button>
                          </div>

                          {draftItems.map((d) => (
                            <div
                              key={d.localId}
                              className="p-3 rounded-xl border border-amber-300 bg-amber-50/40 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-gray-900">{d.name}</div>
                                  {d.variantName !== 'Regular' && (
                                    <div className="text-[11px] text-gray-500">{d.variantName}</div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-sm font-semibold tabular-nums text-gray-900">
                                    {formatMoney(d.priceAtOrderTime * d.quantity)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateDraftQty(d.localId, -d.quantity)}
                                    className="text-gray-400 hover:text-red-600 p-0.5"
                                    aria-label={`Remove ${d.name}`}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <div className="inline-flex items-center border border-gray-300 rounded-lg bg-white">
                                  <button
                                    type="button"
                                    onClick={() => updateDraftQty(d.localId, -1)}
                                    className="p-1 text-gray-600 hover:bg-gray-100 rounded-l-lg"
                                  >
                                    <Minus size={13} />
                                  </button>
                                  <span className="px-2.5 text-xs font-semibold tabular-nums">
                                    {d.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateDraftQty(d.localId, 1)}
                                    className="p-1 text-gray-600 hover:bg-gray-100 rounded-r-lg"
                                  >
                                    <Plus size={13} />
                                  </button>
                                </div>

                                <div className="relative flex-1">
                                  <MessageSquare size={12} className="absolute left-2.5 top-2 text-gray-400" />
                                  <input
                                    type="text"
                                    value={d.notes}
                                    onChange={(e) => updateDraftNotes(d.localId, e.target.value)}
                                    placeholder="Kitchen note (e.g. less spicy)..."
                                    className="w-full pl-7 pr-2 py-1 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:border-maroon"
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Existing Running Order Items */}
                      {savedItems.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                            On Running Table Order ({savedItems.length})
                          </div>
                          <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl bg-white">
                            {savedItems.map((item: any, idx: number) => (
                              <div
                                key={item._id || item.id || idx}
                                className="flex items-center justify-between px-3 py-2.5 text-sm gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium text-gray-900 truncate">
                                      {item.quantity}× {item.name}
                                    </span>
                                    {item.sentToKitchen ? (
                                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                        KOT
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                                        Held
                                      </span>
                                    )}
                                  </div>
                                  {item.notes && (
                                    <div className="text-[11px] text-gray-500 truncate mt-0.5">
                                      Note: {item.notes}
                                    </div>
                                  )}
                                </div>
                                <div className="text-sm font-semibold text-gray-800 tabular-nums shrink-0">
                                  {formatMoney(Number(item.priceAtOrderTime || 0) * Number(item.quantity || 1))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Sticky Order Footer */}
                <div className="p-4 border-t border-gray-200 bg-gray-50 space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600 font-medium">Running Subtotal</span>
                    <span className="text-lg font-bold text-[#1D1D1F] tabular-nums">
                      {formatMoney(combinedTotal)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={submitting || totalUnsentCount === 0}
                      onClick={() => commitDraftItems(true)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-semibold text-white bg-saffron hover:bg-orange-600 rounded-lg transition-colors disabled:opacity-45"
                    >
                      {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                      Send KOT {totalUnsentCount > 0 ? `(${totalUnsentCount})` : ''}
                    </button>

                    <button
                      type="button"
                      disabled={submitting || draftItems.length === 0}
                      onClick={() => commitDraftItems(false)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors disabled:opacity-45"
                    >
                      <PauseCircle size={15} />
                      Save Hold
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={submitting || (!orderId && draftItems.length === 0)}
                    onClick={handleGoToBilling}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-maroon hover:bg-maroon/90 rounded-lg transition-colors disabled:opacity-45"
                  >
                    <Receipt size={16} />
                    {isBilled ? 'Open Bill & Collect Payment' : 'Create Bill / Settle Invoice'}
                  </button>
                </div>
              </>
            )}

            {/* Tab 2: Quick Bill & Invoice */}
            {activeTab === 'bill' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {loadingPreview ? (
                    <div className="py-12 flex justify-center text-gray-400">
                      <Loader2 className="animate-spin" size={22} />
                    </div>
                  ) : !billPreview ? (
                    <div className="p-6 text-center text-sm text-gray-500">
                      Add items to the table first to preview taxes and create an invoice.
                    </div>
                  ) : (
                    <>
                      {/* Guest Details */}
                      <div className="p-3.5 rounded-xl border border-gray-200 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
                            Guest Details
                          </span>
                          {lookingUpCust && <Loader2 size={13} className="animate-spin text-gray-400" />}
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <input
                            type="tel"
                            maxLength={18}
                            value={customerPhone}
                            onChange={(e) => setCustomerPhone(e.target.value.replace(/[^\d+]/g, ''))}
                            placeholder="Mobile / Phone (+country)"
                            className="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
                          />
                          <input
                            type="text"
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            placeholder="Guest Name"
                            className="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
                          />
                        </div>
                        <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sendWhatsApp}
                            onChange={(e) => setSendWhatsApp(e.target.checked)}
                            className="rounded border-gray-300 text-maroon focus:ring-maroon"
                          />
                          Send digital bill on WhatsApp (when connected)
                        </label>
                      </div>

                      {/* Discount & Tax Totals */}
                      <div className="p-3.5 rounded-xl border border-gray-200 space-y-2.5 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
                            Discount
                          </span>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={discountType}
                              onChange={(e) => setDiscountType(e.target.value as 'PERCENT' | 'FLAT')}
                              className="px-2 py-1 text-xs border border-gray-300 rounded-md bg-white"
                            >
                              <option value="PERCENT">%</option>
                              <option value="FLAT">{currencySymbol}</option>
                            </select>
                            <input
                              type="number"
                              min={0}
                              value={discountVal}
                              onChange={(e) => setDiscountVal(e.target.value)}
                              placeholder="0"
                              className="w-20 px-2.5 py-1 text-xs border border-gray-300 rounded-md text-right"
                            />
                          </div>
                        </div>

                        <div className="pt-2 border-t border-gray-100 space-y-1 text-xs text-gray-600">
                          <div className="flex justify-between">
                            <span>Subtotal ({billPreview.lineItems?.length || 0} items)</span>
                            <span className="tabular-nums">{formatMoney(baseSubtotal)}</span>
                          </div>
                          {flatDiscount > 0 && (
                            <div className="flex justify-between text-emerald-700 font-medium">
                              <span>Discount</span>
                              <span className="tabular-nums">-{formatMoney(flatDiscount)}</span>
                            </div>
                          )}
                          {taxConfig.mode !== 'NONE' && (
                            <div className="flex justify-between">
                              <span>{taxConfig.taxLabel || 'Tax'}</span>
                              <span className="tabular-nums">{formatMoney(baseGst)}</span>
                            </div>
                          )}
                          {drawerTaxPreview.serviceCharge > 0 && (
                            <div className="flex justify-between">
                              <span>{taxConfig.serviceChargeLabel || 'Service Charge'}</span>
                              <span className="tabular-nums">{formatMoney(drawerTaxPreview.serviceCharge)}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-base font-bold text-[#1D1D1F] pt-1.5 border-t border-gray-100">
                            <span>Payable Total</span>
                            <span className="tabular-nums">{formatMoney(effectivePayable)}</span>
                          </div>
                        </div>
                      </div>

                      {/* Payment Mode */}
                      <div className="p-3.5 rounded-xl border border-gray-200 space-y-3">
                        <span className="block text-xs font-semibold text-gray-700 uppercase tracking-wider">
                          Payment Mode
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {(['CASH', 'UPI', 'CARD', 'SPLIT'] as PaymentMode[]).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => {
                                setPaymentMode(mode);
                                if (mode === 'SPLIT' && splits.length === 0) {
                                  const half = Math.floor(effectivePayable / 2);
                                  setSplits([
                                    { mode: 'CASH', amountINR: half },
                                    { mode: 'UPI', amountINR: effectivePayable - half },
                                  ]);
                                }
                              }}
                              className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                                paymentMode === mode
                                  ? 'bg-maroon text-white border-maroon'
                                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>

                        {paymentMode === 'SPLIT' && (
                          <div className="space-y-2 pt-1">
                            {splits.map((sp, i) => (
                              <div key={i} className="flex items-center gap-2">
                                <select
                                  value={sp.mode}
                                  onChange={(e) => {
                                    const next = [...splits];
                                    next[i] = { ...sp, mode: e.target.value as Exclude<PaymentMode, 'SPLIT'> };
                                    setSplits(next);
                                  }}
                                  className="px-2.5 py-1.5 text-xs border border-gray-300 rounded-lg bg-white"
                                >
                                  <option value="CASH">CASH</option>
                                  <option value="UPI">UPI</option>
                                  <option value="CARD">CARD</option>
                                </select>
                                <input
                                  type="number"
                                  min={0}
                                  value={sp.amountINR}
                                  onChange={(e) => {
                                    const next = [...splits];
                                    next[i] = { ...sp, amountINR: Math.max(0, Number(e.target.value) || 0) };
                                    setSplits(next);
                                  }}
                                  className="flex-1 px-2.5 py-1.5 text-xs border border-gray-300 rounded-lg text-right"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => navigate(`/bill/${orderId}`)}
                        className="w-full py-2 text-xs font-semibold text-maroon hover:bg-maroon/5 border border-maroon/25 rounded-lg transition-colors"
                      >
                        Need Loyalty Points, Coupons, Vouchers or Store Wallet? Open Full Checkout →
                      </button>
                    </>
                  )}
                </div>

                {/* Billing Actions Footer */}
                {orderId && (
                  <div className="p-4 border-t border-gray-200 bg-gray-50 space-y-2 shrink-0">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handlePrintProvisionalBill}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors"
                    >
                      <Printer size={14} />
                      {isBilled ? 'Re-confirm Provisional Bill (Keep Open)' : 'Generate Provisional Bill (Mark Table Billed)'}
                    </button>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleCollectPayment}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {submitting ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={16} />}
                      Collect {formatMoney(effectivePayable)} &amp; Create Invoice
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: KOTs & Shift Table */}
            {activeTab === 'kots' && (
              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* KOT Tickets */}
                <div>
                  <h3 className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">
                    Kitchen KOT History ({kots.length})
                  </h3>
                  {kots.length === 0 ? (
                    <div className="p-4 text-xs text-gray-500 rounded-xl border border-dashed border-gray-300 text-center">
                      No KOTs sent for this table yet.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {kots.map((k: any, idx: number) => (
                        <div key={k._id || idx} className="p-3 rounded-xl border border-gray-200 bg-gray-50/70 space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-gray-900">
                              KOT #{kots.length - idx}
                            </span>
                            <span className="text-gray-500">
                              {new Date(k.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {k.status}
                            </span>
                          </div>
                          <div className="space-y-1">
                            {(k.items || []).map((ki: any, kIdx: number) => (
                              <div key={kIdx} className="flex justify-between text-xs text-gray-700">
                                <span>{ki.quantity}× {ki.name}</span>
                                <span className="font-medium text-gray-500">{ki.status}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Shift / Transfer Table */}
                {orderId ? (
                  <div className="p-3.5 rounded-xl border border-gray-200 space-y-3">
                    <h3 className="text-xs font-semibold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                      <ArrowRightLeft size={13} />
                      Shift Running Order to Another Table
                    </h3>
                    <div className="flex gap-2">
                      <select
                        value={shiftTargetId}
                        onChange={(e) => setShiftTargetId(e.target.value)}
                        className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:border-maroon"
                      >
                        <option value="">Select available table...</option>
                        {availableShiftTargets.map((t) => {
                          const tid = (t as any)._id || t.id;
                          return (
                            <option key={tid} value={tid}>
                              Table {t.number} ({t.section || 'Main Hall'} · {t.capacity} seats)
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        disabled={submitting || !shiftTargetId}
                        onClick={handleTransferTable}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-maroon hover:bg-maroon/90 rounded-lg disabled:opacity-45"
                      >
                        Move
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl border border-gray-200 space-y-2.5">
                    <h3 className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
                      Table Status
                    </h3>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={submitting || table.status === 'RESERVED'}
                        onClick={() => handleToggleTableStatus('RESERVED')}
                        className="flex-1 py-2 text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg disabled:opacity-45"
                      >
                        Mark Reserved
                      </button>
                      <button
                        type="button"
                        disabled={submitting || table.status === 'AVAILABLE'}
                        onClick={() => handleToggleTableStatus('AVAILABLE')}
                        className="flex-1 py-2 text-xs font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg disabled:opacity-45"
                      >
                        Mark Available
                      </button>
                    </div>
                  </div>
                )}

                {orderId && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancelOrder}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 border border-red-200 rounded-lg transition-colors"
                  >
                    <Ban size={13} />
                    Cancel Running Order & Free Table
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
