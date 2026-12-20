import test from 'node:test';
import assert from 'node:assert/strict';

// Polyfill minimal browser globals before importing web auth modules
const lsStore = new Map<string, string>();
const ssStore = new Map<string, string>();
const dispatchedEvents: string[] = [];

(globalThis as any).localStorage = {
  getItem: (k: string) => lsStore.get(k) ?? null,
  setItem: (k: string, v: string) => {
    lsStore.set(k, String(v));
  },
  removeItem: (k: string) => {
    lsStore.delete(k);
  },
};
(globalThis as any).sessionStorage = {
  getItem: (k: string) => ssStore.get(k) ?? null,
  setItem: (k: string, v: string) => {
    ssStore.set(k, String(v));
  },
  removeItem: (k: string) => {
    ssStore.delete(k);
  },
};
(globalThis as any).window = {
  dispatchEvent: (ev: any) => {
    dispatchedEvents.push(ev?.type || '');
    return true;
  },
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).CustomEvent = class CustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).import = { meta: { env: {} } };

test('Web authToken keeps tokens strictly in memory and scrubs legacy localStorage/sessionStorage tokens', async () => {
  const axios = (await import('axios')).default;
  const authTokenMod = await import('../src/utils/authToken');
  const { api } = await import('../src/utils/api');

  // Seed legacy keys + unrelated printer preference
  localStorage.setItem('accessToken', 'legacy-acc');
  localStorage.setItem('refreshToken', 'legacy-ref');
  localStorage.setItem('token', 'legacy-tok');
  localStorage.setItem('qz_receipt_printer', 'EPSON-TM-T82');
  sessionStorage.setItem('authUserCache', '{"id":"1"}');

  authTokenMod.scrubLegacyBrowserTokens();
  assert.equal(localStorage.getItem('accessToken'), null);
  assert.equal(localStorage.getItem('refreshToken'), null);
  assert.equal(localStorage.getItem('token'), null);
  assert.equal(sessionStorage.getItem('authUserCache'), null);
  // Unrelated printer setting preserved
  assert.equal(localStorage.getItem('qz_receipt_printer'), 'EPSON-TM-T82');

  // Test cookie-based reload restoration without touching localStorage or /login
  const calls: Array<{ method: string; url: string; headers: any }> = [];
  const origGet = axios.get;
  const origPost = axios.post;
  (axios as any).get = async (url: string, cfg: any) => {
    calls.push({ method: 'GET', url, headers: cfg?.headers });
    assert.equal(cfg?.withCredentials, true);
    return { data: { csrfToken: 'csrf-tok-abc' } };
  };
  (axios as any).post = async (url: string, body: any, cfg: any) => {
    calls.push({ method: 'POST', url, headers: cfg?.headers });
    assert.equal(cfg?.withCredentials, true);
    assert.deepEqual(body, {});
    assert.equal(cfg?.headers?.['X-XSRF-TOKEN'], 'csrf-tok-abc');
    assert.equal(cfg?.headers?.['X-Client-Platform'], 'web');
    return {
      data: {
        accessToken: 'in-mem-jwt-1',
        csrfToken: 'csrf-tok-abc',
        sessionId: 'sid-web-1',
        user: { id: 'u1', role: 'OWNER', name: 'Owner' },
      },
    };
  };

  try {
    const [r1, r2] = await Promise.all([
      authTokenMod.refreshWebSession(),
      authTokenMod.refreshWebSession(),
    ]);
    assert.equal(r1?.accessToken, 'in-mem-jwt-1');
    assert.equal(r2?.accessToken, 'in-mem-jwt-1');
    // Deduplicated: only 1 CSRF GET + 1 refresh POST
    assert.equal(calls.filter((c) => c.url.includes('/api/auth/refresh')).length, 1);
    assert.equal(calls.filter((c) => c.url.includes('/api/auth/login')).length, 0);

    // Tokens stay in memory only
    assert.equal(authTokenMod.getAccessToken(), 'in-mem-jwt-1');
    assert.equal(localStorage.getItem('accessToken'), null);
    assert.equal(localStorage.getItem('refreshToken'), null);

    // Axios interceptor attaches in-memory Bearer token & sends withCredentials
    assert.equal(api.defaults.withCredentials, true);
  } finally {
    axios.get = origGet;
    axios.post = origPost;
  }

  // Simulate SESSION_REVOKED 401 -> clears in-memory auth and fires bhojantech:auth_expired
  dispatchedEvents.length = 0;
  (axios as any).get = async () => ({ data: { csrfToken: 'csrf-2' } });
  (axios as any).post = async () => {
    const err: any = new Error('Revoked');
    err.response = { status: 401, data: { code: 'SESSION_REVOKED' } };
    throw err;
  };
  try {
    const res = await authTokenMod.refreshWebSession();
    assert.equal(res, null);
    assert.equal(authTokenMod.getAccessToken(), null);
    assert.ok(dispatchedEvents.includes('bhojantech:auth_expired'));
  } finally {
    axios.get = origGet;
    axios.post = origPost;
  }

  authTokenMod.getAuthBroadcastChannel()?.close();
});
