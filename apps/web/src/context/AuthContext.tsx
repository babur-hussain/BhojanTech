import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { UserRole, Permission } from '@restaurant/types';
import { auth } from '../config/firebase';
import { signOut as firebaseSignOut } from 'firebase/auth';
import axios from 'axios';
import { useBranchStore } from '../store/branchStore';
import {
  clearInMemoryAuth,
  ensureWebCsrfToken,
  getAccessToken,
  getAuthBroadcastChannel,
  getCsrfToken,
  refreshWebSession,
  scrubLegacyBrowserTokens,
  setAccessToken as setMemoryAccessToken,
  setCsrfToken,
  setSessionId,
} from '../utils/authToken';

export interface AuthUser {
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

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  accessToken: string | null;
  sessionId: string | null;
  login: (firebaseToken: string) => Promise<void>;
  refreshSession: () => Promise<boolean>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

const API_BASE = import.meta.env.VITE_API_URL?.replace('/api', '') || 'https://server.bhojantech.lfvs.in';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [sessionId, setSessionIdState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const applyAuthenticatedState = useCallback(
    (nextUser: AuthUser, nextAccessToken: string, nextCsrfToken?: string, nextSessionId?: string) => {
      setMemoryAccessToken(nextAccessToken);
      if (nextCsrfToken) setCsrfToken(nextCsrfToken);
      if (nextSessionId) setSessionId(nextSessionId);

      setUser(nextUser);
      setAccessToken(nextAccessToken);
      if (nextSessionId) setSessionIdState(nextSessionId);

      if (nextUser.selectedBranchId) {
        useBranchStore.getState().initFromServer(nextUser.selectedBranchId);
      }
    },
    []
  );

  const clearClientSessionState = useCallback(() => {
    clearInMemoryAuth();
    scrubLegacyBrowserTokens();
    setUser(null);
    setAccessToken(null);
    setSessionIdState(null);
    useBranchStore.getState().clearBranches();
  }, []);

  const login = async (firebaseToken: string) => {
    const response = await axios.post(
      `${API_BASE}/api/auth/login`,
      { firebaseToken, clientType: 'web' },
      {
        withCredentials: true,
        headers: { 'X-Client-Platform': 'web' },
      }
    );
    const {
      user: backendUser,
      accessToken: jwt,
      csrfToken,
      sessionId: sid,
    } = response.data;

    applyAuthenticatedState(backendUser, jwt, csrfToken, sid);

    getAuthBroadcastChannel()?.postMessage({
      type: 'TOKEN_REFRESHED',
      accessToken: jwt,
      csrfToken: csrfToken || getCsrfToken(),
      sessionId: sid,
      user: backendUser,
    });
  };

  const refreshSession = useCallback(async (): Promise<boolean> => {
    try {
      const refreshed = await refreshWebSession();
      if (!refreshed?.accessToken || !refreshed.user) {
        clearClientSessionState();
        return false;
      }
      applyAuthenticatedState(
        refreshed.user,
        refreshed.accessToken,
        refreshed.csrfToken,
        refreshed.sessionId
      );
      return true;
    } catch {
      return false;
    }
  }, [applyAuthenticatedState, clearClientSessionState]);

  const logout = async () => {
    const token = getAccessToken();
    try {
      const csrf = getCsrfToken() || (await ensureWebCsrfToken());
      await axios.post(
        `${API_BASE}/api/auth/logout`,
        {},
        {
          withCredentials: true,
          headers: {
            'X-Client-Platform': 'web',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(csrf ? { 'X-XSRF-TOKEN': csrf } : {}),
          },
        }
      );
    } catch {
      // Clear local state regardless of network/already-revoked errors
    }
    try {
      await firebaseSignOut(auth);
    } catch {
      // ignore
    }
    clearClientSessionState();
    getAuthBroadcastChannel()?.postMessage({ type: 'LOGGED_OUT' });
  };

  const logoutAll = async () => {
    const token = getAccessToken();
    try {
      const csrf = getCsrfToken() || (await ensureWebCsrfToken());
      await axios.post(
        `${API_BASE}/api/auth/logout-all`,
        {},
        {
          withCredentials: true,
          headers: {
            'X-Client-Platform': 'web',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(csrf ? { 'X-XSRF-TOKEN': csrf } : {}),
          },
        }
      );
    } catch {
      // Clear local state regardless
    }
    try {
      await firebaseSignOut(auth);
    } catch {
      // ignore
    }
    clearClientSessionState();
    getAuthBroadcastChannel()?.postMessage({ type: 'LOGGED_OUT' });
  };

  useEffect(() => {
    let active = true;

    // Remove any legacy localStorage/sessionStorage tokens on upgrade
    scrubLegacyBrowserTokens();

    const onTokenRefresh = (ev: Event) => {
      const detail = (ev as CustomEvent<{ accessToken?: string; user?: AuthUser; sessionId?: string }>).detail;
      if (detail?.accessToken) {
        setAccessToken(detail.accessToken);
        if (detail.user) setUser(detail.user);
        if (detail.sessionId) setSessionIdState(detail.sessionId);
      }
    };

    const onAuthExpired = () => {
      clearClientSessionState();
    };

    window.addEventListener('bhojantech:token_refreshed', onTokenRefresh);
    window.addEventListener('bhojantech:auth_expired', onAuthExpired);

    const channel = getAuthBroadcastChannel();
    const onChannelMessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'LOGGED_OUT') {
        clearClientSessionState();
      } else if (msg.type === 'TOKEN_REFRESHED' && msg.accessToken && msg.user) {
        applyAuthenticatedState(msg.user, msg.accessToken, msg.csrfToken, msg.sessionId);
      }
    };
    if (channel) {
      channel.addEventListener('message', onChannelMessage);
    }

    // Restore session strictly via HttpOnly refresh cookie + backend DeviceSession (never re-call /login on reload)
    (async () => {
      try {
        const refreshed = await refreshWebSession();
        if (!active) return;
        if (refreshed?.accessToken && refreshed.user) {
          applyAuthenticatedState(
            refreshed.user,
            refreshed.accessToken,
            refreshed.csrfToken,
            refreshed.sessionId
          );
        } else {
          clearClientSessionState();
        }
      } catch {
        // Transient network/503 error during startup: do not invent a session, transition cleanly
        if (active) {
          clearClientSessionState();
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      window.removeEventListener('bhojantech:token_refreshed', onTokenRefresh);
      window.removeEventListener('bhojantech:auth_expired', onAuthExpired);
      if (channel) {
        channel.removeEventListener('message', onChannelMessage);
      }
    };
  }, [applyAuthenticatedState, clearClientSessionState]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        accessToken,
        sessionId,
        login,
        refreshSession,
        logout,
        logoutAll,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
