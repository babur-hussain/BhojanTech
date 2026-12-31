import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../constants/theme';
import { AppIcon } from './AppIcon';

interface KPICardProps {
    title: string;
    value: string;
    subtitle?: string;
    icon: string;
    accentColor?: string;
    trend?: number; // positive = up, negative = down
}

function KPICard({ title, value, subtitle, icon, accentColor = Colors.saffron, trend }: KPICardProps) {
    const isPositive = trend !== undefined && trend >= 0;
    const isNamedIcon = /^[a-z0-9_]+$/.test(icon);
    return (
        <View style={styles.card}>
            <View style={styles.header}>
                <Text style={styles.title} numberOfLines={1}>{title}</Text>
                <View style={[styles.iconBadge, { backgroundColor: accentColor + '16' }]}>
                    {isNamedIcon ? (
                        <AppIcon name={icon} size={16} color={accentColor} strokeWidth={2} />
                    ) : (
                        <Text style={styles.icon}>{icon}</Text>
                    )}
                </View>
            </View>
            <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>
                {value}
            </Text>
            {subtitle ? (
                <View style={styles.subRow}>
                    {trend !== undefined && (
                        <View style={[styles.trendPill, { backgroundColor: isPositive ? Colors.success + '16' : Colors.error + '16' }]}>
                            <Text style={[styles.trendText, { color: isPositive ? Colors.success : Colors.error }]}>
                                {isPositive ? '↑' : '↓'} {Math.abs(trend)}%
                            </Text>
                        </View>
                    )}
                    <Text style={styles.subtitle} numberOfLines={1}>
                        {trend !== undefined ? 'vs yesterday' : subtitle}
                    </Text>
                </View>
            ) : null}
        </View>
    );
}

export default React.memo(KPICard);

const styles = StyleSheet.create({
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        padding: Spacing.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.sm,
    },
    title: {
        fontSize: FontSize.xs,
        fontWeight: '600',
        color: Colors.textSecondary,
        flex: 1,
        marginRight: Spacing.xs,
    },
    iconBadge: {
        width: 30,
        height: 30,
        borderRadius: Radius.md,
        justifyContent: 'center',
        alignItems: 'center',
    },
    icon: { fontSize: 15 },
    value: {
        fontSize: FontSize.xl,
        fontWeight: '800',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
        letterSpacing: -0.5,
    },
    subRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: Spacing.xs,
        gap: 6,
    },
    trendPill: {
        borderRadius: Radius.full,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    trendText: {
        fontSize: 10,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    subtitle: {
        fontSize: FontSize.xs,
        fontWeight: '500',
        color: Colors.textMuted,
        flex: 1,
    },
});
