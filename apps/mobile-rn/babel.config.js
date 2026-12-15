const path = require('path');

const metroConfigDir = path.dirname(
  require.resolve('@react-native/metro-config', { paths: [__dirname] }),
);

module.exports = {
  presets: [
    require.resolve('@react-native/babel-preset', {
      paths: [__dirname, metroConfigDir],
    }),
  ],
  plugins: [
    require.resolve('react-native-reanimated/plugin', { paths: [__dirname] }),
  ],
};
