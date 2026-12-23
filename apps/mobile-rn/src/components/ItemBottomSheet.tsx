import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Modal } from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../constants/theme';
import { formatMoney } from '../utils/formatters';
import { MenuItem, ItemVariant } from '../types';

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
                        <View style={[styles.vegDotBox, { borderColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed }]}>
                            <View style={[styles.vegDot, { backgroundColor: item.isVeg ? Colors.vegGreen : Colors.nonVegRed }]} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.title}>{item.name}</Text>
                            {item.hindiName ? <Text style={styles.hindi}>{item.hindiName}</Text> : null}
                        </View>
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
                                    <Text style={[styles.variantText, active && styles.variantTextActive]}>
                                        {v.name} · {formatMoney(v.priceINR)}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>

                    <View style={styles.qtySection}>
                        <Text style={styles.sectionLabel}>Quantity</Text>
                        <View style={styles.qtyRow}>
                            <TouchableOpacity style={styles.qtyBtn} onPress={() => setQuantity(Math.max(1, quantity - 1))}>
                                <Text style={styles.qtyBtnText}>−</Text>
                            </TouchableOpacity>
                            <Text style={styles.qtyValue}>{quantity}</Text>
                            <TouchableOpacity style={styles.qtyBtn} onPress={() => setQuantity(quantity + 1)}>
                                <Text style={styles.qtyBtnText}>+</Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    <Text style={styles.sectionLabel}>Kitchen Note</Text>
                    <TextInput
                        style={styles.notesInput}
                        value={notes}
                        onChangeText={setNotes}
                        placeholder="Extra spicy, less oil, no onion..."
                        placeholderTextColor={Colors.textMuted}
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
                            Add {quantity} to Order · {formatMoney(selectedVariant.priceINR * quantity)}
                        </Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overlay: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xxl,
        paddingBottom: Spacing.xxxl,
        ...Shadows.float,
    },
    handle: {
        width: 38,
        height: 4,
        backgroundColor: Colors.gray300,
        borderRadius: 2,
        alignSelf: 'center',
        marginBottom: Spacing.lg,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
    vegDotBox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center' },
    vegDot: { width: 9, height: 9, borderRadius: 4.5 },
    title: { fontSize: FontSize.lg, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.3 },
    hindi: { fontSize: FontSize.sm, color: Colors.textMuted, marginTop: 2 },
    sectionLabel: { fontSize: FontSize.xs, fontWeight: '700', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: Spacing.lg, marginBottom: Spacing.sm },
    variantRow: { flexDirection: 'row', flexWrap: 'wrap' },
    variantChip: {
        borderWidth: 1,
        borderColor: Colors.gray200,
        backgroundColor: Colors.surfaceSubtle,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.sm,
        marginRight: Spacing.sm,
        marginBottom: Spacing.sm,
    },
    variantChipActive: { borderColor: Colors.saffron, backgroundColor: Colors.saffronTint },
    variantText: { fontSize: FontSize.sm, color: Colors.textSecondary, fontWeight: '600' },
    variantTextActive: { color: Colors.saffronDark, fontWeight: '700' },
    qtySection: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Spacing.sm },
    qtyRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.gray100, borderRadius: Radius.full, padding: 4 },
    qtyBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: Colors.white, justifyContent: 'center', alignItems: 'center', ...Shadows.sm },
    qtyBtnText: { fontSize: FontSize.lg, fontWeight: '700', color: Colors.textPrimary },
    qtyValue: { fontSize: FontSize.md, fontWeight: '800', marginHorizontal: Spacing.lg, color: Colors.textPrimary, fontVariant: ['tabular-nums'] },
    notesInput: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        padding: Spacing.md,
        fontSize: FontSize.base,
        color: Colors.textPrimary,
        minHeight: 56,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    addBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingVertical: Spacing.lg,
        alignItems: 'center',
        marginTop: Spacing.xl,
        ...Shadows.sm,
    },
    addBtnText: { color: Colors.white, fontSize: FontSize.md, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
