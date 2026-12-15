import { PENDING_LOCALE_SYNC_KEY, useAuthStore } from '../stores/authStore';
import { LocaleCode, UserProfile } from '../types/api';
import { ApiClientError, apiRequest, isNetworkApiError } from './apiClient';

export interface LocaleSyncResult {
  synced: boolean;
  queuedOffline: boolean;
  error?: string;
}

function savePendingLocale(locale: LocaleCode | null): void {
  try {
    if (locale) {
      localStorage.setItem(PENDING_LOCALE_SYNC_KEY, locale);
    } else {
      localStorage.removeItem(PENDING_LOCALE_SYNC_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getPendingLocaleSync(): LocaleCode | null {
  try {
    const val = localStorage.getItem(PENDING_LOCALE_SYNC_KEY);
    return val === 'en' || val === 'sw' ? val : null;
  } catch {
    return null;
  }
}

/**
 * Updates UI locale immediately (store, localStorage, document lang, offline session cache)
 * and persists preferredLocale to PATCH /auth/me when the user is signed in.
 */
export async function updatePreferredLocale(nextLocale: LocaleCode): Promise<LocaleSyncResult> {
  const store = useAuthStore.getState();
  store.setLocale(nextLocale);

  const { user, accessToken, isOnline } = useAuthStore.getState();
  if (!user) {
    savePendingLocale(null);
    return { synced: false, queuedOffline: false };
  }

  if (!isOnline || !accessToken) {
    savePendingLocale(nextLocale);
    return { synced: false, queuedOffline: true };
  }

  try {
    const res = await apiRequest<{ user: UserProfile }>('/auth/me', {
      method: 'PATCH',
      body: { preferredLocale: nextLocale },
    });
    savePendingLocale(null);
    if (res?.user) {
      useAuthStore.getState().updateUser(res.user);
    }
    return { synced: true, queuedOffline: false };
  } catch (err) {
    if (isNetworkApiError(err)) {
      savePendingLocale(nextLocale);
      return { synced: false, queuedOffline: true };
    }
    if (
      err instanceof ApiClientError &&
      (err.code === 'SERVER_UNREACHABLE' ||
        err.code === 'DATABASE_UNAVAILABLE' ||
        err.status >= 500)
    ) {
      savePendingLocale(nextLocale);
    }
    const detail =
      err instanceof ApiClientError
        ? `${err.status ? `HTTP ${err.status}: ` : ''}${err.message}`
        : err instanceof Error
          ? err.message
          : 'Unknown error';
    return {
      synced: false,
      queuedOffline: false,
      error: detail,
    };
  }
}

/**
 * Flushes any offline locale switch to PATCH /auth/me once connectivity and auth are restored.
 */
export async function flushPendingLocaleSync(): Promise<boolean> {
  const pending = getPendingLocaleSync();
  if (!pending) return false;

  const { user, accessToken, isOnline } = useAuthStore.getState();
  if (!user || !accessToken || !isOnline) return false;

  try {
    const res = await apiRequest<{ user: UserProfile }>('/auth/me', {
      method: 'PATCH',
      body: { preferredLocale: pending },
    });
    savePendingLocale(null);
    if (res?.user) {
      useAuthStore.getState().updateUser(res.user);
    }
    return true;
  } catch {
    return false;
  }
}
