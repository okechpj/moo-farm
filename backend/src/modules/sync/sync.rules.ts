import { SyncOperationType } from '@prisma/client';
import { PermissionKey } from '../../config/permissions';
import { SyncEntityType } from './sync.schema';

/**
 * Maps each (entityType, operation) pair to the exact RBAC permission required
 * so offline mutations can never bypass server-side farm role permissions.
 */
export function getRequiredSyncPermission(
  entityType: SyncEntityType,
  operation: SyncOperationType,
): PermissionKey | null {
  switch (entityType) {
    case 'Animal':
      if (operation === SyncOperationType.CREATE) return 'animals.create';
      if (operation === SyncOperationType.UPDATE) return 'animals.update';
      if (operation === SyncOperationType.ARCHIVE) return 'animals.archive';
      return null;
    case 'MilkProduction':
      if (operation === SyncOperationType.CREATE) return 'milk.create';
      if (operation === SyncOperationType.UPDATE) return 'milk.update';
      return null;
    case 'Customer':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.UPDATE) {
        return 'customers.manage';
      }
      return null;
    case 'MilkDelivery':
      if (operation === SyncOperationType.CREATE) return 'deliveries.create';
      if (operation === SyncOperationType.UPDATE) return 'deliveries.update';
      return null;
    case 'Payment':
      if (operation === SyncOperationType.CREATE) return 'payments.create';
      if (operation === SyncOperationType.ARCHIVE) return 'payments.manage';
      return null;
    case 'HealthCheckIn':
      if (operation === SyncOperationType.CREATE) return 'health.create';
      return null;
    case 'Vaccination':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.UPDATE) {
        return 'health.manage';
      }
      return null;
    case 'HealthTreatment':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.UPDATE) {
        return 'health.manage';
      }
      return null;
    case 'FarmExpense':
    case 'OtherIncome':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.ARCHIVE) {
        return 'expenses.manage';
      }
      return null;
    case 'FeedItem':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.UPDATE) {
        return 'feed.manage';
      }
      return null;
    case 'FeedRestock':
    case 'FeedAdjustment':
      if (operation === SyncOperationType.CREATE) return 'feed.manage';
      return null;
    case 'FeedingLog':
      if (operation === SyncOperationType.CREATE) return 'feed.create';
      return null;
    case 'Farm':
      if (operation === SyncOperationType.UPDATE || operation === SyncOperationType.ARCHIVE) {
        return 'farm.manage';
      }
      return null;
    case 'BreedingRecord':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.UPDATE) {
        return 'breeding.manage';
      }
      return null;
    case 'FarmTask':
      if (operation === SyncOperationType.CREATE || operation === SyncOperationType.UPDATE) {
        return 'tasks.manage';
      }
      if (operation === SyncOperationType.ARCHIVE) {
        return 'tasks.complete';
      }
      return null;
    default:
      return null;
  }
}

export function detectVersionConflict(
  baseVersion: number | undefined,
  currentVersion: number,
): Record<string, unknown> | null {
  if (baseVersion === undefined) return null;
  if (baseVersion !== currentVersion) {
    return {
      code: 'VERSION_CONFLICT',
      message: `This record was updated on another device (expected v${baseVersion}, server is at v${currentVersion}).`,
      expectedVersion: baseVersion,
      currentVersion,
    };
  }
  return null;
}

export function filterRecordsSince<
  T extends {
    updatedAt?: Date | string | null;
    voidedAt?: Date | string | null;
    createdAt?: Date | string | null;
  },
>(items: T[], sinceDate: Date | null): T[] {
  if (!sinceDate) return items;
  const cutoff = sinceDate.getTime();
  return items.filter((item) => {
    const timestamps = [item.updatedAt, item.voidedAt, item.createdAt]
      .filter((t): t is Date | string => Boolean(t))
      .map((t) => new Date(t).getTime());
    if (timestamps.length === 0) return true;
    return Math.max(...timestamps) >= cutoff;
  });
}
