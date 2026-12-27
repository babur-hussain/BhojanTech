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
}

/**
 * QR Scanner Component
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
}: QRScannerProps) {
    const [hasPermission, setHasPermission] = useState(false);
    const [scanned, setScanned] = useState(false);
    const device = useCameraDevice('back');
    const cooldownRef = useRef(false);

    useEffect(() => {
        (async () => {
            const status = await Camera.requestCameraPermission();
            setHasPermission(status === 'granted');
            if (status !== 'granted') {
                Alert.alert('Permission required', 'Camera permission is needed to scan QR codes.');
            }
        })();
    }, []);

    const codeScanner = useCodeScanner({
        codeTypes: qrOnly ? ['qr'] : ['qr', 'ean-13', 'code-128', 'code-39', 'upc-a'],
        onCodeScanned: (codes) => {
            if (cooldownRef.current || scanned) return;
            const code = codes[0]?.value?.trim();
            if (code) {
                cooldownRef.current = true;
                setScanned(true);
                onScan(code);
                setTimeout(() => {
                    cooldownRef.current = false;
                }, 1500);
            }
        },
    });

    if (!hasPermission) {
        return (
            <View style={styles.container}>
                <Text style={styles.permText}>Camera permission is required to scan QR codes.</Text>
                <TouchableOpacity style={styles.settingsBtn} onPress={() => Linking.openSettings()}>
                    <Text style={styles.settingsBtnText}>Open App Settings</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                    <Text style={styles.closeBtnText}>✕ Close</Text>
                </TouchableOpacity>
            </View>
        );
    }

    if (device == null) {
        return (
            <View style={styles.container}>
                <Text style={styles.permText}>No Camera Device Found</Text>
                <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                    <Text style={styles.closeBtnText}>✕ Close</Text>
                </TouchableOpacity>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <Camera
                style={StyleSheet.absoluteFill}
                device={device}
                isActive={!scanned}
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

            {/* Optional Dev: simulate scan */}
            {__DEV__ && allowSimulate && (
                <TouchableOpacity style={styles.simBtn} onPress={() => onScan('restaurantapp://table?id=T5')}>
                    <Text style={styles.simBtnText}>Simulate Scan (Dev)</Text>
                </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                <Text style={styles.closeBtnText}>✕ Close</Text>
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
    simBtn: { position: 'absolute', bottom: 100, backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingHorizontal: Spacing.xxl, paddingVertical: Spacing.md },
    simBtnText: { color: Colors.white, fontWeight: '700', fontSize: FontSize.base },
    permText: { color: Colors.white, fontSize: FontSize.base, textAlign: 'center', paddingHorizontal: Spacing.xxl, marginBottom: Spacing.lg },
    settingsBtn: { backgroundColor: Colors.saffron, borderRadius: Radius.lg, paddingHorizontal: Spacing.xl, paddingVertical: Spacing.md },
    settingsBtnText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '700' },
    closeBtn: { position: 'absolute', top: 60, right: 20, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: Radius.full, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm },
    closeBtnText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '600' },
});
