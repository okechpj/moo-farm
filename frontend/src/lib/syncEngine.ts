import { QueryClient } from '@tanstack/react-query';
import {
  buildQueryCacheKey,
  deleteOutboxItem,
  getCachedQuery,
  getMeta,
  listOutboxItems,
  putOutboxItem,
  setCachedQuery,
  SyncOutboxItem,
  updateOutboxItem,
  upsertPulledEntities,
} from '../db/localDb';
import { useAuthStore } from '../stores/authStore';
import { getLastSyncMetaKey, useSyncStore } from '../stores/syncStore';
import {
  SyncEntityType,
  SyncMutationPushItem,
  SyncOperationType,
  SyncPullResponse,
  SyncPushResponse,
} from '../types/api';
import { apiRequest, isNetworkApiError, tryRefreshSession } from './apiClient';

const DEVICE_ID_STORAGE_KEY = 'moo_device_id';

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC 4122 v4 fallback for environments without crypto.randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = `web-${generateClientUuid()}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `web-${generateClientUuid()}`;
  }
}

/**
 * Updates a cached GET endpoint in IndexedDB so optimistic offline changes survive page reloads.
 */
export async function patchCachedEndpoint<T>(
  farmId: string,
  endpoint: string,
  updater: (current: T | null) => T | null,
): Promise<void> {
  const userId = useAuthStore.getState().user?.id ?? 'anon';
  const cacheKey = buildQueryCacheKey(userId, farmId, endpoint);
  const existing = await getCachedQuery<T>(cacheKey);
  const next = updater(existing?.data ?? null);
  if (next === null) return;

  await setCachedQuery({
    cacheKey,
    farmId,
    endpoint,
    data: next,
    updatedAt: new Date().toISOString(),
  });
}

export interface OfflineMutationOptions<TResponse> {
  farmId: string;
  entityType: SyncEntityType;
  operation: SyncOperationType;
  entityId?: string;
  baseVersion?: number;
  payload: Record<string, unknown>;
  label: string;
  onlineRequest: (entityId: string) => Promise<TResponse>;
  onOptimisticQueue?: (entityId: string) => Promise<void> | void;
}

export interface OfflineMutationOutcome<TResponse> {
  queued: boolean;
  entityId: string;
  clientMutationId?: string;
  data?: TResponse;
}

/**
 * Executes a farm mutation immediately when online, or seamlessly queues it in Dexie's
 * syncOutbox when offline (or when the network drops mid-request).
 */
export async function executeOfflineAwareMutation<TResponse>(
  options: OfflineMutationOptions<TResponse>,
): Promise<OfflineMutationOutcome<TResponse>> {
  const entityId = options.entityId ?? generateClientUuid();
  const auth = useAuthStore.getState();

  const shouldTryOnline = auth.isOnline && Boolean(auth.accessToken);
  if (shouldTryOnline) {
    try {
      const data = await options.onlineRequest(entityId);
      return { queued: false, entityId, data };
    } catch (err) {
      if (!isNetworkApiError(err)) {
        throw err;
      }
      // Network dropped mid-request: fall through to local offline queueing
    }
  }

  const clientMutationId = generateClientUuid();
  const item: SyncOutboxItem = {
    clientMutationId,
    farmId: options.farmId,
    entityType: options.entityType,
    entityId,
    operation: options.operation,
    payload: options.payload,
    baseVersion: options.baseVersion,
    label: options.label,
    status: 'PENDING_SYNC',
    retryCount: 0,
    createdAt: new Date().toISOString(),
  };

  await putOutboxItem(item);
  await options.onOptimisticQueue?.(entityId);
  await useSyncStore.getState().refreshOutbox(options.farmId);

  return { queued: true, entityId, clientMutationId };
}

export interface SyncRunSummary {
  ran: boolean;
  applied: number;
  conflicts: number;
  rejected: number;
  pulledCount: number;
}

let inFlightSync: Promise<SyncRunSummary> | null = null;

function invalidateFarmQueries(queryClient: QueryClient, farmId: string): void {
  const keys = [
    ['farm-dashboard', farmId],
    ['animals', farmId],
    ['milk-records', farmId],
    ['milk-summary', farmId],
    ['milk-supply-balance', farmId],
    ['customers', farmId],
    ['deliveries-checklist', farmId],
    ['payments', farmId],
    ['health-summary', farmId],
    ['health-check-ins', farmId],
    ['health-treatments', farmId],
    ['health-vaccinations', farmId],
    ['finance-summary', farmId],
    ['finance-expenses', farmId],
    ['finance-other-income', farmId],
    ['feed-summary', farmId],
    ['feed-items', farmId],
    ['feed-logs', farmId],
    ['feed-movements', farmId],
    ['breeding-summary', farmId],
    ['breeding-records', farmId],
    ['tasks-summary', farmId],
    ['tasks-list', farmId],
    ['sync-history', farmId],
  ];
  for (const key of keys) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

function extractErrorMessage(details: Record<string, unknown> | null | undefined, fallback: string): string {
  if (details && typeof details.message === 'string' && details.message.trim().length > 0) {
    return details.message;
  }
  return fallback;
}

/**
 * Flushes all pending/retriable offline mutations for the farm to POST /farms/:farmId/sync,
 * then pulls fresh server updates via GET /farms/:farmId/sync/pull.
 */
export async function syncFarmNow(
  farmId: string,
  queryClient?: QueryClient,
  options?: { skipPull?: boolean; minPullIntervalMs?: number },
): Promise<SyncRunSummary> {
  if (!farmId) {
    return { ran: false, applied: 0, conflicts: 0, rejected: 0, pulledCount: 0 };
  }

  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    const auth = useAuthStore.getState();
    const syncStore = useSyncStore.getState();

    if (!auth.isOnline) {
      return { ran: false, applied: 0, conflicts: 0, rejected: 0, pulledCount: 0 };
    }

    syncStore.setSyncing(true);
    syncStore.setLastSyncError(null);

    try {
      // If we resumed from an offline session without an access token, refresh auth first
      if (!useAuthStore.getState().accessToken) {
        const refreshed = await tryRefreshSession();
        if (!refreshed || !useAuthStore.getState().accessToken) {
          useSyncStore
            .getState()
            .setLastSyncError('Reconnect or sign in again to sync queued changes.');
          return { ran: false, applied: 0, conflicts: 0, rejected: 0, pulledCount: 0 };
        }
      }

      const allItems = await listOutboxItems(farmId);
      const pendingItems = allItems.filter(
        (item) => item.status === 'PENDING_SYNC' || item.status === 'SYNC_FAILED',
      );

      let applied = 0;
      let conflicts = 0;
      let rejected = 0;
      let latestServerTime: string | null = null;

      // Push mutations in chunks of 100 (FIFO)
      const deviceId = getDeviceId();
      for (let i = 0; i < pendingItems.length; i += 100) {
        const chunk = pendingItems.slice(i, i + 100);
        const mutationsPayload: SyncMutationPushItem[] = chunk.map((item) => ({
          clientMutationId: item.clientMutationId,
          entityType: item.entityType,
          entityId: item.entityId,
          operation: item.operation,
          baseVersion: item.baseVersion,
          payload: item.payload,
          clientCreatedAt: item.createdAt,
        }));

        const pushRes = await apiRequest<SyncPushResponse>(`/farms/${farmId}/sync`, {
          method: 'POST',
          body: {
            deviceId,
            mutations: mutationsPayload,
          },
          skipCache: true,
        });

        latestServerTime = pushRes.serverTime;

        const chunkById = new Map(chunk.map((c) => [c.clientMutationId, c]));
        for (const result of pushRes.results) {
          const localItem = chunkById.get(result.clientMutationId);
          if (result.status === 'APPLIED') {
            applied += 1;
            await deleteOutboxItem(result.clientMutationId);
          } else if (result.status === 'CONFLICT') {
            conflicts += 1;
            await updateOutboxItem(result.clientMutationId, {
              status: 'CONFLICT',
              retryCount: (localItem?.retryCount ?? 0) + 1,
              lastError: extractErrorMessage(
                result.conflictDetails,
                'Record changed on another device before syncing.',
              ),
              conflictDetails: result.conflictDetails ?? null,
            });
          } else {
            rejected += 1;
            await updateOutboxItem(result.clientMutationId, {
              status: 'SYNC_FAILED',
              retryCount: (localItem?.retryCount ?? 0) + 1,
              lastError: extractErrorMessage(
                result.conflictDetails,
                'Server could not apply this change.',
              ),
              conflictDetails: result.conflictDetails ?? null,
            });
          }
        }
      }

      // Pull incremental/snapshot entities into local Dexie stores
      let pulledCount = 0;
      const prevSince = await getMeta<string>(getLastSyncMetaKey(farmId));
      const minPullIntervalMs = options?.minPullIntervalMs ?? 0;
      const recentlySynced =
        minPullIntervalMs > 0 &&
        prevSince !== null &&
        Date.now() - new Date(prevSince).getTime() < minPullIntervalMs;

      if (!options?.skipPull && !(pendingItems.length === 0 && recentlySynced)) {
        try {
          const query = prevSince
            ? `?since=${encodeURIComponent(prevSince)}`
            : '';
          const pullRes = await apiRequest<SyncPullResponse>(
            `/farms/${farmId}/sync/pull${query}`,
            { method: 'GET', skipCache: true },
          );
          await upsertPulledEntities(pullRes.changes);
          pulledCount =
            pullRes.changes.animals.length +
            pullRes.changes.milkRecords.length +
            pullRes.changes.customers.length +
            pullRes.changes.deliveries.length +
            pullRes.changes.payments.length +
            (pullRes.changes.healthCheckIns?.length ?? 0) +
            (pullRes.changes.vaccinations?.length ?? 0) +
            (pullRes.changes.treatments?.length ?? 0) +
            (pullRes.changes.expenses?.length ?? 0) +
            (pullRes.changes.otherIncomes?.length ?? 0) +
            (pullRes.changes.feedItems?.length ?? 0) +
            (pullRes.changes.feedingLogs?.length ?? 0) +
            (pullRes.changes.breedingRecords?.length ?? 0) +
            (pullRes.changes.tasks?.length ?? 0);
          latestServerTime = pullRes.serverTime;
        } catch {
          // Pull failure should not erase successful push progress
        }
      }

      if (latestServerTime) {
        await useSyncStore.getState().setLastSyncedAt(farmId, latestServerTime);
      }

      await useSyncStore.getState().refreshOutbox(farmId);

      if (queryClient && (applied > 0 || pulledCount > 0)) {
        invalidateFarmQueries(queryClient, farmId);
      }

      return { ran: true, applied, conflicts, rejected, pulledCount };
    } catch (err) {
      if (!isNetworkApiError(err)) {
        useSyncStore
          .getState()
          .setLastSyncError(err instanceof Error ? err.message : 'Sync failed.');
      }
      await useSyncStore.getState().refreshOutbox(farmId);
      return { ran: false, applied: 0, conflicts: 0, rejected: 0, pulledCount: 0 };
    } finally {
      useSyncStore.getState().setSyncing(false);
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}

export async function retryOutboxMutation(
  clientMutationId: string,
  farmId: string,
  queryClient?: QueryClient,
): Promise<SyncRunSummary> {
  await updateOutboxItem(clientMutationId, {
    status: 'PENDING_SYNC',
    lastError: undefined,
    conflictDetails: null,
  });
  await useSyncStore.getState().refreshOutbox(farmId);
  return syncFarmNow(farmId, queryClient);
}

export async function dismissOutboxMutation(
  clientMutationId: string,
  farmId: string,
  queryClient?: QueryClient,
): Promise<void> {
  await deleteOutboxItem(clientMutationId);
  await useSyncStore.getState().refreshOutbox(farmId);
  if (queryClient) {
    invalidateFarmQueries(queryClient, farmId);
  }
}
