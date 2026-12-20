import { Platform } from 'react-native';
import { API_BASE_URL, Endpoints } from '../constants/api';

const CLIENT_PLATFORM = Platform?.OS === 'ios' ? 'ios' : 'android';
const NON_REFRESHABLE_CODES = new Set([
    'SESSION_REVOKED',
    'USER_INACTIVE',
    'ACCESS_REVOKED',
    'INVALID_SESSION',
]);

let _token: string | null = null;
let _refreshToken: string | null = null;
let _refreshPromise: Promise<string | null> | null = null;
let _getBranchId: (() => string | null) | null = null;

type RefreshHandler = (
    accessToken: string,
    refreshToken: string,
    user?: any,
) => void;
type ExpiredHandler = () => void;

let _onTokensRefreshed: RefreshHandler | null = null;
let _onAuthExpired: ExpiredHandler | null = null;

export function setAuthToken(token: string | null) {
    _token = token;
}

export function setRefreshToken(refreshToken: string | null) {
    _refreshToken = refreshToken;
}

export function getAuthToken(): string | null {
    return _token;
}

export function setBranchIdGetter(getter: () => string | null) {
    _getBranchId = getter;
}

export function registerAuthHandlers(handlers: {
    onTokensRefreshed: RefreshHandler;
    onAuthExpired: ExpiredHandler;
}) {
    _onTokensRefreshed = handlers.onTokensRefreshed;
    _onAuthExpired = handlers.onAuthExpired;
}

export class ApiError extends Error {
    status: number;
    code?: string;
    reasonCode?: string;
    maxAllowedPoints?: number;
    isTimeout?: boolean;
    data?: any;
    constructor(
        message: string,
        status: number,
        meta?: {
            code?: string;
            reasonCode?: string;
            maxAllowedPoints?: number;
            isTimeout?: boolean;
            data?: any;
        },
    ) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        if (meta) {
            this.code = meta.code;
            this.reasonCode = meta.reasonCode;
            this.maxAllowedPoints = meta.maxAllowedPoints;
            this.isTimeout = meta.isTimeout;
            this.data = meta.data;
        }
    }
}

/**
 * Recursively maps MongoDB `_id` to `id` whenever `id` is missing so
 * React Native components and Zustand stores always receive `.id`.
 */
export function normalizeDocIds<T>(value: T): T {
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            normalizeDocIds(value[i]);
        }
        return value;
    }
    if (value && typeof value === 'object') {
        const obj = value as Record<string, any>;
        const keys = Object.keys(obj);
        for (let i = 0; i < keys.length; i++) {
            normalizeDocIds(obj[keys[i]]);
        }
        if (obj._id !== undefined && obj.id === undefined) {
            if (Object.isExtensible(obj)) {
                obj.id = String(obj._id);
            } else {
                return { ...obj, id: String(obj._id) } as unknown as T;
            }
        }
        return obj as T;
    }
    return value;
}

function buildUrl(endpoint: string, method: string): string {
    const branchId = _getBranchId?.();
    let url = `${API_BASE_URL}${endpoint}`;
    if (branchId && method === 'GET') {
        const sep = url.includes('?') ? '&' : '?';
        url = `${url}${sep}_b=${encodeURIComponent(branchId)}`;
    }
    return url;
}

