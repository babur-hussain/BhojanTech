import React, { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../constants/theme';
import { useBranchStore } from '../store/branchStore';
import { usePrintBridgeStore } from '../store/printBridgeStore';
import QRScanner from './QRScanner';

/**
 * Compact header icon indicating live Web Counter Printer connection status.
 * Uses pure geometric View styling matching SidebarLayout's hamburger control.
 */
export function PrinterStatusIconButton({
    dark = false,
    onPress,
}: {
    dark?: boolean;
    onPress?: () => void;
}) {
    const paired = usePrintBridgeStore((s) => s.paired);
    const connected = usePrintBridgeStore((s) => s.connected);
    const status = usePrintBridgeStore((s) => s.status);
    const printerName = usePrintBridgeStore((s) => s.printerName);
    const openPairModal = usePrintBridgeStore((s) => s.openPairModal);

    const dotColor = connected
        ? Colors.success
        : paired
          ? Colors.warning
          : Colors.gray400;

    const strokeColor = dark
        ? Colors.kdsText
        : connected
          ? Colors.textPrimary
          : paired
            ? Colors.saffronDark
            : Colors.gray500;

    return (
        <TouchableOpacity
            onPress={() => {
                ReactNativeHapticFeedback.trigger('selection');
                if (onPress) {
                    onPress();
                } else {
                    openPairModal();
                }
            }}
            activeOpacity={0.72}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel={
                connected
                    ? `Printer connected: ${printerName || 'Counter printer'}`
                    : paired
                      ? `Paired printer status: ${status}`
                      : 'Pair counter web printer'
            }
            style={[
                styles.iconBtn,
                dark && styles.iconBtnDark,
                connected && !dark && styles.iconBtnConnected,
            ]}
        >
            {/* Geometric Thermal Printer Glyph */}
            <View style={styles.glyphWrap}>
                {/* Paper feed top */}
                <View style={[styles.glyphTopPaper, { borderColor: strokeColor }]} />
                {/* Printer chassis */}
                <View style={[styles.glyphBody, { borderColor: strokeColor }]}>
                    <View style={[styles.glyphSlot, { backgroundColor: strokeColor }]} />
                </View>
                {/* Output receipt slip */}
                <View
                    style={[
                        styles.glyphSlip,
                        { borderColor: strokeColor, backgroundColor: dark ? Colors.kdsCard : Colors.white },
                    ]}
                />
            </View>

            {/* Live Connection Status Dot */}
            <View
                style={[
                    styles.statusDot,
                    {
                        backgroundColor: dotColor,
                        borderColor: dark ? Colors.kdsCard : Colors.white,
                    },
                ]}
            />
        </TouchableOpacity>
    );
}

/**
 * Inline toggle row placed cleanly inside invoice checkout sheets.
 */
export function PrintViaWebToggle({
    disabled = false,
    onPairPress,
}: {
    disabled?: boolean;
    onPairPress?: () => void;
}) {
    const paired = usePrintBridgeStore((s) => s.paired);
    const connected = usePrintBridgeStore((s) => s.connected);
    const pairedBranchId = usePrintBridgeStore((s) => s.branchId);
    const pairedBranchName = usePrintBridgeStore((s) => s.branchName);
    const terminalLabel = usePrintBridgeStore((s) => s.terminalLabel);
    const printerName = usePrintBridgeStore((s) => s.printerName);
    const reason = usePrintBridgeStore((s) => s.reason);
    const printViaWebEnabled = usePrintBridgeStore((s) => s.printViaWebEnabled);
    const setPrintViaWebEnabled = usePrintBridgeStore((s) => s.setPrintViaWebEnabled);
    const openPairModal = usePrintBridgeStore((s) => s.openPairModal);
    const { selectedBranchId, branches } = useBranchStore();

    const activeConcreteBranchId =
        selectedBranchId && selectedBranchId !== 'all'
            ? selectedBranchId
            : branches.length === 1
              ? branches[0]?.id
              : undefined;

    const branchMismatch = Boolean(
        paired &&
            pairedBranchId &&
            activeConcreteBranchId &&
            pairedBranchId !== activeConcreteBranchId,
    );

    const triggerPair = () => {
        ReactNativeHapticFeedback.trigger('selection');
        if (onPairPress) {
            onPairPress();
        } else {
            openPairModal();
        }
    };

    const handleToggle = (val: boolean) => {
        if (!paired) {
            triggerPair();
            return;
        }
        ReactNativeHapticFeedback.trigger('impactLight');
        setPrintViaWebEnabled(val);
    };

    const subtitle = !paired
        ? 'Not paired — tap to scan QR or enter web code'
        : branchMismatch
          ? `Paired to ${pairedBranchName || 'another branch'} (different from active branch)`
          : connected
            ? `${terminalLabel || 'Counter PC'} · ${printerName}`
            : reason || `${terminalLabel || 'Counter PC'} is offline`;

    return (
        <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
                if (!paired || branchMismatch) triggerPair();
            }}
            style={styles.toggleRow}
        >
            <View style={styles.toggleLeft}>
                <View style={styles.toggleTitleRow}>
                    <View
                        style={[
                            styles.inlineDot,
                            {
                                backgroundColor: branchMismatch
                                    ? Colors.error
                                    : connected
                                      ? Colors.success
                                      : paired
                                        ? Colors.warning
                                        : Colors.gray400,
                            },
                        ]}
                    />
                    <Text style={styles.toggleTitle}>Print Invoice via Web</Text>
                </View>
                <Text
                    style={[styles.toggleSub, branchMismatch && { color: Colors.error }]}
                    numberOfLines={1}
                >
                    {subtitle}
                </Text>
            </View>

            {paired ? (
                <Switch
                    value={printViaWebEnabled}
                    onValueChange={handleToggle}
                    disabled={disabled}
                    trackColor={{ false: Colors.gray300, true: Colors.maroon }}
                    style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                />
            ) : (
                <View style={styles.pairChip}>
                    <Text style={styles.pairChipText}>Pair</Text>
                </View>
            )}
        </TouchableOpacity>
    );
}

