import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../hooks/useSocket';
import { useGlobalSettingsStore } from '../store/globalSettingsStore';
import { playNewOrderAlert, initAudioOnInteraction } from '../utils/audio';
import { useBranchStore } from '../store/branchStore';
import { toast } from '../utils/feedback';
import type { OrderUpdatePayload, WaiterNotificationPayload } from '../types/order';

const BILL_ALERT_DEDUP_MS = 4000;

export default function GlobalSoundPlayer() {
  const { subscribe } = useSocket();
  const { globalMuted, globalVolume } = useGlobalSettingsStore();
  const navigate = useNavigate();
  const recentBillAlertsRef = useRef<Map<string, number>>(new Map());

  // Initialize audio and request notification permission — once on mount
  useEffect(() => {
    initAudioOnInteraction();

    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  // Subscribe to ALL order-related events (in-app bill request toast works even when muted)
  useEffect(() => {
    /** Check if an event should be ignored based on the selected branch filter */
    const shouldIgnore = (data: any): boolean => {
      const currentBranchId = useBranchStore.getState().selectedBranchId;
      if (!currentBranchId || currentBranchId === 'all') return false;

      const targetBranchId = (data?.branchId || data?.order?.branchId)?.toString();
      if (targetBranchId && targetBranchId !== currentBranchId) {
        return true;
      }
      return false;
    };

    /** Show a browser notification when unmuted */
    const showBrowserNotification = (title: string, body: string) => {
      if (globalMuted) return;
      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          const notification = new Notification(title, {
            body,
            icon: '/favicon.ico',
            tag: `order-${Date.now()}`,
            requireInteraction: true,
          });
          notification.onclick = () => {
            window.focus();
            notification.close();
          };
        } catch (e) {
          console.warn('[Notification] Error:', e);
        }
      }
    };

    const ringAlert = () => {
      if (!globalMuted) {
        playNewOrderAlert(globalVolume);
      }
    };

    const notifyBillRequested = (params: {
      orderId?: string;
      tableId?: string;
      tableNumber?: string;
      waiterName?: string;
      message?: string;
    }) => {
      const dedupKey = String(params.orderId || params.tableId || params.tableNumber || 'bill');
      const now = Date.now();
      const last = recentBillAlertsRef.current.get(dedupKey);
      if (last && now - last < BILL_ALERT_DEDUP_MS) {
        return;
      }
      recentBillAlertsRef.current.set(dedupKey, now);
      // Prune stale keys
      for (const [k, ts] of recentBillAlertsRef.current.entries()) {
        if (now - ts > BILL_ALERT_DEDUP_MS * 3) {
          recentBillAlertsRef.current.delete(k);
        }
      }

      const tableLabel = params.tableNumber ? `Table ${params.tableNumber}` : 'Table';
      const byWaiter = params.waiterName ? ` · Requested by ${params.waiterName}` : '';
      const toastMsg = `Bill Requested · ${tableLabel}${byWaiter}`;

      ringAlert();
      showBrowserNotification(
        '🧾 Bill Requested!',
        params.message || `${tableLabel} is requesting the bill${byWaiter}`
      );

      const targetRoute = params.orderId
        ? `/bill/${params.orderId}`
        : params.tableId
        ? `/order/${params.tableId}`
        : '/tables';

      toast.warning(toastMsg, {
        durationMs: 10000,
        action: {
          label: 'Generate / Print Bill',
          onClick: () => navigate(targetRoute),
        },
      });
    };

    // ── 1. KOT Created (kitchen ticket) ────────────────────────────────
    const unsubKot = subscribe('kot_created', (data: any) => {
      if (shouldIgnore(data)) return;
      ringAlert();
      const table = data?.tableNumber || 'N/A';
      const isOnline = data?.isOnlineOrder;
      showBrowserNotification(
        '🔔 New KOT!',
        isOnline
          ? `Online order from ${data?.customerName || 'Customer'}`
          : `Table ${table} — new items sent to kitchen`
      );
    });

    // ── 2. Delivery order placed ────────────────────────────────────────
    const unsubDelivery = subscribe('delivery_order_placed', (data: any) => {
      if (shouldIgnore(data)) return;
      ringAlert();
      showBrowserNotification('🛵 Delivery Order!', 'New delivery order received');
    });

    // ── 3. Order updates (NEW_ORDER, ITEMS_ADDED, KOT_SENT, BILL_REQUESTED) ──
    const unsubOrder = subscribe('order_update', (data: OrderUpdatePayload) => {
      if (shouldIgnore(data)) return;

      const type = data?.type;
      const order = data?.order;
      const table = order?.tableNumber || 'N/A';

      if (type === 'NEW_ORDER') {
        ringAlert();
        showBrowserNotification(
          '🔔 New Order!',
          order?.isOnlineOrder
            ? `Online order from ${order?.customerName || 'Customer'}`
            : `Table ${table} — new order started`
        );
      } else if (type === 'ITEMS_ADDED') {
        ringAlert();
        showBrowserNotification('➕ Items Added!', `New items added to Table ${table}`);
      } else if (type === 'KOT_SENT') {
        ringAlert();
        showBrowserNotification('🍳 KOT Sent to Kitchen!', `Table ${table} — items sent to kitchen`);
      } else if (type === 'BILL_REQUESTED') {
        notifyBillRequested({
          orderId: (order?._id || order?.id || data?.orderId) as string | undefined,
          tableId: order?.tableId ? String(order.tableId) : undefined,
          tableNumber: order?.tableNumber,
          waiterName: order?.billRequestedBy || order?.waiterName,
        });
      }
    });

    // ── 4. Waiter notification (BILL_REQUESTED) ─────────────────────────
    const unsubWaiter = subscribe('waiter_notification', (data: WaiterNotificationPayload) => {
      if (shouldIgnore(data)) return;
      if (data?.type === 'BILL_REQUESTED') {
        notifyBillRequested({
          orderId: data.orderId,
          tableId: data.tableId,
          tableNumber: data.tableNumber,
          waiterName: data.waiterName,
          message: data.message,
        });
      }
    });

    // ── 5. Bill requested by customer (QR self-order) ──────────────────
    const unsubBill = subscribe('bill_requested', (data: any) => {
      if (shouldIgnore(data)) return;
      notifyBillRequested({
        orderId: data?.orderId,
        tableId: data?.tableId,
        tableNumber: data?.tableNumber,
        waiterName: data?.waiterName,
      });
    });

    return () => {
      unsubKot();
      unsubDelivery();
      unsubOrder();
      unsubWaiter();
      unsubBill();
    };
  }, [subscribe, globalMuted, globalVolume, navigate]);

  return null;
}
