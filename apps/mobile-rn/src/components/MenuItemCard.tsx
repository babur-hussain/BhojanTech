import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import FastImage from 'react-native-fast-image';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../constants/theme';
import { getMediaUrl } from '../constants/api';
import { formatMoney } from '../utils/formatters';
import { MenuItem } from '../types';

interface MenuItemCardProps {
    item: MenuItem;
    onPress: (item: MenuItem) => void;
    cartCount?: number;
}

function MenuItemCard({ item, onPress, cartCount = 0 }: MenuItemCardProps) {
    const prices = item.variants?.length ? item.variants.map((v) => v.priceINR) : [0];
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const priceLabel = prices.length <= 1
        ? formatMoney(minPrice)
        : `${formatMoney(minPrice)} – ${formatMoney(maxPrice)}`;
    const resolvedImage = getMediaUrl(item.thumbnailUrl || item.imageUrl);
    const variantsCount = item.variants?.length || 0;

    return (
        <TouchableOpacity
            style={[styles.card, !item.isAvailable && styles.unavailable]}
            onPress={() => onPress(item)}
            activeOpacity={0.75}
        >
            {resolvedImage ? (
                <FastImage
                    source={{ uri: resolvedImage, priority: FastImage.priority.normal, cache: FastImage.cacheControl.immutable }}
                    style={styles.image}
                    resizeMode={FastImage.resizeMode.cover}
                />
            ) : (
                <View style={styles.imagePlaceholder}>
                    <Text style={styles.placeholderEmoji}>🍛</Text>
                </View>
            )}

            <View style={[styles.vegIndicator, { borderColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed }]}>
                <View style={[styles.vegDot, { backgroundColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed }]} />
            </View>

            {cartCount > 0 && (
                <View style={styles.qtyBadge}>
                    <Text style={styles.qtyBadgeText}>{cartCount}</Text>
                </View>
            )}

            <View style={styles.content}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                {item.hindiName ? (
                    <Text style={styles.hindiName} numberOfLines={1}>{item.hindiName}</Text>
                ) : null}
                <View style={styles.bottomRow}>
                    <Text style={styles.price}>{priceLabel}</Text>
                    {variantsCount > 1 && (
                        <Text style={styles.variantHint}>{variantsCount} sizes</Text>
                    )}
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
        backgroundColor: Colors.white,
        borderRadius: Radius.xl,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    unavailable: { opacity: 0.5 },
    image: { width: '100%', height: 116, backgroundColor: Colors.gray100 },
    imagePlaceholder: {
        width: '100%',
        height: 116,
        backgroundColor: Colors.saffronTint,
        justifyContent: 'center',
        alignItems: 'center',
    },
    placeholderEmoji: { fontSize: 32 },
    vegIndicator: {
        position: 'absolute',
        top: Spacing.sm,
        left: Spacing.sm,
        width: 18,
        height: 18,
        borderRadius: 4,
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
        backgroundColor: Colors.saffron,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 6,
        ...Shadows.sm,
    },
    qtyBadgeText: { color: Colors.white, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
    content: { padding: Spacing.md },
    name: { fontSize: FontSize.base, fontWeight: '700', color: Colors.textPrimary, letterSpacing: -0.2 },
    hindiName: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    bottomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Spacing.xs },
    price: { fontSize: FontSize.base, fontWeight: '800', color: Colors.maroon, fontVariant: ['tabular-nums'] },
    variantHint: { fontSize: 10, color: Colors.textMuted, fontWeight: '600' },
    soldOutBadge: {
        position: 'absolute',
        top: Spacing.sm,
        right: Spacing.sm,
        backgroundColor: Colors.error,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.sm,
        paddingVertical: 3,
    },
    soldOutText: { color: Colors.white, fontSize: 10, fontWeight: '700' },
});
