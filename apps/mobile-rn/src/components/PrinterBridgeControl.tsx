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
import { Colors, FontSize, Radius, Spacing } from '../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { useBranchStore } from '../store/branchStore';
import { usePrintBridgeStore } from '../store/printBridgeStore';
import QRScanner from './QRScanner';

function PrinterGlyph({
    strokeColor,
    fillColor,
}: {
    strokeColor: string;
    fillColor: string;
}) {
    return (
        <View style={styles.glyphWrap}>
            <View style={[styles.glyphTopPaper, { borderColor: strokeColor }]} />
            <View style={[styles.glyphBody, { borderColor: strokeColor }]}>
                <View style={[styles.glyphSlot, { backgroundColor: strokeColor }]} />
            </View>
            <View
                style={[
                    styles.glyphSlip,
                    { borderColor: strokeColor, backgroundColor: fillColor },
                ]}
            />
        </View>
    );
}

function ComputerGlyph({ strokeColor }: { strokeColor: string }) {
    return (
        <View style={styles.miniGlyphWrap}>
            <View style={[styles.compScreen, { borderColor: strokeColor }]} />
            <View style={[styles.compStand, { backgroundColor: strokeColor }]} />
        </View>
    );
}

function BridgeGlyph({ strokeColor }: { strokeColor: string }) {
    return (
        <View style={styles.miniGlyphWrap}>
            <View style={[styles.bridgeRing, { borderColor: strokeColor }]}>
                <View style={[styles.bridgeCore, { backgroundColor: strokeColor }]} />
            </View>
        </View>
    );
}

function LockGlyph({ strokeColor }: { strokeColor: string }) {
    return (
        <View style={styles.miniGlyphWrap}>
            <View style={[styles.lockShackle, { borderColor: strokeColor }]} />
            <View style={[styles.lockBody, { borderColor: strokeColor }]}>
                <View style={[styles.lockKeyhole, { backgroundColor: strokeColor }]} />
            </View>
        </View>
    );
}

