import type { Order, Table } from '@restaurant/types';

export interface WebOrder
  extends Omit<Order, 'createdAt' | 'updatedAt' | 'pickupTime' | 'estimatedDeliveryTime' | 'billRequestedAt'> {
  _id?: string;
  guestCount?: number;
  billRequested?: boolean;
  billRequestedAt?: string | Date;
  billRequestedBy?: string;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  pickupTime?: string | Date;
  estimatedDeliveryTime?: string | Date;
}

export interface TableWithOrder extends Omit<Table, 'currentOrderId' | 'seatedAt'> {
  _id?: string;
  currentOrderId?: WebOrder | string | null;
  seatedAt?: string | Date;
}

export interface OrderUpdatePayload {
  type?:
    | 'NEW_ORDER'
    | 'ITEMS_ADDED'
    | 'ITEMS_UPDATED'
    | 'KOT_SENT'
    | 'BILL_REQUESTED'
    | 'ORDER_TRANSFERRED'
    | 'ORDER_COMPLETED'
    | 'ORDER_CANCELLED'
    | string;
  order?: WebOrder;
  orderId?: string;
  branchId?: string;
}

export interface WaiterNotificationPayload {
  type?: 'BILL_REQUESTED' | 'KOT_READY' | string;
  orderId?: string;
  kotId?: string;
  tableId?: string;
  tableNumber?: string;
  waiterName?: string;
  itemName?: string;
  branchId?: string;
  message?: string;
}
