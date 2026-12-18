import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '../../constants/theme';
import { LoyaltyStrings } from '../strings';
import { StampPreviewItem } from '../types';

export interface StampsLineProps {
    stamps?: StampPreviewItem[] | null;
}

export const StampsLine = memo(function StampsLine({ stamps }: StampsLineProps) {
    if (!stamps || stamps.length === 0) return null;

    return (
        <View style={styles.card}>
            <Text style={styles.title}>{LoyaltyStrings.panels.stampsTitle}</Text>
            {stamps.map((s) => {
                const req = Math.max(1, s.stampsRequired);
                const filled = Math.min(req, s.currentStamps);
                const nextFilled = Math.min(req, s.currentStamps + s.stampsToAdd);
                return (
                    <View key={s.programId} style={styles.row}>
                        <View style={styles.rowTop}>
                            <Text style={styles.name}>
                                {s.artwork?.emoji ? `${s.artwork.emoji} ` : ''}
                                {s.name}
                            </Text>
                            <Text style={styles.count}>
                                {filled}
                                {s.stampsToAdd > 0 ? ` (+${s.stampsToAdd})` : ''} / {req}
                            </Text>
                        </View>
                        <View style={styles.dotsRow}>
                            {Array.from({ length: Math.min(req, 12) }).map((_, i) => {
                                const isExisting = i < filled;
                                const isPending = !isExisting && i < nextFilled;
                                return (
                                    <View
                                        key={i}
                                        style={[
                                            styles.dot,
                                            isExisting && styles.dotFilled,
                                            isPending && styles.dotPending,
                                        ]}
                                    />
                                );
                            })}
                        </View>
                        {s.willComplete && (
                            <Text style={styles.completeText}>
                                Completing on this bill — unlocks {s.rewardName}
                            </Text>
                        )}
                    </View>
                );
            })}
        </View>
    );
});

const styles = StyleSheet.create({
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        padding: Spacing.md,
        marginTop: Spacing.sm,
    },
    title: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary, marginBottom: Spacing.xs },
    row: { marginTop: Spacing.xs },
    rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    name: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, color: Colors.textPrimary },
    count: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.saffronDark },
    dotsRow: { flexDirection: 'row', gap: 4, marginTop: 4, flexWrap: 'wrap' },
    dot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: Colors.gray200,
    },
    dotFilled: { backgroundColor: Colors.saffron },
    dotPending: { backgroundColor: Colors.vegGreen },
    completeText: { fontSize: FontSize.xs, color: Colors.vegGreen, fontWeight: FontWeight.semibold, marginTop: 3 },
});
