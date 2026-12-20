import axios from 'axios';

const API_BASE = (import.meta as any).env?.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api';
const API_SERVER = API_BASE.replace(/\/api\/?$/, '');

// Strictly in-memory token store (never persisted to localStorage or sessionStorage)
let _accessToken: string | null = null;
let _csrfToken: string | null = null;
let _sessionId: string | null = null;
let _refreshInFlight: Promise<RefreshSessionResult | null> | null = null;

export interface RefreshSessionResult {
  accessToken: string;
  csrfToken?: string;
  sessionId?: string;
  user: any;
}

const AUTH_CHANNEL_NAME = 'bhojantech_auth';
let _authChannel: BroadcastChannel | null = null;

export function getAuthBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!_authChannel) {
    _authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
  }
  return _authChannel;
}

export function getAccessToken(): string | null {
  return _accessToken;
}

export function setAccessToken(token: string | null): void {
  _accessToken = token;
}

export function getCsrfToken(): string | null {
  return _csrfToken;
}

export function setCsrfToken(token: string | null): void {
  _csrfToken = token;
}

export function getSessionId(): string | null {
  return _sessionId;
}

export function setSessionId(sid: string | null): void {
  _sessionId = sid;
}

export function clearInMemoryAuth(): void {
  _accessToken = null;
  _csrfToken = null;
  _sessionId = null;
}

/**
 * One-time cleanup of legacy browser-persisted JWT tokens without touching
 * non-auth UI/printer preferences (qz_*, pos_*, sidebar_*).
 */
export function scrubLegacyBrowserTokens(): void {
  try {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('token');
    sessionStorage.removeItem('authUserCache');
  } catch {
    // ignore storage access issues
  }
}

export async function ensureWebCsrfToken(): Promise<string | null> {
  if (_csrfToken) return _csrfToken;
  try {
    const res = await axios.get<{ csrfToken?: string }>(`${API_SERVER}/api/auth/csrf`, {
      withCredentials: true,
    });
    if (res.data?.csrfToken) {
      _csrfToken = res.data.csrfToken;
      return _csrfToken;
    }
    return null;
  } catch {
    return null;
  }
}

async function performCookieRefresh(): Promise<RefreshSessionResult | null> {
  const csrf = await ensureWebCsrfToken();
  const res = await axios.post<RefreshSessionResult>(
    `${API_SERVER}/api/auth/refresh`,
    {},
    {
      withCredentials: true,
      headers: {
        'X-Client-Platform': 'web',
        ...(csrf ? { 'X-XSRF-TOKEN': csrf } : {}),
      },
    }
  );
  const { accessToken, csrfToken, sessionId, user } = res.data;
  if (!accessToken) return null;

  _accessToken = accessToken;
  if (csrfToken) _csrfToken = csrfToken;
  if (sessionId) _sessionId = sessionId;

  window.dispatchEvent(
    new CustomEvent('bhojantech:token_refreshed', {
      detail: { accessToken, user, sessionId },
    })
  );
  getAuthBroadcastChannel()?.postMessage({
    type: 'TOKEN_REFRESHED',
    accessToken,
    csrfToken: _csrfToken,
    sessionId: _sessionId,
    user,
  });

  return { accessToken, csrfToken: _csrfToken || undefined, sessionId: _sessionId || undefined, user };
}

/**
 * Refreshes the short-lived in-memory access token using the HttpOnly refresh cookie.
 * Deduplicates concurrent calls within the tab and coordinates across tabs via Web Locks
 * to prevent parallel refresh races.
 */
export async function refreshWebSession(): Promise<RefreshSessionResult | null> {
  if (_refreshInFlight) {
    return _refreshInFlight;
  }

  _refreshInFlight = (async () => {
    try {
      const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
      if (locks && typeof locks.request === 'function') {
        return await locks.request('bhojantech_auth_refresh', async () => {
          return await performCookieRefresh();
        });
      }
      return await performCookieRefresh();
    } catch (err: any) {
      const status = err?.response?.status;
      if (status === 401 || status === 403) {
        clearInMemoryAuth();
        window.dispatchEvent(new CustomEvent('bhojantech:auth_expired'));
        getAuthBroadcastChannel()?.postMessage({ type: 'LOGGED_OUT' });
        return null;
      }
      throw err;
    } finally {
      _refreshInFlight = null;
    }
  })();

  return _refreshInFlight;
}
