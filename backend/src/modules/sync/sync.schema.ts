import { SyncOperationType } from '@prisma/client';
import { z } from 'zod';

export const SYNC_ENTITY_TYPES = [
  'Animal',
  'MilkProduction',
  'Customer',
  'MilkDelivery',
  'Payment',
  'HealthCheckIn',
  'Vaccination',
  'HealthTreatment',
  'FarmExpense',
  'OtherIncome',
  'FeedItem',
  'FeedRestock',
  'FeedAdjustment',
  'FeedingLog',
  'Farm',
  'BreedingRecord',
  'FarmTask',
] as const;

export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];

export const syncMutationItemSchema = z.object({
  clientMutationId: z.string().trim().min(1, 'clientMutationId is required').max(100),
  entityType: z.enum(SYNC_ENTITY_TYPES),
  entityId: z.string().uuid('entityId must be a valid UUID'),
  operation: z.nativeEnum(SyncOperationType),
  baseVersion: z.coerce.number().int().positive().optional(),
  payload: z.record(z.unknown()).default({}),
  clientCreatedAt: z.string().datetime({ offset: true }).optional(),
});

export type SyncMutationItemInput = z.infer<typeof syncMutationItemSchema>;

export const pushSyncSchema = z.object({
  body: z.object({
    deviceId: z.string().trim().min(1, 'deviceId is required').max(100),
    mutations: z
      .array(syncMutationItemSchema)
      .max(100, 'A maximum of 100 mutations can be synced in a single batch'),
  }),
});

export const pullSyncQuerySchema = z.object({
  query: z.object({
    since: z
      .string()
      .datetime({ offset: true })
      .optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  }),
});

export const syncHistoryQuerySchema = z.object({
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(40),
  }),
});
