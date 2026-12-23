import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
    computeCartFinancials,
    DEFAULT_OUTLET_CONTEXT,
    type OutletContextInfo,
    setActiveOutletContext,
} from '../utils/currency';

export interface CartItem {
    id: string; // Unique timestamp or ID to differentiate identical standard items with different notes
    menuItemId: string;
    name: string;
    variantName?: string;
    price: number;
    quantity: number;
    notes?: string;
    isVeg: boolean;
    gstSlab?: number; // tax rate % from menu item
}

interface VerifiedTableSessionInput {
    restaurantId: string;
    branchId?: string | null;
    tableId: string;
    tableDisplayNumber?: string | null;
    tableSessionToken: string;
}

interface CartState {
    restaurantId: string | null;
    branchId: string | null;
    tableNumber: string | null; // Mongo Table ID for dine-in QR orders
    tableDisplayNumber: string | null;
    tableSessionToken: string | null;
    outletContext: OutletContextInfo;
    orderTokens: Record<string, string>;
    items: CartItem[];
    customerName: string;
    customerPhone: string;

    setVerifiedTableSession: (input: VerifiedTableSessionInput) => void;
    setTakeawayContext: (resId: string) => void;
    setOutletContext: (ctx: Partial<OutletContextInfo>) => void;
    clearTableSession: () => void;
    setOrderToken: (orderId: string, token: string) => void;
    getOrderToken: (orderId: string) => string | null;
    setCustomerDetails: (name: string, phone: string) => void;
    addItem: (item: Omit<CartItem, 'id'>) => void;
    removeItem: (id: string) => void;
    updateQuantity: (id: string, delta: number) => void;
    clearCart: () => void;

    getTotal: () => number;
    getItemCount: () => number;
    getGST: () => number; // added tax amount (0 if inclusive unless taxable service charge)
    getFinancials: () => ReturnType<typeof computeCartFinancials>;
}

export const useCartStore = create<CartState>()(
    persist(
        (set, get) => ({
            restaurantId: null,
            branchId: null,
            tableNumber: null,
            tableDisplayNumber: null,
            tableSessionToken: null,
            outletContext: DEFAULT_OUTLET_CONTEXT,
            orderTokens: {},
            items: [],
            customerName: '',
            customerPhone: '',

            setVerifiedTableSession: ({
                restaurantId,
                branchId,
                tableId,
                tableDisplayNumber,
                tableSessionToken,
            }) =>
                set((state) => {
                    const contextChanged =
                        state.restaurantId !== restaurantId || state.tableNumber !== tableId;
                    return {
                        restaurantId,
                        branchId: branchId || null,
                        tableNumber: tableId,
                        tableDisplayNumber: tableDisplayNumber || null,
                        tableSessionToken,
                        items: contextChanged ? [] : state.items,
                    };
                }),

            setTakeawayContext: (restaurantId) =>
                set((state) => ({
                    restaurantId,
                    branchId: null,
                    tableNumber: null,
                    tableDisplayNumber: null,
                    tableSessionToken: null,
                    items: state.restaurantId !== restaurantId || state.tableNumber ? [] : state.items,
                })),

            setOutletContext: (partial) =>
                set((state) => {
                    const merged: OutletContextInfo = {
                        ...DEFAULT_OUTLET_CONTEXT,
                        ...state.outletContext,
                        ...partial,
                        taxConfig: {
                            ...DEFAULT_OUTLET_CONTEXT.taxConfig,
                            ...(state.outletContext?.taxConfig || {}),
                            ...(partial.taxConfig || {}),
                        },
                    };
                    setActiveOutletContext(merged);
                    return { outletContext: merged };
                }),

            clearTableSession: () =>
                set({
                    branchId: null,
                    tableNumber: null,
                    tableDisplayNumber: null,
                    tableSessionToken: null,
                    items: [],
                }),

            setOrderToken: (orderId, token) =>
                set((state) => {
                    const entries = Object.entries(state.orderTokens).slice(-19);
                    return {
                        orderTokens: {
                            ...Object.fromEntries(entries),
                            [orderId]: token,
                        },
                    };
                }),

            getOrderToken: (orderId) => get().orderTokens[orderId] || null,

            setCustomerDetails: (customerName, customerPhone) => set({ customerName, customerPhone }),

            addItem: (item) => set((state) => {
                // If exact item (same menu ID, same variant, same notes) exists, increment quantity
                const existingIndex = state.items.findIndex(
                    i => i.menuItemId === item.menuItemId && i.variantName === item.variantName && i.notes === item.notes
                );

                if (existingIndex >= 0) {
                    const newItems = [...state.items];
                    newItems[existingIndex].quantity += item.quantity;
                    return { items: newItems };
                }

                return { items: [...state.items, { ...item, id: Date.now().toString() }] };
            }),

            removeItem: (id) => set((state) => ({ items: state.items.filter(i => i.id !== id) })),

            updateQuantity: (id, delta) => set((state) => ({
                items: state.items.map(i => {
                    if (i.id === id) {
                        const newQ = Math.max(0, i.quantity + delta);
                        return { ...i, quantity: newQ };
                    }
                    return i;
                }).filter(i => i.quantity > 0)
            })),

            clearCart: () => set({ items: [] }),

            getTotal: () => get().items.reduce((sum, item) => sum + (item.price * item.quantity), 0),

            getItemCount: () => get().items.reduce((sum, item) => sum + item.quantity, 0),

            getGST: () => computeCartFinancials(get().items, get().outletContext).addedTaxAmount,

            getFinancials: () => computeCartFinancials(get().items, get().outletContext),
        }),
        {
            name: 'restaurant-cart-storage',
            onRehydrateStorage: () => (state) => {
                if (state?.outletContext) {
                    setActiveOutletContext(state.outletContext);
                }
            },
        }
    )
);
