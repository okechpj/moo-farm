import { create } from 'zustand';
import { getMeta, listOutboxItems, setMeta, SyncOutboxItem } from '../db/localDb';

export function getLastSyncMetaKey(farmId: string): string {
  return `last_synced_at:${farmId}`;
}

interface SyncState {
  items: SyncOutboxItem[];
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  drawerOpen: boolean;

  refreshOutbox: (farmId: string | null) => Promise<void>;
  setSyncing: (syncing: boolean) => void;
  setLastSyncedAt: (farmId: string, iso: string) => Promise<void>;
  setLastSyncError: (error: string | null) => void;
  setDrawerOpen: (open: boolean) => void;
  reset: () => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  items: [],
  isSyncing: false,
  lastSyncedAt: null,
  lastSyncError: null,
  drawerOpen: false,

  refreshOutbox: async (farmId) => {
    if (!farmId) {
      set({ items: [], lastSyncedAt: null });
      return;
    }
    const [items, lastSyncedAt] = await Promise.all([
      listOutboxItems(farmId),
      getMeta<string>(getLastSyncMetaKey(farmId)),
    ]);
    set({ items, lastSyncedAt });
  },

  setSyncing: (isSyncing) => set({ isSyncing }),

  setLastSyncedAt: async (farmId, iso) => {
    await setMeta(getLastSyncMetaKey(farmId), iso);
    set({ lastSyncedAt: iso });
  },

  setLastSyncError: (lastSyncError) => set({ lastSyncError }),
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),

  reset: () =>
    set({
      items: [],
      isSyncing: false,
      lastSyncedAt: null,
      lastSyncError: null,
      drawerOpen: false,
    }),
}));
