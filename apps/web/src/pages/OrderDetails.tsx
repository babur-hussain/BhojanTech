import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { MenuItem, MenuCategory, OrderItem } from '@restaurant/types';
import { ArrowLeft, Send, Plus, Minus, Search, MessageSquare, AlertTriangle, RefreshCw, ReceiptText, Users, BellRing } from 'lucide-react';
import { api } from '../utils/api';
import { useSocket } from '../hooks/useSocket';
import PageLoader from '../components/PageLoader';
import { toast } from '../utils/feedback';
import { formatMoney } from '../utils/format';
import type { OrderUpdatePayload, WaiterNotificationPayload, WebOrder } from '../types/order';

export default function OrderDetails() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const { subscribe } = useSocket();
  const [tableName, setTableName] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  
  // Current active order state
  const [activeOrder, setActiveOrder] = useState<WebOrder | null>(null);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [isSending, setIsSending] = useState(false);
  
  // Variant selection modal
  const [selectedMenuItem, setSelectedMenuItem] = useState<MenuItem | null>(null);
  const [mobilePane, setMobilePane] = useState<'menu' | 'order'>('menu');

  const fetchMenu = async () => {
    const [catsRes, itemsRes] = await Promise.all([
      api.get('/menu/categories'),
      api.get('/menu/items')
    ]);
    setCategories(catsRes.data);
    setMenuItems(itemsRes.data);
    if (catsRes.data.length > 0) setSelectedCategory(catsRes.data[0]._id || catsRes.data[0].id);
  };

  const fetchActiveOrder = async () => {
    const res = await api.get('/orders/active');
    const orders = res.data;
    const tableOrder = orders.find((o: any) => String(o.tableId?._id || o.tableId || '') === String(tableId || ''));
    if (tableOrder) {
      setActiveOrder(tableOrder);
      setOrderItems(tableOrder.items.map((i: any) => ({...i, id: i._id || i.id})));
    } else {
      setActiveOrder(null);
      setOrderItems([]);
    }
  };

  const loadPage = async () => {
    try {
      setLoading(true);
      setLoadError('');
      await Promise.all([
        api.get('/tables').then(res => {
          const table = res.data.find((t: any) => t._id === tableId || t.id === tableId);
          if (table) setTableName(table.number);
        }),
        fetchMenu(),
        fetchActiveOrder(),
      ]);
    } catch (err: any) {
      console.error('Failed to load table order', err);
      setLoadError(err?.response?.data?.error || 'Failed to load table order details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPage();
  }, [tableId]);

  useEffect(() => {
    const unsubOrder = subscribe('order_update', (data: OrderUpdatePayload) => {
      const order = data?.order;
      const incomingOrderId = String(order?._id || order?.id || data?.orderId || '');
      const incomingTableId = order?.tableId ? String((order.tableId as any)?._id || order.tableId) : '';
      const currentOrderId = String(activeOrder?._id || activeOrder?.id || '');

      if (data?.type === 'ORDER_COMPLETED' || data?.type === 'ORDER_CANCELLED') {
        if (currentOrderId && incomingOrderId === currentOrderId) {
          setActiveOrder(null);
          setOrderItems([]);
        }
        return;
      }

      if (data?.type === 'ORDER_TRANSFERRED' && currentOrderId && incomingOrderId === currentOrderId && incomingTableId !== String(tableId)) {
        setActiveOrder(null);
        setOrderItems([]);
        return;
      }

      if (order && incomingTableId === String(tableId)) {
        setActiveOrder(order);
        setOrderItems((order.items || []).map((i: any) => ({ ...i, id: i._id || i.id })));
      }
    });

    const unsubWaiter = subscribe('waiter_notification', (payload: WaiterNotificationPayload) => {
      if (payload?.type !== 'BILL_REQUESTED') return;
      const currentOrderId = String(activeOrder?._id || activeOrder?.id || '');
      const matchesOrder = Boolean(currentOrderId && payload.orderId && String(payload.orderId) === currentOrderId);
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
  }, [subscribe, tableId, activeOrder?._id, activeOrder?.id]);

  const handleAddItem = (item: MenuItem, variantName?: string) => {
    const variant = variantName ? item.variants.find(v => v.name === variantName) : item.variants[0];
    if (!variant) return;

    setOrderItems([...orderItems, {
      id: Math.random().toString(),
      menuItemId: (item as any)._id || item.id,
      name: item.name,
      variantName: variant.name,
      quantity: 1,
      priceAtOrderTime: variant.priceINR,
      sentToKitchen: false
    }]);
    setSelectedMenuItem(null);
  };

  const updateQuantity = (id: string, delta: number) => {
    setOrderItems(orderItems.map(item => {
      if (item.id === id) {
        const newQ = item.quantity + delta;
        return newQ > 0 ? { ...item, quantity: newQ } : item;
      }
      return item;
    }));
  };

  const updateNotes = (id: string, notes: string) => {
    setOrderItems(orderItems.map(item => item.id === id ? { ...item, notes } : item));
  };

  const handleSendToKitchen = async () => {
    const itemsToSend = orderItems.filter(i => !i.sentToKitchen);
    if (itemsToSend.length === 0) return;
    
    setIsSending(true);
    try {
      let currentOrderId = (activeOrder as any)?._id || activeOrder?.id;

      if (!currentOrderId) {
        // Create order
        const res = await api.post('/orders', {
          tableId,
          items: itemsToSend.map(i => ({
            menuItemId: i.menuItemId,
            name: i.name,
            variantName: i.variantName,
            quantity: i.quantity,
            priceAtOrderTime: i.priceAtOrderTime,
            notes: i.notes
          }))
        });
        currentOrderId = res.data._id || res.data.id;
        
        const newItems = res.data.items.filter((i: any) => !i.sentToKitchen).map((i: any) => i._id);
        if (newItems.length > 0) {
          await api.post(`/orders/${currentOrderId}/kot`, { itemIds: newItems });
        }
      } else {
        // Add items to existing order
        const res = await api.post(`/orders/${currentOrderId}/items`, {
          items: itemsToSend.map(i => ({
            menuItemId: i.menuItemId,
            name: i.name,
            variantName: i.variantName,
            quantity: i.quantity,
            priceAtOrderTime: i.priceAtOrderTime,
            notes: i.notes
          }))
        });
        
        const updatedOrder = res.data;
        const unsentItems = updatedOrder.items.filter((i: any) => !i.sentToKitchen).map((i: any) => i._id);
        
        if (unsentItems.length > 0) {
          await api.post(`/orders/${currentOrderId}/kot`, { itemIds: unsentItems });
        }
      }
      
      await fetchActiveOrder();
      toast.success('Order sent to kitchen!');
    } catch (error: any) {
      console.error(error);
      toast.error(error?.response?.data?.error || 'Failed to send to kitchen');
    } finally {
      setIsSending(false);
    }
  };

  const filteredMenu = menuItems.filter(i => 
    (selectedCategory ? (i.categoryId === selectedCategory || (i as any).categoryId?._id === selectedCategory) : true) &&
    (searchQuery ? i.name.toLowerCase().includes(searchQuery.toLowerCase()) : true)
  );

  const totalAmount = orderItems.reduce((sum, item) => sum + (item.priceAtOrderTime * item.quantity), 0);

  if (loading) return <PageLoader message="Loading table order..." />;

  if (loadError) {
    return (
      <div className="max-w-md mx-auto mt-16 bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4">
        <AlertTriangle size={40} className="text-red-500 mx-auto" />
        <p className="text-red-700 font-semibold">{loadError}</p>
        <button
          type="button"
          onClick={loadPage}
          className="inline-flex items-center gap-2 px-4 py-2 bg-maroon text-white rounded-lg text-sm font-semibold hover:bg-opacity-90"
        >
          <RefreshCw size={15} /> Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row min-h-[calc(100dvh-5.5rem)] lg:h-[calc(100dvh-5.5rem)] bg-white rounded-xl shadow-lg overflow-hidden border border-gray-200">
      {/* Mobile Pane Switcher */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 p-2 bg-[#F5F5F7] border-b border-gray-200 shrink-0">
        <button
          type="button"
          onClick={() => setMobilePane('menu')}
          className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
            mobilePane === 'menu' ? 'bg-maroon text-white shadow-sm' : 'bg-white text-gray-700 border border-gray-200'
          }`}
        >
          Browse Menu
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('order')}
          className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
            mobilePane === 'order' ? 'bg-maroon text-white shadow-sm' : 'bg-white text-gray-700 border border-gray-200'
          }`}
        >
          Order ({orderItems.reduce((s, i) => s + i.quantity, 0)}) · {formatMoney(totalAmount)}
        </button>
      </div>

      {/* Left Panel: Order Summary */}
      <div className={`${mobilePane === 'order' ? 'flex' : 'hidden lg:flex'} w-full lg:w-1/3 flex-1 lg:flex-none flex-col border-b lg:border-b-0 lg:border-r border-gray-200 bg-gray-50 min-h-0`}>
        <div className="p-3 sm:p-4 bg-maroon text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center min-w-0">
            <button onClick={() => navigate('/tables')} className="mr-2.5 sm:mr-3 hover:bg-white hover:bg-opacity-20 p-1 rounded shrink-0" aria-label="Back to tables">
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold truncate">Table {tableName || tableId}</h2>
              {(activeOrder?.waiterName || activeOrder?.guestCount) && (
                <p className="text-[11px] text-white/80 flex items-center gap-1.5 truncate">
                  {activeOrder?.waiterName && <span>{activeOrder.waiterName}</span>}
                  {typeof activeOrder?.guestCount === 'number' && activeOrder.guestCount > 0 && (
                    <span className="inline-flex items-center gap-0.5">
                      {activeOrder?.waiterName ? '· ' : ''}<Users size={10} /> {activeOrder.guestCount} guest{activeOrder.guestCount !== 1 ? 's' : ''}
                    </span>
                  )}
                </p>
              )}
            </div>
          </div>
          <span className="text-xs sm:text-sm bg-white text-maroon px-2 py-1 rounded font-bold shrink-0 tabular-nums">
            {formatMoney(totalAmount)}
          </span>
        </div>

        {activeOrder?.billRequested && (
          <div className="px-3 py-2 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 animate-pulse">
              <BellRing size={13} />
              Bill Requested · Table {tableName || activeOrder.tableNumber}
            </span>
            <button
              type="button"
              onClick={() => navigate(`/bill/${activeOrder._id || activeOrder.id}`)}
              className="px-2.5 py-1 rounded-lg bg-maroon text-white text-[11px] font-bold hover:bg-maroon/90 shrink-0"
            >
              Generate / Print Bill
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {orderItems.length === 0 ? (
            <div className="h-full flex items-center justify-center text-gray-400">No items in order</div>
          ) : (
            orderItems.map((item) => (
              <div key={item.id} className={`bg-white p-3 rounded-lg shadow-sm border-l-4 ${item.sentToKitchen ? 'border-gray-400 opacity-70' : 'border-saffron'}`}>
                <div className="flex justify-between items-start mb-2">
                  <div>
                    <h4 className="font-bold text-gray-800">{item.name}</h4>
                    {item.variantName && item.variantName !== 'Regular' && (
                      <span className="text-xs text-gray-500">{item.variantName}</span>
                    )}
                  </div>
                  <span className="font-semibold">{formatMoney(item.priceAtOrderTime * item.quantity)}</span>
                </div>
                
                <div className="flex items-center justify-between">
                  <div className="flex items-center border rounded">
                    <button onClick={() => updateQuantity(item.id, -1)} disabled={item.sentToKitchen} className="p-1 hover:bg-gray-100 disabled:opacity-50"><Minus size={16} /></button>
                    <span className="px-3 font-medium">{item.quantity}</span>
                    <button onClick={() => updateQuantity(item.id, 1)} disabled={item.sentToKitchen} className="p-1 hover:bg-gray-100 disabled:opacity-50"><Plus size={16} /></button>
                  </div>
                  {!item.sentToKitchen && (
                    <div className="relative flex-1 ml-4">
                      <MessageSquare size={14} className="absolute left-2 top-2 text-gray-400" />
                      <input 
                        type="text" 
                        placeholder="Instructions..." 
                        value={item.notes || ''}
                        onChange={(e) => updateNotes(item.id, e.target.value)}
                        className="w-full pl-7 pr-2 py-1 text-xs border rounded bg-gray-50"
                      />
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="p-4 bg-white border-t space-y-2">
          <button 
            onClick={handleSendToKitchen}
            disabled={orderItems.filter(i => !i.sentToKitchen).length === 0 || isSending}
            className="w-full py-3 bg-green-600 text-white font-bold rounded-lg shadow hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <Send size={20} /> {isSending ? 'Sending...' : 'Send to Kitchen'}
          </button>
          {activeOrder && (
            <button
              type="button"
              onClick={() => navigate(`/bill/${(activeOrder as any)._id || activeOrder.id}`)}
              className="w-full py-2.5 bg-maroon text-white font-bold rounded-lg shadow hover:bg-opacity-90 flex items-center justify-center gap-2 text-sm"
            >
              <ReceiptText size={16} /> Generate / Print Bill
            </button>
          )}
        </div>
      </div>

      {/* Right Panel: Menu */}
      <div className={`${mobilePane === 'menu' ? 'flex' : 'hidden lg:flex'} flex-1 flex-col bg-cream min-h-0`}>
        <div className="p-3 sm:p-4 border-b bg-white flex gap-3 items-center shrink-0">
          <button
            type="button"
            onClick={() => navigate('/tables')}
            className="lg:hidden p-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 shrink-0"
            aria-label="Back to tables"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 text-gray-400" size={18} />
            <input 
              type="text" 
              placeholder="Search menu..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border rounded-full focus:ring-saffron focus:border-saffron"
            />
          </div>
        </div>

        <div className="flex flex-col lg:flex-row flex-1 overflow-hidden min-h-0">
          {/* Category Tabs */}
          <div className="flex lg:flex-col w-full lg:w-48 bg-white border-b lg:border-b-0 lg:border-r overflow-x-auto lg:overflow-y-auto shrink-0 no-scrollbar">
            {categories.map(cat => (
              <button 
                key={(cat as any)._id || cat.id}
                onClick={() => setSelectedCategory((cat as any)._id || cat.id)}
                className={`whitespace-nowrap lg:whitespace-normal shrink-0 lg:w-full text-left px-3.5 py-2.5 lg:px-4 lg:py-4 border-b-2 lg:border-b lg:border-l-4 font-medium text-xs sm:text-sm transition-colors ${
                  selectedCategory === ((cat as any)._id || cat.id)
                    ? 'bg-orange-50 text-maroon border-b-saffron lg:border-b-gray-200 lg:border-l-saffron font-bold'
                    : 'text-gray-600 border-b-transparent lg:border-l-transparent hover:bg-gray-50'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Menu Items Grid */}
          <div className="flex-1 p-3 sm:p-4 overflow-y-auto">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
              {filteredMenu.map(item => (
                <div 
                  key={(item as any)._id || item.id} 
                  onClick={() => {
                    if (item.variants.length > 1) setSelectedMenuItem(item);
                    else handleAddItem(item);
                  }}
                  className={`bg-white p-4 rounded-xl shadow-sm border cursor-pointer hover:border-saffron transition-colors ${!item.isAvailable ? 'opacity-50 pointer-events-none' : ''}`}
                >
                  <div className="flex justify-between items-start mb-2">
                    <div className={`w-4 h-4 border-2 flex items-center justify-center ${item.isVeg ? 'border-green-600' : 'border-red-600'}`}>
                      <div className={`w-2 h-2 rounded-full ${item.isVeg ? 'bg-green-600' : 'bg-red-600'}`}></div>
                    </div>
                    <span className="font-bold text-maroon">
                      {formatMoney(item.variants[0].priceINR)}
                    </span>
                  </div>
                  <h3 className="font-bold text-gray-800 leading-tight mb-1">{item.name}</h3>
                  {item.variants.length > 1 && (
                    <span className="text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded">Multiple Variants</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Variant Selection Modal */}
      {selectedMenuItem && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white p-6 rounded-lg shadow-xl w-96 max-w-[90%]">
            <h3 className="text-xl font-bold mb-4">{selectedMenuItem.name} - Select Variant</h3>
            <div className="space-y-3">
              {selectedMenuItem.variants.map(variant => (
                <button 
                  key={variant.name}
                  onClick={() => handleAddItem(selectedMenuItem, variant.name)}
                  className="w-full flex justify-between items-center p-4 border rounded hover:border-saffron hover:bg-orange-50"
                >
                  <span className="font-medium">{variant.name}</span>
                  <span className="font-bold text-maroon">{formatMoney(variant.priceINR)}</span>
                </button>
              ))}
            </div>
            <button onClick={() => setSelectedMenuItem(null)} className="mt-6 w-full py-2 text-gray-500 font-medium hover:bg-gray-100 rounded">Cancel</button>
          </div>
        </div>
      )}

    </div>
  );
}
