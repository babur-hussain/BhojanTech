import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { AppleColors, AppleShadows } from '../constants/appleTheme';
import { AppIcon } from './AppIcon';

export function BackCircleButton({
    onPress,
    dark = false,
    accessibilityLabel = 'Go back',
}: {
    onPress: () => void;
    dark?: boolean;
    accessibilityLabel?: string;
}) {
    return (
        <TouchableOpacity
            style={[styles.btn, dark && styles.btnDark]}
            onPress={() => {
                ReactNativeHapticFeedback.trigger('selection');
                onPress();
            }}
            activeOpacity={0.72}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel={accessibilityLabel}
        >
            <AppIcon
                name="chevron_left"
                size={20}
                color={dark ? '#FFFFFF' : AppleColors.label}
                strokeWidth={2.2}
            />
        </TouchableOpacity>
    );
}

const styles = StyleSheet.create({
    btn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.circleBtn,
    },
    btnDark: {
        backgroundColor: '#2C2C2E',
        borderColor: 'rgba(255,255,255,0.14)',
    },
});
