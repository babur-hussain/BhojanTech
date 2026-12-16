import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserRole, Permission } from '@restaurant/types';
import { auth } from '../config/firebase';
import { onAuthStateChanged, signOut as firebaseSignOut } from 'firebase/auth';
import axios from 'axios';
import { useBranchStore } from '../store/branchStore';

interface AuthUser {
  id: string;
  role: UserRole;
  restaurantId?: string;
  branchId?: string;
  accessibleBranches?: string[];
  selectedBranchId?: string | null;
  posSendToKitchen?: boolean;
  name?: string;
  permissions?: Permission[];
}

const USER_CACHE_KEY = 'authUserCache';

function readCachedUser(): AuthUser | null {
  try {
    const raw = sessionStorage.getItem(USER_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(u: AuthUser | null) {
  try {
    if (u) sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify(u));
    else sessionStorage.removeItem(USER_CACHE_KEY);
  } catch { /* ignore */ }
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  accessToken: string | null;
  login: (firebaseToken: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

const API_BASE = import.meta.env.VITE_API_URL?.replace('/api', '') || 'https://server.bhojantech.lfvs.in';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(localStorage.getItem('accessToken'));
  const [loading, setLoading] = useState(true);

  const login = async (firebaseToken: string) => {
    // Call the real backend to exchange Firebase ID token for a JWT
    const response = await axios.post(`${API_BASE}/api/auth/login`, { firebaseToken });
    const { user: backendUser, accessToken: jwt, refreshToken } = response.data;

    setUser(backendUser);
    writeCachedUser(backendUser);
    setAccessToken(jwt);
    localStorage.setItem('accessToken', jwt);
    if (refreshToken) {
      localStorage.setItem('refreshToken', refreshToken);
    }

    // Hydrate branch store from server — this syncs the branch across devices
    if (backendUser.selectedBranchId) {
      useBranchStore.getState().initFromServer(backendUser.selectedBranchId);
    }
  };

  const logout = async () => {
    const token = localStorage.getItem('accessToken');
    const refreshToken = localStorage.getItem('refreshToken');
    if (token || refreshToken) {
      try {
        await axios.post(
          `${API_BASE}/api/auth/logout`,
          { refreshToken },
          token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
        );
      } catch {
        // Ignore logout errors — clear state regardless
      }
    }
    await firebaseSignOut(auth);
    setUser(null);
    writeCachedUser(null);
    setAccessToken(null);
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    useBranchStore.getState().clearBranches();
  };

  useEffect(() => {
    const onTokenRefresh = (ev: Event) => {
      const nextToken = (ev as CustomEvent<string>).detail;
      if (nextToken) setAccessToken(nextToken);
    };
    window.addEventListener('bhojantech:token_refreshed', onTokenRefresh);

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const freshToken = await firebaseUser.getIdToken();
          const response = await axios.post(`${API_BASE}/api/auth/login`, { firebaseToken: freshToken });
          const { user: backendUser, accessToken: jwt, refreshToken } = response.data;
          setUser(backendUser);
          writeCachedUser(backendUser);
          setAccessToken(jwt);
          localStorage.setItem('accessToken', jwt);
          if (refreshToken) {
            localStorage.setItem('refreshToken', refreshToken);
          }

          if (backendUser.selectedBranchId) {
            useBranchStore.getState().initFromServer(backendUser.selectedBranchId);
          }
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 401 || status === 403) {
            console.warn('Session restore: auth rejected, clearing session');
            localStorage.removeItem('accessToken');
            localStorage.removeItem('refreshToken');
            writeCachedUser(null);
            setAccessToken(null);
            setUser(null);
          } else {
            // Transient server error (429 rate limit, 500, network) — restore cached user + token
            console.warn('Session restore failed with transient error, preserving existing session:', status);
            const storedToken = localStorage.getItem('accessToken');
            const cachedUser = readCachedUser();
            if (storedToken && cachedUser) {
              setAccessToken(storedToken);
              setUser(cachedUser);
            } else {
              setUser(null);
              setAccessToken(null);
            }
          }
        }
      } else {
        setUser(null);
        writeCachedUser(null);
        setAccessToken(null);
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
      }
      setLoading(false);
    });

    return () => {
      window.removeEventListener('bhojantech:token_refreshed', onTokenRefresh);
      unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, accessToken, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
