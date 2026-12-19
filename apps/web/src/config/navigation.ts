import { Permission, UserRole } from '@restaurant/types';

export interface NavUserLike {
  role: UserRole;
  permissions?: Permission[];
}
import {
  LayoutDashboard,
  Users,
  UtensilsCrossed,
  Package,
  Settings,
  Receipt,
  TrendingUp,
  BarChart2,
  Building,
  Megaphone,
  FileText,
  PieChart,
  ShoppingBag,
  ClipboardList,
  ShoppingCart,
  Calendar,
  MonitorPlay,
  CreditCard,
  Award,
  Gift,
  Ticket,
  Wallet,
  MessageSquare,
  Crown,
  type LucideIcon,
} from 'lucide-react';

export interface NavItemConfig {
  name: string;
  to: string;
  icon: LucideIcon;
  roles: UserRole[];
  permissions?: Permission[];
  keywords?: string;
}

export interface NavCategoryConfig {
  id: string;
  label: string;
  items: NavItemConfig[];
}

export const NAV_CATEGORIES: NavCategoryConfig[] = [
  {
    id: 'operations',
    label: 'Operations',
    items: [
      {
        name: 'Dashboard',
        to: '/',
        icon: LayoutDashboard,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.DASHBOARD_VIEW],
        keywords: 'home overview kpi',
      },
      {
        name: 'Orders',
        to: '/orders',
        icon: ClipboardList,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.ORDER_VIEW],
        keywords: 'history bills invoices',
      },
      {
        name: 'Direct POS',
        to: '/pos',
        icon: CreditCard,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER, UserRole.MANAGER, UserRole.WAITER],
        permissions: [Permission.POS_ACCESS],
        keywords: 'takeaway counter quick bill pos',
      },
      {
        name: 'Tables',
        to: '/tables',
        icon: Receipt,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER, UserRole.WAITER],
        permissions: [Permission.TABLE_MANAGE],
        keywords: 'dine-in floor qr',
      },
      {
        name: 'Live Orders',
        to: '/live-orders',
        icon: ShoppingBag,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER, UserRole.WAITER],
        permissions: [Permission.LIVE_ORDERS_VIEW],
        keywords: 'active running tables',
      },
      {
        name: 'Kitchen Display',
        to: '/kds',
        icon: MonitorPlay,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER, UserRole.KITCHEN_STAFF],
        permissions: [Permission.KITCHEN_DISPLAY_ACCESS],
        keywords: 'kds kot chef kitchen',
      },
      {
        name: 'Bookings',
        to: '/bookings',
        icon: Calendar,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.BOOKINGS_VIEW],
        keywords: 'reservations bakery cake advance',
      },
      {
        name: 'Delivery Orders',
        to: '/delivery-orders',
        icon: Package,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.ORDER_VIEW],
        keywords: 'zomato swiggy ondc online',
      },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog & Inventory',
    items: [
      {
        name: 'Menu',
        to: '/menu',
        icon: UtensilsCrossed,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.MENU_VIEW],
        keywords: 'dishes items categories variants',
      },
      {
        name: 'Retail Items',
        to: '/retail',
        icon: ShoppingCart,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER, UserRole.WAITER],
        permissions: [Permission.RETAIL_VIEW],
        keywords: 'barcode sweets packaged',
      },
      {
        name: 'Inventory',
        to: '/inventory',
        icon: Package,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.INVENTORY_VIEW],
        keywords: 'stock suppliers wastage purchase',
      },
    ],
  },
  {
    id: 'crm',
    label: 'CRM & Marketing',
    items: [
      {
        name: 'Loyalty Club',
        to: '/loyalty-club',
        icon: Crown,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [
          Permission.LOYALTY_MANAGE,
          Permission.COUPON_MANAGE,
          Permission.WALLET_MANAGE,
          Permission.MARKETING_MANAGE,
          Permission.ANALYTICS_VIEW,
          Permission.SETTINGS_MANAGE,
        ],
        keywords: 'loyalty club points tiers rewards stamps coupons wallet gift cards journeys insights',
      },
      {
        name: 'Customers',
        to: '/customers',
        icon: Users,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.CUSTOMER_VIEW],
        keywords: 'crm loyalty guests phone',
      },
      {
        name: 'Outstanding',
        to: '/reports/outstanding',
        icon: Receipt,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.CUSTOMER_VIEW],
        keywords: 'credit ledger dues balance',
      },
      {
        name: 'Campaigns',
        to: '/campaigns',
        icon: Megaphone,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.CAMPAIGN_VIEW],
        keywords: 'sms whatsapp offers promotions',
      },
      {
        name: 'Marketing & Journeys',
        to: '/marketing',
        icon: MessageSquare,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.MARKETING_MANAGE, Permission.SETTINGS_MANAGE],
        keywords: 'whatsapp journeys templates compliance consent logs',
      },
      {
        name: 'Customer Analytics',
        to: '/customer-analytics',
        icon: BarChart2,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.CUSTOMER_ANALYTICS_VIEW],
        keywords: 'vip lapsed retention segments',
      },
      {
        name: 'Loyalty Engine',
        to: '/loyalty',
        icon: Award,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE],
        keywords: 'loyalty points rules tiers rewards simulator',
      },
      {
        name: 'Rewards & Stamps',
        to: '/rewards',
        icon: Gift,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.LOYALTY_MANAGE, Permission.SETTINGS_MANAGE],
        keywords: 'rewards catalogue stamps milestones vouchers gifts',
      },
      {
        name: 'Coupons',
        to: '/coupons',
        icon: Ticket,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.COUPON_MANAGE, Permission.SETTINGS_MANAGE],
        keywords: 'coupons promo codes bogo discounts offers',
      },
      {
        name: 'Wallet & Gift Cards',
        to: '/wallet',
        icon: Wallet,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE],
        keywords: 'wallet prepaid stored value gift cards topup bonus',
      },
    ],
  },
  {
    id: 'finance',
    label: 'Finance & CA',
    items: [
      {
        name: 'Live Analytics',
        to: '/analytics',
        icon: TrendingUp,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.ANALYTICS_VIEW],
        keywords: 'realtime charts hourly',
      },
      {
        name: 'Insights',
        to: '/insights',
        icon: BarChart2,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER, UserRole.MANAGER, UserRole.ACCOUNTANT],
        permissions: [Permission.ANALYTICS_VIEW],
        keywords: 'insights rfm cohorts churn anomalies nbo roi ai',
      },
      {
        name: 'Reports',
        to: '/reports',
        icon: Receipt,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.REPORTS_VIEW],
        keywords: 'sales export excel',
      },
      {
        name: 'EOD Report',
        to: '/eod',
        icon: Receipt,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.EOD_REPORT_VIEW],
        keywords: 'closing day cash card upi',
      },
      {
        name: 'CA Dashboard',
        to: '/ca',
        icon: LayoutDashboard,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.ACCOUNTANT],
        permissions: [Permission.REPORTS_VIEW],
        keywords: 'chartered accountant accounting',
      },
      {
        name: 'GST Filing',
        to: '/ca/gst',
        icon: FileText,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.ACCOUNTANT],
        permissions: [Permission.REPORTS_VIEW],
        keywords: 'gstr1 gstr3b tax',
      },
      {
        name: 'Profit & Loss',
        to: '/ca/pnl',
        icon: TrendingUp,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.ACCOUNTANT],
        permissions: [Permission.REPORTS_VIEW],
        keywords: 'pnl revenue margin',
      },
      {
        name: 'Invoice Register',
        to: '/ca/invoices',
        icon: Receipt,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.ACCOUNTANT],
        permissions: [Permission.INVOICE_VIEW],
        keywords: 'invoices tax register',
      },
      {
        name: 'Expenses & TDS',
        to: '/ca/expenses',
        icon: PieChart,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.ACCOUNTANT],
        permissions: [Permission.REPORTS_VIEW],
        keywords: 'expense tds deduction',
      },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    items: [
      {
        name: 'Branches',
        to: '/branches',
        icon: Building,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER],
        permissions: [Permission.BRANCH_MANAGE],
        keywords: 'locations outlets',
      },
      {
        name: 'Staff',
        to: '/staff',
        icon: Users,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.STAFF_VIEW],
        keywords: 'team payroll attendance permissions',
      },
      {
        name: 'Integrations',
        to: '/integrations',
        icon: Settings,
        roles: [UserRole.SUPER_OWNER, UserRole.OWNER, UserRole.BRANCH_MANAGER],
        permissions: [Permission.SETTINGS_MANAGE],
        keywords: 'zomato swiggy ondc whatsapp webhooks',
      },
    ],
  },
];

export function resolveEffectivePermissions(user: NavUserLike | null): Permission[] {
  if (!user) return [];
  const explicit = user.permissions || [];
  if (user.role === UserRole.ACCOUNTANT && explicit.length === 0) {
    return [Permission.REPORTS_VIEW, Permission.ANALYTICS_VIEW, Permission.INVOICE_VIEW];
  }
  return explicit;
}

export function canAccessNavItem(user: NavUserLike | null, item: NavItemConfig): boolean {
  if (!user) return false;
  if (user.role === UserRole.SUPER_OWNER || user.role === UserRole.OWNER) return true;

  const userPermissions = resolveEffectivePermissions(user);
  if (!item.permissions || item.permissions.length === 0) {
    return item.roles.includes(user.role);
  }
  return item.permissions.some((p) => userPermissions.includes(p));
}

export function getFilteredNavCategories(user: NavUserLike | null): NavCategoryConfig[] {
  return NAV_CATEGORIES.map((cat) => ({
    ...cat,
    items: cat.items.filter((item) => canAccessNavItem(user, item)),
  })).filter((cat) => cat.items.length > 0);
}
