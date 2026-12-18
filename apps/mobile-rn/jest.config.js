module.exports = {
    preset: 'react-native',
    testEnvironment: 'node',
    setupFiles: ['<rootDir>/jest.setup.js'],
    testMatch: ['<rootDir>/__tests__/**/*.test.(ts|tsx|js)'],
    transformIgnorePatterns: [
        'node_modules/(?!.*((jest-)?react-native|@react-native|@react-navigation|@testing-library))',
    ],
    moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
};
