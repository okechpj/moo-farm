import {
  DeliveryStatus,
  ExpenseCategory,
  OtherIncomeCategory,
  PaymentMethod,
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
import { fromCents, round2, toCents, toNumber } from '../../utils/numbers';

/**
 * Pure financial KPI calculator using integer cents for exact KES accounting
 * and deterministic unit testing.
 */
export function computeFinanceKpis(params: {
  milkRevenueCollectedCents: number;
  milkBilledCents: number;
  otherIncomeCents: number;
  totalExpensesCents: number;
  totalLitresProduced: number;
  totalLitresDelivered: number;
}) {
  const totalCashInCents = params.milkRevenueCollectedCents + params.otherIncomeCents;
  const netCashFlowCents = totalCashInCents - params.totalExpensesCents;
  const litresProduced = round2(params.totalLitresProduced);
  const litresDelivered = round2(params.totalLitresDelivered);

  const totalExpensesKes = fromCents(params.totalExpensesCents);
  const milkRevenueCollectedKes = fromCents(params.milkRevenueCollectedCents);
  const milkBilledKes = fromCents(params.milkBilledCents);
  const otherIncomeKes = fromCents(params.otherIncomeCents);
  const totalCashInKes = fromCents(totalCashInCents);
  const netCashFlowKes = fromCents(netCashFlowCents);

  const costPerLitreKes = litresProduced > 0 ? round2(totalExpensesKes / litresProduced) : null;
  const revenuePerLitreKes =
    litresProduced > 0 ? round2(milkRevenueCollectedKes / litresProduced) : null;
  const billedPerLitreKes = litresDelivered > 0 ? round2(milkBilledKes / litresDelivered) : null;
  const netMarginPerLitreKes =
    litresProduced > 0 ? round2(netCashFlowKes / litresProduced) : null;

  return {
    milkRevenueCollectedKes,
    milkBilledKes,
    otherIncomeKes,
    totalCashInKes,
    totalExpensesKes,
    netCashFlowKes,
    totalLitresProduced: litresProduced,
    totalLitresDelivered: litresDelivered,
    costPerLitreKes,
    revenuePerLitreKes,
    billedPerLitreKes,
    netMarginPerLitreKes,
  };
}

export interface AnimalProfitInput {
  animalId: string;
  animalName: string;
  tagNumber: string;
  status: string;
  totalLitresProduced: number;
  sellableLitres: number;
  feedCostCents: number;
  healthCostCents: number;
  breedingCostCents: number;
}

export interface AnimalProfitSummary {
  animalId: string;
  animalName: string;
  tagNumber: string;
  status: string;
  milkLitres: number;
  sellableLitres: number;
  milkRevenueKes: number;
  feedCostKes: number;
  healthCostKes: number;
  breedingCostKes: number;
  totalDirectCostKes: number;
  netDirectProfitKes: number;
  profitPerLitreKes: number | null;
}

/**
 * Computes per-animal direct profitability by attributing farm milk revenue
 * proportionally by each cow's non-withheld sellable milk output and subtracting
 * direct per-cow feed, veterinary treatment, and breeding costs.
 */
export function computePerAnimalProfit(params: {
  animals: AnimalProfitInput[];
  totalFarmMilkRevenueCents: number;
}): AnimalProfitSummary[] {
  const totalSellableLitres = params.animals.reduce((acc, a) => acc + a.sellableLitres, 0);

  return params.animals
    .map((a) => {
      const milkRevenueCents =
        totalSellableLitres > 0 && a.sellableLitres > 0
          ? Math.round((a.sellableLitres / totalSellableLitres) * params.totalFarmMilkRevenueCents)
          : 0;
      const totalDirectCostCents = a.feedCostCents + a.healthCostCents + a.breedingCostCents;
      const netDirectProfitCents = milkRevenueCents - totalDirectCostCents;
      const milkLitres = round2(a.totalLitresProduced);
      const netDirectProfitKes = fromCents(netDirectProfitCents);

      return {
        animalId: a.animalId,
        animalName: a.animalName,
        tagNumber: a.tagNumber,
        status: a.status,
        milkLitres,
        sellableLitres: round2(a.sellableLitres),
        milkRevenueKes: fromCents(milkRevenueCents),
        feedCostKes: fromCents(a.feedCostCents),
        healthCostKes: fromCents(a.healthCostCents),
        breedingCostKes: fromCents(a.breedingCostCents),
        totalDirectCostKes: fromCents(totalDirectCostCents),
        netDirectProfitKes,
        profitPerLitreKes: milkLitres > 0 ? round2(netDirectProfitKes / milkLitres) : null,
      };
    })
    .sort((a, b) => b.netDirectProfitKes - a.netDirectProfitKes);
}

function serializeExpense(e: {
  id: string;
  farmId: string;
  expenseDate: Date;
  category: ExpenseCategory;
  description: string;
  amountKes: Prisma.Decimal;
  paymentMethod: PaymentMethod;
  vendorName: string | null;
  referenceCode: string | null;
  notes: string | null;
  isVoided: boolean;
  voidReason: string | null;
  voidedAt: Date | null;
  version: number;
  createdAt: Date;
  recordedBy: { id: string; fullName: string };
}) {
  return {
    id: e.id,
    farmId: e.farmId,
    expenseDate: formatDateOnly(e.expenseDate),
    category: e.category,
    description: e.description,
    amountKes: toNumber(e.amountKes),
    paymentMethod: e.paymentMethod,
    vendorName: e.vendorName,
    referenceCode: e.referenceCode,
    notes: e.notes,
    isVoided: e.isVoided,
    voidReason: e.voidReason,
    voidedAt: e.voidedAt,
    recordedBy: e.recordedBy,
    version: e.version,
    createdAt: e.createdAt,
  };
}

function serializeOtherIncome(i: {
  id: string;
  farmId: string;
  incomeDate: Date;
  category: OtherIncomeCategory;
  description: string;
  amountKes: Prisma.Decimal;
  paymentMethod: PaymentMethod;
  payerName: string | null;
  referenceCode: string | null;
  notes: string | null;
  isVoided: boolean;
  voidReason: string | null;
  voidedAt: Date | null;
  version: number;
  createdAt: Date;
  recordedBy: { id: string; fullName: string };
}) {
  return {
    id: i.id,
    farmId: i.farmId,
    incomeDate: formatDateOnly(i.incomeDate),
    category: i.category,
    description: i.description,
    amountKes: toNumber(i.amountKes),
    paymentMethod: i.paymentMethod,
    payerName: i.payerName,
    referenceCode: i.referenceCode,
    notes: i.notes,
    isVoided: i.isVoided,
    voidReason: i.voidReason,
    voidedAt: i.voidedAt,
    recordedBy: i.recordedBy,
    version: i.version,
    createdAt: i.createdAt,
  };
}

export async function getFinanceSummary(
  farmId: string,
  options: { days: number; from?: string; to?: string },
) {
  const todayStr = getNairobiDateString();
  const toStr = options.to ?? todayStr;
  const fromStr = options.from ?? shiftDateString(toStr, -(options.days - 1));

  const fromDate = parseDateOnly(fromStr, 'from');
  const toDate = parseDateOnly(toStr, 'to');
  if (fromDate > toDate) {
    throw Errors.validation('Start date cannot be after end date.');
  }

  const [
    expenses,
    otherIncomes,
    milkPayments,
    deliveries,
    milkProductions,
    animals,
    feedingLogs,
    healthTreatments,
    breedingRecords,
  ] = await Promise.all([
    prisma.farmExpense.findMany({
      where: {
        farmId,
        isVoided: false,
        expenseDate: { gte: fromDate, lte: toDate },
      },
      select: { expenseDate: true, category: true, amountKes: true },
    }),
    prisma.otherIncome.findMany({
      where: {
        farmId,
        isVoided: false,
        incomeDate: { gte: fromDate, lte: toDate },
      },
      select: { incomeDate: true, category: true, amountKes: true },
    }),
    prisma.payment.findMany({
      where: {
        farmId,
        isVoided: false,
        paymentDate: { gte: fromDate, lte: toDate },
      },
      select: { paymentDate: true, amountKes: true },
    }),
    prisma.milkDelivery.findMany({
      where: {
        farmId,
        deliveryStatus: DeliveryStatus.DELIVERED,
        deliveryDate: { gte: fromDate, lte: toDate },
      },
      select: { quantityLitres: true, totalAmountKes: true },
    }),
    prisma.milkProduction.findMany({
      where: {
        farmId,
        isSuperseded: false,
        recordDate: { gte: fromDate, lte: toDate },
      },
      select: {
        animalId: true,
        recordDate: true,
        quantityLitres: true,
        homeUseLitres: true,
        spoiledLitres: true,
        isWithheld: true,
      },
    }),
    prisma.animal.findMany({
      where: { farmId, archivedAt: null },
      select: { id: true, name: true, tagNumber: true, status: true },
      orderBy: { name: 'asc' },
    }),
    prisma.feedingLog.findMany({
      where: {
        farmId,
        animalId: { not: null },
        feedingDate: { gte: fromDate, lte: toDate },
      },
      select: {
        animalId: true,
        quantityUsed: true,
        feedItem: { select: { unitCostKes: true } },
      },
    }),
    prisma.healthTreatment.findMany({
      where: {
        farmId,
        costKes: { not: null },
        treatmentDate: { gte: fromDate, lte: toDate },
      },
      select: { animalId: true, costKes: true },
    }),
    prisma.breedingRecord.findMany({
      where: {
        farmId,
        costKes: { not: null },
        eventDate: { gte: fromDate, lte: toDate },
      },
      select: { animalId: true, costKes: true },
    }),
  ]);

  let totalExpensesCents = 0;
  const expenseByCategoryCents = new Map<ExpenseCategory, number>();
  const cashFlowByBucket = new Map<
    string,
    { label: string; cashInCents: number; expensesCents: number }
  >();

  // Group by month (YYYY-MM) for >31 day windows, otherwise by day (YYYY-MM-DD)
  const totalSpanDays = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
  const groupByMonth = totalSpanDays > 35;
  const bucketKey = (dateStr: string) => (groupByMonth ? dateStr.slice(0, 7) : dateStr);

  if (!groupByMonth) {
    for (let i = 0; i < totalSpanDays; i++) {
      const d = shiftDateString(fromStr, i);
      cashFlowByBucket.set(d, { label: d, cashInCents: 0, expensesCents: 0 });
    }
  }

  const ensureBucket = (key: string) => {
    let b = cashFlowByBucket.get(key);
    if (!b) {
      b = { label: key, cashInCents: 0, expensesCents: 0 };
      cashFlowByBucket.set(key, b);
    }
    return b;
  };

  for (const e of expenses) {
    const cents = toCents(e.amountKes);
    totalExpensesCents += cents;
    expenseByCategoryCents.set(e.category, (expenseByCategoryCents.get(e.category) ?? 0) + cents);
    const key = bucketKey(formatDateOnly(e.expenseDate));
    ensureBucket(key).expensesCents += cents;
  }

  let otherIncomeCents = 0;
  for (const inc of otherIncomes) {
    const cents = toCents(inc.amountKes);
    otherIncomeCents += cents;
    const key = bucketKey(formatDateOnly(inc.incomeDate));
    ensureBucket(key).cashInCents += cents;
  }

  let milkRevenueCollectedCents = 0;
  for (const p of milkPayments) {
    const cents = toCents(p.amountKes);
    milkRevenueCollectedCents += cents;
    const key = bucketKey(formatDateOnly(p.paymentDate));
    ensureBucket(key).cashInCents += cents;
  }

  let milkBilledCents = 0;
  let totalLitresDelivered = 0;
  for (const d of deliveries) {
    milkBilledCents += toCents(d.totalAmountKes);
    totalLitresDelivered += toNumber(d.quantityLitres);
  }

  let totalLitresProduced = 0;
  const animalBucketMap = new Map<string, AnimalProfitInput>();
  for (const a of animals) {
    animalBucketMap.set(a.id, {
      animalId: a.id,
      animalName: a.name,
      tagNumber: a.tagNumber,
      status: a.status,
      totalLitresProduced: 0,
      sellableLitres: 0,
      feedCostCents: 0,
      healthCostCents: 0,
      breedingCostCents: 0,
    });
  }

  for (const m of milkProductions) {
    const qty = toNumber(m.quantityLitres);
    totalLitresProduced += qty;
    const bucket = animalBucketMap.get(m.animalId);
    if (bucket) {
      bucket.totalLitresProduced += qty;
      if (!m.isWithheld) {
        const sellable = Math.max(0, qty - toNumber(m.homeUseLitres) - toNumber(m.spoiledLitres));
        bucket.sellableLitres += sellable;
      }
    }
  }

  for (const fl of feedingLogs) {
    if (!fl.animalId || !fl.feedItem.unitCostKes) continue;
    const bucket = animalBucketMap.get(fl.animalId);
    if (bucket) {
      const costKes = toNumber(fl.quantityUsed) * toNumber(fl.feedItem.unitCostKes);
      bucket.feedCostCents += toCents(costKes);
    }
  }

  for (const ht of healthTreatments) {
    if (!ht.costKes) continue;
    const bucket = animalBucketMap.get(ht.animalId);
    if (bucket) {
      bucket.healthCostCents += toCents(ht.costKes);
    }
  }

  for (const br of breedingRecords) {
    if (!br.costKes) continue;
    const bucket = animalBucketMap.get(br.animalId);
    if (bucket) {
      bucket.breedingCostCents += toCents(br.costKes);
    }
  }

  const perAnimalProfit = computePerAnimalProfit({
    animals: Array.from(animalBucketMap.values()),
    totalFarmMilkRevenueCents:
      milkBilledCents > 0 ? milkBilledCents : milkRevenueCollectedCents,
  });

  const kpis = computeFinanceKpis({
    milkRevenueCollectedCents,
    milkBilledCents,
    otherIncomeCents,
    totalExpensesCents,
    totalLitresProduced,
    totalLitresDelivered,
  });

  const expenseBreakdown = Array.from(expenseByCategoryCents.entries())
    .map(([category, cents]) => ({
      category,
      amountKes: fromCents(cents),
      sharePct:
        totalExpensesCents > 0 ? round2((cents / totalExpensesCents) * 100) : 0,
    }))
    .sort((a, b) => b.amountKes - a.amountKes);

  const cashFlowSeries = Array.from(cashFlowByBucket.values())
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((b) => ({
      period: b.label,
      cashInKes: fromCents(b.cashInCents),
      expensesKes: fromCents(b.expensesCents),
      netKes: fromCents(b.cashInCents - b.expensesCents),
    }));

  return {
    period: {
      from: fromStr,
      to: toStr,
      days: totalSpanDays,
      grouping: groupByMonth ? ('month' as const) : ('day' as const),
    },
    kpis,
    expenseBreakdown,
    cashFlowSeries,
    perAnimalProfit,
  };
}

export async function listExpenses(
  farmId: string,
  filters: {
    category?: ExpenseCategory;
    from?: string;
    to?: string;
    includeVoided?: boolean;
    limit: number;
  },
) {
  const rows = await prisma.farmExpense.findMany({
    where: {
      farmId,
      ...(filters.includeVoided ? {} : { isVoided: false }),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.from || filters.to
        ? {
            expenseDate: {
              ...(filters.from ? { gte: parseDateOnly(filters.from, 'from') } : {}),
              ...(filters.to ? { lte: parseDateOnly(filters.to, 'to') } : {}),
            },
          }
        : {}),
    },
    include: {
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map(serializeExpense);
}

export async function createExpense(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    expenseDate?: string | null;
    category: ExpenseCategory;
    description: string;
    amountKes: number;
    paymentMethod: PaymentMethod;
    vendorName?: string | null;
    referenceCode?: string | null;
    notes?: string | null;
  },
  req: Request,
) {
  const dateStr = input.expenseDate ? input.expenseDate : getNairobiDateString();
  const expenseDate = parseDateOnly(dateStr, 'expenseDate');
  const amountKes = round2(input.amountKes);

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.farmExpense.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        expenseDate,
        category: input.category,
        description: input.description.trim(),
        amountKes,
        paymentMethod: input.paymentMethod,
        vendorName: input.vendorName?.trim() || null,
        referenceCode: input.referenceCode?.trim() || null,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'expense.recorded',
        entityType: 'FarmExpense',
        entityId: row.id,
        afterData: {
          expenseDate: dateStr,
          category: row.category,
          description: row.description,
          amountKes,
          paymentMethod: row.paymentMethod,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeExpense(created);
}

export async function voidExpense(
  farmId: string,
  expenseId: string,
  actorUserId: string,
  reason: string,
  req: Request,
) {
  const existing = await prisma.farmExpense.findFirst({
    where: { id: expenseId, farmId },
  });
  if (!existing) {
    throw Errors.notFound('Expense record not found.');
  }
  if (existing.isVoided) {
    throw Errors.badRequest('This expense has already been voided.');
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.farmExpense.update({
      where: { id: existing.id },
      data: {
        isVoided: true,
        voidedById: actorUserId,
        voidReason: reason.trim(),
        voidedAt: new Date(),
        version: { increment: 1 },
      },
      include: {
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'expense.voided',
        entityType: 'FarmExpense',
        entityId: row.id,
        beforeData: {
          category: existing.category,
          description: existing.description,
          amountKes: toNumber(existing.amountKes),
        },
        afterData: {
          isVoided: true,
          voidReason: reason.trim(),
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeExpense(updated);
}

export async function listOtherIncome(
  farmId: string,
  filters: {
    category?: OtherIncomeCategory;
    from?: string;
    to?: string;
    includeVoided?: boolean;
    limit: number;
  },
) {
  const rows = await prisma.otherIncome.findMany({
    where: {
      farmId,
      ...(filters.includeVoided ? {} : { isVoided: false }),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.from || filters.to
        ? {
            incomeDate: {
              ...(filters.from ? { gte: parseDateOnly(filters.from, 'from') } : {}),
              ...(filters.to ? { lte: parseDateOnly(filters.to, 'to') } : {}),
            },
          }
        : {}),
    },
    include: {
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ incomeDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map(serializeOtherIncome);
}

export async function createOtherIncome(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    incomeDate?: string | null;
    category: OtherIncomeCategory;
    description: string;
    amountKes: number;
    paymentMethod: PaymentMethod;
    payerName?: string | null;
    referenceCode?: string | null;
    notes?: string | null;
  },
  req: Request,
) {
  const dateStr = input.incomeDate ? input.incomeDate : getNairobiDateString();
  const incomeDate = parseDateOnly(dateStr, 'incomeDate');
  const amountKes = round2(input.amountKes);

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.otherIncome.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        incomeDate,
        category: input.category,
        description: input.description.trim(),
        amountKes,
        paymentMethod: input.paymentMethod,
        payerName: input.payerName?.trim() || null,
        referenceCode: input.referenceCode?.trim() || null,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'income.recorded',
        entityType: 'OtherIncome',
        entityId: row.id,
        afterData: {
          incomeDate: dateStr,
          category: row.category,
          description: row.description,
          amountKes,
          paymentMethod: row.paymentMethod,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeOtherIncome(created);
}

export async function voidOtherIncome(
  farmId: string,
  incomeId: string,
  actorUserId: string,
  reason: string,
  req: Request,
) {
  const existing = await prisma.otherIncome.findFirst({
    where: { id: incomeId, farmId },
  });
  if (!existing) {
    throw Errors.notFound('Other income record not found.');
  }
  if (existing.isVoided) {
    throw Errors.badRequest('This income record has already been voided.');
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.otherIncome.update({
      where: { id: existing.id },
      data: {
        isVoided: true,
        voidedById: actorUserId,
        voidReason: reason.trim(),
        voidedAt: new Date(),
        version: { increment: 1 },
      },
      include: {
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'income.voided',
        entityType: 'OtherIncome',
        entityId: row.id,
        beforeData: {
          category: existing.category,
          description: existing.description,
          amountKes: toNumber(existing.amountKes),
        },
        afterData: {
          isVoided: true,
          voidReason: reason.trim(),
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeOtherIncome(updated);
}
