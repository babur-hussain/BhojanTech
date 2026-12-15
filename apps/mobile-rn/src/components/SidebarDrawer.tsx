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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontSize, Radius, Shadows, Spacing } from '../constants/theme';
import { useAuthStore } from '../store/authStore';
import { useBranchStore } from '../store/branchStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useAuth } from '../hooks/useAuth';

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

    return (
        <Modal
            visible={visible}
            transparent
            animationType="none"
            statusBarTranslucent
            onRequestClose={onClose}
        >
            <View style={styles.root}>
                {/* Backdrop */}
                <Pressable style={StyleSheet.absoluteFill} onPress={onClose}>
                    <Animated.View style={[styles.backdrop, { opacity: backdropAnim }]} />
                </Pressable>

                {/* Drawer Panel */}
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
                    {/* Brand Header (matches apps/web Sidebar) */}
                    <View style={styles.brandBar}>
                        <View style={styles.brandLeft}>
                            <View style={styles.brandLogo}>
                                <Text style={styles.brandLogoText}>B</Text>
                            </View>
                            <View>
                                <Text style={styles.brandTitle}>
                                    Bhojan<Text style={{ color: Colors.saffron }}>Tech</Text>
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
                            <Text style={styles.closeBtnText}>✕</Text>
                        </TouchableOpacity>
                    </View>

                    {/* Quick Jump Search */}
                    <View style={styles.searchWrap}>
                        <View style={styles.searchBox}>
                            <Text style={styles.searchIcon}>🔍</Text>
                            <TextInput
                                style={styles.searchInput}
                                value={search}
                                onChangeText={setSearch}
                                placeholder="Quick jump…"
                                placeholderTextColor={Colors.textMuted}
                            />
                            {search.length > 0 && (
                                <TouchableOpacity onPress={() => setSearch('')}>
                                    <Text style={styles.clearSearch}>✕</Text>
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
                        {filteredCategories.map((cat) => {
                            const isOpen = search.trim().length > 0 || !collapsedSections[cat.id];
                            return (
                                <View key={cat.id} style={styles.section}>
                                    <TouchableOpacity
                                        style={styles.sectionHeader}
                                        onPress={() => toggleSection(cat.id)}
                                        activeOpacity={0.7}
                                    >
                                        <Text style={styles.sectionLabel}>{cat.label}</Text>
                                        <Text style={styles.chevron}>{isOpen ? '▾' : '▸'}</Text>
                                    </TouchableOpacity>

                                    {isOpen &&
                                        cat.items.map((item) => {
                                            const active = activeRoute === item.key;
                                            const badgeCount =
                                                item.badge !== undefined
                                                    ? item.badge
                                                    : item.key === 'Orders'
                                                        ? unreadCount
                                                        : 0;
                                            return (
                                                <TouchableOpacity
                                                    key={item.key}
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
                                                            active && styles.navIconWrapActive,
                                                        ]}
                                                    >
                                                        <Text style={styles.navIcon}>
                                                            {item.icon}
                                                        </Text>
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
                                            );
                                        })}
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
                                    <Text style={styles.branchValue} numberOfLines={1}>
                                        🏢 {activeBranchName}
                                    </Text>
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
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
    },
    backdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(15, 15, 18, 0.45)',
    },
    drawer: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: DRAWER_WIDTH,
        backgroundColor: '#FBFBFD',
        borderRightWidth: 1,
        borderRightColor: Colors.borderLight,
        ...Shadows.float,
    },
    brandBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.md,
        borderBottomWidth: 1,
        borderBottomColor: Colors.borderLight,
    },
    brandLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
    },
    brandLogo: {
        width: 34,
        height: 34,
        borderRadius: Radius.md,
        backgroundColor: Colors.maroon,
        justifyContent: 'center',
        alignItems: 'center',
        ...Shadows.sm,
    },
    brandLogoText: {
        color: Colors.white,
        fontSize: FontSize.md,
        fontWeight: '800',
    },
    brandTitle: {
        fontSize: FontSize.md,
        fontWeight: '800',
        color: Colors.textPrimary,
        letterSpacing: -0.4,
    },
    brandSub: {
        fontSize: 11,
        fontWeight: '600',
        color: Colors.textMuted,
    },
    closeBtn: {
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: Colors.cream,
        justifyContent: 'center',
        alignItems: 'center',
    },
    closeBtnText: {
        fontSize: 13,
        fontWeight: '700',
        color: Colors.textSecondary,
    },
    searchWrap: {
        paddingHorizontal: Spacing.md,
        paddingTop: Spacing.md,
        paddingBottom: Spacing.xs,
    },
    searchBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.md,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    searchIcon: {
        fontSize: 13,
        marginRight: Spacing.xs,
    },
    searchInput: {
        flex: 1,
        fontSize: FontSize.sm,
        color: Colors.textPrimary,
        fontWeight: '500',
        padding: 0,
    },
    clearSearch: {
        fontSize: 12,
        color: Colors.textMuted,
        paddingLeft: Spacing.xs,
    },
    navScroll: {
        flex: 1,
    },
    navScrollContent: {
        paddingHorizontal: Spacing.md,
        paddingVertical: Spacing.md,
    },
    section: {
        marginBottom: Spacing.md,
    },
    sectionHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: Spacing.sm,
        paddingVertical: 6,
    },
    sectionLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: Colors.textMuted,
        letterSpacing: 0.7,
        textTransform: 'uppercase',
    },
    chevron: {
        fontSize: 11,
        color: Colors.textMuted,
    },
    navItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: Spacing.sm,
        paddingVertical: 9,
        borderRadius: Radius.lg,
        marginBottom: 2,
    },
    navItemActive: {
        backgroundColor: 'rgba(124, 29, 29, 0.10)',
    },
    navIconWrap: {
        width: 28,
        height: 28,
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: Spacing.sm,
    },
    navIconWrapActive: {
        backgroundColor: Colors.white,
        ...Shadows.sm,
    },
    navIcon: {
        fontSize: 15,
    },
    navLabel: {
        flex: 1,
        fontSize: FontSize.base,
        fontWeight: '600',
        color: Colors.gray700,
    },
    navLabelActive: {
        color: Colors.maroon,
        fontWeight: '700',
    },
    badgePill: {
        backgroundColor: Colors.error,
        borderRadius: Radius.full,
        minWidth: 20,
        height: 20,
        paddingHorizontal: 6,
        justifyContent: 'center',
        alignItems: 'center',
    },
    badgeText: {
        color: Colors.white,
        fontSize: 10,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    footer: {
        paddingHorizontal: Spacing.md,
        paddingTop: Spacing.md,
        paddingBottom: Spacing.xs,
        borderTopWidth: 1,
        borderTopColor: Colors.borderLight,
        backgroundColor: Colors.white,
    },
    branchCard: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.lg,
        padding: Spacing.sm,
        marginBottom: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    branchLabel: {
        fontSize: 9,
        fontWeight: '700',
        color: Colors.textMuted,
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
        color: Colors.textPrimary,
        flex: 1,
        marginRight: Spacing.xs,
    },
    branchSwitch: {
        fontSize: 11,
        fontWeight: '700',
        color: Colors.saffronDark,
    },
    userRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 4,
        marginBottom: Spacing.sm,
    },
    userAvatar: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: Colors.maroon + '16',
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: Spacing.sm,
    },
    userAvatarText: {
        fontSize: FontSize.xs,
        fontWeight: '800',
        color: Colors.maroon,
    },
    userMeta: {
        flex: 1,
    },
    userName: {
        fontSize: FontSize.sm,
        fontWeight: '700',
        color: Colors.textPrimary,
    },
    userRole: {
        fontSize: 11,
        fontWeight: '600',
        color: Colors.textMuted,
        textTransform: 'capitalize',
    },
    logoutBtn: {
        backgroundColor: Colors.error + '12',
        borderRadius: Radius.lg,
        paddingVertical: 10,
        alignItems: 'center',
    },
    logoutText: {
        color: Colors.error,
        fontSize: FontSize.sm,
        fontWeight: '700',
    },
});
