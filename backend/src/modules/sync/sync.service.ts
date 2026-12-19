import { Prisma, SyncOperationType, SyncStatus } from '@prisma/client';
import { Request } from 'express';
import { ZodError } from 'zod';
import { PermissionKey } from '../../config/permissions';
import { prisma } from '../../config/prisma';
import { AppError } from '../../utils/errors';
import { formatDateOnly, toNumberOrNull } from './sync.helpers';
import { createAnimalSchema, updateAnimalSchema } from '../animals/animals.schema';
import { archiveAnimal, createAnimal, listAnimals, updateAnimal } from '../animals/animals.service';
import {
  createBreedingRecordSchema,
  updateBreedingRecordSchema,
} from '../breeding/breeding.schema';
import {
  createBreedingRecord,
  listBreedingRecords,
  updateBreedingRecord,
} from '../breeding/breeding.service';
import { createCustomerSchema, updateCustomerSchema } from '../customers/customers.schema';
import { createCustomer, listCustomers, updateCustomer } from '../customers/customers.service';
import { createDeliverySchema, updateDeliverySchema } from '../deliveries/deliveries.schema';
import { createDelivery, listDeliveries, updateDelivery } from '../deliveries/deliveries.service';
import { updateFarmSchema } from '../farms/farms.schema';
import { archiveFarm, updateFarm } from '../farms/farms.service';
import {
  adjustStockSchema,
  createFeedingLogSchema,
  createFeedItemSchema,
  restockFeedSchema,
  updateFeedItemSchema,
} from '../feed/feed.schema';
import {
  adjustFeedStock,
  createFeedItem,
  listFeedingLogs,
  listFeedItems,
  recordFeedingLog,
  restockFeedItem,
  updateFeedItem,
} from '../feed/feed.service';
import {
  createExpenseSchema,
  createOtherIncomeSchema,
  voidFinanceRecordSchema,
} from '../finances/finances.schema';
import {
  createExpense,
  createOtherIncome,
  listExpenses,
  listOtherIncome,
  voidExpense,
  voidOtherIncome,
} from '../finances/finances.service';
import {
  createCheckInSchema,
  createTreatmentSchema,
  createVaccinationSchema,
  updateTreatmentSchema,
  updateVaccinationSchema,
} from '../health/health.schema';
import {
  createCheckIn,
  createTreatment,
  createVaccination,
  listCheckIns,
  listTreatments,
  listVaccinations,
  updateTreatment,
  updateVaccination,
} from '../health/health.service';
import { correctMilkSchema, createMilkSchema } from '../milk/milk.schema';
import { correctMilkRecord, createMilkRecord, listMilkRecords } from '../milk/milk.service';
import { completeTaskSchema, createTaskSchema, updateTaskSchema } from '../tasks/tasks.schema';
import { completeTask, createTask, listTasks, updateTask } from '../tasks/tasks.service';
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
    case 'HealthCheckIn': {
      const row = await prisma.healthCheckIn.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, checkInDate: true, mood: true, needsAttention: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              checkInDate: formatDateOnly(row.checkInDate),
              mood: row.mood,
              needsAttention: row.needsAttention,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'Vaccination': {
      const row = await prisma.vaccination.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, vaccineName: true, administeredDate: true, nextDueDate: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              vaccineName: row.vaccineName,
              administeredDate: formatDateOnly(row.administeredDate),
              nextDueDate: row.nextDueDate ? formatDateOnly(row.nextDueDate) : null,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'HealthTreatment': {
      const row = await prisma.healthTreatment.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, conditionName: true, status: true, withdrawalEndDate: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              conditionName: row.conditionName,
              status: row.status,
              withdrawalEndDate: row.withdrawalEndDate ? formatDateOnly(row.withdrawalEndDate) : null,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'FarmExpense': {
      const row = await prisma.farmExpense.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, description: true, amountKes: true, isVoided: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              description: row.description,
              amountKes: toNumberOrNull(row.amountKes),
              isVoided: row.isVoided,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'OtherIncome': {
      const row = await prisma.otherIncome.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, description: true, amountKes: true, isVoided: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              description: row.description,
              amountKes: toNumberOrNull(row.amountKes),
              isVoided: row.isVoided,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'FeedItem':
    case 'FeedRestock':
    case 'FeedAdjustment': {
      const row = await prisma.feedItem.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, name: true, currentStock: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              name: row.name,
              currentStock: toNumberOrNull(row.currentStock),
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'FeedingLog': {
      const row = await prisma.feedingLog.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, feedingDate: true, quantityUsed: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              feedingDate: formatDateOnly(row.feedingDate),
              quantityUsed: toNumberOrNull(row.quantityUsed),
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'Farm': {
      const row = await prisma.farm.findFirst({
        where: { id: entityId },
        select: { id: true, name: true, location: true, archivedAt: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              name: row.name,
              location: row.location,
              archivedAt: row.archivedAt,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'BreedingRecord': {
      const row = await prisma.breedingRecord.findFirst({
        where: { id: entityId, farmId },
        select: {
          id: true,
          eventType: true,
          eventDate: true,
          breedingStatus: true,
          expectedCalvingDate: true,
          version: true,
        },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              eventType: row.eventType,
              eventDate: formatDateOnly(row.eventDate),
              breedingStatus: row.breedingStatus,
              expectedCalvingDate: row.expectedCalvingDate
                ? formatDateOnly(row.expectedCalvingDate)
                : null,
              version: row.version,
            },
          }
        : { exists: false, version: 0 };
    }
    case 'FarmTask': {
      const row = await prisma.farmTask.findFirst({
        where: { id: entityId, farmId },
        select: { id: true, title: true, status: true, priority: true, dueDate: true, version: true },
      });
      return row
        ? {
            exists: true,
            version: row.version,
            serverSummary: {
              id: row.id,
              title: row.title,
              status: row.status,
              priority: row.priority,
              dueDate: row.dueDate ? formatDateOnly(row.dueDate) : null,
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
  permissions: Set<PermissionKey>,
  mutation: SyncMutationItemInput,
  req: Request,
): Promise<{ entity: unknown; serverVersion?: number }> {
  const { entityType, entityId, operation, payload } = mutation;
  const includeFinancials = permissions.has('expenses.view');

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

  if (entityType === 'HealthCheckIn') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createCheckInSchema.parse({ body: { ...payload, id: entityId } }).body;
      const checkIn = await createCheckIn(farmId, userId, parsed, req);
      return { entity: checkIn, serverVersion: checkIn.version };
    }
  }

  if (entityType === 'Vaccination') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createVaccinationSchema.parse({ body: { ...payload, id: entityId } }).body;
      const vaccination = await createVaccination(farmId, userId, parsed, req);
      return { entity: vaccination, serverVersion: vaccination.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateVaccinationSchema.parse({ body: payload }).body;
      const vaccination = await updateVaccination(farmId, entityId, userId, parsed, req);
      return { entity: vaccination, serverVersion: vaccination.version };
    }
  }

  if (entityType === 'HealthTreatment') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createTreatmentSchema.parse({ body: { ...payload, id: entityId } }).body;
      const treatment = await createTreatment(farmId, userId, parsed, includeFinancials, req);
      return { entity: treatment, serverVersion: treatment.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateTreatmentSchema.parse({ body: payload }).body;
      const treatment = await updateTreatment(
        farmId,
        entityId,
        userId,
        parsed,
        includeFinancials,
        req,
      );
      return { entity: treatment, serverVersion: treatment.version };
    }
  }

  if (entityType === 'FarmExpense') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createExpenseSchema.parse({ body: { ...payload, id: entityId } }).body;
      const expense = await createExpense(farmId, userId, parsed, req);
      return { entity: expense, serverVersion: expense.version };
    }
    if (operation === SyncOperationType.ARCHIVE) {
      const parsed = voidFinanceRecordSchema.parse({ body: payload }).body;
      const expense = await voidExpense(farmId, entityId, userId, parsed.reason, req);
      return { entity: expense, serverVersion: expense.version };
    }
  }

  if (entityType === 'OtherIncome') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createOtherIncomeSchema.parse({ body: { ...payload, id: entityId } }).body;
      const income = await createOtherIncome(farmId, userId, parsed, req);
      return { entity: income, serverVersion: income.version };
    }
    if (operation === SyncOperationType.ARCHIVE) {
      const parsed = voidFinanceRecordSchema.parse({ body: payload }).body;
      const income = await voidOtherIncome(farmId, entityId, userId, parsed.reason, req);
      return { entity: income, serverVersion: income.version };
    }
  }

  if (entityType === 'FeedItem') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createFeedItemSchema.parse({ body: { ...payload, id: entityId } }).body;
      const item = await createFeedItem(farmId, userId, parsed, includeFinancials, req);
      return { entity: item, serverVersion: item.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateFeedItemSchema.parse({ body: payload }).body;
      const item = await updateFeedItem(farmId, entityId, userId, parsed, includeFinancials, req);
      return { entity: item, serverVersion: item.version };
    }
  }

  if (entityType === 'FeedRestock') {
    if (operation === SyncOperationType.CREATE) {
      const targetFeedItemId =
        typeof payload.feedItemId === 'string' && payload.feedItemId ? payload.feedItemId : entityId;
      const parsed = restockFeedSchema.parse({ body: payload }).body;
      const res = await restockFeedItem(
        farmId,
        targetFeedItemId,
        userId,
        parsed,
        includeFinancials,
        req,
      );
      return { entity: res.feedItem, serverVersion: res.feedItem.version };
    }
  }

  if (entityType === 'FeedAdjustment') {
    if (operation === SyncOperationType.CREATE) {
      const targetFeedItemId =
        typeof payload.feedItemId === 'string' && payload.feedItemId ? payload.feedItemId : entityId;
      const parsed = adjustStockSchema.parse({ body: payload }).body;
      const res = await adjustFeedStock(
        farmId,
        targetFeedItemId,
        userId,
        parsed,
        includeFinancials,
        req,
      );
      return { entity: res.feedItem, serverVersion: res.feedItem.version };
    }
  }

  if (entityType === 'FeedingLog') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createFeedingLogSchema.parse({ body: { ...payload, id: entityId } }).body;
      const res = await recordFeedingLog(farmId, userId, parsed, req);
      return { entity: res.feedingLog, serverVersion: res.feedingLog.version };
    }
  }

  if (entityType === 'Farm') {
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateFarmSchema.parse({ body: payload }).body;
      const farm = await updateFarm(farmId, userId, parsed, req);
      return { entity: farm, serverVersion: farm.version };
    }
    if (operation === SyncOperationType.ARCHIVE) {
      const res = await archiveFarm(farmId, userId, req);
      return { entity: res };
    }
  }

  if (entityType === 'BreedingRecord') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createBreedingRecordSchema.parse({ body: { ...payload, id: entityId } }).body;
      const record = await createBreedingRecord(farmId, userId, parsed, includeFinancials, req);
      return { entity: record, serverVersion: record.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateBreedingRecordSchema.parse({ body: payload }).body;
      const record = await updateBreedingRecord(
        farmId,
        entityId,
        userId,
        parsed,
        includeFinancials,
        req,
      );
      return { entity: record, serverVersion: record.version };
    }
  }

  if (entityType === 'FarmTask') {
    if (operation === SyncOperationType.CREATE) {
      const parsed = createTaskSchema.parse({ body: { ...payload, id: entityId } }).body;
      const task = await createTask(farmId, userId, parsed, req);
      return { entity: task, serverVersion: task.version };
    }
    if (operation === SyncOperationType.UPDATE) {
      const parsed = updateTaskSchema.parse({ body: payload }).body;
      const task = await updateTask(farmId, entityId, userId, parsed, req);
      return { entity: task, serverVersion: task.version };
    }
    if (operation === SyncOperationType.ARCHIVE) {
      const parsed = completeTaskSchema.parse({ body: payload }).body;
      const task = await completeTask(farmId, entityId, userId, parsed.completed, req);
      return { entity: task, serverVersion: task.version };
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
      const { entity, serverVersion } = await executeDomainMutation(
        farmId,
        userId,
        permissions,
        mutation,
        req,
      );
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
  const canViewHealth = permissions.has('health.view');
  const canViewFeed = permissions.has('feed.view');
  const canViewBreeding = permissions.has('breeding.view');
  const canViewTasks = permissions.has('tasks.view');

  const [
    animals,
    milkRecords,
    customers,
    deliveries,
    payments,
    healthCheckIns,
    vaccinations,
    treatments,
    expenses,
    otherIncomes,
    feedItems,
    feedingLogs,
    breedingRecords,
    tasks,
  ] = await Promise.all([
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
    canViewHealth ? listCheckIns(farmId, { limit }) : Promise.resolve([]),
    canViewHealth ? listVaccinations(farmId, { limit }) : Promise.resolve([]),
    canViewHealth
      ? listTreatments(farmId, { limit, includeFinancials: canViewExpenses })
      : Promise.resolve([]),
    canViewExpenses ? listExpenses(farmId, { limit, includeVoided: Boolean(sinceDate) }) : Promise.resolve([]),
    canViewExpenses
      ? listOtherIncome(farmId, { limit, includeVoided: Boolean(sinceDate) })
      : Promise.resolve([]),
    canViewFeed ? listFeedItems(farmId, canViewExpenses) : Promise.resolve([]),
    canViewFeed ? listFeedingLogs(farmId, { limit }) : Promise.resolve([]),
    canViewBreeding
      ? listBreedingRecords(farmId, { limit, includeFinancials: canViewExpenses })
      : Promise.resolve([]),
    canViewTasks ? listTasks(farmId, { limit }) : Promise.resolve([]),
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
      healthCheckIns: filterRecordsSince(healthCheckIns, sinceDate),
      vaccinations: filterRecordsSince(vaccinations, sinceDate),
      treatments: filterRecordsSince(treatments, sinceDate),
      expenses: filterRecordsSince(expenses, sinceDate),
      otherIncomes: filterRecordsSince(otherIncomes, sinceDate),
      feedItems: filterRecordsSince(feedItems, sinceDate),
      feedingLogs: filterRecordsSince(feedingLogs, sinceDate),
      breedingRecords: filterRecordsSince(breedingRecords, sinceDate),
      tasks: filterRecordsSince(tasks, sinceDate),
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