export function PrinterBridgeSheetContent({
    visible,
    onClose,
    scannerOpen: controlledScannerOpen,
    onScannerOpenChange,
    externalError,
    onClearExternalError,
}: {
    visible: boolean;
    onClose: () => void;
    scannerOpen?: boolean;
    onScannerOpenChange?: (open: boolean) => void;
    externalError?: string | null;
    onClearExternalError?: () => void;
}) {
    const insets = useSafeAreaInsets();
    const paired = usePrintBridgeStore((s) => s.paired);
    const connected = usePrintBridgeStore((s) => s.connected);
    const status = usePrintBridgeStore((s) => s.status);
    const terminalLabel = usePrintBridgeStore((s) => s.terminalLabel);
    const printerName = usePrintBridgeStore((s) => s.printerName);
    const branchName = usePrintBridgeStore((s) => s.branchName);
    const webOnline = usePrintBridgeStore((s) => s.webOnline);
    const qzConnected = usePrintBridgeStore((s) => s.qzConnected);
    const reason = usePrintBridgeStore((s) => s.reason);
    const loading = usePrintBridgeStore((s) => s.loading);
    const pairing = usePrintBridgeStore((s) => s.pairing);
    const pairWithCode = usePrintBridgeStore((s) => s.pairWithCode);
    const pairWithQr = usePrintBridgeStore((s) => s.pairWithQr);
    const unpair = usePrintBridgeStore((s) => s.unpair);
    const refreshStatus = usePrintBridgeStore((s) => s.refreshStatus);

    const { branches, selectedBranchId } = useBranchStore();
    const activeBranchLabel =
        selectedBranchId === 'all'
            ? 'All Outlets (Auto-locks to code branch)'
            : branches.find((b) => b.id === selectedBranchId)?.name || 'Current Branch';

    const [codeInput, setCodeInput] = useState('');
    const [deviceName, setDeviceName] = useState(
        Platform.OS === 'ios' ? 'iPhone Counter' : 'Android Handheld',
    );
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [internalScannerOpen, setInternalScannerOpen] = useState(false);

    const displayedError = errorMsg || externalError || null;
    const clearAllErrors = () => {
        setErrorMsg(null);
        onClearExternalError?.();
    };

    const isScannerControlled = controlledScannerOpen !== undefined;
    const scannerOpen = isScannerControlled ? controlledScannerOpen : internalScannerOpen;
    const setScannerOpen = (next: boolean) => {
        if (onScannerOpenChange) {
            onScannerOpenChange(next);
        } else {
            setInternalScannerOpen(next);
        }
    };

    useEffect(() => {
        if (visible) {
            setErrorMsg(null);
            refreshStatus();
        }
    }, [visible, refreshStatus]);

    const handleQrScanned = async (rawValue: string) => {
        const clean = String(rawValue || '').trim();
        setScannerOpen(false);
        if (!clean.startsWith('bhojantech://pair-printer?')) {
            ReactNativeHapticFeedback.trigger('notificationError');
            setErrorMsg('That QR code is not a BhojanTech counter printer pairing code.');
            return;
        }
        setErrorMsg(null);
        try {
            await pairWithQr(clean, deviceName.trim() || undefined);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setCodeInput('');
        } catch (err: any) {
            ReactNativeHapticFeedback.trigger('notificationError');
            setErrorMsg(err?.message || 'Could not pair using scanned QR code.');
        }
    };

    const handlePair = async () => {
        const clean = codeInput.replace(/\D/g, '');
        if (clean.length !== 6) {
            setErrorMsg('Enter the 6-digit pair code shown on the web screen.');
            return;
        }
        setErrorMsg(null);
        try {
            await pairWithCode(clean, deviceName.trim() || undefined);
            ReactNativeHapticFeedback.trigger('notificationSuccess');
            setCodeInput('');
        } catch (err: any) {
            ReactNativeHapticFeedback.trigger('notificationError');
            setErrorMsg(err?.message || 'Could not pair with counter computer.');
        }
    };

    const handleUnpair = async () => {
        try {
            await unpair();
            ReactNativeHapticFeedback.trigger('impactMedium');
        } catch (err: any) {
            setErrorMsg(err?.message || 'Could not unpair device.');
        }
    };

    const statusBadgeText = connected
        ? 'Connected & Ready'
        : status === 'WEB_OFFLINE'
          ? 'Counter PC Offline'
          : status === 'QZ_OFFLINE'
            ? 'QZ Tray Disconnected'
            : status === 'PRINTER_OFFLINE'
              ? 'Printer Not Found'
              : status === 'PRINTER_MISMATCH'
                ? 'Printer Changed — Re-pair'
                : 'Unpaired';

    if (!isScannerControlled && scannerOpen) {
        return (
            <View style={styles.scannerFullWrap}>
                <QRScanner
                    qrOnly
                    allowSimulate={false}
                    title="Scan Counter QR"
                    subtitle="Point camera at the QR code under App Pairing on your counter PC"
                    onScan={handleQrScanned}
                    onClose={() => setScannerOpen(false)}
                />
            </View>
        );
    }

    return (
        <KeyboardAvoidingView
            style={styles.modalOverlay}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <Pressable style={styles.modalBackdrop} onPress={onClose} />
            <View
                style={[
                    styles.sheet,
                    { paddingBottom: Math.max(insets.bottom, Spacing.xxl) },
                ]}
            >
                <View style={styles.handle} />

                <View style={styles.sheetHeaderRow}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.sheetTitle}>Counter Web Printer</Text>
                        <Text style={styles.sheetSubtitle}>
                            Print app invoices strictly to one paired computer printer
                        </Text>
                    </View>
                    <TouchableOpacity onPress={onClose} style={styles.closePill}>
                        <Text style={styles.closePillText}>Done</Text>
                    </TouchableOpacity>
                </View>

                {paired ? (
                    <View style={styles.pairedSection}>
                        {/* Status Card */}
                        <View
                            style={[
                                styles.statusBanner,
                                connected ? styles.statusBannerReady : styles.statusBannerWarn,
                            ]}
                        >
                            <View
                                style={[
                                    styles.statusBannerDot,
                                    {
                                        backgroundColor: connected
                                            ? Colors.success
                                            : Colors.warning,
                                    },
                                ]}
                            />
                            <View style={{ flex: 1 }}>
                                <Text
                                    style={[
                                        styles.statusBannerTitle,
                                        { color: connected ? '#166534' : '#92400E' },
                                    ]}
                                >
                                    {statusBadgeText}
                                </Text>
                                {!connected && reason ? (
                                    <Text style={styles.statusBannerSub}>{reason}</Text>
                                ) : null}
                            </View>
                        </View>

                        {/* Binding Details */}
                        <View style={styles.detailCard}>
                            <View style={styles.detailRow}>
                                <Text style={styles.detailKey}>Computer</Text>
                                <Text style={styles.detailVal}>
                                    {terminalLabel || 'Counter PC'} ·{' '}
                                    {webOnline ? 'Online' : 'Offline'}
                                </Text>
                            </View>
                            <View style={styles.detailDivider} />
                            <View style={styles.detailRow}>
                                <Text style={styles.detailKey}>Bound Printer</Text>
                                <Text style={[styles.detailVal, styles.monoText]}>
                                    {printerName || '—'}
                                </Text>
                            </View>
                            <View style={styles.detailDivider} />
                            <View style={styles.detailRow}>
                                <Text style={styles.detailKey}>QZ Bridge</Text>
                                <Text
                                    style={[
                                        styles.detailVal,
                                        { color: qzConnected ? Colors.success : Colors.warning },
                                    ]}
                                >
                                    {qzConnected ? 'Active' : 'Offline'}
                                </Text>
                            </View>
                            <View style={styles.detailDivider} />
                            <View style={styles.detailRow}>
                                <Text style={styles.detailKey}>Branch Lock</Text>
                                <Text style={styles.detailVal}>{branchName || 'Branch'}</Text>
                            </View>
                        </View>

                        {displayedError ? <Text style={styles.errorText}>{displayedError}</Text> : null}

                        <View style={styles.pairedActions}>
                            <TouchableOpacity
                                style={styles.refreshBtn}
                                onPress={refreshStatus}
                                disabled={loading || pairing}
                            >
                                {loading ? (
                                    <ActivityIndicator size="small" color={Colors.textPrimary} />
                                ) : (
                                    <Text style={styles.refreshBtnText}>Refresh Status</Text>
                                )}
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles.unpairBtn}
                                onPress={handleUnpair}
                                disabled={pairing}
                            >
                                {pairing ? (
                                    <ActivityIndicator size="small" color={Colors.error} />
                                ) : (
                                    <Text style={styles.unpairBtnText}>Unpair</Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                ) : (
                    <View style={styles.pairForm}>
                        <View style={styles.branchInfoPill}>
                            <Text style={styles.branchInfoText}>
                                Outlet Scope: {activeBranchLabel}
                            </Text>
                        </View>

                        {/* Direct Camera QR Scan CTA */}
                        <TouchableOpacity
                            style={[styles.scanQrBtn, pairing && { opacity: 0.6 }]}
                            onPress={() => {
                                ReactNativeHapticFeedback.trigger('selection');
                                clearAllErrors();
                                setScannerOpen(true);
                            }}
                            disabled={pairing}
                            activeOpacity={0.82}
                        >
                            <View style={styles.qrFinderIcon}>
                                <View style={[styles.qrCorner, styles.qrTL]} />
                                <View style={[styles.qrCorner, styles.qrTR]} />
                                <View style={[styles.qrCorner, styles.qrBL]} />
                                <View style={[styles.qrCorner, styles.qrBR]} />
                                <View style={styles.qrCenterDot} />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.scanQrTitle}>
                                    {pairing ? 'Connecting…' : 'Scan Counter QR Code'}
                                </Text>
                                <Text style={styles.scanQrSub}>
                                    Instant verified pairing · Locked to this counter & printer
                                </Text>
                            </View>
                        </TouchableOpacity>

                        <View style={styles.orDividerRow}>
                            <View style={styles.orDividerLine} />
                            <Text style={styles.orDividerText}>OR ENTER 6-DIGIT CODE</Text>
                            <View style={styles.orDividerLine} />
                        </View>

                        <TextInput
                            style={styles.codeInput}
                            value={codeInput}
                            onChangeText={(v) => setCodeInput(v.replace(/\D/g, '').slice(0, 6))}
                            placeholder="000000"
                            placeholderTextColor={Colors.gray300}
                            keyboardType="number-pad"
                            maxLength={6}
                            returnKeyType="done"
                        />

                        <Text style={[styles.fieldLabel, { marginTop: Spacing.md }]}>
                            This Phone Label
                        </Text>
                        <TextInput
                            style={styles.nameInput}
                            value={deviceName}
                            onChangeText={setDeviceName}
                            placeholder="e.g. Waiter Phone 1"
                            placeholderTextColor={Colors.textMuted}
                            maxLength={50}
                        />

                        {displayedError ? <Text style={styles.errorText}>{displayedError}</Text> : null}

                        <TouchableOpacity
                            style={[
                                styles.primaryBtn,
                                (pairing || codeInput.length !== 6) && { opacity: 0.55 },
                            ]}
                            onPress={handlePair}
                            disabled={pairing || codeInput.length !== 6}
                        >
                            {pairing ? (
                                <ActivityIndicator color={Colors.white} />
                            ) : (
                                <Text style={styles.primaryBtnText}>
                                    Connect Counter Printer
                                </Text>
                            )}
                        </TouchableOpacity>
                    </View>
                )}
            </View>
        </KeyboardAvoidingView>
    );
}

