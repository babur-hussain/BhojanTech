import 'react-native-gesture-handler';
/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './src/App';
import { name as appName } from './app.json';
import { setupBackgroundHandler } from './src/services/notifications';

// Register FCM background handler at top level outside React component lifecycle
try {
    setupBackgroundHandler();
} catch { }

AppRegistry.registerComponent(appName, () => App);
