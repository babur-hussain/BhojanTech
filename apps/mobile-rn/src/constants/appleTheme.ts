import { Platform } from 'react-native';

/**
 * Modern Apple iOS design system tokens for the mobile app.
 * Matches iOS grouped canvas, pure white elevated cards, pastel squircle icon tiles,
 * vibrant Apple Blue active cards, and soft circular icon buttons with halo dots.
 */
export const AppleColors = {
    canvas: '#F5F5F7',
    surface: '#FFFFFF',
    surfaceSecondary: '#F2F2F7',
    surfaceTertiary: '#E5E5EA',
    hairline: 'rgba(60, 60, 67, 0.08)',
    borderSoft: 'rgba(15, 23, 42, 0.06)',

    label: '#1C1C1E',
    labelSecondary: '#636366',
    labelTertiary: '#8E8E93',

    blue: '#007AFF',
    blueVibrant: '#1677FF',
    blueDeep: '#0B5FFF',
    blueGlass: 'rgba(255, 255, 255, 0.22)',
    blueGlassBorder: 'rgba(255, 255, 255, 0.28)',
    blueSubText: 'rgba(255, 255, 255, 0.84)',

    green: '#34C759',
    greenDark: '#16A34A',
    greenSoft: '#E6F9F0',
    greenRing: 'rgba(52, 199, 89, 0.28)',

    amber: '#FF9500',
    amberSoft: '#FFF4E5',
    red: '#FF3B30',
    redSoft: '#FFF0F3',
    dashedBorder: '#C7C7CC',

    // Pastel squircle icon tiles
    violetBg: '#F2EEFF',
    violetInk: '#5856D6',
    peachBg: '#FFF1EB',
    peachInk: '#EA580C',
    mintBg: '#E6F9F0',
    mintInk: '#16A34A',
    skyBg: '#EAF3FF',
    skyInk: '#007AFF',
    roseBg: '#FFF0F3',
    roseInk: '#E11D48',
    slateBg: '#F2F2F7',
    slateInk: '#3A3A3C',
} as const;

export const AppleDarkColors = {
    canvas: '#000000',
    surface: '#1C1C1E',
    surfaceSecondary: '#2C2C2E',
    hairline: 'rgba(255, 255, 255, 0.10)',
    borderSoft: 'rgba(255, 255, 255, 0.08)',
    label: '#FFFFFF',
    labelSecondary: '#AEAEB2',
    labelTertiary: '#8E8E93',
    violetBg: 'rgba(88, 86, 214, 0.20)',
    peachBg: 'rgba(234, 88, 12, 0.20)',
    mintBg: 'rgba(22, 163, 74, 0.20)',
    skyBg: 'rgba(0, 122, 255, 0.20)',
    roseBg: 'rgba(225, 29, 72, 0.20)',
    slateBg: 'rgba(255, 255, 255, 0.10)',
} as const;

export const AppleRadius = {
    squircleSm: 12,
    squircle: 15,
    card: 22,
    cardLg: 26,
    pill: 999,
} as const;

export const AppleShadows = {
    circleBtn: Platform.select({
        ios: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 3 },
            shadowOpacity: 0.07,
            shadowRadius: 8,
        },
        android: {
            elevation: 2,
        },
    }) as object,
    card: Platform.select({
        ios: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.045,
            shadowRadius: 16,
        },
        android: {
            elevation: 2,
        },
    }) as object,
    heroBlue: Platform.select({
        ios: {
            shadowColor: '#1677FF',
            shadowOffset: { width: 0, height: 10 },
            shadowOpacity: 0.24,
            shadowRadius: 20,
        },
        android: {
            elevation: 6,
        },
    }) as object,
    sheet: Platform.select({
        ios: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: -8 },
            shadowOpacity: 0.14,
            shadowRadius: 24,
        },
        android: {
            elevation: 14,
        },
    }) as object,
} as const;
