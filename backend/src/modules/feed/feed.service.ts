import {
  FeedCategory,
  FeedStockMovementType,
  FeedUnit,
  MilkingSession,
  Prisma,
} from '@prisma/client';
import { Request } from 'express';
import { prisma } from '../../config/prisma';
import { recordAuditLog } from '../../utils/audit';
import {
  formatDateOnly,
  getNairobiDateString,
  parseDateOnly,
  shiftDateString,
} from '../../utils/date';
import { Errors } from '../../utils/errors';
import { round2, toNumber } from '../../utils/numbers';

export type FeedStockLevel = 'OUT_OF_STOCK' | 'LOW_STOCK' | 'IN_STOCK';

/**
 * Pure helper: evaluates stock status and estimated days remaining given 7-day consumption.
 */
export function evaluateFeedStockStatus(params: {
  currentStock: number;
  lowStockThreshold: number;
  last7DaysUsed?: number;
}): {
  stockLevel: FeedStockLevel;
  isLowStock: boolean;
  avgDailyUsage: number;
  estimatedDaysRemaining: number | null;
} {
  const current = round2(Math.max(0, params.currentStock));
  const threshold = round2(Math.max(0, params.lowStockThreshold));
  const avgDailyUsage = round2((params.last7DaysUsed ?? 0) / 7);

  let stockLevel: FeedStockLevel = 'IN_STOCK';
  if (current <= 0) {
    stockLevel = 'OUT_OF_STOCK';
  } else if (current <= threshold) {
    stockLevel = 'LOW_STOCK';
  }

  const estimatedDaysRemaining =
    avgDailyUsage > 0 ? Math.floor(current / avgDailyUsage) : null;

  return {
    stockLevel,
    isLowStock: stockLevel === 'OUT_OF_STOCK' || stockLevel === 'LOW_STOCK',
    avgDailyUsage,
    estimatedDaysRemaining,
  };
}

