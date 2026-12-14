import { Prisma, SyncOperationType, SyncStatus } from '@prisma/client';
import { Request } from 'express';
import { ZodError } from 'zod';
import { PermissionKey } from '../../config/permissions';
import { prisma } from '../../config/prisma';
import { AppError } from '../../utils/errors';
import { formatDateOnly, toNumberOrNull } from './sync.helpers';
import { createAnimalSchema, updateAnimalSchema } from '../animals/animals.schema';
import { archiveAnimal, createAnimal, listAnimals, updateAnimal } from '../animals/animals.service';
import { createCustomerSchema, updateCustomerSchema } from '../customers/customers.schema';
import { createCustomer, listCustomers, updateCustomer } from '../customers/customers.service';
import { createDeliverySchema, updateDeliverySchema } from '../deliveries/deliveries.schema';
import { createDelivery, listDeliveries, updateDelivery } from '../deliveries/deliveries.service';
import { correctMilkSchema, createMilkSchema } from '../milk/milk.schema';
import { correctMilkRecord, createMilkRecord, listMilkRecords } from '../milk/milk.service';
import { createPaymentSchema, voidPaymentSchema } from '../payments/payments.schema';
import { listPayments, recordPayment, voidPayment } from '../payments/payments.service';
import { SyncEntityType, SyncMutationItemInput } from './sync.schema';
import {
  detectVersionConflict,
  filterRecordsSince,
  getRequiredSyncPermission,
} from './sync.rules';

export { detectVersionConflict, filterRecordsSince, getRequiredSyncPermission };

export interface SyncMutationResult {
  clientMutationId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  status: SyncStatus;
  alreadyProcessed: boolean;
  serverVersion?: number;
  entity?: unknown;
  conflictDetails?: Record<string, unknown> | null;
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;
}

