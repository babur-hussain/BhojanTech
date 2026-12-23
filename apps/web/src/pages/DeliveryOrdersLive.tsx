import React, { useState, useEffect, useCallback } from 'react';
import { useSocket } from '../hooks/useSocket';
import { Order, IntegrationPlatform } from '@restaurant/types';
import { Clock, Truck, XCircle, RefreshCw } from 'lucide-react';
import { api } from '../utils/api';
import { useBranchStore } from '../store/branchStore';
import PageLoader from '../components/PageLoader';
import { toast, confirmDialog } from '../utils/feedback';
import { formatMoney } from '../utils/format';

export default function DeliveryOrdersLive() {
  const { subscribe } = useSocket();
  const { selectedBranchId } = useBranchStore();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const fetchActiveDeliveryOrders = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await api.get('/orders/active');
      const online = (res.data || []).filter((o: any) => o.isOnlineOrder);
      setOrders(online);
    } catch (err: any) {
      console.error(err);
      setError(err?.response?.data?.error || 'Failed to load live delivery orders.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchActiveDeliveryOrders();
  }, [fetchActiveDeliveryOrders, selectedBranchId]);

  useEffect(() => {
    const unsub1 = subscribe('delivery_order_placed', ({ order }: { order: any }) => {
      if (!order) return;
      const currentBranchId = useBranchStore.getState().selectedBranchId;
      if (
        currentBranchId &&
        currentBranchId !== 'all' &&
        order.branchId &&
        order.branchId.toString() !== currentBranchId
      ) {
        return;
      }
      setOrders((prev) => {
        const key = order._id || order.externalOrderId;
        if (prev.some((o) => (o._id || o.externalOrderId) === key)) return prev;
        return [order, ...prev];
      });
    });

    const unsub2 = subscribe('delivery_order_cancelled', ({ externalOrderId, orderId }: any) => {
      setOrders((prev) =>
        prev.map((o) =>
          (externalOrderId && o.externalOrderId === externalOrderId) ||
          (orderId && o._id === orderId)
            ? { ...o, status: 'CANCELLED' }
            : o
        )
      );
    });

    return () => {
      unsub1();
      unsub2();
    };
  }, [subscribe]);

  const handleCancelOrder = async (order: any) => {
    const orderId = order._id || order.id;
    if (!orderId) {
      toast.error('Order ID unavailable for cancellation.');
      return;
    }
    const ok = await confirmDialog(
      `Cancel ${order.deliveryPlatform || 'delivery'} order #${order.externalOrderId?.slice(-6) || orderId.slice(-6)}?`,
      { title: 'Cancel Delivery Order', confirmText: 'Cancel Order', destructive: true }
    );
    if (!ok) return;

    try {
      setCancellingId(orderId);
      await api.put(`/orders/${orderId}/cancel`);
      setOrders((prev) =>
        prev.map((o) => ((o._id || o.id) === orderId ? { ...o, status: 'CANCELLED' } : o))
      );
      toast.success('Delivery order cancelled');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to cancel order');
    } finally {
      setCancellingId(null);
    }
  };

  const getPlatformColors = (platform?: IntegrationPlatform) => {
    switch (platform) {
      case 'ZOMATO':
        return 'bg-red-600 text-white border-red-800';
      case 'SWIGGY':
        return 'bg-orange-600 text-white border-orange-800';
      case 'ONDC':
        return 'bg-blue-600 text-white border-blue-800';
      default:
        return 'bg-gray-600 text-white border-gray-800';
    }
  };

  if (loading && orders.length === 0) {
    return <PageLoader message="Loading delivery orders..." />;
  }

  return (
    <div className="p-2 md:p-4 h-full flex flex-col">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 border-b-4 border-maroon inline-block pb-1">
            Live Delivery Orders
          </h1>
          <p className="text-gray-500 mt-1.5 text-sm">
            Manage incoming orders from aggregators in real-time.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchActiveDeliveryOrders}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 self-start"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between text-sm text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={fetchActiveDeliveryOrders}
            className="px-3 py-1.5 bg-red-600 text-white rounded-lg font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto min-h-0">
        {orders.length === 0 ? (
          <div className="h-64 bg-white rounded-2xl border border-gray-100 flex items-center justify-center text-gray-400">
            No live delivery orders at the moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
            {orders.map((order: Order & { _id?: string }) => {
              const orderKey = order._id || order.externalOrderId || order.id;
              const platformColors = getPlatformColors(order.deliveryPlatform);
              const isCancelled = order.status === 'CANCELLED';

              return (
                <div
                  key={orderKey}
                  className={`cv-auto rounded-xl border shadow-sm bg-white overflow-hidden flex flex-col ${
                    isCancelled ? 'opacity-60' : ''
                  }`}
                >
                  <div className={`px-4 py-3 flex items-center justify-between ${platformColors}`}>
                    <span className="font-bold tracking-wider">
                      {order.deliveryPlatform || 'ONLINE'}
                    </span>
                    <span className="text-sm font-mono bg-black/20 px-2 py-1 rounded">
                      #{(order.externalOrderId || orderKey)?.toString().slice(-6) || 'N/A'}
                    </span>
                  </div>

                  <div className="p-4 flex-1">
                    <div className="flex justify-between items-start mb-4">
                      <div>
                        <p className="font-semibold text-lg">{order.customerName || 'Guest'}</p>
                        <p className="text-sm text-gray-500">{order.customerPhone}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-lg">{formatMoney(order.totalAmountINR || 0)}</p>
                        <p className="text-xs text-gray-400">
                          {order.paymentMode} - {order.paymentStatus}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2 mb-4 border-t border-b border-gray-100 py-3">
                      {(order.items || []).map((item: any, idx: number) => (
                        <div key={item._id || item.id || idx} className="flex justify-between text-sm">
                          <span>
                            {item.quantity} × {item.name}{' '}
                            {item.variantName && `(${item.variantName})`}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 text-sm text-gray-600 mt-auto">
                      <Truck className="w-4 h-4 shrink-0" />
                      {order.deliveryPartner?.name
                        ? `${order.deliveryPartner.name} (${order.deliveryPartner.phone})`
                        : 'Assigning partner...'}
                    </div>

                    {order.estimatedDeliveryTime && (
                      <div className="flex items-center gap-2 text-sm text-gray-600 mt-2">
                        <Clock className="w-4 h-4 shrink-0" />
                        ETA:{' '}
                        {new Date(order.estimatedDeliveryTime).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    )}
                  </div>

                  {!isCancelled ? (
                    <div className="p-3 bg-gray-50 border-t flex justify-end">
                      <button
                        type="button"
                        disabled={cancellingId === orderKey}
                        onClick={() => handleCancelOrder(order)}
                        className="text-red-600 flex items-center gap-1 text-sm font-semibold hover:text-red-700 disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" />
                        {cancellingId === orderKey ? 'Cancelling...' : 'Cancel Order'}
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 bg-red-100 border-t flex justify-center text-red-800 font-bold text-sm">
                      CANCELLED
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
