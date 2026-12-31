import React from 'react';
import { Image, ImageStyle, StyleProp } from 'react-native';
import {
    AlertCircle,
    Armchair,
    ArrowLeftRight,
    ArrowRight,
    Award,
    BadgeCheck,
    Ban,
    Banknote,
    Bell,
    Bike,
    BookOpen,
    Bot,
    Building2,
    CalendarDays,
    ChartColumn,
    Check,
    CheckCircle2,
    ChefHat,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    CircleCheck,
    ClipboardList,
    Clock,
    CreditCard,
    FileText,
    Flame,
    Gift,
    Landmark,
    Laptop,
    LayoutGrid,
    Lock,
    LogIn,
    LogOut,
    Mail,
    Menu,
    Minus,
    Package,
    Phone,
    Plug,
    Plus,
    Printer,
    QrCode,
    ReceiptText,
    RefreshCw,
    ScanLine,
    Search,
    Send,
    Settings,
    ShoppingBag,
    SlidersHorizontal,
    Smartphone,
    Sparkles,
    Store,
    Trash2,
    TrendingUp,
    User,
    Users,
    UtensilsCrossed,
    Wallet,
    Wifi,
    X,
    Zap,
} from 'lucide-react-native';

export const APP_ICON_ASSET = require('../assets/app-icon.png');

export type AppIconName =
    | 'dashboard'
    | 'pos'
    | 'orders'
    | 'all_orders'
    | 'tables'
    | 'bookings'
    | 'delivery'
    | 'kds'
    | 'menu'
    | 'retail'
    | 'inventory'
    | 'customers'
    | 'outstanding'
    | 'insights'
    | 'pulse'
    | 'eod'
    | 'reports'
    | 'accounting'
    | 'staff'
    | 'attendance'
    | 'branches'
    | 'settings'
    | 'ai'
    | 'loyalty'
    | 'wallet'
    | 'giftcard'
    | 'approvals'
    | 'profile'
    | 'menu_hamburger'
    | 'printer'
    | 'laptop'
    | 'wifi'
    | 'lock'
    | 'qr'
    | 'scan'
    | 'plus'
    | 'search'
    | 'close'
    | 'check'
    | 'circle_check'
    | 'chevron_down'
    | 'chevron_right'
    | 'chevron_left'
    | 'arrow_right'
    | 'store'
    | 'banknote'
    | 'card'
    | 'smartphone'
    | 'plug'
    | 'bell'
    | 'trash'
    | 'minus'
    | 'transfer'
    | 'refresh'
    | 'filter'
    | 'check_circle'
    | 'alert'
    | 'phone'
    | 'mail'
    | 'clock_in'
    | 'clock_out'
    | 'send'
    | 'cancel'
    | 'note';

const ICON_MAP: Record<AppIconName, React.ComponentType<any>> = {
    dashboard: ChartColumn,
    pos: CreditCard,
    orders: Flame,
    all_orders: ClipboardList,
    tables: LayoutGrid,
    bookings: CalendarDays,
    delivery: Bike,
    kds: ChefHat,
    menu: UtensilsCrossed,
    retail: ShoppingBag,
    inventory: Package,
    customers: Users,
    outstanding: BookOpen,
    insights: Sparkles,
    pulse: Zap,
    eod: ReceiptText,
    reports: TrendingUp,
    accounting: Landmark,
    staff: BadgeCheck,
    attendance: Clock,
    branches: Building2,
    settings: Settings,
    ai: Bot,
    loyalty: Award,
    wallet: Wallet,
    giftcard: Gift,
    approvals: CircleCheck,
    profile: User,
    menu_hamburger: Menu,
    printer: Printer,
    laptop: Laptop,
    wifi: Wifi,
    lock: Lock,
    qr: QrCode,
    scan: ScanLine,
    plus: Plus,
    search: Search,
    close: X,
    check: Check,
    circle_check: CircleCheck,
    chevron_down: ChevronDown,
    chevron_right: ChevronRight,
    chevron_left: ChevronLeft,
    arrow_right: ArrowRight,
    store: Store,
    banknote: Banknote,
    card: CreditCard,
    smartphone: Smartphone,
    plug: Plug,
    bell: Bell,
    trash: Trash2,
    minus: Minus,
    transfer: ArrowLeftRight,
    refresh: RefreshCw,
    filter: SlidersHorizontal,
    check_circle: CheckCircle2,
    alert: AlertCircle,
    phone: Phone,
    mail: Mail,
    clock_in: LogIn,
    clock_out: LogOut,
    send: Send,
    cancel: Ban,
    note: FileText,
};

export function AppIcon({
    name,
    size = 20,
    color = '#1C1C1E',
    strokeWidth = 2,
}: {
    name: AppIconName | string;
    size?: number;
    color?: string;
    strokeWidth?: number;
}) {
    const Component = ICON_MAP[name as AppIconName] || Armchair;
    return <Component size={size} color={color} strokeWidth={strokeWidth} />;
}

export function BrandAppLogo({
    size = 40,
    borderRadius = 12,
    style,
}: {
    size?: number;
    borderRadius?: number;
    style?: StyleProp<ImageStyle>;
}) {
    return (
        <Image
            source={APP_ICON_ASSET}
            style={[{ width: size, height: size, borderRadius }, style]}
            resizeMode="cover"
        />
    );
}