export async function tryRefreshAccessToken(): Promise<string | null> {
    if (!_refreshToken) return null;
    if (_refreshPromise) return _refreshPromise;

    _refreshPromise = (async () => {
        try {
            const res = await fetch(`${API_BASE_URL}${Endpoints.AUTH_REFRESH}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Client-Platform': CLIENT_PLATFORM,
                },
                body: JSON.stringify({ refreshToken: _refreshToken }),
            });
            if (!res.ok) {
                if (res.status === 401 || res.status === 403) {
                    _token = null;
                    _refreshToken = null;
                    _onAuthExpired?.();
                }
                return null;
            }
            const data = normalizeDocIds(await res.json());
            if (!data?.accessToken) return null;
            _token = data.accessToken;
            if (data.refreshToken) {
                _refreshToken = data.refreshToken;
            }
            _onTokensRefreshed?.(data.accessToken, data.refreshToken || _refreshToken || '', data.user);
            return data.accessToken as string;
        } catch {
            return null;
        } finally {
            _refreshPromise = null;
        }
    })();

    return _refreshPromise;
}

interface RequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: any;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    idempotencyKey?: string;
    timeoutMs?: number;
}

export async function api<T = any>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const {
        method = 'GET',
        body,
        headers = {},
        signal,
        idempotencyKey,
        timeoutMs,
    } = options;

    const buildHeaders = (tokenOverride?: string | null) => {
        const reqHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'X-Client-Platform': CLIENT_PLATFORM,
            ...headers,
        };
        if (idempotencyKey && !reqHeaders['Idempotency-Key']) {
            reqHeaders['Idempotency-Key'] = idempotencyKey;
        }
        const activeToken = tokenOverride ?? _token;
        if (activeToken) {
            reqHeaders['Authorization'] = `Bearer ${activeToken}`;
        }
        const branchId = _getBranchId?.();
        if (branchId && !reqHeaders['x-branch-id']) {
            reqHeaders['x-branch-id'] = branchId;
        }
        return reqHeaders;
    };

    const url = buildUrl(endpoint, method);

    const doFetch = async (tokenOverride?: string | null) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let controller: AbortController | null = null;
        let activeSignal = signal;

        if (timeoutMs && timeoutMs > 0) {
            controller = new AbortController();
            if (signal) {
                if (signal.aborted) {
                    controller.abort();
                } else {
                    signal.addEventListener('abort', () => controller?.abort(), { once: true });
                }
            }
            activeSignal = controller.signal;
            timer = setTimeout(() => controller?.abort(), timeoutMs);
        }

        try {
            return await fetch(url, {
                method,
                headers: buildHeaders(tokenOverride),
                body: body ? JSON.stringify(body) : undefined,
                signal: activeSignal,
            });
        } catch (err: any) {
            if (timer && controller?.signal.aborted && !signal?.aborted) {
                throw new ApiError('Request timed out', 408, {
                    code: 'REQUEST_TIMEOUT',
                    isTimeout: true,
                });
            }
            throw err;
        } finally {
            if (timer) clearTimeout(timer);
        }
    };

    let res = await doFetch();

    const isAuthRoute =
        endpoint === Endpoints.AUTH_LOGIN ||
        endpoint === Endpoints.AUTH_REFRESH ||
        endpoint === Endpoints.AUTH_LOGOUT ||
        endpoint === Endpoints.AUTH_LOGOUT_ALL;

    let preParsedErrorBody: any = null;
    if (res.status === 401 && !isAuthRoute) {
        try {
            preParsedErrorBody =
                typeof res.clone === 'function'
                    ? await res.clone().json().catch(() => ({}))
                    : await res.json().catch(() => ({}));
        } catch {
            preParsedErrorBody = {};
        }
        const errCode = preParsedErrorBody?.code || preParsedErrorBody?.errorCode;
        if (errCode && NON_REFRESHABLE_CODES.has(errCode)) {
            _token = null;
            _refreshToken = null;
            _onAuthExpired?.();
        } else if (_refreshToken) {
            const nextToken = await tryRefreshAccessToken();
            if (nextToken) {
                preParsedErrorBody = null;
                res = await doFetch(nextToken);
            }
        }
    }

    if (!res.ok) {
        const errorBody = preParsedErrorBody ?? (await res.json().catch(() => ({})));
        throw new ApiError(errorBody.error || `API Error ${res.status}`, res.status, {
            code: errorBody.code || errorBody.errorCode,
            reasonCode: errorBody.reasonCode,
            maxAllowedPoints:
                typeof errorBody.maxAllowedPoints === 'number'
                    ? errorBody.maxAllowedPoints
                    : undefined,
            data: errorBody,
        });
    }

    const json = await res.json();
    return normalizeDocIds(json) as T;
}

// Stream helper for AI chat (SSE)
export async function streamApi(
    endpoint: string,
    body: any,
    onChunk: (text: string) => void,
): Promise<void> {
    const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
    };
    if (_token) {
        reqHeaders['Authorization'] = `Bearer ${_token}`;
    }
    const branchId = _getBranchId?.();
    if (branchId) {
        reqHeaders['x-branch-id'] = branchId;
    }

    const res = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify(body),
    });

    if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}));
        throw new ApiError(errorBody.error || `AI Error ${res.status}`, res.status);
    }

    const text = await res.text();
    const lines = text.split('\n');
    for (const line of lines) {
        if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
                const parsed = JSON.parse(dataStr);
                if (parsed.type === 'done') break;
                if (parsed.text) onChunk(parsed.text);
                if (parsed.type === 'error' || parsed.error) {
                    onChunk(`\nError: ${parsed.message || parsed.error}`);
                }
            } catch { }
        }
    }
}
