import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Animated,
    Dimensions,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontSize, Radius, Spacing } from '../constants/theme';
import { AppleColors, AppleRadius, AppleShadows } from '../constants/appleTheme';
import { AppIcon, BrandAppLogo } from './AppIcon';
import { useAuthStore } from '../store/authStore';
import { useBranchStore } from '../store/branchStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useAuth } from '../hooks/useAuth';

const DRAWER_PASTEL_TILES = [
    { bg: AppleColors.skyBg, ink: AppleColors.skyInk },
    { bg: AppleColors.violetBg, ink: AppleColors.violetInk },
    { bg: AppleColors.peachBg, ink: AppleColors.peachInk },
    { bg: AppleColors.mintBg, ink: AppleColors.mintInk },
    { bg: AppleColors.roseBg, ink: AppleColors.roseInk },
];

export interface SidebarNavItem {
    key: string;
    label: string;
    icon: string;
    badge?: number;
}

export interface SidebarCategory {
    id: string;
    label: string;
    items: SidebarNavItem[];
}

interface SidebarDrawerProps {
    visible: boolean;
    activeRoute: string;
    categories: SidebarCategory[];
    onSelectRoute: (routeKey: string) => void;
    onClose: () => void;
    onOpenBranchPicker?: () => void;
}

const SCREEN_WIDTH = Dimensions.get('window').width;
const DRAWER_WIDTH = Math.min(308, Math.round(SCREEN_WIDTH * 0.82));

