import Dexie, { Table } from 'dexie';
import {
  AnimalItem,
  BreedingRecordItem,
  CustomerItem,
  FarmExpenseItem,
  FarmTaskItem,
  FeedItem,
  FeedingLogItem,
  HealthCheckInItem,
  HealthTreatmentItem,
  MilkDeliveryItem,
  MilkRecordItem,
  OtherIncomeItem,
  PaymentItem,
  SyncEntityType,
  SyncOperationType,
  SyncPullResponse,
  VaccinationItem,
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
  healthCheckIns!: Table<HealthCheckInItem, string>;
  vaccinations!: Table<VaccinationItem, string>;
  treatments!: Table<HealthTreatmentItem, string>;
  expenses!: Table<FarmExpenseItem, string>;
  otherIncomes!: Table<OtherIncomeItem, string>;
  feedItems!: Table<FeedItem, string>;
  feedingLogs!: Table<FeedingLogItem, string>;
  breedingRecords!: Table<BreedingRecordItem, string>;
  tasks!: Table<FarmTaskItem, string>;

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
    this.version(3).stores({
      syncOutbox: 'clientMutationId, farmId, entityType, entityId, status, createdAt',
      meta: 'key',
      queryCache: 'cacheKey, farmId, updatedAt',
      animals: 'id, farmId, status, archivedAt',
      milkRecords: 'id, farmId, animalId, recordDate',
      customers: 'id, farmId, status',
      deliveries: 'id, farmId, customerId, deliveryDate',
      payments: 'id, farmId, customerId, paymentDate',
      healthCheckIns: 'id, farmId, animalId, checkInDate',
      vaccinations: 'id, farmId, animalId, administeredDate',
      treatments: 'id, farmId, animalId, treatmentDate',
      expenses: 'id, farmId, expenseDate, category',
      otherIncomes: 'id, farmId, incomeDate, category',
      feedItems: 'id, farmId, category',
      feedingLogs: 'id, farmId, feedItemId, animalId, feedingDate',
    });
    this.version(4).stores({
      syncOutbox: 'clientMutationId, farmId, entityType, entityId, status, createdAt',
      meta: 'key',
      queryCache: 'cacheKey, farmId, updatedAt',
      animals: 'id, farmId, status, archivedAt',
      milkRecords: 'id, farmId, animalId, recordDate',
      customers: 'id, farmId, status',
      deliveries: 'id, farmId, customerId, deliveryDate',
      payments: 'id, farmId, customerId, paymentDate',
      healthCheckIns: 'id, farmId, animalId, checkInDate',
      vaccinations: 'id, farmId, animalId, administeredDate',
      treatments: 'id, farmId, animalId, treatmentDate',
      expenses: 'id, farmId, expenseDate, category',
      otherIncomes: 'id, farmId, incomeDate, category',
      feedItems: 'id, farmId, category',
      feedingLogs: 'id, farmId, feedItemId, animalId, feedingDate',
      breedingRecords: 'id, farmId, animalId, eventDate, expectedCalvingDate',
    });
    this.version(5).stores({
      syncOutbox: 'clientMutationId, farmId, entityType, entityId, status, createdAt',
      meta: 'key',
      queryCache: 'cacheKey, farmId, updatedAt',
      animals: 'id, farmId, status, archivedAt',
      milkRecords: 'id, farmId, animalId, recordDate',
      customers: 'id, farmId, status',
      deliveries: 'id, farmId, customerId, deliveryDate',
      payments: 'id, farmId, customerId, paymentDate',
      healthCheckIns: 'id, farmId, animalId, checkInDate',
      vaccinations: 'id, farmId, animalId, administeredDate',
      treatments: 'id, farmId, animalId, treatmentDate',
      expenses: 'id, farmId, expenseDate, category',
      otherIncomes: 'id, farmId, incomeDate, category',
      feedItems: 'id, farmId, category',
      feedingLogs: 'id, farmId, feedItemId, animalId, feedingDate',
      breedingRecords: 'id, farmId, animalId, eventDate, expectedCalvingDate',
      tasks: 'id, farmId, status, assignedToId, dueDate',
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
  healthCheckIns: new Map<string, HealthCheckInItem>(),
  vaccinations: new Map<string, VaccinationItem>(),
  treatments: new Map<string, HealthTreatmentItem>(),
  expenses: new Map<string, FarmExpenseItem>(),
  otherIncomes: new Map<string, OtherIncomeItem>(),
  feedItems: new Map<string, FeedItem>(),
  feedingLogs: new Map<string, FeedingLogItem>(),
  breedingRecords: new Map<string, BreedingRecordItem>(),
  tasks: new Map<string, FarmTaskItem>(),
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
  for (const hc of changes.healthCheckIns ?? []) memEntities.healthCheckIns.set(hc.id, hc);
  for (const v of changes.vaccinations ?? []) memEntities.vaccinations.set(v.id, v);
  for (const tr of changes.treatments ?? []) memEntities.treatments.set(tr.id, tr);
  for (const ex of changes.expenses ?? []) memEntities.expenses.set(ex.id, ex);
  for (const inc of changes.otherIncomes ?? []) memEntities.otherIncomes.set(inc.id, inc);
  for (const fi of changes.feedItems ?? []) memEntities.feedItems.set(fi.id, fi);
  for (const fl of changes.feedingLogs ?? []) memEntities.feedingLogs.set(fl.id, fl);
  for (const br of changes.breedingRecords ?? []) memEntities.breedingRecords.set(br.id, br);
  for (const tk of changes.tasks ?? []) memEntities.tasks.set(tk.id, tk);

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
        localDb.healthCheckIns,
        localDb.vaccinations,
        localDb.treatments,
        localDb.expenses,
        localDb.otherIncomes,
        localDb.feedItems,
        localDb.feedingLogs,
        localDb.breedingRecords,
        localDb.tasks,
      ],
      async () => {
        if (changes.animals.length > 0) await localDb.animals.bulkPut(changes.animals);
        if (changes.milkRecords.length > 0) await localDb.milkRecords.bulkPut(changes.milkRecords);
        if (changes.customers.length > 0) await localDb.customers.bulkPut(changes.customers);
        if (changes.deliveries.length > 0) await localDb.deliveries.bulkPut(changes.deliveries);
        if (changes.payments.length > 0) await localDb.payments.bulkPut(changes.payments);
        if (changes.healthCheckIns?.length) await localDb.healthCheckIns.bulkPut(changes.healthCheckIns);
        if (changes.vaccinations?.length) await localDb.vaccinations.bulkPut(changes.vaccinations);
        if (changes.treatments?.length) await localDb.treatments.bulkPut(changes.treatments);
        if (changes.expenses?.length) await localDb.expenses.bulkPut(changes.expenses);
        if (changes.otherIncomes?.length) await localDb.otherIncomes.bulkPut(changes.otherIncomes);
        if (changes.feedItems?.length) await localDb.feedItems.bulkPut(changes.feedItems);
        if (changes.feedingLogs?.length) await localDb.feedingLogs.bulkPut(changes.feedingLogs);
        if (changes.breedingRecords?.length)
          await localDb.breedingRecords.bulkPut(changes.breedingRecords);
        if (changes.tasks?.length) await localDb.tasks.bulkPut(changes.tasks);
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
  memEntities.healthCheckIns.clear();
  memEntities.vaccinations.clear();
  memEntities.treatments.clear();
  memEntities.expenses.clear();
  memEntities.otherIncomes.clear();
  memEntities.feedItems.clear();
  memEntities.feedingLogs.clear();
  memEntities.breedingRecords.clear();
  memEntities.tasks.clear();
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
        localDb.healthCheckIns,
        localDb.vaccinations,
        localDb.treatments,
        localDb.expenses,
        localDb.otherIncomes,
        localDb.feedItems,
        localDb.feedingLogs,
        localDb.breedingRecords,
        localDb.tasks,
      ],
      async () => {
        await localDb.queryCache.clear();
        await localDb.meta.delete('offline_session');
        await localDb.animals.clear();
        await localDb.milkRecords.clear();
        await localDb.customers.clear();
        await localDb.deliveries.clear();
        await localDb.payments.clear();
        await localDb.healthCheckIns.clear();
        await localDb.vaccinations.clear();
        await localDb.treatments.clear();
        await localDb.expenses.clear();
        await localDb.otherIncomes.clear();
        await localDb.feedItems.clear();
        await localDb.feedingLogs.clear();
        await localDb.breedingRecords.clear();
        await localDb.tasks.clear();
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
  memEntities.healthCheckIns.clear();
  memEntities.vaccinations.clear();
  memEntities.treatments.clear();
  memEntities.expenses.clear();
  memEntities.otherIncomes.clear();
  memEntities.feedItems.clear();
  memEntities.feedingLogs.clear();
  memEntities.breedingRecords.clear();
  memEntities.tasks.clear();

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
        localDb.healthCheckIns,
        localDb.vaccinations,
        localDb.treatments,
        localDb.expenses,
        localDb.otherIncomes,
        localDb.feedItems,
        localDb.feedingLogs,
        localDb.breedingRecords,
        localDb.tasks,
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
        await localDb.healthCheckIns.clear();
        await localDb.vaccinations.clear();
        await localDb.treatments.clear();
        await localDb.expenses.clear();
        await localDb.otherIncomes.clear();
        await localDb.feedItems.clear();
        await localDb.feedingLogs.clear();
        await localDb.breedingRecords.clear();
        await localDb.tasks.clear();
      },
    );
  } catch {
    // ignore
  }
}
