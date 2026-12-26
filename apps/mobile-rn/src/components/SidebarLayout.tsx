import React, { useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../constants/theme';
import { SidebarProvider } from '../context/SidebarContext';
import SidebarDrawer, { SidebarCategory } from './SidebarDrawer';
import ErrorBoundary from './ErrorBoundary';
import { useBranchStore } from '../store/branchStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { PrinterStatusIconButton } from './PrinterBridgeControl';

interface SidebarLayoutProps {
    categories: SidebarCategory[];
    initialRoute: string;
    renderScreen: (routeKey: string) => React.ReactNode;
    showBranchPicker?: boolean;
    darkHeader?: boolean;
}

export default function SidebarLayout({
    categories,
    initialRoute,
    renderScreen,
    showBranchPicker = false,
    darkHeader = false,
}: SidebarLayoutProps) {
    const insets = useSafeAreaInsets();
    const [activeRoute, setActiveRoute] = useState(initialRoute);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [showBranchSheet, setShowBranchSheet] = useState(false);

    const { branches, selectedBranchId, selectBranch, fetchBranches, isLoading: branchesLoading } =
        useBranchStore();
    const unreadCount = useNotificationsStore((s) => s.unreadCount);

    useEffect(() => {
        if (showBranchPicker && branches.length === 0) {
            fetchBranches();
        }
    }, [showBranchPicker, branches.length, fetchBranches]);

    const activeLabel = useMemo(() => {
        for (const cat of categories) {
            const match = cat.items.find((i) => i.key === activeRoute);
            if (match) return match.label;
        }
        return activeRoute;
    }, [categories, activeRoute]);

    const activeBranchLabel =
        selectedBranchId === 'all'
            ? 'All Outlets'
            : branches.find((b) => b.id === selectedBranchId)?.name || 'Outlet';

    const contextValue = useMemo(
        () => ({
            activeRoute,
            navigateTo: (route: string) => setActiveRoute(route),
            openDrawer: () => setDrawerOpen(true),
            closeDrawer: () => setDrawerOpen(false),
            isOpen: drawerOpen,
        }),
        [activeRoute, drawerOpen],
    );

    const isDark = darkHeader || activeRoute === 'KDS';
    const topPadding = insets.top > 0 ? insets.top : Platform.OS === 'ios' ? 12 : 4;

    const handleOpenBranchSheet = () => {
        setShowBranchSheet(true);
        if (branches.length === 0) {
            fetchBranches();
        }
    };

    return (
        <SidebarProvider value={contextValue}>
            <View style={styles.root}>
                {/* Apple-style Top Bar */}
                <View
                    collapsable={false}
                    style={[
                        styles.topBarSafe,
                        { paddingTop: topPadding },
                        isDark && styles.topBarSafeDark,
                    ]}
                >
                    <View style={[styles.topBar, isDark && styles.topBarDark]}>
                        <TouchableOpacity
                            style={styles.leftGroup}
                            onPress={() => setDrawerOpen(true)}
                            activeOpacity={0.7}
                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                            accessibilityLabel="Open navigation sidebar"
                        >
                            <View style={[styles.menuBtn, isDark && styles.menuBtnDark]}>
                                <View style={[styles.menuLine, isDark && styles.menuLineDark]} />
                                <View
                                    style={[styles.menuLineShort, isDark && styles.menuLineDark]}
                                />
                                <View style={[styles.menuLine, isDark && styles.menuLineDark]} />
                                {unreadCount > 0 && <View style={styles.unreadDot} />}
                            </View>
                            <View style={styles.titleBlock}>
                                <Text
                                    style={[styles.topTitle, isDark && styles.topTitleDark]}
                                    numberOfLines={1}
                                >
                                    {activeLabel}
                                </Text>
                                <Text style={[styles.topSub, isDark && styles.topSubDark]}>
                                    BhojanTech · Menu ▾
                                </Text>
                            </View>
                        </TouchableOpacity>

                        <View style={styles.rightGroup}>
                            <PrinterStatusIconButton dark={isDark} />
                            {showBranchPicker && (
                                <TouchableOpacity
                                    style={[styles.branchPill, isDark && styles.branchPillDark]}
                                    onPress={handleOpenBranchSheet}
                                    activeOpacity={0.72}
                                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                >
                                    <Text
                                        style={[
                                            styles.branchPillText,
                                            isDark && styles.branchPillTextDark,
                                        ]}
                                        numberOfLines={1}
                                    >
                                        🏢 {activeBranchLabel} ▾
                                    </Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                </View>

                {/* Active Screen Content */}
                <View style={styles.content}>
                    <ErrorBoundary resetKey={activeRoute}>
                        {renderScreen(activeRoute)}
                    </ErrorBoundary>
                </View>

                {/* Slide-out Apple-style Sidebar Drawer */}
                <SidebarDrawer
                    visible={drawerOpen}
                    activeRoute={activeRoute}
                    categories={categories}
                    onSelectRoute={(routeKey) => setActiveRoute(routeKey)}
                    onClose={() => setDrawerOpen(false)}
                    onOpenBranchPicker={showBranchPicker ? handleOpenBranchSheet : undefined}
                />

                {/* Branch Picker Modal */}
                {showBranchPicker && (
                    <Modal
                        visible={showBranchSheet}
                        transparent
                        statusBarTranslucent
                        animationType="slide"
                        onRequestClose={() => setShowBranchSheet(false)}
                    >
                        <View style={styles.modalOverlay}>
                            <Pressable
                                style={styles.modalBackdrop}
                                onPress={() => setShowBranchSheet(false)}
                            />
                            <View
                                style={[
                                    styles.sheet,
                                    { paddingBottom: Math.max(insets.bottom, Spacing.xxl) },
                                ]}
                            >
                                <View style={styles.handle} />
                                <View style={styles.sheetHeaderRow}>
                                    <Text style={styles.sheetTitle}>Select Outlet</Text>
                                    <TouchableOpacity
                                        onPress={fetchBranches}
                                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    >
                                        <Text style={styles.refreshText}>
                                            {branchesLoading ? 'Loading…' : '↻ Refresh'}
                                        </Text>
                                    </TouchableOpacity>
                                </View>

                                {branchesLoading && branches.length === 0 ? (
                                    <ActivityIndicator
                                        size="small"
                                        color={Colors.saffron}
                                        style={{ marginVertical: Spacing.xl }}
                                    />
                                ) : (
                                    <ScrollView style={{ maxHeight: 360 }}>
                                        {branches.length > 1 && (
                                            <TouchableOpacity
                                                style={[
                                                    styles.sheetOption,
                                                    selectedBranchId === 'all' &&
                                                        styles.sheetOptionActive,
                                                ]}
                                                onPress={() => {
                                                    setShowBranchSheet(false);
                                                    selectBranch('all');
                                                }}
                                            >
                                                <Text style={styles.sheetOptionText}>
                                                    🏢 Consolidated (All Outlets)
                                                </Text>
                                                {selectedBranchId === 'all' && (
                                                    <Text style={styles.check}>✓</Text>
                                                )}
                                            </TouchableOpacity>
                                        )}

                                        {branches.length === 0 ? (
                                            <Text style={styles.emptyBranches}>
                                                No branches returned yet. Tap Refresh or add an
                                                outlet from Outlets & Branches.
                                            </Text>
                                        ) : (
                                            branches.map((b) => (
                                                <TouchableOpacity
                                                    key={b.id}
                                                    style={[
                                                        styles.sheetOption,
                                                        selectedBranchId === b.id &&
                                                            styles.sheetOptionActive,
                                                    ]}
                                                    onPress={() => {
                                                        setShowBranchSheet(false);
                                                        selectBranch(b.id);
                                                    }}
                                                >
                                                    <View style={{ flex: 1 }}>
                                                        <Text style={styles.sheetOptionText}>
                                                            {b.name}
                                                        </Text>
                                                        {b.city ? (
                                                            <Text style={styles.sheetOptionSub}>
                                                                {b.city}
                                                            </Text>
                                                        ) : null}
                                                    </View>
                                                    {selectedBranchId === b.id && (
                                                        <Text style={styles.check}>✓</Text>
                                                    )}
                                                </TouchableOpacity>
                                            ))
                                        )}
                                    </ScrollView>
                                )}
                            </View>
                        </View>
                    </Modal>
                )}
            </View>
        </SidebarProvider>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: Colors.cream },
    topBarSafe: {
        backgroundColor: Colors.surfaceSubtle,
        borderBottomWidth: 1,
        borderBottomColor: Colors.borderLight,
        zIndex: 20,
        elevation: 4,
    },
    topBarSafeDark: {
        backgroundColor: Colors.kdsCard,
        borderBottomColor: 'rgba(255,255,255,0.08)',
    },
    topBar: {
        height: 50,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: Spacing.lg,
    },
    topBarDark: {
        backgroundColor: Colors.kdsCard,
    },
    leftGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        marginRight: Spacing.sm,
    },
    menuBtn: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingHorizontal: 9,
        gap: 4,
        marginRight: Spacing.md,
        ...Shadows.sm,
    },
    menuBtnDark: {
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderColor: 'rgba(255,255,255,0.12)',
    },
    menuLine: {
        width: 18,
        height: 2,
        borderRadius: 1,
        backgroundColor: Colors.textPrimary,
    },
    menuLineShort: {
        width: 12,
        height: 2,
        borderRadius: 1,
        backgroundColor: Colors.saffron,
    },
    menuLineDark: {
        backgroundColor: Colors.kdsText,
    },
    unreadDot: {
        position: 'absolute',
        top: 5,
        right: 5,
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: Colors.error,
    },
    titleBlock: { flex: 1 },
    topTitle: {
        fontSize: FontSize.md,
        fontWeight: '800',
        color: Colors.textPrimary,
        letterSpacing: -0.3,
    },
    topTitleDark: {
        color: Colors.kdsText,
    },
    topSub: {
        fontSize: 10,
        fontWeight: '600',
        color: Colors.textMuted,
    },
    topSubDark: {
        color: Colors.gray400,
    },
    branchPill: {
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        paddingHorizontal: Spacing.md,
        paddingVertical: 8,
        borderRadius: Radius.full,
        maxWidth: 150,
        ...Shadows.sm,
    },
    rightGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
    },
    branchPillDark: {
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderColor: 'rgba(255,255,255,0.12)',
    },
    branchPillText: {
        fontSize: FontSize.xs,
        color: Colors.textPrimary,
        fontWeight: '700',
    },
    branchPillTextDark: {
        color: Colors.kdsText,
    },
    content: { flex: 1 },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)' },
    sheet: {
        backgroundColor: Colors.white,
        borderTopLeftRadius: Radius.xxl,
        borderTopRightRadius: Radius.xxl,
        padding: Spacing.xxl,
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
    sheetHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.md,
    },
    sheetTitle: {
        fontSize: FontSize.lg,
        fontWeight: '800',
        color: Colors.textPrimary,
    },
    refreshText: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: Colors.saffronDark,
    },
    sheetOption: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: Spacing.lg,
        borderRadius: Radius.lg,
        backgroundColor: Colors.cream,
        marginBottom: Spacing.sm,
    },
    sheetOptionActive: {
        backgroundColor: Colors.saffronTint,
        borderWidth: 1,
        borderColor: Colors.saffron + '50',
    },
    sheetOptionText: { fontSize: FontSize.base, fontWeight: '600', color: Colors.textPrimary },
    sheetOptionSub: { fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 },
    check: { fontSize: FontSize.md, fontWeight: '800', color: Colors.saffronDark },
    emptyBranches: {
        fontSize: FontSize.sm,
        color: Colors.textSecondary,
        textAlign: 'center',
        paddingVertical: Spacing.xl,
    },
});
