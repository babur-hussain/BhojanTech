import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import FastImage from 'react-native-fast-image';
import { Colors, Spacing, FontSize, Radius } from '../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { getMediaUrl } from '../constants/api';
import { formatMoney } from '../utils/formatters';
import { MenuItem } from '../types';
import { AppIcon } from './AppIcon';

interface MenuItemCardProps {
    item: MenuItem;
    onPress: (item: MenuItem) => void;
    onQuickAdd?: (item: MenuItem) => void;
    cartCount?: number;
}

function MenuItemCard({ item, onPress, onQuickAdd, cartCount = 0 }: MenuItemCardProps) {
    const prices = item.variants?.length ? item.variants.map((v) => v.priceINR) : [0];
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const priceLabel =
        prices.length <= 1
            ? formatMoney(minPrice)
            : `${formatMoney(minPrice)} – ${formatMoney(maxPrice)}`;
    const resolvedImage = getMediaUrl(item.thumbnailUrl || item.imageUrl);
    const variantsCount = item.variants?.length || 0;

    return (
        <TouchableOpacity
            style={[styles.card, !item.isAvailable && styles.unavailable]}
            onPress={() => onPress(item)}
            activeOpacity={0.78}
        >
            {resolvedImage ? (
                <FastImage
                    source={{
                        uri: resolvedImage,
                        priority: FastImage.priority.normal,
                        cache: FastImage.cacheControl.immutable,
                    }}
                    style={styles.image}
                    resizeMode={FastImage.resizeMode.cover}
                />
            ) : (
                <View style={styles.imagePlaceholder}>
                    <View style={styles.placeholderTile}>
                        <AppIcon name="menu" size={24} color={AppleColors.blueVibrant} strokeWidth={1.9} />
                    </View>
                </View>
            )}

            <View
                style={[
                    styles.vegIndicator,
                    { borderColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed },
                ]}
            >
                <View
                    style={[
                        styles.vegDot,
                        { backgroundColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed },
                    ]}
                />
            </View>

            {cartCount > 0 && (
                <View style={styles.qtyBadge}>
                    <Text style={styles.qtyBadgeText}>{cartCount}</Text>
                </View>
            )}

            <View style={styles.content}>
                <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                </Text>
                {item.hindiName ? (
                    <Text style={styles.hindiName} numberOfLines={1}>
                        {item.hindiName}
                    </Text>
                ) : null}
                <View style={styles.bottomRow}>
                    <View style={styles.priceBlock}>
                        <Text style={styles.price}>{priceLabel}</Text>
                        {variantsCount > 1 && (
                            <Text style={styles.variantHint}>{variantsCount} sizes</Text>
                        )}
                    </View>
                    {item.isAvailable && onQuickAdd ? (
                        <TouchableOpacity
                            style={styles.quickAddBtn}
                            onPress={(e) => {
                                e.stopPropagation?.();
                                onQuickAdd(item);
                            }}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            activeOpacity={0.75}
                        >
                            <AppIcon name="plus" size={14} color="#FFFFFF" strokeWidth={2.5} />
                        </TouchableOpacity>
                    ) : null}
                </View>
            </View>

            {!item.isAvailable && (
                <View style={styles.soldOutBadge}>
                    <Text style={styles.soldOutText}>Sold Out</Text>
                </View>
            )}
        </TouchableOpacity>
    );
}

export default React.memo(MenuItemCard);

const styles = StyleSheet.create({
    card: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    unavailable: { opacity: 0.5 },
    image: { width: '100%', height: 112, backgroundColor: AppleColors.surfaceSecondary },
    imagePlaceholder: {
        width: '100%',
        height: 112,
        backgroundColor: AppleColors.skyBg,
        justifyContent: 'center',
        alignItems: 'center',
    },
    placeholderTile: {
        width: 48,
        height: 48,
        borderRadius: 15,
        backgroundColor: AppleColors.surface,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.circleBtn,
    },
    vegIndicator: {
        position: 'absolute',
        top: Spacing.sm,
        left: Spacing.sm,
        width: 18,
        height: 18,
        borderRadius: 5,
        borderWidth: 1.5,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.95)',
    },
    vegDot: { width: 8, height: 8, borderRadius: 4 },
    qtyBadge: {
        position: 'absolute',
        top: Spacing.sm,
        right: Spacing.sm,
        minWidth: 24,
        height: 24,
        borderRadius: 12,
        backgroundColor: AppleColors.blueVibrant,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 6,
    },
    qtyBadgeText: {
        color: '#FFFFFF',
        fontSize: 12,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    content: { padding: 12 },
    name: {
        fontSize: 14,
        fontWeight: '700',
        color: AppleColors.label,
        letterSpacing: -0.2,
    },
    hindiName: { fontSize: 11, color: AppleColors.labelTertiary, marginTop: 2 },
    bottomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 8,
        gap: 6,
    },
    priceBlock: { flex: 1 },
    price: {
        fontSize: 14,
        fontWeight: '800',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    variantHint: { fontSize: 10, color: AppleColors.labelTertiary, fontWeight: '600', marginTop: 1 },
    quickAddBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        backgroundColor: AppleColors.blueVibrant,
        justifyContent: 'center',
        alignItems: 'center',
    },
    soldOutBadge: {
        position: 'absolute',
        top: Spacing.sm,
        right: Spacing.sm,
        backgroundColor: AppleColors.red,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 3,
    },
    soldOutText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
});