/**
 * Circular iOS top-bar button indicating live Web Counter Printer connection status,
 * with a clean top-right halo status dot matching Apple iOS navigation chrome.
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
        ? AppleColors.green
        : paired
          ? AppleColors.amber
          : AppleColors.blueVibrant;

    const strokeColor = dark
        ? '#FFFFFF'
        : AppleColors.label;

    const surfaceBg = dark ? '#1C1C1E' : AppleColors.surface;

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
            ]}
        >
            <PrinterGlyph strokeColor={strokeColor} fillColor={surfaceBg} />

            {/* Crisp White-Halo Status Dot */}
            <View
                style={[
                    styles.statusDot,
                    {
                        backgroundColor: dotColor,
                        borderColor: surfaceBg,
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

    const tileBg = branchMismatch
        ? AppleColors.roseBg
        : connected
          ? AppleColors.mintBg
          : paired
            ? AppleColors.peachBg
            : AppleColors.skyBg;

    const tileInk = branchMismatch
        ? AppleColors.roseInk
        : connected
          ? AppleColors.mintInk
          : paired
            ? AppleColors.peachInk
            : AppleColors.skyInk;

    return (
        <TouchableOpacity
            activeOpacity={0.82}
            onPress={() => {
                if (!paired || branchMismatch) triggerPair();
            }}
            style={styles.toggleRow}
        >
            <View style={[styles.toggleTile, { backgroundColor: tileBg }]}>
                <PrinterGlyph strokeColor={tileInk} fillColor={tileBg} />
            </View>

            <View style={styles.toggleLeft}>
                <View style={styles.toggleTitleRow}>
                    <Text style={styles.toggleTitle}>Print Invoice via Web</Text>
                    {connected && !branchMismatch ? (
                        <View style={styles.toggleLiveBadge}>
                            <View style={styles.toggleLiveDot} />
                            <Text style={styles.toggleLiveText}>Live</Text>
                        </View>
                    ) : null}
                </View>
                <Text
                    style={[styles.toggleSub, branchMismatch && { color: AppleColors.red }]}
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
                    trackColor={{ false: AppleColors.surfaceTertiary, true: AppleColors.green }}
                    thumbColor={AppleColors.surface}
                    style={{ transform: [{ scaleX: 0.88 }, { scaleY: 0.88 }] }}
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
                        {/* Vibrant Apple Blue Hero Status Card */}
                        <View style={styles.heroCard}>
                            <View style={styles.heroGlowArcOuter} />
                            <View style={styles.heroGlowArcInner} />

                            <View style={styles.heroTopRow}>
                                <View style={styles.liveGlassPill}>
                                    <View
                                        style={[
                                            styles.liveHaloRing,
                                            {
                                                backgroundColor: connected
                                                    ? AppleColors.greenRing
                                                    : 'rgba(255, 149, 0, 0.28)',
                                            },
                                        ]}
                                    >
                                        <View
                                            style={[
                                                styles.liveCoreDot,
                                                {
                                                    backgroundColor: connected
                                                        ? '#34F57A'
                                                        : AppleColors.amber,
                                                },
                                            ]}
                                        />
                                    </View>
                                    <Text style={styles.liveGlassText}>
                                        {connected ? 'Live now' : statusBadgeText}
                                    </Text>
                                </View>

                                <View style={styles.heroBadgeChip}>
                                    <Text style={styles.heroBadgeChipText}>1 : 1 Locked</Text>
                                </View>
                            </View>

                            <Text style={styles.heroTitle} numberOfLines={1}>
                                {terminalLabel || 'Counter PC'}
                            </Text>
                            <Text style={styles.heroSubtitle} numberOfLines={2}>
                                {connected
                                    ? `Ready to print straight to ${printerName || 'paired printer'}`
                                    : reason || `Paired printer: ${printerName || 'Counter printer'}`}
                            </Text>

                            <View style={styles.heroMetaChips}>
                                <View style={styles.heroDevicePill}>
                                    <Text style={styles.heroDevicePillText}>
                                        {branchName || 'Active Branch'}
                                    </Text>
                                </View>
                                <View style={styles.heroDarkCountChip}>
                                    <Text style={styles.heroDarkCountText}>1 PC</Text>
                                </View>
                            </View>
                        </View>

                        {/* Apple Grouped White Card with Pastel Squircle Tiles */}
                        <View style={styles.detailCard}>
                            <View style={styles.detailRow}>
                                <View style={[styles.detailSquircle, { backgroundColor: AppleColors.skyBg }]}>
                                    <ComputerGlyph strokeColor={AppleColors.skyInk} />
                                </View>
                                <View style={styles.detailTextCol}>
                                    <Text style={styles.detailTitle}>
                                        {terminalLabel || 'Counter PC'}
                                    </Text>
                                    <Text style={styles.detailSub}>
                                        Host computer · {webOnline ? 'Online' : 'Offline'}
                                    </Text>
                                </View>
                                <Text
                                    style={[
                                        styles.detailStatusChip,
                                        { color: webOnline ? AppleColors.mintInk : AppleColors.amber },
                                    ]}
                                >
                                    {webOnline ? 'Online' : 'Offline'}
                                </Text>
                            </View>

                            <View style={styles.detailDivider} />

                            <View style={styles.detailRow}>
                                <View style={[styles.detailSquircle, { backgroundColor: AppleColors.mintBg }]}>
                                    <PrinterGlyph
                                        strokeColor={AppleColors.mintInk}
                                        fillColor={AppleColors.mintBg}
                                    />
                                </View>
                                <View style={styles.detailTextCol}>
                                    <Text style={[styles.detailTitle, styles.monoText]} numberOfLines={1}>
                                        {printerName || 'No printer selected'}
                                    </Text>
                                    <Text style={styles.detailSub}>Bound hardware receipt printer</Text>
                                </View>
                            </View>

                            <View style={styles.detailDivider} />

                            <View style={styles.detailRow}>
                                <View style={[styles.detailSquircle, { backgroundColor: AppleColors.violetBg }]}>
                                    <BridgeGlyph strokeColor={AppleColors.violetInk} />
                                </View>
                                <View style={styles.detailTextCol}>
                                    <Text style={styles.detailTitle}>QZ Tray Bridge</Text>
                                    <Text style={styles.detailSub}>Local desktop print agent</Text>
                                </View>
                                <Text
                                    style={[
                                        styles.detailStatusChip,
                                        { color: qzConnected ? AppleColors.mintInk : AppleColors.amber },
                                    ]}
                                >
                                    {qzConnected ? 'Active' : 'Offline'}
                                </Text>
                            </View>

                            <View style={styles.detailDivider} />

                            <View style={styles.detailRow}>
                                <View style={[styles.detailSquircle, { backgroundColor: AppleColors.peachBg }]}>
                                    <LockGlyph strokeColor={AppleColors.peachInk} />
                                </View>
                                <View style={styles.detailTextCol}>
                                    <Text style={styles.detailTitle}>{branchName || 'Branch'}</Text>
                                    <Text style={styles.detailSub}>Strict branch-scoped routing</Text>
                                </View>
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
                                    <ActivityIndicator size="small" color={AppleColors.label} />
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
                                    <ActivityIndicator size="small" color={AppleColors.red} />
                                ) : (
                                    <Text style={styles.unpairBtnText}>Unpair</Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                ) : (
                    <View style={styles.pairForm}>
                        <View style={styles.branchInfoPill}>
                            <View style={styles.branchInfoDot} />
                            <Text style={styles.branchInfoText}>
                                Outlet Scope · {activeBranchLabel}
                            </Text>
                        </View>

                        {/* Vibrant Apple Blue QR Scan Card */}
                        <TouchableOpacity
                            style={[styles.scanQrBtn, pairing && { opacity: 0.65 }]}
                            onPress={() => {
                                ReactNativeHapticFeedback.trigger('selection');
                                clearAllErrors();
                                setScannerOpen(true);
                            }}
                            disabled={pairing}
                            activeOpacity={0.86}
                        >
                            <View style={styles.heroGlowArcOuter} />
                            <View style={styles.heroGlowArcInner} />

                            <View style={styles.scanTopPillRow}>
                                <View style={styles.liveGlassPill}>
                                    <View style={[styles.liveHaloRing, { backgroundColor: AppleColors.greenRing }]}>
                                        <View style={[styles.liveCoreDot, { backgroundColor: '#34F57A' }]} />
                                    </View>
                                    <Text style={styles.liveGlassText}>Instant Pair</Text>
                                </View>
                            </View>

                            <View style={styles.scanMainRow}>
                                <View style={styles.qrFinderIcon}>
                                    <View style={[styles.qrCorner, styles.qrTL]} />
                                    <View style={[styles.qrCorner, styles.qrTR]} />
                                    <View style={[styles.qrCorner, styles.qrBL]} />
                                    <View style={[styles.qrCorner, styles.qrBR]} />
                                    <View style={styles.qrCenterDot} />
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.scanQrTitle}>
                                        {pairing ? 'Connecting Counter…' : 'Scan Counter QR Code'}
                                    </Text>
                                    <Text style={styles.scanQrSub}>
                                        Point camera at App Pairing QR · Branch & printer locked
                                    </Text>
                                </View>
                            </View>
                        </TouchableOpacity>

                        <View style={styles.orDividerRow}>
                            <View style={styles.orDividerLine} />
                            <Text style={styles.orDividerText}>OR ENTER 6-DIGIT CODE</Text>
                            <View style={styles.orDividerLine} />
                        </View>

                        <View style={styles.manualCard}>
                            <TextInput
                                style={styles.codeInput}
                                value={codeInput}
                                onChangeText={(v) => setCodeInput(v.replace(/\D/g, '').slice(0, 6))}
                                placeholder="000000"
                                placeholderTextColor="#C7C7CC"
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
                                placeholderTextColor={AppleColors.labelTertiary}
                                maxLength={50}
                            />

                            {displayedError ? <Text style={styles.errorText}>{displayedError}</Text> : null}

                            <TouchableOpacity
                                style={[
                                    styles.primaryBtn,
                                    (pairing || codeInput.length !== 6) && styles.primaryBtnDisabled,
                                ]}
                                onPress={handlePair}
                                disabled={pairing || codeInput.length !== 6}
                                activeOpacity={0.85}
                            >
                                {pairing ? (
                                    <ActivityIndicator color={AppleColors.surface} />
                                ) : (
                                    <Text style={styles.primaryBtnText}>
                                        Connect Counter Printer
                                    </Text>
                                )}
                            </TouchableOpacity>
                        </View>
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
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        justifyContent: 'center',
        alignItems: 'center',
        position: 'relative',
        ...AppleShadows.circleBtn,
    },
    iconBtnDark: {
        backgroundColor: '#1C1C1E',
        borderColor: 'rgba(255,255,255,0.14)',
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
        borderTopWidth: 1.7,
        borderLeftWidth: 1.7,
        borderRightWidth: 1.7,
        borderTopLeftRadius: 1.5,
        borderTopRightRadius: 1.5,
    },
    glyphBody: {
        width: 16,
        height: 8.5,
        borderWidth: 1.7,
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
        borderLeftWidth: 1.6,
        borderRightWidth: 1.6,
        borderBottomWidth: 1.6,
        marginTop: -2,
        borderBottomLeftRadius: 1.5,
        borderBottomRightRadius: 1.5,
    },
    statusDot: {
        position: 'absolute',
        top: 0,
        right: 0,
        width: 11,
        height: 11,
        borderRadius: 5.5,
        borderWidth: 2,
    },

    miniGlyphWrap: {
        width: 18,
        height: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    compScreen: {
        width: 15,
        height: 11,
        borderWidth: 1.7,
        borderRadius: 2.5,
    },
    compStand: {
        width: 7,
        height: 2,
        borderRadius: 1,
        marginTop: 1.5,
    },
    bridgeRing: {
        width: 15,
        height: 15,
        borderRadius: 7.5,
        borderWidth: 1.7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    bridgeCore: {
        width: 5,
        height: 5,
        borderRadius: 2.5,
    },
    lockShackle: {
        width: 8,
        height: 6,
        borderTopWidth: 1.7,
        borderLeftWidth: 1.7,
        borderRightWidth: 1.7,
        borderTopLeftRadius: 4,
        borderTopRightRadius: 4,
        marginBottom: -1,
    },
    lockBody: {
        width: 13,
        height: 10,
        borderWidth: 1.7,
        borderRadius: 2.5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    lockKeyhole: {
        width: 2,
        height: 3.5,
        borderRadius: 1,
    },

    toggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        borderRadius: 18,
        paddingHorizontal: 12,
        paddingVertical: 11,
        marginTop: Spacing.sm,
        gap: 11,
        ...AppleShadows.card,
    },
    toggleTile: {
        width: 40,
        height: 40,
        borderRadius: 13,
        alignItems: 'center',
        justifyContent: 'center',
    },
    toggleLeft: {
        flex: 1,
        minWidth: 0,
    },
    toggleTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
    },
    toggleLiveBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: AppleColors.mintBg,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: AppleRadius.pill,
    },
    toggleLiveDot: {
        width: 5,
        height: 5,
        borderRadius: 2.5,
        backgroundColor: AppleColors.green,
    },
    toggleLiveText: {
        fontSize: 10,
        fontWeight: '700',
        color: AppleColors.mintInk,
    },
    toggleTitle: {
        fontSize: 14,
        fontWeight: '700',
        color: AppleColors.label,
        letterSpacing: -0.2,
    },
    toggleSub: {
        fontSize: 12,
        color: AppleColors.labelTertiary,
        marginTop: 2,
    },
    pairChip: {
        paddingHorizontal: 13,
        paddingVertical: 6,
        borderRadius: AppleRadius.pill,
        backgroundColor: AppleColors.skyBg,
    },
    pairChipText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.skyInk,
    },

    modalOverlay: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    modalBackdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.36)',
    },
    sheet: {
        backgroundColor: AppleColors.canvas,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        paddingHorizontal: 18,
        paddingTop: 10,
        ...AppleShadows.sheet,
    },
    handle: {
        width: 36,
        height: 4.5,
        backgroundColor: '#D1D1D6',
        borderRadius: 2.5,
        alignSelf: 'center',
        marginBottom: 14,
    },
    sheetHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: Spacing.md,
        marginBottom: 16,
        paddingHorizontal: 2,
    },
    sheetTitle: {
        fontSize: 21,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.5,
    },
    sheetSubtitle: {
        fontSize: 13,
        color: AppleColors.labelTertiary,
        marginTop: 2,
    },
    closePill: {
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: AppleRadius.pill,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.circleBtn,
    },
    closePillText: {
        fontSize: 13,
        fontWeight: '700',
        color: AppleColors.blue,
    },

    pairedSection: {
        gap: 12,
    },
    heroCard: {
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.card,
        padding: 18,
        overflow: 'hidden',
        position: 'relative',
        ...AppleShadows.heroBlue,
    },
    heroGlowArcOuter: {
        position: 'absolute',
        width: 220,
        height: 220,
        borderRadius: 110,
        borderWidth: 28,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        top: -85,
        right: -55,
    },
    heroGlowArcInner: {
        position: 'absolute',
        width: 140,
        height: 140,
        borderRadius: 70,
        borderWidth: 20,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        top: -35,
        right: -20,
    },
    heroTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
    },
    liveGlassPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        backgroundColor: AppleColors.blueGlass,
        borderWidth: 1,
        borderColor: AppleColors.blueGlassBorder,
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: AppleRadius.pill,
    },
    liveHaloRing: {
        width: 14,
        height: 14,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    liveCoreDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
    },
    liveGlassText: {
        fontSize: 12,
        fontWeight: '700',
        color: '#FFFFFF',
        letterSpacing: -0.1,
    },
    heroBadgeChip: {
        backgroundColor: 'rgba(0,0,0,0.18)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: AppleRadius.pill,
    },
    heroBadgeChipText: {
        fontSize: 11,
        fontWeight: '700',
        color: 'rgba(255,255,255,0.9)',
    },
    heroTitle: {
        fontSize: 22,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: -0.5,
    },
    heroSubtitle: {
        fontSize: 13,
        fontWeight: '500',
        color: AppleColors.blueSubText,
        marginTop: 4,
        lineHeight: 18,
    },
    heroMetaChips: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 14,
    },
    heroDevicePill: {
        backgroundColor: '#FFFFFF',
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: AppleRadius.pill,
    },
    heroDevicePillText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },
    heroDarkCountChip: {
        marginLeft: -8,
        backgroundColor: '#1C1C1E',
        borderWidth: 2,
        borderColor: AppleColors.blueVibrant,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: AppleRadius.pill,
    },
    heroDarkCountText: {
        fontSize: 11,
        fontWeight: '800',
        color: '#FFFFFF',
    },

    detailCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        paddingHorizontal: 14,
        ...AppleShadows.card,
    },
    detailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 12,
        gap: 12,
    },
    detailSquircle: {
        width: 40,
        height: 40,
        borderRadius: 13,
        alignItems: 'center',
        justifyContent: 'center',
    },
    detailTextCol: {
        flex: 1,
        minWidth: 0,
    },
    detailTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: AppleColors.label,
        letterSpacing: -0.2,
    },
    detailSub: {
        fontSize: 12,
        color: AppleColors.labelTertiary,
        marginTop: 1,
    },
    detailStatusChip: {
        fontSize: 12,
        fontWeight: '700',
    },
    detailDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: AppleColors.hairline,
        marginLeft: 52,
    },
    monoText: {
        fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }),
    },
    pairedActions: {
        flexDirection: 'row',
        gap: 10,
        marginTop: 2,
    },
    refreshBtn: {
        flex: 1,
        height: 48,
        borderRadius: 16,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.circleBtn,
    },
    refreshBtnText: {
        fontSize: 14,
        fontWeight: '700',
        color: AppleColors.label,
    },
    unpairBtn: {
        flex: 1,
        height: 48,
        borderRadius: 16,
        backgroundColor: AppleColors.redSoft,
        justifyContent: 'center',
        alignItems: 'center',
    },
    unpairBtnText: {
        fontSize: 14,
        fontWeight: '700',
        color: AppleColors.roseInk,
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
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.card,
        padding: 16,
        overflow: 'hidden',
        position: 'relative',
        ...AppleShadows.heroBlue,
    },
    scanTopPillRow: {
        flexDirection: 'row',
        marginBottom: 12,
    },
    scanMainRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
    },
    qrFinderIcon: {
        width: 42,
        height: 42,
        borderRadius: 13,
        backgroundColor: 'rgba(255,255,255,0.2)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.25)',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    qrCorner: {
        position: 'absolute',
        width: 8,
        height: 8,
        borderColor: '#FFFFFF',
    },
    qrTL: { top: 7, left: 7, borderTopWidth: 2.2, borderLeftWidth: 2.2, borderTopLeftRadius: 2.5 },
    qrTR: { top: 7, right: 7, borderTopWidth: 2.2, borderRightWidth: 2.2, borderTopRightRadius: 2.5 },
    qrBL: { bottom: 7, left: 7, borderBottomWidth: 2.2, borderLeftWidth: 2.2, borderBottomLeftRadius: 2.5 },
    qrBR: { bottom: 7, right: 7, borderBottomWidth: 2.2, borderRightWidth: 2.2, borderBottomRightRadius: 2.5 },
    qrCenterDot: {
        width: 8,
        height: 8,
        borderRadius: 2,
        backgroundColor: '#FFFFFF',
    },
    scanQrTitle: {
        fontSize: 17,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: -0.3,
    },
    scanQrSub: {
        fontSize: 12,
        color: AppleColors.blueSubText,
        marginTop: 2,
        lineHeight: 16,
    },
    orDividerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
        marginVertical: 14,
    },
    orDividerLine: {
        flex: 1,
        height: StyleSheet.hairlineWidth,
        backgroundColor: '#D1D1D6',
    },
    orDividerText: {
        fontSize: 10,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        letterSpacing: 0.7,
    },
    branchInfoPill: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: AppleRadius.pill,
        marginBottom: 12,
        ...AppleShadows.circleBtn,
    },
    branchInfoDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: AppleColors.blueVibrant,
    },
    branchInfoText: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.label,
    },
    manualCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: AppleRadius.card,
        padding: 16,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    fieldLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginBottom: 6,
    },
    codeInput: {
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: 16,
        paddingVertical: 14,
        paddingHorizontal: Spacing.lg,
        fontSize: 28,
        fontWeight: '800',
        letterSpacing: 8,
        textAlign: 'center',
        color: AppleColors.label,
        fontVariant: ['tabular-nums'],
    },
    helperText: {
        fontSize: 12,
        color: AppleColors.labelSecondary,
        lineHeight: 17,
        marginTop: 6,
    },
    nameInput: {
        backgroundColor: AppleColors.surfaceSecondary,
        borderRadius: 14,
        paddingHorizontal: 14,
        paddingVertical: 12,
        fontSize: 15,
        fontWeight: '600',
        color: AppleColors.label,
    },
    errorText: {
        fontSize: 12,
        fontWeight: '600',
        color: AppleColors.red,
        marginTop: 10,
    },
    primaryBtn: {
        marginTop: 14,
        height: 50,
        borderRadius: 16,
        backgroundColor: AppleColors.blueVibrant,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.heroBlue,
    },
    primaryBtnDisabled: {
        backgroundColor: AppleColors.surfaceTertiary,
        shadowOpacity: 0,
        elevation: 0,
    },
    primaryBtnText: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
        letterSpacing: -0.2,
    },
});
