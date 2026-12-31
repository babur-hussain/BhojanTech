import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Modal } from 'react-native';
import { Colors, Spacing, FontSize, Radius } from '../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { formatMoney } from '../utils/formatters';
import { MenuItem, ItemVariant } from '../types';
import { AppIcon } from './AppIcon';

interface ItemBottomSheetProps {
    item: MenuItem;
    visible: boolean;
    onClose: () => void;
    onAdd: (variant: ItemVariant, quantity: number, notes: string) => void;
}

export default function ItemBottomSheet({ item, visible, onClose, onAdd }: ItemBottomSheetProps) {
    const defaultVariant = item.variants[0] || { name: 'Regular', priceINR: 0 };
    const [selectedVariant, setSelectedVariant] = useState<ItemVariant>(defaultVariant);
    const [quantity, setQuantity] = useState(1);
    const [notes, setNotes] = useState('');

    useEffect(() => {
        setSelectedVariant(item.variants[0] || { name: 'Regular', priceINR: 0 });
        setQuantity(1);
        setNotes('');
    }, [item]);

    return (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
            <View style={styles.overlay}>
                <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} />
                <View style={styles.sheet}>
                    <View style={styles.handle} />
                    <View style={styles.titleRow}>
                        <View
                            style={[
                                styles.vegDotBox,
                                { borderColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed },
                            ]}
                        >
                            <View
                                style={[
                                    styles.vegDot,
                                    {
                                        backgroundColor: item.isVeg
                                            ? Colors.vegGreen
                                            : Colors.nonVegRed,
                                    },
                                ]}
                            />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.title}>{item.name}</Text>
                            {item.hindiName ? <Text style={styles.hindi}>{item.hindiName}</Text> : null}
                        </View>
                        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                            <AppIcon name="close" size={16} color={AppleColors.labelSecondary} strokeWidth={2.2} />
                        </TouchableOpacity>
                    </View>

                    <Text style={styles.sectionLabel}>Portion / Variant</Text>
                    <View style={styles.variantRow}>
                        {item.variants.map((v) => {
                            const active = selectedVariant.name === v.name;
                            return (
                                <TouchableOpacity
                                    key={v.name}
                                    style={[styles.variantChip, active && styles.variantChipActive]}
                                    onPress={() => setSelectedVariant(v)}
                                >
                                    <Text
                                        style={[
                                            styles.variantText,
                                            active && styles.variantTextActive,
                                        ]}
                                    >
                                        {v.name} · {formatMoney(v.priceINR)}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>

                    <View style={styles.qtySection}>
                        <Text style={styles.sectionLabel}>Quantity</Text>
                        <View style={styles.qtyRow}>
                            <TouchableOpacity
                                style={styles.qtyBtn}
                                onPress={() => setQuantity(Math.max(1, quantity - 1))}
                            >
                                <AppIcon name="minus" size={15} color={AppleColors.label} strokeWidth={2.4} />
                            </TouchableOpacity>
                            <Text style={styles.qtyValue}>{quantity}</Text>
                            <TouchableOpacity
                                style={styles.qtyBtn}
                                onPress={() => setQuantity(quantity + 1)}
                            >
                                <AppIcon name="plus" size={15} color={AppleColors.label} strokeWidth={2.4} />
                            </TouchableOpacity>
                        </View>
                    </View>

                    <Text style={styles.sectionLabel}>Kitchen Note</Text>
                    <TextInput
                        style={styles.notesInput}
                        value={notes}
                        onChangeText={setNotes}
                        placeholder="Extra spicy, less oil, no onion..."
                        placeholderTextColor={AppleColors.labelTertiary}
                        multiline
                    />

                    <TouchableOpacity
                        style={styles.addBtn}
                        onPress={() => {
                            onAdd(selectedVariant, quantity, notes.trim());
                            onClose();
                        }}
                    >
                        <Text style={styles.addBtnText}>
                            Add {quantity} to Order ·{' '}
                            {formatMoney(selectedVariant.priceINR * quantity)}
                        </Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overlay: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.36)' },
    sheet: {
        backgroundColor: AppleColors.canvas,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        padding: Spacing.xxl,
        paddingBottom: Spacing.xxxl,
        ...AppleShadows.sheet,
    },
    handle: {
        width: 36,
        height: 4.5,
        backgroundColor: '#D1D1D6',
        borderRadius: 2.5,
        alignSelf: 'center',
        marginBottom: Spacing.lg,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
    vegDotBox: {
        width: 20,
        height: 20,
        borderRadius: 5,
        borderWidth: 1.5,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
    },
    vegDot: { width: 9, height: 9, borderRadius: 4.5 },
    title: {
        fontSize: 19,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.3,
    },
    hindi: { fontSize: FontSize.sm, color: AppleColors.labelTertiary, marginTop: 2 },
    closeBtn: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: AppleColors.surface,
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    sectionLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginTop: Spacing.lg,
        marginBottom: Spacing.sm,
    },
    variantRow: { flexDirection: 'row', flexWrap: 'wrap' },
    variantChip: {
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.sm,
        marginRight: Spacing.sm,
        marginBottom: Spacing.sm,
    },
    variantChipActive: {
        borderColor: AppleColors.blueVibrant,
        backgroundColor: AppleColors.skyBg,
    },
    variantText: { fontSize: FontSize.sm, color: AppleColors.labelSecondary, fontWeight: '600' },
    variantTextActive: { color: AppleColors.blueVibrant, fontWeight: '700' },
    qtySection: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: Spacing.sm,
    },
    qtyRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.pill,
        padding: 4,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    qtyBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: AppleColors.surfaceSecondary,
        justifyContent: 'center',
        alignItems: 'center',
    },
    qtyValue: {
        fontSize: FontSize.md,
        fontWeight: '800',
        marginHorizontal: Spacing.lg,
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    notesInput: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.squircle,
        padding: Spacing.md,
        fontSize: FontSize.base,
        color: AppleColors.label,
        minHeight: 56,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
    },
    addBtn: {
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.squircle,
        paddingVertical: 15,
        alignItems: 'center',
        marginTop: Spacing.xl,
        ...AppleShadows.heroBlue,
    },
    addBtnText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
});