function serializeFeedItem(
  item: {
    id: string;
    farmId: string;
    name: string;
    category: FeedCategory;
    unit: FeedUnit;
    currentStock: Prisma.Decimal;
    lowStockThreshold: Prisma.Decimal;
    unitCostKes: Prisma.Decimal | null;
    supplierName: string | null;
    notes: string | null;
    archivedAt: Date | null;
    version: number;
    createdAt: Date;
    updatedAt: Date;
  },
  includeFinancials: boolean,
  last7DaysUsed = 0,
) {
  const currentStock = toNumber(item.currentStock);
  const lowStockThreshold = toNumber(item.lowStockThreshold);
  const status = evaluateFeedStockStatus({
    currentStock,
    lowStockThreshold,
    last7DaysUsed,
  });

  return {
    id: item.id,
    farmId: item.farmId,
    name: item.name,
    category: item.category,
    unit: item.unit,
    currentStock,
    lowStockThreshold,
    stockLevel: status.stockLevel,
    isLowStock: status.isLowStock,
    avgDailyUsage: status.avgDailyUsage,
    estimatedDaysRemaining: status.estimatedDaysRemaining,
    unitCostKes:
      includeFinancials && item.unitCostKes !== null ? toNumber(item.unitCostKes) : null,
    supplierName: item.supplierName,
    notes: item.notes,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function serializeFeedingLog(log: {
  id: string;
  farmId: string;
  feedItemId: string;
  animalId: string | null;
  feedingDate: Date;
  session: MilkingSession;
  quantityUsed: Prisma.Decimal;
  notes: string | null;
  version: number;
  createdAt: Date;
  feedItem: { id: string; name: string; unit: FeedUnit; category: FeedCategory };
  animal: { id: string; name: string; tagNumber: string } | null;
  recordedBy: { id: string; fullName: string };
}) {
  return {
    id: log.id,
    farmId: log.farmId,
    feedItemId: log.feedItemId,
    feedName: log.feedItem.name,
    feedUnit: log.feedItem.unit,
    feedCategory: log.feedItem.category,
    animalId: log.animalId,
    animalName: log.animal?.name ?? null,
    animalTag: log.animal?.tagNumber ?? null,
    feedingDate: formatDateOnly(log.feedingDate),
    session: log.session,
    quantityUsed: toNumber(log.quantityUsed),
    notes: log.notes,
    recordedBy: log.recordedBy,
    version: log.version,
    createdAt: log.createdAt,
  };
}

function serializeStockMovement(
  m: {
    id: string;
    farmId: string;
    feedItemId: string;
    movementType: FeedStockMovementType;
    quantityDelta: Prisma.Decimal;
    balanceAfter: Prisma.Decimal;
    totalCostKes: Prisma.Decimal | null;
    supplierName: string | null;
    movementDate: Date;
    notes: string | null;
    createdAt: Date;
    feedItem: { id: string; name: string; unit: FeedUnit };
    recordedBy: { id: string; fullName: string };
  },
  includeFinancials: boolean,
) {
  return {
    id: m.id,
    farmId: m.farmId,
    feedItemId: m.feedItemId,
    feedName: m.feedItem.name,
    feedUnit: m.feedItem.unit,
    movementType: m.movementType,
    quantityDelta: toNumber(m.quantityDelta),
    balanceAfter: toNumber(m.balanceAfter),
    totalCostKes:
      includeFinancials && m.totalCostKes !== null ? toNumber(m.totalCostKes) : null,
    supplierName: m.supplierName,
    movementDate: formatDateOnly(m.movementDate),
    notes: m.notes,
    recordedBy: m.recordedBy,
    createdAt: m.createdAt,
  };
}

export interface LowStockFeedAlert {
  feedItemId: string;
  name: string;
  category: FeedCategory;
  unit: FeedUnit;
  currentStock: number;
  lowStockThreshold: number;
  stockLevel: FeedStockLevel;
  estimatedDaysRemaining: number | null;
}

async function getLast7DaysUsageByFeedItem(farmId: string, todayStr: string) {
  const startDate = parseDateOnly(shiftDateString(todayStr, -6));
  const endDate = parseDateOnly(todayStr);

  const grouped = await prisma.feedingLog.groupBy({
    by: ['feedItemId'],
    where: {
      farmId,
      feedingDate: { gte: startDate, lte: endDate },
    },
    _sum: { quantityUsed: true },
  });

  return new Map<string, number>(
    grouped.map((g) => [g.feedItemId, toNumber(g._sum.quantityUsed)]),
  );
}

/**
 * Returns active low-stock / out-of-stock feed alerts for a farm.
 * Used by FeedPage summary and DashboardPage alert banners.
 */
export async function getLowStockFeedAlerts(farmId: string): Promise<LowStockFeedAlert[]> {
  const todayStr = getNairobiDateString();
  const [items, usageMap] = await Promise.all([
    prisma.feedItem.findMany({
      where: { farmId, archivedAt: null },
      orderBy: [{ currentStock: 'asc' }, { name: 'asc' }],
    }),
    getLast7DaysUsageByFeedItem(farmId, todayStr),
  ]);

  const alerts: LowStockFeedAlert[] = [];
  for (const item of items) {
    const currentStock = toNumber(item.currentStock);
    const lowStockThreshold = toNumber(item.lowStockThreshold);
    const status = evaluateFeedStockStatus({
      currentStock,
      lowStockThreshold,
      last7DaysUsed: usageMap.get(item.id) ?? 0,
    });
    if (status.isLowStock) {
      alerts.push({
        feedItemId: item.id,
        name: item.name,
        category: item.category,
        unit: item.unit,
        currentStock,
        lowStockThreshold,
        stockLevel: status.stockLevel,
        estimatedDaysRemaining: status.estimatedDaysRemaining,
      });
    }
  }
  return alerts;
}

export async function getFeedSummary(farmId: string, includeFinancials: boolean) {
  const todayStr = getNairobiDateString();
  const todayDate = parseDateOnly(todayStr);

  const [items, usageMap, todayLogsCount] = await Promise.all([
    prisma.feedItem.findMany({
      where: { farmId, archivedAt: null },
      orderBy: { name: 'asc' },
    }),
    getLast7DaysUsageByFeedItem(farmId, todayStr),
    prisma.feedingLog.count({
      where: { farmId, feedingDate: todayDate },
    }),
  ]);

  const serializedItems = items.map((it) =>
    serializeFeedItem(it, includeFinancials, usageMap.get(it.id) ?? 0),
  );

  const lowStockAlerts: LowStockFeedAlert[] = serializedItems
    .filter((i) => i.isLowStock)
    .map((i) => ({
      feedItemId: i.id,
      name: i.name,
      category: i.category,
      unit: i.unit,
      currentStock: i.currentStock,
      lowStockThreshold: i.lowStockThreshold,
      stockLevel: i.stockLevel,
      estimatedDaysRemaining: i.estimatedDaysRemaining,
    }));

  const outOfStockCount = serializedItems.filter((i) => i.stockLevel === 'OUT_OF_STOCK').length;
  const lowStockCount = serializedItems.filter((i) => i.stockLevel === 'LOW_STOCK').length;

  return {
    nairobiDate: todayStr,
    totalFeedTypes: serializedItems.length,
    lowStockCount,
    outOfStockCount,
    todayFeedingsCount: todayLogsCount,
    lowStockAlerts,
  };
}

export async function listFeedItems(farmId: string, includeFinancials: boolean) {
  const todayStr = getNairobiDateString();
  const [items, usageMap] = await Promise.all([
    prisma.feedItem.findMany({
      where: { farmId, archivedAt: null },
      orderBy: { name: 'asc' },
    }),
    getLast7DaysUsageByFeedItem(farmId, todayStr),
  ]);

  return items.map((it) => serializeFeedItem(it, includeFinancials, usageMap.get(it.id) ?? 0));
}

export async function createFeedItem(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    name: string;
    category: FeedCategory;
    unit: FeedUnit;
    currentStock: number;
    lowStockThreshold: number;
    unitCostKes?: number | null;
    supplierName?: string | null;
    notes?: string | null;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const trimmedName = input.name.trim();
  const existing = await prisma.feedItem.findUnique({
    where: { farmId_name: { farmId, name: trimmedName } },
  });
  if (existing && !existing.archivedAt) {
    throw Errors.conflict(`Feed item "${trimmedName}" already exists on this farm.`);
  }

  const initialStock = round2(input.currentStock);
  const threshold = round2(input.lowStockThreshold);
  const todayDate = parseDateOnly(getNairobiDateString());

  const created = await prisma.$transaction(async (tx) => {
    const item = await tx.feedItem.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        name: trimmedName,
        category: input.category,
        unit: input.unit,
        currentStock: initialStock,
        lowStockThreshold: threshold,
        unitCostKes:
          input.unitCostKes !== undefined && input.unitCostKes !== null
            ? round2(input.unitCostKes)
            : null,
        supplierName: input.supplierName?.trim() || null,
        notes: input.notes?.trim() || null,
      },
    });

    if (initialStock > 0) {
      await tx.feedStockMovement.create({
        data: {
          farmId,
          feedItemId: item.id,
          movementType: FeedStockMovementType.RESTOCK,
          quantityDelta: initialStock,
          balanceAfter: initialStock,
          totalCostKes:
            input.unitCostKes !== undefined && input.unitCostKes !== null
              ? round2(initialStock * input.unitCostKes)
              : null,
          supplierName: input.supplierName?.trim() || null,
          movementDate: todayDate,
          notes: 'Opening stock',
          recordedById: actorUserId,
        },
      });
    }

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'feed.item_created',
        entityType: 'FeedItem',
        entityId: item.id,
        afterData: {
          name: item.name,
          category: item.category,
          unit: item.unit,
          currentStock: initialStock,
          lowStockThreshold: threshold,
        },
        req,
      },
      tx,
    );

    return item;
  });

  return serializeFeedItem(created, includeFinancials, 0);
}

