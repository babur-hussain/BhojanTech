const path = require('path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

const appNodeModules = path.resolve(__dirname, 'node_modules');
const pinnedReactDir = path.resolve(appNodeModules, 'react');
const pinnedReactNativeDir = path.resolve(appNodeModules, 'react-native');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = {
  watchFolders: [path.resolve(__dirname, '../../node_modules')],
  resolver: {
    nodeModulesPaths: [
      appNodeModules,
      path.resolve(__dirname, '../../node_modules'),
    ],
    extraNodeModules: new Proxy(
      {
        'react-native': pinnedReactNativeDir,
        react: pinnedReactDir,
      },
      {
        get: (target, name) =>
          name in target ? target[name] : path.join(appNodeModules, name),
      },
    ),
    resolveRequest: (context, moduleName, platform) => {
      // Force singleton React 18.2.0 across all pnpm workspace & virtualized-lists packages
      if (moduleName === 'react' || moduleName.startsWith('react/')) {
        const subPath = moduleName === 'react' ? '' : moduleName.slice('react/'.length);
        return context.resolveRequest(
          context,
          subPath ? path.join(pinnedReactDir, subPath) : pinnedReactDir,
          platform,
        );
      }
      if (moduleName === 'react-native' || moduleName.startsWith('react-native/')) {
        const subPath =
          moduleName === 'react-native' ? '' : moduleName.slice('react-native/'.length);
        return context.resolveRequest(
          context,
          subPath ? path.join(pinnedReactNativeDir, subPath) : pinnedReactNativeDir,
          platform,
        );
      }
      return context.resolveRequest(context, moduleName, platform);
    },
    blockList: [
      /node_modules\/\.pnpm\/react-native@(?!0\.73\.6).*/,
      /node_modules\/\.pnpm\/react@(?!18\.2\.0).*/,
    ],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
