// Mock native modules cleanly for Jest unit & component tests without touching native pods/gradle.
jest.mock('@react-native-async-storage/async-storage', () => ({
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
    removeItem: jest.fn(async () => {}),
}));

jest.mock('react-native-keychain', () => {
    const store = new Map();
    return {
        ACCESSIBLE: {
            AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
        },
        setGenericPassword: jest.fn(async (username, password, opts) => {
            const service = opts?.service || 'default';
            store.set(service, { username, password, service, storage: 'keychain' });
            return { service, storage: 'keychain' };
        }),
        getGenericPassword: jest.fn(async (opts) => {
            const service = opts?.service || 'default';
            return store.get(service) || false;
        }),
        resetGenericPassword: jest.fn(async (opts) => {
            const service = opts?.service || 'default';
            store.delete(service);
            return true;
        }),
    };
});

jest.mock('react-native-mmkv', () => ({
    MMKV: jest.fn().mockImplementation(() => {
        const map = new Map();
        return {
            getString: jest.fn((k) => map.get(k)),
            set: jest.fn((k, v) => map.set(k, v)),
            delete: jest.fn((k) => map.delete(k)),
            getAllKeys: jest.fn(() => Array.from(map.keys())),
        };
    }),
}));

jest.mock('@react-native-community/netinfo', () => ({
    fetch: jest.fn(async () => ({ isConnected: true })),
    addEventListener: jest.fn(() => jest.fn()),
}));

jest.mock('react-native-haptic-feedback', () => ({
    trigger: jest.fn(),
}));

jest.mock('react-native-reanimated', () => {
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: { View },
        FadeIn: { duration: () => ({}) },
        FadeOut: { duration: () => ({}) },
        useAnimatedStyle: () => ({}),
        useSharedValue: (v) => ({ value: v }),
        withRepeat: (v) => v,
        withSequence: (v) => v,
        withSpring: (v) => v,
        withTiming: (v) => v,
        Easing: { inOut: () => () => 0, quad: () => 0, linear: () => 0 },
    };
});

jest.mock('socket.io-client', () => ({
    io: jest.fn(() => ({
        on: jest.fn(),
        off: jest.fn(),
        emit: jest.fn(),
        disconnect: jest.fn(),
    })),
}));