/**
 * In-tree overlay for use inside screens that are already inside a Modal
 * (avoids nested native Modal issues on iOS/Android).
 */
export function PrinterBridgeOverlay({
    visible,
    onClose,
}: {
    visible: boolean;
    onClose: () => void;
}) {
    if (!visible) return null;
    return (
        <View style={styles.inTreeOverlay}>
            <PrinterBridgeSheetContent visible={visible} onClose={onClose} />
        </View>
    );
}

/**
 * Global pairing & connection inspector sheet modal.
 * Uses non-overlapping top-level Modals so QR Camera never opens inside a transparent Modal.
 */
export function PrinterBridgeModal() {
    const visible = usePrintBridgeStore((s) => s.pairModalVisible);
    const closePairModal = usePrintBridgeStore((s) => s.closePairModal);
    const pairWithQr = usePrintBridgeStore((s) => s.pairWithQr);
    const [scannerOpen, setScannerOpen] = useState(false);
    const [scanError, setScanError] = useState<string | null>(null);

    useEffect(() => {
        if (!visible) {
            setScannerOpen(false);
            setScanError(null);
        }
    }, [visible]);

    const handleGlobalQrScanned = async (rawValue: string) => {
        const clean = String(rawValue || '').trim();
        setScannerOpen(false);
        if (!clean.startsWith('bhojantech://pair-printer?')) {
            ReactNativeHapticFeedback.trigger('notificationError');
            setScanError('That QR code is not a BhojanTech counter printer pairing code.');
            return;
        }
        setScanError(null);
        try {
            await pairWithQr(
                clean,
                Platform.OS === 'ios' ? 'iPhone Counter' : 'Android Handheld',
            );
            ReactNativeHapticFeedback.trigger('notificationSuccess');
        } catch (err: any) {
            ReactNativeHapticFeedback.trigger('notificationError');
            setScanError(err?.message || 'Could not pair using scanned QR code.');
        }
    };

    return (
        <>
            <Modal
                visible={visible && !scannerOpen}
                transparent
                statusBarTranslucent
                animationType="slide"
                onRequestClose={closePairModal}
            >
                <PrinterBridgeSheetContent
                    visible={visible && !scannerOpen}
                    onClose={closePairModal}
                    scannerOpen={scannerOpen}
                    onScannerOpenChange={setScannerOpen}
                    externalError={scanError}
                    onClearExternalError={() => setScanError(null)}
                />
            </Modal>

            <Modal
                visible={visible && scannerOpen}
                transparent={false}
                presentationStyle="fullScreen"
                animationType="slide"
                onRequestClose={() => setScannerOpen(false)}
            >
                <QRScanner
                    qrOnly
                    allowSimulate={false}
                    title="Scan Counter QR"
                    subtitle="Point camera at the QR code under App Pairing on your counter PC"
                    onScan={handleGlobalQrScanned}
                    onClose={() => setScannerOpen(false)}
                />
            </Modal>
        </>
    );
}

