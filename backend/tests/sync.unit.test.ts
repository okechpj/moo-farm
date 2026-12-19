import { SyncOperationType } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  detectVersionConflict,
  filterRecordsSince,
  getRequiredSyncPermission,
} from '../src/modules/sync/sync.rules';
import { pullSyncQuerySchema, pushSyncSchema } from '../src/modules/sync/sync.schema';

describe('Offline Sync Rules & Validation (Unit)', () => {
  it('maps every supported (entityType, operation) pair to the exact RBAC permission', () => {
    expect(getRequiredSyncPermission('Animal', SyncOperationType.CREATE)).toBe('animals.create');
    expect(getRequiredSyncPermission('Animal', SyncOperationType.UPDATE)).toBe('animals.update');
    expect(getRequiredSyncPermission('Animal', SyncOperationType.ARCHIVE)).toBe('animals.archive');

    expect(getRequiredSyncPermission('MilkProduction', SyncOperationType.CREATE)).toBe('milk.create');
    expect(getRequiredSyncPermission('MilkProduction', SyncOperationType.UPDATE)).toBe('milk.update');
    expect(getRequiredSyncPermission('MilkProduction', SyncOperationType.ARCHIVE)).toBeNull();

    expect(getRequiredSyncPermission('Customer', SyncOperationType.CREATE)).toBe('customers.manage');
    expect(getRequiredSyncPermission('Customer', SyncOperationType.UPDATE)).toBe('customers.manage');
    expect(getRequiredSyncPermission('Customer', SyncOperationType.ARCHIVE)).toBeNull();

    expect(getRequiredSyncPermission('MilkDelivery', SyncOperationType.CREATE)).toBe('deliveries.create');
    expect(getRequiredSyncPermission('MilkDelivery', SyncOperationType.UPDATE)).toBe('deliveries.update');

    expect(getRequiredSyncPermission('Payment', SyncOperationType.CREATE)).toBe('payments.create');
    expect(getRequiredSyncPermission('Payment', SyncOperationType.ARCHIVE)).toBe('payments.manage');
    expect(getRequiredSyncPermission('Payment', SyncOperationType.UPDATE)).toBeNull();

    expect(getRequiredSyncPermission('HealthCheckIn', SyncOperationType.CREATE)).toBe('health.create');
    expect(getRequiredSyncPermission('HealthCheckIn', SyncOperationType.UPDATE)).toBeNull();

    expect(getRequiredSyncPermission('Vaccination', SyncOperationType.CREATE)).toBe('health.manage');
    expect(getRequiredSyncPermission('Vaccination', SyncOperationType.UPDATE)).toBe('health.manage');

    expect(getRequiredSyncPermission('HealthTreatment', SyncOperationType.CREATE)).toBe('health.manage');
    expect(getRequiredSyncPermission('HealthTreatment', SyncOperationType.UPDATE)).toBe('health.manage');

    expect(getRequiredSyncPermission('FarmExpense', SyncOperationType.CREATE)).toBe('expenses.manage');
    expect(getRequiredSyncPermission('FarmExpense', SyncOperationType.ARCHIVE)).toBe('expenses.manage');

    expect(getRequiredSyncPermission('OtherIncome', SyncOperationType.CREATE)).toBe('expenses.manage');
    expect(getRequiredSyncPermission('OtherIncome', SyncOperationType.ARCHIVE)).toBe('expenses.manage');

    expect(getRequiredSyncPermission('FeedItem', SyncOperationType.CREATE)).toBe('feed.manage');
    expect(getRequiredSyncPermission('FeedItem', SyncOperationType.UPDATE)).toBe('feed.manage');
    expect(getRequiredSyncPermission('FeedRestock', SyncOperationType.CREATE)).toBe('feed.manage');
    expect(getRequiredSyncPermission('FeedAdjustment', SyncOperationType.CREATE)).toBe('feed.manage');
    expect(getRequiredSyncPermission('FeedingLog', SyncOperationType.CREATE)).toBe('feed.create');

    expect(getRequiredSyncPermission('Farm', SyncOperationType.UPDATE)).toBe('farm.manage');
    expect(getRequiredSyncPermission('Farm', SyncOperationType.ARCHIVE)).toBe('farm.manage');

    expect(getRequiredSyncPermission('BreedingRecord', SyncOperationType.CREATE)).toBe('breeding.manage');
    expect(getRequiredSyncPermission('BreedingRecord', SyncOperationType.UPDATE)).toBe('breeding.manage');

    expect(getRequiredSyncPermission('FarmTask', SyncOperationType.CREATE)).toBe('tasks.manage');
    expect(getRequiredSyncPermission('FarmTask', SyncOperationType.UPDATE)).toBe('tasks.manage');
    expect(getRequiredSyncPermission('FarmTask', SyncOperationType.ARCHIVE)).toBe('tasks.complete');
  });

  it('detects optimistic concurrency version conflicts accurately', () => {
    expect(detectVersionConflict(undefined, 3)).toBeNull();
    expect(detectVersionConflict(2, 2)).toBeNull();

    const conflict = detectVersionConflict(1, 3);
    expect(conflict).toMatchObject({
      code: 'VERSION_CONFLICT',
      expectedVersion: 1,
      currentVersion: 3,
    });
  });

  it('filters records for incremental /sync/pull using updatedAt, voidedAt, and createdAt', () => {
    const items = [
      { id: '1', createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z' },
      { id: '2', createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z' },
      { id: '3', createdAt: '2026-12-01T08:00:00.000Z', voidedAt: '2026-12-12T12:00:00.000Z' },
    ];

    expect(filterRecordsSince(items, null)).toHaveLength(3);

    const delta = filterRecordsSince(items, new Date('2026-12-09T00:00:00.000Z'));
    expect(delta.map((i) => i.id)).toEqual(['2', '3']);
  });

  it('validates pushSyncSchema and pullSyncQuerySchema strictly', () => {
    const valid = pushSyncSchema.safeParse({
      body: {
        deviceId: 'web-device-1',
        mutations: [
          {
            clientMutationId: 'mut-1',
            entityType: 'MilkProduction',
            entityId: '11111111-1111-4111-8111-111111111111',
            operation: 'CREATE',
            payload: { quantityLitres: 12.5 },
          },
        ],
      },
    });
    expect(valid.success).toBe(true);

    const invalidUuid = pushSyncSchema.safeParse({
      body: {
        deviceId: 'web-device-1',
        mutations: [
          {
            clientMutationId: 'mut-2',
            entityType: 'Animal',
            entityId: 'not-a-uuid',
            operation: 'CREATE',
            payload: {},
          },
        ],
      },
    });
    expect(invalidUuid.success).toBe(false);

    const validPull = pullSyncQuerySchema.safeParse({
      query: { since: '2026-12-14T10:00:00.000Z', limit: '50' },
    });
    expect(validPull.success).toBe(true);
    if (validPull.success) {
      expect(validPull.data.query.limit).toBe(50);
    }
  });
});