async function getCurrentEntityVersion(
  farmId: string,
  entityType: SyncEntityType,
  entityId: string,
): Promise<{ exists: boolean; version: number; serverSummary?: Record<string, unknown> }> {
  switch (entityType) {
    case 'Animal': {
      const row = await prisma.animal.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, name: true, tagNumber: true, status: true, version: true, archivedAt: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              name: row.name,
              tagNumber: row.tagNumber,
              status: row.status,
              archivedAt: row.archivedAt,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'MilkProduction': {
      const row = await prisma.milkProduction.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, recordDate: true, session: true, quantityLitres: true, isSuperseded: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              recordDate: formatDateOnly(row.recordDate),
              session: row.session,
              quantityLitres: toNumberOrNull(row.quantityLitres),
              isSuperseded: row.isSuperseded,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'Customer': {
      const row = await prisma.customer.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, name: true, phone: true, status: true, version: true, archivedAt: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              name: row.name,
              phone: row.phone,
              status: row.status,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'MilkDelivery': {
      const row = await prisma.milkDelivery.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, deliveryDate: true, quantityLitres: true, deliveryStatus: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              deliveryDate: formatDateOnly(row.deliveryDate),
              quantityLitres: toNumberOrNull(row.quantityLitres),
              deliveryStatus: row.deliveryStatus,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'Payment': {
      const row = await prisma.payment.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, amountKes: true, method: true, isVoided: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              amountKes: toNumberOrNull(row.amountKes),
              method: row.method,
              isVoided: row.isVoided,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
  }
}

async function recordSyncOp(params: {
  farmId: string;
  userId: string;
  deviceId: string;
  mutation: SyncMutationItemInput;
  status: SyncStatus;
  conflictDetails?: Record<string, unknown> | null;
}) {
  await prisma.syncOperation.create({
    data: {
      farmId: params.farmId,
      userId: params.userId,
      deviceId: params.deviceId,
      clientMutationId: params.mutation.clientMutationId,
      entityType: params.mutation.entityType,
      entityId: params.mutation.entityId,
      operation: params.mutation.operation,
      status: params.status,
      payload: toJsonValue(params.mutation.payload),
      conflictDetails: params.conflictDetails ? toJsonValue(params.conflictDetails) : Prisma.JsonNull,
    },
  });
}

async function executeDomainMutation(
  farmId: string,
  userId: string,
  mutation: SyncMutationItemInput,
  req: Request,
): Promise<{ entity: unknown; serverVersion?: number }> {
  const { entityType, entityId, operation, payload } = mutation;

  if (entityType === 'Animal') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createAnimalSchema.parse({ body: { ...payload, id: entityId } }).body;
      const animal = await createAnimal(farmId, userId, parsed, req);
      return { entity: animal, serverVersion: animal.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateAnimalSchema.parse({ body: payload }).body;
      const animal = await updateAnimal(farmId, entityId, userId, parsed, req);
      return { entity: animal, serverVersion: animal.version };
    }
    if (operation === SyncOperationType.ARCHIVE) {
      const res = await archiveAnimal(farmId, entityId, userId, req);
      return { entity: res };
    }
  }

  if (entityType === 'MilkProduction') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createMilkSchema.parse({ body: { ...payload, id: entityId } }).body;
      const record = await createMilkRecord(farmId, userId, parsed, req);
      return { entity: record, serverVersion: record.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = correctMilkSchema.parse({ body: payload }).body;
      const record = await correctMilkRecord(farmId, entityId, userId, parsed, req);
      return { entity: record, serverVersion: record.version };
    }
  }

  if (entityType === 'Customer') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createCustomerSchema.parse({ body: { ...payload, id: entityId } }).body;
      const customer = await createCustomer(farmId, userId, parsed, req);
      return { entity: customer, serverVersion: customer.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateCustomerSchema.parse({ body: payload }).body;
      const customer = await updateCustomer(farmId, entityId, userId, parsed, req);
      return { entity: customer, serverVersion: customer.version };
    }
  }

  if (entityType === 'MilkDelivery') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createDeliverySchema.parse({ body: { ...payload, id: entityId } }).body;
      const delivery = await createDelivery(farmId, userId, parsed, req);
      return { entity: delivery, serverVersion: delivery.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateDeliverySchema.parse({ body: payload }).body;
      const delivery = await updateDelivery(farmId, entityId, userId, parsed, req);
      return { entity: delivery, serverVersion: delivery.version };
    }
  }

  if (entityType === 'Payment') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createPaymentSchema.parse({ body: { ...payload, id: entityId } }).body;
      const result = await recordPayment(farmId, userId, parsed, req);
      return { entity: result, serverVersion: 1 };
    }
    if (operation === SyncOperationType.ARCHIVE) {
      const parsed = voidPaymentSchema.parse({ body: payload }).body;
      const result = await voidPayment(farmId, entityId, userId, parsed.reason, req);
      return { entity: result };
    }
  }

  throw new AppError(
    400,
    'UNSUPPORTED_SYNC_OPERATION',
    `Operation ${operation} is not supported for ${entityType}.`,
  );
}