const styles = StyleSheet.create({
    iconBtn: {
        width: 36,
        height: 36,
        borderRadius: 11,
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        justifyContent: 'center',
        alignItems: 'center',
        position: 'relative',
        ...Shadows.sm,
    },
    iconBtnDark: {
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderColor: 'rgba(255,255,255,0.12)',
    },
    iconBtnConnected: {
        borderColor: 'rgba(22, 163, 74, 0.25)',
        backgroundColor: '#F0FDF4',
    },
    glyphWrap: {
        width: 18,
        height: 17,
        alignItems: 'center',
        justifyContent: 'center',
    },
    glyphTopPaper: {
        width: 10,
        height: 4,
        borderTopWidth: 1.6,
        borderLeftWidth: 1.6,
        borderRightWidth: 1.6,
        borderTopLeftRadius: 1.5,
        borderTopRightRadius: 1.5,
    },
    glyphBody: {
        width: 16,
        height: 8,
        borderWidth: 1.6,
        borderRadius: 2.5,
        alignItems: 'flex-end',
        justifyContent: 'center',
        paddingHorizontal: 2.5,
    },
    glyphSlot: {
        width: 3,
        height: 1.6,
        borderRadius: 1,
    },
    glyphSlip: {
        width: 10,
        height: 5,
        borderLeftWidth: 1.5,
        borderRightWidth: 1.5,
        borderBottomWidth: 1.5,
        marginTop: -2,
        borderBottomLeftRadius: 1.5,
        borderBottomRightRadius: 1.5,
    },
    statusDot: {
        position: 'absolute',
        top: 3,
        right: 3,
        width: 8,
        height: 8,
        borderRadius: 4,
        borderWidth: 1.5,
    },

    toggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: Colors.surfaceSubtle,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 10,
        marginTop: Spacing.sm,
        gap: Spacing.sm,
    },
    toggleLeft: {
        flex: 1,
        minWidth: 0,
    },
    toggleTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    inlineDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
    },
    toggleTitle: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: Colors.textPrimary,
    },
    toggleSub: {
        fontSize: FontSize.xs,
        color: Colors.textSecondary,
        marginTop: 2,
    },
    pairChip: {
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: Radius.full,
        backgroundColor: Colors.maroon,
    },
    pairChipText: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.white,
    },

    modalOverlay: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    modalBackdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.42)',
    },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        paddingHorizontal: Spacing.xl,
        paddingTop: Spacing.md,
        ...Shadows.float,
    },
    handle: {
        width: 38,
        height: 4,
        backgroundColor: Colors.gray300,
        borderRadius: 2,
        alignSelf: 'center',
        marginBottom: Spacing.md,
    },
    sheetHeaderRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: Spacing.md,
        marginBottom: Spacing.lg,
    },
    sheetTitle: {
        fontSize: FontSize.lg,
        fontWeight: '800',
        color: Colors.textPrimary,
        letterSpacing: -0.3,
    },
    sheetSubtitle: {
        fontSize: FontSize.xs,
        color: Colors.textSecondary,
        marginTop: 2,
    },
    closePill: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: Radius.full,
        backgroundColor: Colors.gray100,
    },
    closePillText: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textPrimary,
    },

    pairedSection: {
        gap: Spacing.md,
    },
    statusBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: Spacing.md,
        borderRadius: Radius.lg,
        borderWidth: 1,
        gap: Spacing.sm,
    },
    statusBannerReady: {
        backgroundColor: '#F0FDF4',
        borderColor: '#BBF7D0',
    },
    statusBannerWarn: {
        backgroundColor: '#FFFBEB',
        borderColor: '#FDE68A',
    },
    statusBannerDot: {
        width: 9,
        height: 9,
        borderRadius: 4.5,
    },
    statusBannerTitle: {
        fontSize: FontSize.sm,
        fontWeight: '800',
    },
    statusBannerSub: {
        fontSize: FontSize.xs,
        color: Colors.textSecondary,
        marginTop: 2,
    },

    detailCard: {
        backgroundColor: Colors.surfaceSubtle,
        borderRadius: Radius.lg,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        paddingHorizontal: Spacing.md,
    },
    detailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 11,
        gap: Spacing.md,
    },
    detailDivider: {
        height: 1,
        backgroundColor: Colors.borderLight,
    },
    detailKey: {
        fontSize: FontSize.xs,
        fontWeight: '600',
        color: Colors.textSecondary,
    },
    detailVal: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: Colors.textPrimary,
        textAlign: 'right',
        flexShrink: 1,
    },
    monoText: {
        fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }),
    },
    pairedActions: {
        flexDirection: 'row',
        gap: Spacing.sm,
        marginTop: Spacing.xs,
    },
    refreshBtn: {
        flex: 1,
        height: 46,
        borderRadius: Radius.lg,
        backgroundColor: Colors.gray100,
        justifyContent: 'center',
        alignItems: 'center',
    },
    refreshBtnText: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: Colors.textPrimary,
    },
    unpairBtn: {
        flex: 1,
        height: 46,
        borderRadius: Radius.lg,
        backgroundColor: '#FEF2F2',
        borderWidth: 1,
        borderColor: '#FECACA',
        justifyContent: 'center',
        alignItems: 'center',
    },
    unpairBtnText: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: Colors.error,
    },

    pairForm: {},
    inTreeOverlay: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 999,
        elevation: 40,
    },
    scannerFullWrap: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: '#000',
        zIndex: 100,
    },
    scanQrBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.md,
        backgroundColor: Colors.maroon,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 13,
        ...Shadows.sm,
    },
    qrFinderIcon: {
        width: 30,
        height: 30,
        borderRadius: 8,
        backgroundColor: 'rgba(255,255,255,0.14)',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    qrCorner: {
        position: 'absolute',
        width: 7,
        height: 7,
        borderColor: Colors.white,
    },
    qrTL: { top: 5, left: 5, borderTopWidth: 2, borderLeftWidth: 2, borderTopLeftRadius: 2 },
    qrTR: { top: 5, right: 5, borderTopWidth: 2, borderRightWidth: 2, borderTopRightRadius: 2 },
    qrBL: { bottom: 5, left: 5, borderBottomWidth: 2, borderLeftWidth: 2, borderBottomLeftRadius: 2 },
    qrBR: { bottom: 5, right: 5, borderBottomWidth: 2, borderRightWidth: 2, borderBottomRightRadius: 2 },
    qrCenterDot: {
        width: 6,
        height: 6,
        borderRadius: 1.5,
        backgroundColor: Colors.white,
    },
    scanQrTitle: {
        fontSize: FontSize.base,
        fontWeight: '800',
        color: Colors.white,
    },
    scanQrSub: {
        fontSize: FontSize.xs,
        color: 'rgba(255,255,255,0.8)',
        marginTop: 1,
    },
    orDividerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
        marginVertical: Spacing.md,
    },
    orDividerLine: {
        flex: 1,
        height: 1,
        backgroundColor: Colors.borderLight,
    },
    orDividerText: {
        fontSize: 10,
        fontWeight: '700',
        color: Colors.textMuted,
        letterSpacing: 0.6,
    },
    branchInfoPill: {
        alignSelf: 'flex-start',
        backgroundColor: Colors.saffronSoft,
        borderWidth: 1,
        borderColor: Colors.saffron + '35',
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: Radius.full,
        marginBottom: Spacing.md,
    },
    branchInfoText: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.saffronDark,
    },
    fieldLabel: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        marginBottom: 6,
    },
    codeInput: {
        backgroundColor: Colors.cream,
        borderWidth: 1,
        borderColor: Colors.borderMedium,
        borderRadius: Radius.lg,
        paddingVertical: 14,
        paddingHorizontal: Spacing.lg,
        fontSize: 28,
        fontWeight: '800',
        letterSpacing: 8,
        textAlign: 'center',
        color: Colors.textPrimary,
        fontVariant: ['tabular-nums'],
    },
    helperText: {
        fontSize: FontSize.xs,
        color: Colors.textSecondary,
        lineHeight: 17,
        marginTop: 6,
    },
    nameInput: {
        backgroundColor: Colors.cream,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 11,
        fontSize: FontSize.base,
        color: Colors.textPrimary,
    },
    errorText: {
        fontSize: FontSize.xs,
        fontWeight: '600',
        color: Colors.error,
        marginTop: Spacing.sm,
    },
    primaryBtn: {
        marginTop: Spacing.lg,
        height: 48,
        borderRadius: Radius.lg,
        backgroundColor: Colors.maroon,
        justifyContent: 'center',
        alignItems: 'center',
        ...Shadows.sm,
    },
    primaryBtnText: {
        fontSize: FontSize.base,
        fontWeight: '700',
        color: Colors.white,
    },
});
