import {
  buildQueryCacheKey,
  getCachedQuery,
  getMeta,
  setCachedQuery,
} from '../db/localDb';
import {
  CachedOfflineSession,
  OFFLINE_SESSION_META_KEY,
  useAuthStore,
} from '../stores/authStore';
import { AuthSessionPayload } from '../types/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isNetworkApiError(err: unknown): boolean {
  return (
    err instanceof ApiClientError &&
    (err.code === 'NETWORK_ERROR' || err.code === 'OFFLINE_NO_CACHE' || err.status === 0)
  );
}

function extractFarmIdFromPath(path: string): string | null {
  const match = /^\/farms\/([^/?]+)/.exec(path);
  return match ? match[1] : null;
}

let refreshPromise: Promise<boolean> | null = null;

export async function tryRefreshSession(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const authState = useAuthStore.getState();

      // If definitely offline, restore cached session without clearing it
      if (!authState.isOnline) {
        const cached = await getMeta<CachedOfflineSession>(OFFLINE_SESSION_META_KEY);
        if (cached && cached.user) {
          useAuthStore.getState().restoreOfflineSession(cached);
        }
        return false;
      }

      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        // Only wipe session on real auth rejection (401/403), not on 5xx / transient gateway failures
        if (response.status === 401 || response.status === 403) {
          useAuthStore.getState().clearSession();
          return false;
        }
        const cached = await getMeta<CachedOfflineSession>(OFFLINE_SESSION_META_KEY);
        if (cached && cached.user && !useAuthStore.getState().user) {
          useAuthStore.getState().restoreOfflineSession(cached);
        }
        return false;
      }

      const body = (await response.json()) as {
        success: boolean;
        data: AuthSessionPayload;
      };

      if (body.success && body.data) {
        useAuthStore.getState().setSession(body.data);
        return true;
      }
      useAuthStore.getState().clearSession();
      return false;
    } catch {
      // Network unreachable — preserve cached offline session so farmer can keep working
      const cached = await getMeta<CachedOfflineSession>(OFFLINE_SESSION_META_KEY);
      if (cached && cached.user && !useAuthStore.getState().user) {
        useAuthStore.getState().restoreOfflineSession(cached);
      }
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  skipAuth?: boolean;
  retryOn401?: boolean;
  skipCache?: boolean;
}

function buildApiError(status: number, json: unknown): ApiClientError {
  const errObj = (json as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;

  if (!errObj && status >= 500) {
    return new ApiClientError(
      status,
      'SERVER_UNREACHABLE',
      'Could not reach the farm server. Make sure the backend API is running and try again.',
    );
  }

  let message = errObj?.message ?? 'Something went wrong. Please try again.';
  if (Array.isArray(errObj?.details) && errObj.details.length > 0) {
    const detailMessages = errObj.details
      .map((d) => (d && typeof d === 'object' && 'message' in d ? String(d.message) : ''))
      .filter(Boolean);
    if (detailMessages.length > 0) {
      message = detailMessages.join(' ');
    }
  }

  return new ApiClientError(
    status,
    errObj?.code ?? 'REQUEST_FAILED',
    message,
    errObj?.details,
  );
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    skipAuth = false,
    retryOn401 = true,
    skipCache = false,
  } = options;

  const authState = useAuthStore.getState();
  const farmId = extractFarmIdFromPath(path);
  const canUseOfflineCache =
    method === 'GET' && !skipCache && Boolean(farmId) && !path.includes('/sync/');
  const cacheKey =
    canUseOfflineCache && farmId
      ? buildQueryCacheKey(authState.user?.id ?? 'anon', farmId, path)
      : null;

  // Fast offline read path: return cached response immediately when offline
  if (cacheKey && (!authState.isOnline || (authState.isOfflineSession && !authState.accessToken))) {
    const cached = await getCachedQuery<T>(cacheKey);
    if (cached) {
      return cached.data;
    }
    throw new ApiClientError(
      0,
      'OFFLINE_NO_CACHE',
      'You are offline and this data has not been saved to this device yet. Connect to the internet once to load it.',
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const token = authState.accessToken;
  if (!skipAuth && token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Graceful network-drop fallback to cached GET data if available
    if (cacheKey) {
      const cached = await getCachedQuery<T>(cacheKey);
      if (cached) {
        return cached.data;
      }
    }
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Could not reach the farm server. Check your internet connection and try again.',
    );
  }

  if (response.status === 401 && !skipAuth && retryOn401) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, retryOn401: false });
    }
  }

  const json = await response.json().catch(() => null);

  if (!response.ok) {
    throw buildApiError(response.status, json);
  }

  const data = (json?.data ?? json) as T;

  if (cacheKey && farmId) {
    void setCachedQuery({
      cacheKey,
      farmId,
      endpoint: path,
      data,
      updatedAt: new Date().toISOString(),
    });
  }

  return data;
}

/**
 * Authenticated binary download helper (PDF / Excel exports) with 401 refresh retry.
 */
export async function apiDownloadBlob(
  path: string,
  fallbackFilename: string,
  retryOn401 = true,
): Promise<{ blob: Blob; filename: string }> {
  const authState = useAuthStore.getState();
  const headers: Record<string, string> = {};
  if (authState.accessToken) {
    headers.Authorization = `Bearer ${authState.accessToken}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: 'GET',
      credentials: 'include',
      headers,
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Could not reach the farm server to export this report. Check your internet connection and try again.',
    );
  }

  if (response.status === 401 && retryOn401) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiDownloadBlob(path, fallbackFilename, false);
    }
  }

  if (!response.ok) {
    const json = await response.json().catch(() => null);
    throw buildApiError(response.status, json);
  }

  const disposition = response.headers?.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;
  const blob = await response.blob();
  return { blob, filename };
}
