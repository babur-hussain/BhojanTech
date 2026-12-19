import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

const devFallback = (val: string | undefined, fallback: string): string =>
  val || (import.meta.env.DEV ? fallback : '');

const firebaseConfig = {
  apiKey: devFallback(import.meta.env.VITE_FIREBASE_API_KEY, 'dev-placeholder-api-key'),
  authDomain: devFallback(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN, 'dev-placeholder.firebaseapp.com'),
  projectId: devFallback(import.meta.env.VITE_FIREBASE_PROJECT_ID, 'dev-placeholder-project'),
  storageBucket: devFallback(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET, 'dev-placeholder.appspot.com'),
  messagingSenderId: devFallback(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID, '000000000000'),
  appId: devFallback(import.meta.env.VITE_FIREBASE_APP_ID, '1:000000000000:web:placeholder'),
};

if (import.meta.env.PROD && !firebaseConfig.apiKey) {
  console.error('[Firebase] Missing VITE_FIREBASE_* environment variables in production build.');
}

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
