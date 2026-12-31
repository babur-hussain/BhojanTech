import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Animated,
    BackHandler,
    Dimensions,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useIsFocused } from '@react-navigation/native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontSize, Radius, Spacing } from '../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { SidebarProvider } from '../context/SidebarContext';
import SidebarDrawer, { SidebarCategory } from './SidebarDrawer';
import ErrorBoundary from './ErrorBoundary';
import { useBranchStore } from '../store/branchStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { PrinterStatusIconButton } from './PrinterBridgeControl';
import { AppIcon } from './AppIcon';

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
    const isFocused = useIsFocused();
    const [activeRoute, setActiveRoute] = useState(initialRoute);
    const [routeHistory, setRouteHistory] = useState<string[]>([]);
    const activeRouteRef = useRef(activeRoute);
    activeRouteRef.current = activeRoute;
    const historyRef = useRef(routeHistory);
    historyRef.current = routeHistory;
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

    const navigateTo = useCallback(
        (nextRoute: string) => {
            const current = activeRouteRef.current;
            if (!nextRoute || nextRoute === current) return;
            if (nextRoute === initialRoute) {
                setRouteHistory([]);
            } else {
                setRouteHistory((prev) => {
                    if (prev[prev.length - 1] === current) return prev;
                    return [...prev.slice(-19), current];
                });
            }
            setActiveRoute(nextRoute);
        },
        [initialRoute],
    );

    const goBack = useCallback((): boolean => {
        const currentHistory = historyRef.current;
        if (currentHistory.length === 0) {
            return false;
        }
        const previousRoute = currentHistory[currentHistory.length - 1];
        setRouteHistory(currentHistory.slice(0, -1));
        setActiveRoute(previousRoute);
        return true;
    }, []);

    useEffect(() => {
        if (!isFocused) return;
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            if (drawerOpen) {
                setDrawerOpen(false);
                return true;
            }
            if (showBranchSheet) {
                setShowBranchSheet(false);
                return true;
            }
            return goBack();
        });
        return () => sub.remove();
    }, [isFocused, drawerOpen, showBranchSheet, goBack]);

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

    const canGoBack = routeHistory.length > 0;
    const screenWidth = Dimensions.get('window').width || 390;
    const swipeX = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        swipeX.setValue(0);
    }, [activeRoute, swipeX]);

    const edgePanGesture = useMemo(
        () =>
            Gesture.Pan()
                .runOnJS(true)
                .hitSlop({ left: 0, width: 42 })
                .activeOffsetX(14)
                .failOffsetY([-24, 24])
                .onUpdate((e) => {
                    if (historyRef.current.length > 0 && e.translationX > 0) {
                        swipeX.setValue(Math.min(e.translationX, screenWidth));
                    }
                })
                .onEnd((e) => {
                    if (historyRef.current.length > 0) {
                        if (e.translationX > 72 || e.velocityX > 420) {
                            ReactNativeHapticFeedback.trigger('selection');
                            Animated.timing(swipeX, {
                                toValue: screenWidth * 0.35,
                                duration: 110,
                                useNativeDriver: true,
                            }).start(() => {
                                swipeX.setValue(0);
                                goBack();
                            });
                            return;
                        }
                        Animated.spring(swipeX, {
                            toValue: 0,
                            useNativeDriver: true,
                            damping: 24,
                            stiffness: 280,
                        }).start();
                    } else if (e.translationX > 48 || e.velocityX > 360) {
                        ReactNativeHapticFeedback.trigger('selection');
                        setDrawerOpen(true);
                    }
                })
                .onFinalize(() => {
                    if (historyRef.current.length === 0) {
                        swipeX.setValue(0);
                    }
                }),
        [goBack, screenWidth, swipeX],
    );

    const contextValue = useMemo(
        () => ({
            activeRoute,
            canGoBack,
            navigateTo,
            goBack,
            openDrawer: () => setDrawerOpen(true),
            closeDrawer: () => setDrawerOpen(false),
            isOpen: drawerOpen,
        }),
        [activeRoute, canGoBack, navigateTo, goBack, drawerOpen],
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
                        <View style={styles.leftGroup}>
                            {canGoBack ? (
                                <TouchableOpacity
                                    style={[styles.menuBtn, isDark && styles.menuBtnDark]}
                                    onPress={() => {
                                        ReactNativeHapticFeedback.trigger('selection');
                                        goBack();
                                    }}
                                    activeOpacity={0.72}
                                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                    accessibilityLabel="Go back to previous screen"
                                >
                                    <AppIcon
                                        name="chevron_left"
                                        size={20}
                                        color={isDark ? '#FFFFFF' : AppleColors.label}
                                        strokeWidth={2.2}
                                    />
                                </TouchableOpacity>
                            ) : (
                                <TouchableOpacity
                                    style={[styles.menuBtn, isDark && styles.menuBtnDark]}
                                    onPress={() => setDrawerOpen(true)}
                                    activeOpacity={0.72}
                                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                    accessibilityLabel="Open navigation sidebar"
                                >
                                    <AppIcon
                                        name="menu_hamburger"
                                        size={19}
                                        color={isDark ? '#FFFFFF' : AppleColors.label}
                                        strokeWidth={2}
                                    />
                                    {unreadCount > 0 && <View style={styles.unreadDot} />}
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity
                                style={styles.titleBlock}
                                onPress={() => setDrawerOpen(true)}
                                activeOpacity={0.7}
                                hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                                accessibilityLabel="Open navigation sidebar"
                            >
                                <Text
                                    style={[styles.topTitle, isDark && styles.topTitleDark]}
                                    numberOfLines={1}
                                >
                                    {activeLabel}
                                </Text>
                                <Text style={[styles.topSub, isDark && styles.topSubDark]}>
                                    BhojanTech · Menu ▾
                                </Text>
                            </TouchableOpacity>
                        </View>

                        <View style={styles.rightGroup}>
                            <PrinterStatusIconButton dark={isDark} />
                            {showBranchPicker && (
                                <TouchableOpacity
                                    style={[styles.branchPill, isDark && styles.branchPillDark]}
                                    onPress={handleOpenBranchSheet}
                                    activeOpacity={0.72}
                                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                >
                                    <View style={styles.branchDot} />
                                    <Text
                                        style={[
                                            styles.branchPillText,
                                            isDark && styles.branchPillTextDark,
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {activeBranchLabel}
                                    </Text>
                                    <AppIcon
                                        name="chevron_down"
                                        size={13}
                                        color={isDark ? '#AEAEB2' : AppleColors.labelTertiary}
                                        strokeWidth={2.2}
                                    />
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                </View>

                {/* Active Screen Content with Interactive Edge-Swipe Back / Drawer Gesture */}
                <GestureDetector gesture={edgePanGesture}>
                    <Animated.View
                        style={[
                            styles.content,
                            { transform: [{ translateX: swipeX }] },
                        ]}
                    >
                        <ErrorBoundary resetKey={activeRoute}>
                            {renderScreen(activeRoute)}
                        </ErrorBoundary>
                    </Animated.View>
                </GestureDetector>

                {/* Slide-out Apple-style Sidebar Drawer */}
                <SidebarDrawer
                    visible={drawerOpen}
                    activeRoute={activeRoute}
                    categories={categories}
                    onSelectRoute={(routeKey) => navigateTo(routeKey)}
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
                                                <View style={styles.branchOptionLeft}>
                                                    <View style={styles.branchOptionIconWrap}>
                                                        <AppIcon
                                                            name="store"
                                                            size={16}
                                                            color={AppleColors.blueVibrant}
                                                            strokeWidth={2}
                                                        />
                                                    </View>
                                                    <Text style={styles.sheetOptionText}>
                                                        Consolidated (All Outlets)
                                                    </Text>
                                                </View>
                                                {selectedBranchId === 'all' && (
                                                    <AppIcon
                                                        name="check"
                                                        size={17}
                                                        color={AppleColors.blueVibrant}
                                                        strokeWidth={2.5}
                                                    />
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
    root: { flex: 1, backgroundColor: AppleColors.canvas },
    topBarSafe: {
        backgroundColor: AppleColors.canvas,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: AppleColors.hairline,
        zIndex: 20,
        elevation: 2,
    },
    topBarSafeDark: {
        backgroundColor: '#1C1C1E',
        borderBottomColor: 'rgba(255,255,255,0.08)',
    },
    topBar: {
        height: 54,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: Spacing.lg,
    },
    topBarDark: {
        backgroundColor: '#1C1C1E',
    },
    leftGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        marginRight: Spacing.sm,
    },
    menuBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 11,
        ...AppleShadows.circleBtn,
    },
    branchOptionLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flex: 1,
    },
    branchOptionIconWrap: {
        width: 30,
        height: 30,
        borderRadius: 9,
        backgroundColor: AppleColors.skyBg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    menuBtnDark: {
        backgroundColor: '#2C2C2E',
        borderColor: 'rgba(255,255,255,0.14)',
    },
    menuLine: {
        width: 17,
        height: 1.8,
        borderRadius: 1,
        backgroundColor: AppleColors.label,
    },
    menuLineShort: {
        width: 11,
        height: 1.8,
        borderRadius: 1,
        backgroundColor: AppleColors.blueVibrant,
    },
    menuLineDark: {
        backgroundColor: '#FFFFFF',
    },
    unreadDot: {
        position: 'absolute',
        top: 0,
        right: 0,
        width: 11,
        height: 11,
        borderRadius: 5.5,
        backgroundColor: AppleColors.blueVibrant,
        borderWidth: 2,
        borderColor: AppleColors.surface,
    },
    titleBlock: { flex: 1 },
    topTitle: {
        fontSize: 17,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    topTitleDark: {
        color: '#FFFFFF',
    },
    topSub: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.labelTertiary,
        marginTop: 1,
    },
    topSubDark: {
        color: '#AEAEB2',
    },
    branchPill: {
        height: 40,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        paddingHorizontal: 13,
        borderRadius: AppleRadius.pill,
        maxWidth: 148,
        ...AppleShadows.circleBtn,
    },
    branchDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: AppleColors.green,
    },
    branchChevron: {
        fontSize: 11,
        color: AppleColors.labelTertiary,
        fontWeight: '700',
    },
    rightGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
    },
    branchPillDark: {
        backgroundColor: '#2C2C2E',
        borderColor: 'rgba(255,255,255,0.14)',
    },
    branchPillText: {
        fontSize: 12,
        color: AppleColors.label,
        fontWeight: '700',
        flexShrink: 1,
        letterSpacing: -0.1,
    },
    branchPillTextDark: {
        color: '#FFFFFF',
    },
    content: { flex: 1 },
    modalOverlay: { flex: 1, justifyContent: 'flex-end' },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.36)' },
    sheet: {
        backgroundColor: AppleColors.canvas,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        padding: Spacing.xxl,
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
    sheetHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: Spacing.md,
    },
    sheetTitle: {
        fontSize: 20,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    refreshText: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },
    sheetOption: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 15,
        borderRadius: 18,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        marginBottom: Spacing.sm,
        ...AppleShadows.card,
    },
    sheetOptionActive: {
        backgroundColor: AppleColors.skyBg,
        borderWidth: 1.5,
        borderColor: AppleColors.blueVibrant + '45',
    },
    sheetOptionText: { fontSize: 15, fontWeight: '700', color: AppleColors.label },
    sheetOptionSub: { fontSize: 12, color: AppleColors.labelTertiary, marginTop: 2 },
    check: { fontSize: 16, fontWeight: '800', color: AppleColors.blueVibrant },
    emptyBranches: {
        fontSize: FontSize.sm,
        color: AppleColors.labelSecondary,
        textAlign: 'center',
        paddingVertical: Spacing.xl,
    },
});
