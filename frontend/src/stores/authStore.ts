import { create } from 'zustand';
import { clearOfflineCachesOnLogout, setMeta } from '../db/localDb';
import {
  AuthSessionPayload,
  ConfigurablePermission,
  FarmMembership,
  LocaleCode,
  UserProfile,
} from '../types/api';

const ACTIVE_FARM_STORAGE_KEY = 'moo_active_farm_id';
const LOCALE_STORAGE_KEY = 'moo_locale';
export const PENDING_LOCALE_SYNC_KEY = 'moo_pending_locale_sync';
export const OFFLINE_SESSION_META_KEY = 'offline_session';

export interface CachedOfflineSession {
  user: UserProfile;
  memberships: FarmMembership[];
  configurablePermissions: ConfigurablePermission[];
}

interface AuthState {
  accessToken: string | null;
  user: UserProfile | null;
  memberships: FarmMembership[];
  activeFarmId: string | null;
  configurablePermissions: ConfigurablePermission[];
  locale: LocaleCode;
  isOnline: boolean;
  isBootstrapping: boolean;
  isOfflineSession: boolean;

  setSession: (payload: AuthSessionPayload) => void;
  restoreOfflineSession: (payload: CachedOfflineSession) => void;
  updateUser: (user: UserProfile) => void;
  updateMemberships: (memberships: FarmMembership[]) => void;
  setActiveFarmId: (farmId: string) => void;
  setLocale: (locale: LocaleCode) => void;
  setOnline: (online: boolean) => void;
  setBootstrapping: (bootstrapping: boolean) => void;
  clearSession: () => void;

  getActiveMembership: () => FarmMembership | null;
  hasPermission: (permissionKey: string) => boolean;
}

function loadSavedLocale(): LocaleCode {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    return saved === 'sw' ? 'sw' : 'en';
  } catch {
    return 'en';
  }
}

function loadPendingLocaleSync(): LocaleCode | null {
  try {
    const pending = localStorage.getItem(PENDING_LOCALE_SYNC_KEY);
    return pending === 'en' || pending === 'sw' ? pending : null;
  } catch {
    return null;
  }
}

function persistLocaleDomAndStorage(locale: LocaleCode): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

function resolveSessionLocale(preferredLocale: string | undefined, fallback: LocaleCode): LocaleCode {
  const pending = loadPendingLocaleSync();
  if (pending) return pending;
  if (preferredLocale === 'sw' || preferredLocale === 'en') {
    return preferredLocale;
  }
  return fallback;
}

