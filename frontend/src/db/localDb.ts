import Dexie, { Table } from 'dexie';
import {
  AnimalItem,
  CustomerItem,
  MilkDeliveryItem,
  MilkRecordItem,
  PaymentItem,
  SyncEntityType,
  SyncOperationType,
  SyncPullResponse,
} from '../types/api';

export type LocalSyncStatus = 'LOCAL_ONLY' | 'PENDING_SYNC' | 'SYNCED' | 'SYNC_FAILED' | 'CONFLICT';

export interface SyncOutboxItem {
  clientMutationId: string;
  farmId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  payload: Record<string, unknown>;
  baseVersion?: number;
  label: string;
  status: LocalSyncStatus;
  retryCount: number;
  lastError?: string;
  conflictDetails?: Record<string, unknown> | null;
  createdAt: string;
}

export interface LocalMetaEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface CachedQueryEntry<T = unknown> {
  cacheKey: string;
  farmId: string;
  endpoint: string;
  data: T;
  updatedAt: string;
}

/**
 * IndexedDB database using Dexie.js.
 * - v1: syncOutbox + meta
 * - v2: adds queryCache for offline GET reads and normalized entity tables for /sync/pull
 */
class MooFarmLocalDb extends Dexie {
  syncOutbox!: Table<SyncOutboxItem, string>;
  meta!: Table<LocalMetaEntry, string>;
  queryCache!: Table<CachedQueryEntry, string>;
  animals!: Table<AnimalItem, string>;
  milkRecords!: Table<MilkRecordItem, string>;
  customers!: Table<CustomerItem, string>;
  deliveries!: Table<MilkDeliveryItem, string>;
  payments!: Table<PaymentItem, string>;

  constructor() {
    super('moo-farm-local-v1');
    this.version(1).stores({
      syncOutbox: 'clientMutationId, farmId, entityType, status, createdAt',
      meta: 'key',
    });
    this.version(2).stores({
      syncOutbox: 'clientMutationId, farmId, entityType, entityId, status, createdAt',
      meta: 'key',
      queryCache: 'cacheKey, farmId, updatedAt',
      animals: 'id, farmId, status, archivedAt',
      milkRecords: 'id, farmId, animalId, recordDate',
      customers: 'id, farmId, status',
      deliveries: 'id, farmId, customerId, deliveryDate',
      payments: 'id, farmId, customerId, paymentDate',
    });
  }
}

export const localDb = new MooFarmLocalDb();

// In-memory fallback used automatically when IndexedDB is unavailable (e.g. jsdom tests or private mode)
const memOutbox = new Map<string, SyncOutboxItem>();
const memMeta = new Map<string, LocalMetaEntry>();
const memQueryCache = new Map<string, CachedQueryEntry>();
const memEntities = {
  animals: new Map<string, AnimalItem>(),
  milkRecords: new Map<string, MilkRecordItem>(),
  customers: new Map<string, CustomerItem>(),
  deliveries: new Map<string, MilkDeliveryItem>(),
  payments: new Map<string, PaymentItem>(),
};

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function buildQueryCacheKey(userId: string, farmId: string, endpoint: string): string {
  return `${userId}::${farmId}::${endpoint}`;
}

export async function getCachedQuery<T>(cacheKey: string): Promise<CachedQueryEntry<T> | null> {
  if (!hasIndexedDb()) {
    return (memQueryCache.get(cacheKey) as CachedQueryEntry<T> | undefined) ?? null;
  }
  try {
    const entry = await localDb.queryCache.get(cacheKey);
    return (entry as CachedQueryEntry<T> | undefined) ?? null;
  } catch {
    return (memQueryCache.get(cacheKey) as CachedQueryEntry<T> | undefined) ?? null;
  }
}

export async function setCachedQuery<T>(entry: CachedQueryEntry<T>): Promise<void> {
  memQueryCache.set(entry.cacheKey, entry);
  if (!hasIndexedDb()) return;
  try {
    await localDb.queryCache.put(entry);
  } catch {
    // Keep memory cache as fallback if storage quota exceeded
  }
}

