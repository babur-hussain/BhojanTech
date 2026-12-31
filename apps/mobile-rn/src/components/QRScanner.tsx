import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, Linking } from 'react-native';
import { Colors, Spacing, FontSize, Radius } from '../constants/theme';
import { Camera, useCameraDevice, useCodeScanner } from 'react-native-vision-camera';

interface QRScannerProps {
    onScan: (data: string) => void;
    onClose: () => void;
    title?: string;
    subtitle?: string;
    qrOnly?: boolean;
    allowSimulate?: boolean;
    continuous?: boolean;
    feedback?: { text: string; ok: boolean } | null;
}

const BARCODE_TYPES = [
    'qr',
    'ean-13',
    'ean-8',
    'upc-a',
    'upc-e',
    'code-128',
    'code-39',
    'code-93',
    'itf',
    'codabar',
    'data-matrix',
    'pdf-417',
] as const;

/**
 * QR & Barcode Scanner Component
 *
 * Uses react-native-vision-camera for camera access.
 */
export default function QRScanner({
    onScan,
    onClose,
    title,
    subtitle,
    qrOnly = false,
    allowSimulate = true,
    continuous = false,
    feedback = null,
}: QRScannerProps) {
    const [hasPermission, setHasPermission] = useState(false);
    const [scanned, setScanned] = useState(false);
    const device = useCameraDevice('back');
    const cooldownRef = useRef(false);
    const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        (async () => {
            const status = await Camera.requestCameraPermission();
            setHasPermission(status === 'granted');
            if (status !== 'granted') {
                Alert.alert('Permission required', 'Camera permission is needed to scan barcodes and QR codes.');
            }
        })();
        return () => {
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
        };
    }, []);

    const codeScanner = useCodeScanner({
        codeTypes: qrOnly ? ['qr'] : ([...BARCODE_TYPES] as any),
        onCodeScanned: (codes) => {
            if (cooldownRef.current || (!continuous && scanned)) return;
            const code = codes[0]?.value?.trim();
            if (code) {
                cooldownRef.current = true;
                if (!continuous) setScanned(true);
                onScan(code);
                resetTimerRef.current = setTimeout(() => {
                    cooldownRef.current = false;
                }, continuous ? 1400 : 1500);
            }
        },
    });

    if (!hasPermission) {
        return (
            <View style={styles.container}>
                <Text style={styles.permText}>
                    Camera permission is required to scan barcodes and QR codes.
                </Text>
                <TouchableOpacity style={styles.settingsBtn} onPress={() => Linking.openSettings()}>
                    <Text style={styles.settingsBtnText}>Open App Settings</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                    <Text style={styles.closeBtnText}>{continuous ? 'Done' : '✕ Close'}</Text>
                </TouchableOpacity>
            </View>
        );
    }

    if (device == null) {
        return (
            <View style={styles.container}>
                <Text style={styles.permText}>No Camera Device Found</Text>
                <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                    <Text style={styles.closeBtnText}>{continuous ? 'Done' : '✕ Close'}</Text>
                </TouchableOpacity>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <Camera
                style={StyleSheet.absoluteFill}
                device={device}
                isActive={continuous || !scanned}
                codeScanner={codeScanner}
            />

            {/* Top Label Banner */}
            {(title || subtitle) && (
                <View style={styles.banner}>
                    {title ? <Text style={styles.bannerTitle}>{title}</Text> : null}
                    {subtitle ? <Text style={styles.bannerSub}>{subtitle}</Text> : null}
                </View>
            )}

            {/* Scan frame overlay */}
            <View style={styles.frame}>
                <View style={styles.corner} />
            </View>

            {/* Live Feedback Pill for Continuous POS Barcode Scanning */}
            {feedback ? (
                <View
                    style={[
                        styles.feedbackPill,
                        feedback.ok ? styles.feedbackOk : styles.feedbackErr,
                    ]}
                >
                    <Text style={styles.feedbackText} numberOfLines={2}>
                        {feedback.text}
                    </Text>
                </View>
            ) : null}

            {/* Optional Dev: simulate scan */}
            {__DEV__ && allowSimulate && (
                <TouchableOpacity style={styles.simBtn} onPress={() => onScan('restaurantapp://table?id=T5')}>
                    <Text style={styles.simBtnText}>Simulate Scan (Dev)</Text>
                </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                <Text style={styles.closeBtnText}>{continuous ? 'Done' : '✕ Close'}</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' },
    banner: {
        position: 'absolute',
        top: 64,
        left: 20,
        right: 96,
        backgroundColor: 'rgba(17, 24, 39, 0.72)',
        paddingHorizontal: Spacing.md,
        paddingVertical: Spacing.sm,
        borderRadius: Radius.lg,
    },
    bannerTitle: { color: Colors.white, fontSize: FontSize.md, fontWeight: '800' },
    bannerSub: { color: Colors.gray200, fontSize: FontSize.xs, marginTop: 2, lineHeight: 16 },
    frame: { position: 'absolute', width: 250, height: 250, borderWidth: 2, borderColor: Colors.saffron + '60', borderRadius: Radius.lg },
    corner: {},
    feedbackPill: {
        position: 'absolute',
        bottom: 112,
        left: 24,
        right: 24,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.lg,
        paddingVertical: 11,
        alignItems: 'center',
    },
    feedbackOk: {
        backgroundColor: 'rgba(22, 163, 74, 0.92)',
    },
    feedbackErr: {
        backgroundColor: 'rgba(220, 38, 38, 0.92)',
    },
    feedbackText: {
        color: Colors.white,
        fontSize: FontSize.sm,
        fontWeight: '800',
        textAlign: 'center',
    },
    simBtn: { position: 'absolute', bottom: 52, backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingHorizontal: Spacing.xxl, paddingVertical: Spacing.md },
    simBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.base },
    permText: { color: Colors.white, fontSize: FontSize.base, textAlign: 'center', paddingHorizontal: Spacing.xxl, marginBottom: Spacing.lg },
    settingsBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingHorizontal: Spacing.xl, paddingVertical: Spacing.md },
    settingsBtnText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '700' },
    closeBtn: { position: 'absolute', top: 60, right: 20, backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm },
    closeBtnText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '700' },
});
