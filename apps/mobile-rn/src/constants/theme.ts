import { Appearance, Platform } from 'react-native';

// ─── Colors (Aligned with apps/web Apple-style BhojanTech Theme) ────────────
export const Colors = {
    // Brand
    saffron: '#F97316',
    saffronLight: '#FB923C',
    saffronDark: '#EA580C',
    saffronTint: '#FFF7F5',
    saffronSoft: '#FFF7ED',
    maroon: '#7C1D1D',
    maroonLight: '#991B1B',
    maroonDark: '#641515',
    turmeric: '#F59E0B',
    cream: '#F5F5F7',        // Apple light system canvas
    surfaceSubtle: '#FBFBFD',

    // Text hierarchy
    textPrimary: '#1D1D1F',
    textSecondary: '#6E6E73',
    textMuted: '#86868B',
    borderLight: 'rgba(0, 0, 0, 0.06)',
    borderMedium: 'rgba(0, 0, 0, 0.10)',
    overlay: 'rgba(0, 0, 0, 0.35)',

    // Veg / Non-Veg
    vegGreen: '#16A34A',
    nonVegRed: '#DC2626',

    // Neutrals
    white: '#FFFFFF',
    black: '#000000',
    gray50: '#F9FAFB',
    gray100: '#F2F2F7',
    gray200: '#E5E5EA',
    gray300: '#D1D1D6',
    gray400: '#8E8E93',
    gray500: '#6E6E73',
    gray600: '#48484A',
    gray700: '#3A3A3C',
    gray800: '#2C2C2E',
    gray900: '#1D1D1F',

    // Semantic (iOS system palette)
    success: '#16A34A',
    error: '#DC2626',
    warning: '#F59E0B',
    info: '#007AFF',

    // Table Status
    tableAvailable: '#16A34A',
    tableOccupied: '#DC2626',
    tableReserved: '#F59E0B',

    // Payment modes
    cash: '#16A34A',
    card: '#007AFF',
    upi: '#7C3AED',

    // KDS Dark
    kdsBg: '#0B0B0D',
    kdsCard: '#17171B',
    kdsText: '#F5F5F7',
    kdsPending: '#EF4444',
    kdsPreparing: '#F59E0B',
    kdsReady: '#22C55E',
} as const;

// ─── Spacing ────────────────────────────────────────────────────────────────
export const Spacing = {
    xxs: 2,
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
    xxxl: 32,
} as const;

// ─── Typography ─────────────────────────────────────────────────────────────
export const FontSize = {
    xs: 11,
    sm: 13,
    base: 15,
    md: 17,
    lg: 20,
    xl: 24,
    xxl: 30,
    hero: 34,
    xxxl: 36,
} as const;

export const FontWeight = {
    regular: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
    black: '800' as const,
};

// ─── Border Radius ──────────────────────────────────────────────────────────
export const Radius = {
    sm: 6,
    md: 10,
    lg: 14,
    xl: 18,
    xxl: 24,
    full: 9999,
} as const;

// ─── Apple-style Shadows ────────────────────────────────────────────────────
export const Shadows = {
    sm: Platform.select({
        ios: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.04,
            shadowRadius: 3,
        },
        android: { elevation: 1 },
        default: {},
    }),
    card: Platform.select({
        ios: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.06,
            shadowRadius: 16,
        },
        android: { elevation: 2 },
        default: {},
    }),
    float: Platform.select({
        ios: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 12 },
            shadowOpacity: 0.14,
            shadowRadius: 28,
        },
        android: { elevation: 6 },
        default: {},
    }),
} as const;

// ─── Light / Dark Theme ─────────────────────────────────────────────────────
export interface ThemeColors {
    background: string;
    surface: string;
    text: string;
    textSecondary: string;
    border: string;
}

export const LightTheme: ThemeColors = {
    background: Colors.cream,
    surface: Colors.white,
    text: Colors.textPrimary,
    textSecondary: Colors.textSecondary,
    border: Colors.borderLight,
};

export const DarkTheme: ThemeColors = {
    background: Colors.kdsBg,
    surface: Colors.kdsCard,
    text: Colors.kdsText,
    textSecondary: Colors.gray400,
    border: 'rgba(255,255,255,0.08)',
};

export function getActiveTheme(): ThemeColors {
    const scheme = Appearance.getColorScheme();
    return scheme === 'dark' ? DarkTheme : LightTheme;
}