export async function getMeta<T>(key: string): Promise<T | null> {
  if (!hasIndexedDb()) {
    const entry = memMeta.get(key);
    return entry ? (entry.value as T) : null;
  }
  try {
    const entry = await localDb.meta.get(key);
    return entry ? (entry.value as T) : null;
  } catch {
    const entry = memMeta.get(key);
    return entry ? (entry.value as T) : null;
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const entry: LocalMetaEntry = {
    key,
    value,
    updatedAt: new Date().toISOString(),
  };
  memMeta.set(key, entry);
  if (!hasIndexedDb()) return;
  try {
    await localDb.meta.put(entry);
  } catch {
    // Fallback already stored in memory
  }
}

export async function deleteMeta(key: string): Promise<void> {
  memMeta.delete(key);
  if (!hasIndexedDb()) return;
  try {
    await localDb.meta.delete(key);
  } catch {
    // ignore
  }
}

export async function putOutboxItem(item: SyncOutboxItem): Promise<void> {
  memOutbox.set(item.clientMutationId, item);
  if (!hasIndexedDb()) return;
  try {
    await localDb.syncOutbox.put(item);
  } catch {
    // Fallback already stored in memory
  }
}

export async function listOutboxItems(farmId?: string): Promise<SyncOutboxItem[]> {
  if (!hasIndexedDb()) {
    const all = Array.from(memOutbox.values());
    const filtered = farmId ? all.filter((i) => i.farmId === farmId) : all;
    return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  try {
    const rows = farmId
      ? await localDb.syncOutbox.where('farmId').equals(farmId).toArray()
      : await localDb.syncOutbox.toArray();
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    const all = Array.from(memOutbox.values());
    const filtered = farmId ? all.filter((i) => i.farmId === farmId) : all;
    return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}

export async function updateOutboxItem(
  clientMutationId: string,
  patch: Partial<SyncOutboxItem>,
): Promise<void> {
  const existingMem = memOutbox.get(clientMutationId);
  if (existingMem) {
    memOutbox.set(clientMutationId, { ...existingMem, ...patch });
  }
  if (!hasIndexedDb()) return;
  try {
    await localDb.syncOutbox.update(clientMutationId, patch);
  } catch {
    // ignore
  }
}

export async function deleteOutboxItem(clientMutationId: string): Promise<void> {
  memOutbox.delete(clientMutationId);
  if (!hasIndexedDb()) return;
  try {
    await localDb.syncOutbox.delete(clientMutationId);
  } catch {
    // ignore
  }
}

export async function upsertPulledEntities(
  changes: SyncPullResponse['changes'],
): Promise<void> {
  for (const a of changes.animals) memEntities.animals.set(a.id, a);
  for (const m of changes.milkRecords) memEntities.milkRecords.set(m.id, m);
  for (const c of changes.customers) memEntities.customers.set(c.id, c);
  for (const d of changes.deliveries) memEntities.deliveries.set(d.id, d);
  for (const p of changes.payments) memEntities.payments.set(p.id, p);

  if (!hasIndexedDb()) return;
  try {
    await localDb.transaction(
      'rw',
      [
        localDb.animals,
        localDb.milkRecords,
        localDb.customers,
        localDb.deliveries,
        localDb.payments,
      ],
      async () => {
        if (changes.animals.length > 0) await localDb.animals.bulkPut(changes.animals);
        if (changes.milkRecords.length > 0) await localDb.milkRecords.bulkPut(changes.milkRecords);
        if (changes.customers.length > 0) await localDb.customers.bulkPut(changes.customers);
        if (changes.deliveries.length > 0) await localDb.deliveries.bulkPut(changes.deliveries);
        if (changes.payments.length > 0) await localDb.payments.bulkPut(changes.payments);
      },
    );
  } catch {
    // Keep memory copy
  }
}

export async function clearOfflineCachesOnLogout(): Promise<void> {
  memQueryCache.clear();
  memEntities.animals.clear();
  memEntities.milkRecords.clear();
  memEntities.customers.clear();
  memEntities.deliveries.clear();
  memEntities.payments.clear();
  memMeta.delete('offline_session');

  if (!hasIndexedDb()) return;
  try {
    await localDb.transaction(
      'rw',
      [
        localDb.queryCache,
        localDb.meta,
        localDb.animals,
        localDb.milkRecords,
        localDb.customers,
        localDb.deliveries,
        localDb.payments,
      ],
      async () => {
        await localDb.queryCache.clear();
        await localDb.meta.delete('offline_session');
        await localDb.animals.clear();
        await localDb.milkRecords.clear();
        await localDb.customers.clear();
        await localDb.deliveries.clear();
        await localDb.payments.clear();
      },
    );
  } catch {
    // ignore
  }
}

export async function resetAllOfflineStorageForTests(): Promise<void> {
  memOutbox.clear();
  memMeta.clear();
  memQueryCache.clear();
  memEntities.animals.clear();
  memEntities.milkRecords.clear();
  memEntities.customers.clear();
  memEntities.deliveries.clear();
  memEntities.payments.clear();

  if (!hasIndexedDb()) return;
  try {
    await localDb.transaction(
      'rw',
      [
        localDb.syncOutbox,
        localDb.meta,
        localDb.queryCache,
        localDb.animals,
        localDb.milkRecords,
        localDb.customers,
        localDb.deliveries,
        localDb.payments,
      ],
      async () => {
        await localDb.syncOutbox.clear();
        await localDb.meta.clear();
        await localDb.queryCache.clear();
        await localDb.animals.clear();
        await localDb.milkRecords.clear();
        await localDb.customers.clear();
        await localDb.deliveries.clear();
        await localDb.payments.clear();
      },
    );
  } catch {
    // ignore
  }
}