function loadSavedFarmId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_FARM_STORAGE_KEY);
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  accessToken: null,
  user: null,
  memberships: [],
  activeFarmId: loadSavedFarmId(),
  configurablePermissions: [],
  locale: loadSavedLocale(),
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isBootstrapping: true,
  isOfflineSession: false,

  setSession: (payload) => {
    const savedFarmId = get().activeFarmId ?? loadSavedFarmId();
    const validSaved = payload.memberships.find((m) => m.farmId === savedFarmId);
    const nextFarmId = validSaved?.farmId ?? payload.memberships[0]?.farmId ?? null;

    if (nextFarmId) {
      try {
        localStorage.setItem(ACTIVE_FARM_STORAGE_KEY, nextFarmId);
      } catch {
        // Ignore storage errors in private browsing
      }
    }

    const nextLocale = resolveSessionLocale(payload.user.preferredLocale, get().locale);
    persistLocaleDomAndStorage(nextLocale);

    const syncedUser: UserProfile =
      payload.user.preferredLocale === nextLocale
        ? payload.user
        : { ...payload.user, preferredLocale: nextLocale };

    set({
      accessToken: payload.accessToken,
      user: syncedUser,
      memberships: payload.memberships,
      activeFarmId: nextFarmId,
      configurablePermissions: payload.configurablePermissions,
      locale: nextLocale,
      isBootstrapping: false,
      isOfflineSession: false,
    });

    // Persist non-sensitive session profile in IndexedDB so reopening the PWA offline keeps farm access
    void setMeta(OFFLINE_SESSION_META_KEY, {
      user: syncedUser,
      memberships: payload.memberships,
      configurablePermissions: payload.configurablePermissions,
    } satisfies CachedOfflineSession);
  },

  restoreOfflineSession: (payload) => {
    const savedFarmId = get().activeFarmId ?? loadSavedFarmId();
    const validSaved = payload.memberships.find((m) => m.farmId === savedFarmId);
    const nextFarmId = validSaved?.farmId ?? payload.memberships[0]?.farmId ?? null;

    const nextLocale = resolveSessionLocale(payload.user.preferredLocale, get().locale);
    persistLocaleDomAndStorage(nextLocale);

    set({
      accessToken: null,
      user: { ...payload.user, preferredLocale: nextLocale },
      memberships: payload.memberships,
      activeFarmId: nextFarmId,
      configurablePermissions: payload.configurablePermissions,
      locale: nextLocale,
      isBootstrapping: false,
      isOfflineSession: true,
    });
  },

  updateUser: (user) => {
    const nextLocale = resolveSessionLocale(user.preferredLocale, get().locale);
    persistLocaleDomAndStorage(nextLocale);

    const { memberships, configurablePermissions } = get();
    set({ user, locale: nextLocale });
    void setMeta(OFFLINE_SESSION_META_KEY, {
      user,
      memberships,
      configurablePermissions,
    } satisfies CachedOfflineSession);
  },

  updateMemberships: (memberships) => {
    const current = get().activeFarmId;
    const stillValid = memberships.find((m) => m.farmId === current);
    const nextFarmId = stillValid?.farmId ?? memberships[0]?.farmId ?? null;

    if (nextFarmId) {
      try {
        localStorage.setItem(ACTIVE_FARM_STORAGE_KEY, nextFarmId);
      } catch {
        // ignore
      }
    } else {
      try {
        localStorage.removeItem(ACTIVE_FARM_STORAGE_KEY);
      } catch {
        // ignore
      }
    }

    set({ memberships, activeFarmId: nextFarmId });

    const { user, configurablePermissions } = get();
    if (user) {
      void setMeta(OFFLINE_SESSION_META_KEY, {
        user,
        memberships,
        configurablePermissions,
      } satisfies CachedOfflineSession);
    }
  },

  setActiveFarmId: (farmId) => {
    try {
      localStorage.setItem(ACTIVE_FARM_STORAGE_KEY, farmId);
    } catch {
      // ignore
    }
    set({ activeFarmId: farmId });
  },

  setLocale: (locale) => {
    persistLocaleDomAndStorage(locale);
    const { user, memberships, configurablePermissions } = get();
    const updatedUser = user ? { ...user, preferredLocale: locale } : null;
    set({ locale, user: updatedUser });
    if (updatedUser) {
      void setMeta(OFFLINE_SESSION_META_KEY, {
        user: updatedUser,
        memberships,
        configurablePermissions,
      } satisfies CachedOfflineSession);
    }
  },

  setOnline: (isOnline) => set({ isOnline }),
  setBootstrapping: (isBootstrapping) => set({ isBootstrapping }),

  clearSession: () => {
    try {
      localStorage.removeItem(PENDING_LOCALE_SYNC_KEY);
    } catch {
      // ignore
    }
    set({
      accessToken: null,
      user: null,
      memberships: [],
      activeFarmId: null,
      isBootstrapping: false,
      isOfflineSession: false,
    });
    void clearOfflineCachesOnLogout();
  },

  getActiveMembership: () => {
    const { memberships, activeFarmId } = get();
    if (!memberships.length) return null;
    return memberships.find((m) => m.farmId === activeFarmId) ?? memberships[0];
  },

  hasPermission: (permissionKey) => {
    const active = get().getActiveMembership();
    if (!active) return false;
    return active.permissions.includes(permissionKey);
  },
}));