export default function SidebarDrawer({
    visible,
    activeRoute,
    categories,
    onSelectRoute,
    onClose,
    onOpenBranchPicker,
}: SidebarDrawerProps) {
    const insets = useSafeAreaInsets();
    const user = useAuthStore((s) => s.user);
    const { logout } = useAuth();
    const { branches, selectedBranchId } = useBranchStore();
    const unreadCount = useNotificationsStore((s) => s.unreadCount);

    const [search, setSearch] = useState('');
    const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

    const slideAnim = useRef(new Animated.Value(-DRAWER_WIDTH)).current;
    const backdropAnim = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (visible) {
            slideAnim.setValue(-DRAWER_WIDTH);
            backdropAnim.setValue(0);
            Animated.parallel([
                Animated.spring(slideAnim, {
                    toValue: 0,
                    tension: 76,
                    friction: 12,
                    useNativeDriver: true,
                }),
                Animated.timing(backdropAnim, {
                    toValue: 1,
                    duration: 200,
                    useNativeDriver: true,
                }),
            ]).start();
        } else {
            setSearch('');
        }
    }, [visible, slideAnim, backdropAnim]);

    const filteredCategories = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return categories;
        return categories
            .map((cat) => ({
                ...cat,
                items: cat.items.filter((i) => i.label.toLowerCase().includes(q)),
            }))
            .filter((cat) => cat.items.length > 0);
    }, [categories, search]);

    const displayName = user?.name || user?.email || 'User';
    const initials =
        displayName
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p.charAt(0).toUpperCase())
            .join('') || 'U';
    const roleLabel = String(user?.role || '').replace(/_/g, ' ');
    const activeBranchName =
        selectedBranchId === 'all'
            ? 'All Outlets'
            : branches.find((b) => b.id === selectedBranchId)?.name || 'Main Branch';

    const toggleSection = (id: string) => {
        setCollapsedSections((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    const topPadding = insets.top > 0 ? insets.top : Platform.OS === 'android' ? 12 : 20;
    const bottomPadding = Math.max(insets.bottom, Spacing.md);

    const drawerSwipeGesture = useMemo(
        () =>
            Gesture.Pan()
                .runOnJS(true)
                .activeOffsetX(-16)
                .failOffsetY([-24, 24])
                .onEnd((e) => {
                    if (e.translationX < -45 || e.velocityX < -350) {
                        onClose();
                    }
                }),
        [onClose],
    );

    return (
        <Modal
            visible={visible}
            transparent
            animationType="none"
            statusBarTranslucent
            onRequestClose={onClose}
        >
            <GestureHandlerRootView style={styles.root}>
                {/* Backdrop */}
                <Pressable style={StyleSheet.absoluteFill} onPress={onClose}>
                    <Animated.View style={[styles.backdrop, { opacity: backdropAnim }]} />
                </Pressable>

                {/* Drawer Panel */}
                <GestureDetector gesture={drawerSwipeGesture}>
                    <Animated.View
                        style={[
                            styles.drawer,
                            {
                                paddingTop: topPadding,
                                paddingBottom: bottomPadding,
                                transform: [{ translateX: slideAnim }],
                            },
                        ]}
                    >
                    {/* Brand Header */}
                    <View style={styles.brandBar}>
                        <View style={styles.brandLeft}>
                            <BrandAppLogo size={36} borderRadius={11} />
                            <View>
                                <Text style={styles.brandTitle}>
                                    Bhojan<Text style={{ color: AppleColors.blueVibrant }}>Tech</Text>
                                </Text>
                                <Text style={styles.brandSub}>RestoOS Cloud</Text>
                            </View>
                        </View>
                        <TouchableOpacity
                            style={styles.closeBtn}
                            onPress={onClose}
                            activeOpacity={0.7}
                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        >
                            <AppIcon
                                name="close"
                                size={16}
                                color={AppleColors.labelSecondary}
                                strokeWidth={2.2}
                            />
                        </TouchableOpacity>
                    </View>

                    {/* Quick Jump Search */}
                    <View style={styles.searchWrap}>
                        <View style={styles.searchBox}>
                            <View style={styles.searchIconWrap}>
                                <AppIcon
                                    name="search"
                                    size={15}
                                    color={AppleColors.labelTertiary}
                                    strokeWidth={2}
                                />
                            </View>
                            <TextInput
                                style={styles.searchInput}
                                value={search}
                                onChangeText={setSearch}
                                placeholder="Quick jump…"
                                placeholderTextColor={Colors.textMuted}
                            />
                            {search.length > 0 && (
                                <TouchableOpacity onPress={() => setSearch('')}>
                                    <AppIcon
                                        name="close"
                                        size={14}
                                        color={AppleColors.labelTertiary}
                                        strokeWidth={2}
                                    />
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>

                    {/* Categorized Navigation */}
                    <ScrollView
                        style={styles.navScroll}
                        contentContainerStyle={styles.navScrollContent}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                    >
                        {filteredCategories.map((cat, catIndex) => {
                            const isOpen = search.trim().length > 0 || !collapsedSections[cat.id];
                            const tileStyle =
                                DRAWER_PASTEL_TILES[catIndex % DRAWER_PASTEL_TILES.length];
                            return (
                                <View key={cat.id} style={styles.section}>
                                    <TouchableOpacity
                                        style={styles.sectionHeader}
                                        onPress={() => toggleSection(cat.id)}
                                        activeOpacity={0.7}
                                    >
                                        <Text style={styles.sectionLabel}>{cat.label}</Text>
                                        <AppIcon
                                            name={isOpen ? 'chevron_down' : 'chevron_right'}
                                            size={14}
                                            color={AppleColors.labelTertiary}
                                            strokeWidth={2.2}
                                        />
                                    </TouchableOpacity>

                                    {isOpen && (
                                        <View style={styles.sectionCard}>
                                            {cat.items.map((item, itemIdx) => {
                                                const active = activeRoute === item.key;
                                                const badgeCount =
                                                    item.badge !== undefined
                                                        ? item.badge
                                                        : item.key === 'Orders'
                                                            ? unreadCount
                                                            : 0;
                                                const itemTileBg = active
                                                    ? AppleColors.skyBg
                                                    : tileStyle.bg;
                                                const itemTileInk = active
                                                    ? AppleColors.blueVibrant
                                                    : tileStyle.ink;
                                                return (
                                                    <React.Fragment key={item.key}>
                                                        {itemIdx > 0 && (
                                                            <View style={styles.itemHairline} />
                                                        )}
                                                        <TouchableOpacity
                                                            style={[
                                                                styles.navItem,
                                                                active && styles.navItemActive,
                                                            ]}
                                                            onPress={() => {
                                                                onSelectRoute(item.key);
                                                                onClose();
                                                            }}
                                                            activeOpacity={0.72}
                                                        >
                                                            <View
                                                                style={[
                                                                    styles.navIconWrap,
                                                                    { backgroundColor: itemTileBg },
                                                                    active && styles.navIconWrapActive,
                                                                ]}
                                                            >
                                                                <AppIcon
                                                                    name={item.icon}
                                                                    size={17}
                                                                    color={itemTileInk}
                                                                    strokeWidth={2}
                                                                />
                                                            </View>
                                                            <Text
                                                                style={[
                                                                    styles.navLabel,
                                                                    active && styles.navLabelActive,
                                                                ]}
                                                                numberOfLines={1}
                                                            >
                                                                {item.label}
                                                            </Text>
                                                            {badgeCount > 0 && (
                                                                <View style={styles.badgePill}>
                                                                    <Text style={styles.badgeText}>
                                                                        {badgeCount}
                                                                    </Text>
                                                                </View>
                                                            )}
                                                        </TouchableOpacity>
                                                    </React.Fragment>
                                                );
                                            })}
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </ScrollView>

                    {/* Footer User & Outlet Card */}
                    <View style={styles.footer}>
                        {onOpenBranchPicker && (
                            <TouchableOpacity
                                style={styles.branchCard}
                                onPress={() => {
                                    onClose();
                                    setTimeout(onOpenBranchPicker, 140);
                                }}
                                activeOpacity={0.75}
                            >
                                <Text style={styles.branchLabel}>ACTIVE OUTLET</Text>
                                <View style={styles.branchRow}>
                                    <View style={styles.branchValLeft}>
                                        <AppIcon
                                            name="store"
                                            size={14}
                                            color={AppleColors.blueVibrant}
                                            strokeWidth={2}
                                        />
                                        <Text style={styles.branchValue} numberOfLines={1}>
                                            {activeBranchName}
                                        </Text>
                                    </View>
                                    <Text style={styles.branchSwitch}>Switch ›</Text>
                                </View>
                            </TouchableOpacity>
                        )}

                        <View style={styles.userRow}>
                            <View style={styles.userAvatar}>
                                <Text style={styles.userAvatarText}>{initials}</Text>
                            </View>
                            <View style={styles.userMeta}>
                                <Text style={styles.userName} numberOfLines={1}>
                                    {displayName}
                                </Text>
                                <Text style={styles.userRole} numberOfLines={1}>
                                    {roleLabel}
                                </Text>
                            </View>
                        </View>

                        <TouchableOpacity
                            style={styles.logoutBtn}
                            onPress={() => {
                                onClose();
                                logout();
                            }}
                            activeOpacity={0.75}
                        >
                            <Text style={styles.logoutText}>Sign Out</Text>
                        </TouchableOpacity>
                    </View>
                    </Animated.View>
                </GestureDetector>
            </GestureHandlerRootView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
    },
    backdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(15, 15, 18, 0.36)',
    },
    drawer: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: DRAWER_WIDTH,
        backgroundColor: AppleColors.canvas,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderRightColor: AppleColors.hairline,
        ...AppleShadows.sheet,
    },
    brandBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: Spacing.lg,
        paddingVertical: 14,
    },
    brandLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    brandLogo: {
        width: 36,
        height: 36,
        borderRadius: 12,
        backgroundColor: AppleColors.blueVibrant,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.circleBtn,
    },
    brandLogoText: {
        color: '#FFFFFF',
        fontSize: FontSize.md,
        fontWeight: '800',
    },
    brandTitle: {
        fontSize: 16,
        fontWeight: '800',
        color: AppleColors.label,
        letterSpacing: -0.4,
    },
    brandSub: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.labelTertiary,
    },
    closeBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: AppleColors.surface,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        justifyContent: 'center',
        alignItems: 'center',
        ...AppleShadows.circleBtn,
    },
    closeBtnText: {
        fontSize: 13,
        fontWeight: '700',
        color: AppleColors.labelSecondary,
    },
    searchWrap: {
        paddingHorizontal: Spacing.md,
        paddingTop: 2,
        paddingBottom: 6,
    },
    searchBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderRadius: 14,
        paddingHorizontal: Spacing.md,
        paddingVertical: 9,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.circleBtn,
    },
    searchIconWrap: {
        marginRight: 8,
    },
    branchValLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
        marginRight: Spacing.xs,
    },
    searchIcon: {
        fontSize: 13,
        marginRight: Spacing.xs,
    },
    searchInput: {
        flex: 1,
        fontSize: FontSize.sm,
        color: AppleColors.label,
        fontWeight: '500',
        padding: 0,
    },
    clearSearch: {
        fontSize: 12,
        color: AppleColors.labelTertiary,
        paddingLeft: Spacing.xs,
    },
    navScroll: {
        flex: 1,
    },
    navScrollContent: {
        paddingHorizontal: Spacing.md,
        paddingVertical: Spacing.sm,
    },
    section: {
        marginBottom: Spacing.md,
    },
    sectionHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 6,
        paddingBottom: 6,
    },
    sectionLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        letterSpacing: 0.7,
        textTransform: 'uppercase',
    },
    chevron: {
        fontSize: 11,
        color: AppleColors.labelTertiary,
    },
    sectionCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: 20,
        paddingVertical: 4,
        paddingHorizontal: 5,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    itemHairline: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: AppleColors.hairline,
        marginLeft: 48,
        marginRight: 8,
    },
    navItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 7,
        paddingVertical: 8,
        borderRadius: 15,
    },
    navItemActive: {
        backgroundColor: AppleColors.surfaceSecondary,
    },
    navIconWrap: {
        width: 34,
        height: 34,
        borderRadius: 11,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 10,
    },
    navIconWrapActive: {
        backgroundColor: AppleColors.skyBg,
    },
    navIcon: {
        fontSize: 16,
    },
    navLabel: {
        flex: 1,
        fontSize: 14,
        fontWeight: '600',
        color: AppleColors.labelSecondary,
        letterSpacing: -0.1,
    },
    navLabelActive: {
        color: AppleColors.label,
        fontWeight: '700',
    },
    badgePill: {
        backgroundColor: AppleColors.blueVibrant,
        borderRadius: AppleRadius.pill,
        minWidth: 20,
        height: 20,
        paddingHorizontal: 6,
        justifyContent: 'center',
        alignItems: 'center',
    },
    badgeText: {
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    footer: {
        paddingHorizontal: Spacing.md,
        paddingTop: Spacing.sm,
        paddingBottom: Spacing.xs,
    },
    branchCard: {
        backgroundColor: AppleColors.surface,
        borderRadius: 18,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        ...AppleShadows.card,
    },
    branchLabel: {
        fontSize: 9,
        fontWeight: '700',
        color: AppleColors.labelTertiary,
        letterSpacing: 0.7,
    },
    branchRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 2,
    },
    branchValue: {
        fontSize: FontSize.xs,
        fontWeight: '700',
        color: AppleColors.label,
        flex: 1,
        marginRight: Spacing.xs,
    },
    branchSwitch: {
        fontSize: 12,
        fontWeight: '700',
        color: AppleColors.blueVibrant,
    },
    userRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: AppleColors.surface,
        borderRadius: 18,
        padding: 10,
        borderWidth: 1,
        borderColor: AppleColors.borderSoft,
        marginBottom: 8,
        ...AppleShadows.card,
    },
    userAvatar: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: AppleColors.skyBg,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: Spacing.sm,
    },
    userAvatarText: {
        fontSize: FontSize.xs,
        fontWeight: '800',
        color: AppleColors.skyInk,
    },
    userMeta: {
        flex: 1,
    },
    userName: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: AppleColors.label,
    },
    userRole: {
        fontSize: 11,
        fontWeight: '600',
        color: AppleColors.labelTertiary,
        textTransform: 'capitalize',
    },
    logoutBtn: {
        backgroundColor: AppleColors.roseBg,
        borderRadius: 16,
        paddingVertical: 11,
        alignItems: 'center',
    },
    logoutText: {
        color: AppleColors.roseInk,
        fontSize: FontSize.sm,
        fontWeight: '700',
    },
});