export async function updateFeedItem(
  farmId: string,
  feedItemId: string,
  actorUserId: string,
  input: {
    name?: string;
    category?: FeedCategory;
    unit?: FeedUnit;
    lowStockThreshold?: number;
    unitCostKes?: number | null;
    supplierName?: string | null;
    notes?: string | null;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const existing = await prisma.feedItem.findFirst({
    where: { id: feedItemId, farmId, archivedAt: null },
  });
  if (!existing) {
    throw Errors.notFound('Feed item not found.');
  }

  const nextName = input.name?.trim();
  if (nextName && nextName !== existing.name) {
    const dup = await prisma.feedItem.findUnique({
      where: { farmId_name: { farmId, name: nextName } },
    });
    if (dup && !dup.archivedAt) {
      throw Errors.conflict(`Another feed item named "${nextName}" already exists.`);
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const item = await tx.feedItem.update({
      where: { id: existing.id },
      data: {
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.unit !== undefined ? { unit: input.unit } : {}),
        ...(input.lowStockThreshold !== undefined
          ? { lowStockThreshold: round2(input.lowStockThreshold) }
          : {}),
        ...(input.unitCostKes !== undefined
          ? { unitCostKes: input.unitCostKes !== null ? round2(input.unitCostKes) : null }
          : {}),
        ...(input.supplierName !== undefined
          ? { supplierName: input.supplierName ? input.supplierName.trim() : null }
          : {}),
        ...(input.notes !== undefined
          ? { notes: input.notes ? input.notes.trim() : null }
          : {}),
        version: { increment: 1 },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'feed.item_updated',
        entityType: 'FeedItem',
        entityId: item.id,
        afterData: {
          name: item.name,
          lowStockThreshold: toNumber(item.lowStockThreshold),
        },
        req,
      },
      tx,
    );

    return item;
  });

  return serializeFeedItem(updated, includeFinancials, 0);
}

export async function restockFeedItem(
  farmId: string,
  feedItemId: string,
  actorUserId: string,
  input: {
    quantityAdded: number;
    totalCostKes?: number | null;
    supplierName?: string | null;
    movementDate?: string | null;
    notes?: string | null;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const existing = await prisma.feedItem.findFirst({
    where: { id: feedItemId, farmId, archivedAt: null },
  });
  if (!existing) {
    throw Errors.notFound('Feed item not found.');
  }

  const qtyAdded = round2(input.quantityAdded);
  const nextStock = round2(toNumber(existing.currentStock) + qtyAdded);
  const dateStr = input.movementDate ? input.movementDate : getNairobiDateString();
  const movementDate = parseDateOnly(dateStr, 'movementDate');
  const nextUnitCost =
    input.totalCostKes !== undefined && input.totalCostKes !== null && qtyAdded > 0
      ? round2(input.totalCostKes / qtyAdded)
      : undefined;

  const result = await prisma.$transaction(async (tx) => {
    const item = await tx.feedItem.update({
      where: { id: existing.id },
      data: {
        currentStock: nextStock,
        ...(nextUnitCost !== undefined ? { unitCostKes: nextUnitCost } : {}),
        ...(input.supplierName?.trim() ? { supplierName: input.supplierName.trim() } : {}),
        version: { increment: 1 },
      },
    });

    const movement = await tx.feedStockMovement.create({
      data: {
        farmId,
        feedItemId: item.id,
        movementType: FeedStockMovementType.RESTOCK,
        quantityDelta: qtyAdded,
        balanceAfter: nextStock,
        totalCostKes:
          input.totalCostKes !== undefined && input.totalCostKes !== null
            ? round2(input.totalCostKes)
            : null,
        supplierName: input.supplierName?.trim() || existing.supplierName,
        movementDate,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        feedItem: { select: { id: true, name: true, unit: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'feed.restocked',
        entityType: 'FeedItem',
        entityId: item.id,
        beforeData: { currentStock: toNumber(existing.currentStock) },
        afterData: {
          name: item.name,
          quantityAdded: qtyAdded,
          currentStock: nextStock,
          unit: item.unit,
        },
        req,
      },
      tx,
    );

    return { item, movement };
  });

  return {
    feedItem: serializeFeedItem(result.item, includeFinancials, 0),
    movement: serializeStockMovement(result.movement, includeFinancials),
  };
}

export async function adjustFeedStock(
  farmId: string,
  feedItemId: string,
  actorUserId: string,
  input: {
    newStock: number;
    movementDate?: string | null;
    notes: string;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const existing = await prisma.feedItem.findFirst({
    where: { id: feedItemId, farmId, archivedAt: null },
  });
  if (!existing) {
    throw Errors.notFound('Feed item not found.');
  }

  const prevStock = toNumber(existing.currentStock);
  const nextStock = round2(input.newStock);
  const delta = round2(nextStock - prevStock);
  const dateStr = input.movementDate ? input.movementDate : getNairobiDateString();
  const movementDate = parseDateOnly(dateStr, 'movementDate');

  const result = await prisma.$transaction(async (tx) => {
    const item = await tx.feedItem.update({
      where: { id: existing.id },
      data: {
        currentStock: nextStock,
        version: { increment: 1 },
      },
    });

    const movement = await tx.feedStockMovement.create({
      data: {
        farmId,
        feedItemId: item.id,
        movementType: FeedStockMovementType.ADJUSTMENT,
        quantityDelta: delta,
        balanceAfter: nextStock,
        movementDate,
        notes: input.notes.trim(),
        recordedById: actorUserId,
      },
      include: {
        feedItem: { select: { id: true, name: true, unit: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'feed.stock_adjusted',
        entityType: 'FeedItem',
        entityId: item.id,
        beforeData: { currentStock: prevStock },
        afterData: { currentStock: nextStock, delta, reason: input.notes.trim() },
        req,
      },
      tx,
    );

    return { item, movement };
  });

  return {
    feedItem: serializeFeedItem(result.item, includeFinancials, 0),
    movement: serializeStockMovement(result.movement, includeFinancials),
  };
}

export async function listFeedingLogs(
  farmId: string,
  filters: {
    feedItemId?: string;
    animalId?: string;
    from?: string;
    to?: string;
    limit: number;
  },
) {
  const rows = await prisma.feedingLog.findMany({
    where: {
      farmId,
      ...(filters.feedItemId ? { feedItemId: filters.feedItemId } : {}),
      ...(filters.animalId ? { animalId: filters.animalId } : {}),
      ...(filters.from || filters.to
        ? {
            feedingDate: {
              ...(filters.from ? { gte: parseDateOnly(filters.from, 'from') } : {}),
              ...(filters.to ? { lte: parseDateOnly(filters.to, 'to') } : {}),
            },
          }
        : {}),
    },
    include: {
      feedItem: { select: { id: true, name: true, unit: true, category: true } },
      animal: { select: { id: true, name: true, tagNumber: true } },
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ feedingDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map(serializeFeedingLog);
}

export async function recordFeedingLog(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    feedItemId: string;
    animalId?: string | null;
    feedingDate?: string | null;
    session: MilkingSession;
    quantityUsed: number;
    notes?: string | null;
  },
  req: Request,
) {
  const feedItem = await prisma.feedItem.findFirst({
    where: { id: input.feedItemId, farmId, archivedAt: null },
  });
  if (!feedItem) {
    throw Errors.notFound('Selected feed item was not found on this farm.');
  }

  let animalName: string | null = null;
  const resolvedAnimalId = input.animalId && input.animalId.trim() ? input.animalId.trim() : null;
  if (resolvedAnimalId) {
    const animal = await prisma.animal.findFirst({
      where: { id: resolvedAnimalId, farmId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!animal) {
      throw Errors.notFound('Selected cow was not found on this farm.');
    }
    animalName = animal.name;
  }

  const qtyUsed = round2(input.quantityUsed);
  const currentStock = toNumber(feedItem.currentStock);
  const nextStock = round2(Math.max(0, currentStock - qtyUsed));
  const dateStr = input.feedingDate ? input.feedingDate : getNairobiDateString();
  const feedingDate = parseDateOnly(dateStr, 'feedingDate');

  const created = await prisma.$transaction(async (tx) => {
    const log = await tx.feedingLog.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        feedItemId: feedItem.id,
        animalId: resolvedAnimalId,
        feedingDate,
        session: input.session,
        quantityUsed: qtyUsed,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        feedItem: { select: { id: true, name: true, unit: true, category: true } },
        animal: { select: { id: true, name: true, tagNumber: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await tx.feedItem.update({
      where: { id: feedItem.id },
      data: {
        currentStock: nextStock,
        version: { increment: 1 },
      },
    });

    await tx.feedStockMovement.create({
      data: {
        farmId,
        feedItemId: feedItem.id,
        movementType: FeedStockMovementType.FEEDING,
        quantityDelta: round2(-qtyUsed),
        balanceAfter: nextStock,
        movementDate: feedingDate,
        notes: animalName ? `Fed to ${animalName}` : 'Herd feeding',
        recordedById: actorUserId,
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'feed.feeding_recorded',
        entityType: 'FeedingLog',
        entityId: log.id,
        afterData: {
          feedName: feedItem.name,
          animalName: animalName ?? 'All Herd',
          feedingDate: dateStr,
          session: input.session,
          quantityUsed: qtyUsed,
          remainingStock: nextStock,
        },
        req,
      },
      tx,
    );

    return log;
  });

  return {
    feedingLog: serializeFeedingLog(created),
    remainingStock: nextStock,
  };
}

export async function listStockMovements(
  farmId: string,
  filters: { feedItemId?: string; limit: number; includeFinancials: boolean },
) {
  const rows = await prisma.feedStockMovement.findMany({
    where: {
      farmId,
      ...(filters.feedItemId ? { feedItemId: filters.feedItemId } : {}),
    },
    include: {
      feedItem: { select: { id: true, name: true, unit: true } },
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ movementDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map((m) => serializeStockMovement(m, filters.includeFinancials));
}
