import axios from 'axios';
import { useBranchStore } from '../store/branchStore';
import {
  clearInMemoryAuth,
  getAccessToken,
  getAuthBroadcastChannel,
  refreshWebSession,
} from './authToken';

const API_BASE = (import.meta as any).env?.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api';

const NON_REFRESHABLE_CODES = new Set([
  'SESSION_REVOKED',
  'USER_INACTIVE',
  'ACCESS_REVOKED',
  'INVALID_SESSION',
]);

/**
 * Pre-configured Axios instance for the backend REST API.
 * Sends the in-memory Bearer access token on API calls and uses HttpOnly cookie credentials
 * for /api/auth/* refresh/logout calls.
 */
export const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    'X-Client-Platform': 'web',
  },
});

export const getMediaUrl = (url: string | undefined | null): string => {
  if (!url) return '';

  if (url.startsWith('/api/media/')) {
    const origin = API_BASE.replace(/\/api\/?$/, '');
    return `${origin}${url}`;
  }

  const s3Match = url.match(/https?:\/\/[^/]*\.s3[^/]*\.amazonaws\.com\/(.+)$/);
  if (s3Match) {
    const key = s3Match[1];
    const origin = API_BASE.replace(/\/api\/?$/, '');
    return `${origin}/api/media/${key}`;
  }

  return url;
};

// Attach in-memory JWT access token and branch context on every request
api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  const selectedBranchId = useBranchStore.getState().selectedBranchId;
  if (selectedBranchId) {
    config.headers['x-branch-id'] = selectedBranchId;

    if (config.method?.toLowerCase() === 'get') {
      config.params = { ...config.params, _b: selectedBranchId };
    }
  }

  return config;
});

// ─── Automatic Token Refresh on 401 ──────────────────────────────────────────
let isRefreshing = false;
let failedQueue: Array<{
  resolve: (token: string) => void;
  reject: (error: any) => void;
}> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token!);
    }
  });
  failedQueue = [];
};

api.interceptors.response.use(
  (response) => {
    if (
      response.config.method?.toLowerCase() === 'get' &&
      response.data &&
      typeof response.data === 'object' &&
      !Array.isArray(response.data) &&
      response.data.error &&
      !response.config.url?.includes('/auth/')
    ) {
      console.warn('[api] GET response contained error body:', response.config.url, response.data.error);
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest?._retry) {
      if (
        originalRequest.url?.includes('/auth/refresh') ||
        originalRequest.url?.includes('/auth/login') ||
        originalRequest.url?.includes('/auth/csrf')
      ) {
        return Promise.reject(error);
      }

      const errCode = error.response?.data?.code;
      if (errCode && NON_REFRESHABLE_CODES.has(errCode)) {
        clearInMemoryAuth();
        window.dispatchEvent(new CustomEvent('bhojantech:auth_expired'));
        getAuthBroadcastChannel()?.postMessage({ type: 'LOGGED_OUT' });
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const refreshed = await refreshWebSession();
        if (!refreshed?.accessToken) {
          const authErr = new Error('Session expired');
          processQueue(authErr, null);
          return Promise.reject(error);
        }

        processQueue(null, refreshed.accessToken);
        originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`;
        return api(originalRequest);
      } catch (refreshError: any) {
        processQueue(refreshError, null);
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export async function downloadApiFile(url: string, filename: string): Promise<void> {
  const res = await api.get(url, { responseType: 'blob' });
  const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  if (link.parentNode) link.parentNode.removeChild(link);
  window.URL.revokeObjectURL(blobUrl);
}