export async function processSyncBatch(params: {
  farmId: string;
  userId: string;
  deviceId: string;
  permissions: Set<PermissionKey>;
  mutations: SyncMutationItemInput[];
  req: Request;
}) {
  const { farmId, userId, deviceId, permissions, mutations, req } = params;
  const results: SyncMutationResult[] = [];

  for (const mutation of mutations) {
    // 1. Idempotency check — never apply the same clientMutationId twice
    const existingOp = await prisma.syncOperation.findUnique({
      where: {
        farmId_clientMutationId: {
          farmId,
          clientMutationId: mutation.clientMutationId,
        },
      },
    });

    if (existingOp) {
      results.push({
        clientMutationId: mutation.clientMutationId,
        entityType: mutation.entityType,
        entityId: mutation.entityId,
        operation: mutation.operation,
        status: existingOp.status,
        alreadyProcessed: true,
        conflictDetails:
          (existingOp.conflictDetails as Record<string, unknown> | null) ?? null,
      });
      continue;
    }

    // 2. RBAC permission check
    const requiredPerm = getRequiredSyncPermission(mutation.entityType, mutation.operation);
    if (!requiredPerm) {
      const conflictDetails = {
        code: 'UNSUPPORTED_SYNC_OPERATION',
        message: `Operation ${mutation.operation} is not supported for ${mutation.entityType}.`,
      };
      await recordSyncOp({
        farmId,
        userId,
        deviceId,
        mutation,
        status: SyncStatus.REJECTED,
        conflictDetails,
      });
      results.push({
        clientMutationId: mutation.clientMutationId,
        entityType: mutation.entityType,
        entityId: mutation.entityId,
        operation: mutation.operation,
        status: SyncStatus.REJECTED,
        alreadyProcessed: false,
        conflictDetails,
      });
      continue;
    }

    if (!permissions.has(requiredPerm)) {
      const conflictDetails = {
        code: 'FORBIDDEN',
        message: `You do not have permission (${requiredPerm}) to sync this change.`,
      };
      await recordSyncOp({
        farmId,
        userId,
        deviceId,
        mutation,
        status: SyncStatus.REJECTED,
        conflictDetails,
      });
      results.push({
        clientMutationId: mutation.clientMutationId,
        entityType: mutation.entityType,
        entityId: mutation.entityId,
        operation: mutation.operation,
        status: SyncStatus.REJECTED,
        alreadyProcessed: false,
        conflictDetails,
      });
      continue;
    }

    // 3. Optimistic concurrency check on UPDATE / ARCHIVE
    if (
      mutation.operation === SyncOperationType.UPDATE ||
      mutation.operation === SyncOperationType.ARCHIVE
    ) {
      const current = await getCurrentEntityVersion(farmId, mutation.entityType, mutation.entityId);
      if (!current.exists) {
        const conflictDetails = {
          code: 'NOT_FOUND',
          message: `${mutation.entityType} record no longer exists on this farm.`,
        };
        await recordSyncOp({
          farmId,
          userId,
          deviceId,
          mutation,
          status: SyncStatus.REJECTED,
          conflictDetails,
        });
        results.push({
          clientMutationId: mutation.clientMutationId,
          entityType: mutation.entityType,
          entityId: mutation.entityId,
          operation: mutation.operation,
          status: SyncStatus.REJECTED,
          alreadyProcessed: false,
          conflictDetails,
        });
        continue;
      }

      const versionConflict = detectVersionConflict(mutation.baseVersion, current.version);
      if (versionConflict) {
        const conflictDetails = {
          ...versionConflict,
          serverRecord: current.serverSummary ?? null,
        };
        await recordSyncOp({
          farmId,
          userId,
          deviceId,
          mutation,
          status: SyncStatus.CONFLICT,
          conflictDetails,
        });
        results.push({
          clientMutationId: mutation.clientMutationId,
          entityType: mutation.entityType,
          entityId: mutation.entityId,
          operation: mutation.operation,
          status: SyncStatus.CONFLICT,
          alreadyProcessed: false,
          serverVersion: current.version,
          conflictDetails,
        });
        continue;
      }
    }

    // 4. Execute domain service (preserving all validation, financial math, and audit logs)
    try {
      const { entity, serverVersion } = await executeDomainMutation(farmId, userId, mutation, req);
      await recordSyncOp({
        farmId,
        userId,
        deviceId,
        mutation,
        status: SyncStatus.APPLIED,
      });
      results.push({
        clientMutationId: mutation.clientMutationId,
        entityType: mutation.entityType,
        entityId: mutation.entityId,
        operation: mutation.operation,
        status: SyncStatus.APPLIED,
        alreadyProcessed: false,
        serverVersion,
        entity,
      });
    } catch (err) {
      let status: SyncStatus = SyncStatus.REJECTED;
      let conflictDetails: Record<string, unknown>;

      if (err instanceof ZodError) {
        const issues = err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        }));
        conflictDetails = {
          code: 'VALIDATION_ERROR',
          message: issues[0]?.message ?? 'Invalid offline payload.',
          details: issues,
        };
      } else if (err instanceof AppError) {
        status = err.statusCode === 409 ? SyncStatus.CONFLICT : SyncStatus.REJECTED;
        conflictDetails = {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        };
      } else if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        status = SyncStatus.CONFLICT;
        conflictDetails = {
          code: 'CONFLICT',
          message: 'A conflicting record already exists on the server.',
        };
      } else {
        conflictDetails = {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Unexpected sync failure.',
        };
      }

      await recordSyncOp({
        farmId,
        userId,
        deviceId,
        mutation,
        status,
        conflictDetails,
      });

      results.push({
        clientMutationId: mutation.clientMutationId,
        entityType: mutation.entityType,
        entityId: mutation.entityId,
        operation: mutation.operation,
        status,
        alreadyProcessed: false,
        conflictDetails,
      });
    }
  }

  const appliedCount = results.filter((r) => r.status === SyncStatus.APPLIED).length;
  const conflictCount = results.filter((r) => r.status === SyncStatus.CONFLICT).length;
  const rejectedCount = results.filter((r) => r.status === SyncStatus.REJECTED).length;

  return {
    serverTime: new Date().toISOString(),
    summary: {
      total: results.length,
      applied: appliedCount,
      conflicts: conflictCount,
      rejected: rejectedCount,
    },
    results,
  };
}

/**
 * Pulls a farm-scoped snapshot (or delta since `since`) respecting the caller's RBAC permissions.
 */
export async function pullFarmSyncSnapshot(params: {
  farmId: string;
  permissions: Set<PermissionKey>;
  since?: string;
  limit: number;
}) {
  const { farmId, permissions, since, limit } = params;
  const sinceDate = since ? new Date(since) : null;
  const serverTime = new Date().toISOString();

  const canViewAnimals = permissions.has('animals.view');
  const canViewExpenses = permissions.has('expenses.view');
  const canViewMilk = permissions.has('milk.view');
  const canViewCustomers = permissions.has('customers.view');
  const canViewDeliveries = permissions.has('deliveries.view');
  const canViewPayments = permissions.has('payments.view');

  const [animals, milkRecords, customers, deliveries, payments] = await Promise.all([
    canViewAnimals
      ? listAnimals(farmId, {
          includeArchived: Boolean(sinceDate),
          includeFinancials: canViewExpenses,
        })
      : Promise.resolve([]),
    canViewMilk ? listMilkRecords(farmId, { limit }) : Promise.resolve([]),
    canViewCustomers
      ? listCustomers(farmId, { includeBalances: canViewPayments })
      : Promise.resolve([]),
    canViewDeliveries ? listDeliveries(farmId, { limit }) : Promise.resolve([]),
    canViewPayments ? listPayments(farmId, { limit }) : Promise.resolve([]),
  ]);

  return {
    serverTime,
    isDelta: Boolean(sinceDate),
    since: since ?? null,
    changes: {
      animals: filterRecordsSince(animals, sinceDate),
      milkRecords: filterRecordsSince(milkRecords, sinceDate),
      customers: filterRecordsSince(customers, sinceDate),
      deliveries: filterRecordsSince(deliveries, sinceDate),
      payments: filterRecordsSince(payments, sinceDate),
    },
  };
}

export async function listSyncHistory(params: {
  farmId: string;
  userId: string;
  canViewAllFarmOps: boolean;
  limit: number;
}) {
  const operations = await prisma.syncOperation.findMany({
    where: {
      farmId: params.farmId,
      ...(params.canViewAllFarmOps ? {} : { userId: params.userId }),
    },
    include: {
      user: { select: { id: true, fullName: true, phone: true } },
    },
    orderBy: { processedAt: 'desc' },
    take: params.limit,
  });

  return operations.map((op) => ({
    id: op.id,
    deviceId: op.deviceId,
    clientMutationId: op.clientMutationId,
    entityType: op.entityType,
    entityId: op.entityId,
    operation: op.operation,
    status: op.status,
    conflictDetails: op.conflictDetails,
    processedAt: op.processedAt,
    user: op.user,
  }));
}
