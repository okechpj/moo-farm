import { DeliveryStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import {
  formatDateOnly,
  getNairobiDateString,
  getNairobiDateTimeLabel,
  parseDateOnly,
  shiftDateString,
} from '../../utils/date';
import { Errors } from '../../utils/errors';
import { fromCents, round2, toCents, toNumber } from '../../utils/numbers';
import { computeCustomerBalances } from '../customers/customers.service';
import { listFeedingLogs, listFeedItems } from '../feed/feed.service';
import { getFinanceSummary, listExpenses, listOtherIncome } from '../finances/finances.service';
import {
  getActiveMilkWithdrawals,
  listCheckIns,
  listTreatments,
  listVaccinations,
} from '../health/health.service';
import { ExportDocumentSpec, generateExcelBuffer, generatePdfBuffer } from './exporters';
import { ExportFormat, ReportType } from './reports.schema';

function resolvePeriod(options: { from?: string; to?: string; days: number }) {
  const todayStr = getNairobiDateString();
  const toStr = options.to ?? todayStr;
  const fromStr = options.from ?? shiftDateString(toStr, -(options.days - 1));
  const fromDate = parseDateOnly(fromStr, 'from');
  const toDate = parseDateOnly(toStr, 'to');
  if (fromDate > toDate) {
    throw Errors.validation('Start date cannot be after end date.');
  }
  const days = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
  return { fromStr, toStr, fromDate, toDate, days };
}

function fmtKes(n: number): string {
  return `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export async function buildMilkReport(
  farmId: string,
  period: { fromStr: string; toStr: string; fromDate: Date; toDate: Date; days: number },
) {
  const records = await prisma.milkProduction.findMany({
    where: {
      farmId,
      isSuperseded: false,
      recordDate: { gte: period.fromDate, lte: period.toDate },
    },
    include: {
      animal: { select: { id: true, name: true, tagNumber: true, breed: true } },
    },
    orderBy: [{ recordDate: 'desc' }, { session: 'desc' }],
  });

  let totalLitres = 0;
  let morningLitres = 0;
  let eveningLitres = 0;
  let homeUseLitres = 0;
  let soldLitres = 0;
  let spoiledLitres = 0;
  let withheldLitres = 0;

  const byCow = new Map<
    string,
    {
      animalId: string;
      animalName: string;
      tagNumber: string;
      breed: string;
      sessions: number;
      totalLitres: number;
      morningLitres: number;
      eveningLitres: number;
      withheldLitres: number;
    }
  >();

  const byDay = new Map<
    string,
    {
      date: string;
      morningLitres: number;
      eveningLitres: number;
      totalLitres: number;
      homeUseLitres: number;
      spoiledLitres: number;
      withheldLitres: number;
      availableForSaleLitres: number;
    }
  >();

  for (const r of records) {
    const qty = toNumber(r.quantityLitres);
    const home = toNumber(r.homeUseLitres);
    const sold = toNumber(r.soldLitres);
    const spoiled = toNumber(r.spoiledLitres);
    const withheld = r.isWithheld ? qty : 0;
    const avail = r.isWithheld ? 0 : Math.max(0, round2(qty - home - spoiled));
    const dateStr = formatDateOnly(r.recordDate);

    totalLitres += qty;
    if (r.session === 'MORNING') morningLitres += qty;
    else eveningLitres += qty;
    homeUseLitres += home;
    soldLitres += sold;
    spoiledLitres += spoiled;
    withheldLitres += withheld;

    const cowRow = byCow.get(r.animalId) ?? {
      animalId: r.animalId,
      animalName: r.animal.name,
      tagNumber: r.animal.tagNumber,
      breed: r.animal.breed,
      sessions: 0,
      totalLitres: 0,
      morningLitres: 0,
      eveningLitres: 0,
      withheldLitres: 0,
    };
    cowRow.sessions += 1;
    cowRow.totalLitres = round2(cowRow.totalLitres + qty);
    if (r.session === 'MORNING') cowRow.morningLitres = round2(cowRow.morningLitres + qty);
    else cowRow.eveningLitres = round2(cowRow.eveningLitres + qty);
    cowRow.withheldLitres = round2(cowRow.withheldLitres + withheld);
    byCow.set(r.animalId, cowRow);

    const dayRow = byDay.get(dateStr) ?? {
      date: dateStr,
      morningLitres: 0,
      eveningLitres: 0,
      totalLitres: 0,
      homeUseLitres: 0,
      spoiledLitres: 0,
      withheldLitres: 0,
      availableForSaleLitres: 0,
    };
    if (r.session === 'MORNING') dayRow.morningLitres = round2(dayRow.morningLitres + qty);
    else dayRow.eveningLitres = round2(dayRow.eveningLitres + qty);
    dayRow.totalLitres = round2(dayRow.totalLitres + qty);
    dayRow.homeUseLitres = round2(dayRow.homeUseLitres + home);
    dayRow.spoiledLitres = round2(dayRow.spoiledLitres + spoiled);
    dayRow.withheldLitres = round2(dayRow.withheldLitres + withheld);
    dayRow.availableForSaleLitres = round2(dayRow.availableForSaleLitres + avail);
    byDay.set(dateStr, dayRow);
  }

  const activeDays = byDay.size;
  const availableForSaleLitres = Math.max(
    0,
    round2(totalLitres - homeUseLitres - spoiledLitres - withheldLitres),
  );

  return {
    type: 'milk' as const,
    period: { from: period.fromStr, to: period.toStr, days: period.days },
    summary: {
      totalLitres: round2(totalLitres),
      morningLitres: round2(morningLitres),
      eveningLitres: round2(eveningLitres),
      homeUseLitres: round2(homeUseLitres),
      soldLitres: round2(soldLitres),
      spoiledLitres: round2(spoiledLitres),
      withheldLitres: round2(withheldLitres),
      availableForSaleLitres,
      recordedDays: activeDays,
      averageDailyLitres: activeDays > 0 ? round2(totalLitres / activeDays) : 0,
    },
    byCow: Array.from(byCow.values()).sort((a, b) => b.totalLitres - a.totalLitres),
    daily: Array.from(byDay.values()).sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export async function buildCustomersReport(
  farmId: string,
  period: { fromStr: string; toStr: string; fromDate: Date; toDate: Date; days: number },
) {
  const [customers, allTimeBalances, periodDeliveries, periodPayments] = await Promise.all([
    prisma.customer.findMany({
      where: { farmId, archivedAt: null },
      orderBy: { name: 'asc' },
    }),
    computeCustomerBalances(farmId),
    prisma.milkDelivery.groupBy({
      by: ['customerId'],
      where: {
        farmId,
        deliveryStatus: DeliveryStatus.DELIVERED,
        deliveryDate: { gte: period.fromDate, lte: period.toDate },
      },
      _sum: { quantityLitres: true, totalAmountKes: true },
      _count: { id: true },
    }),
    prisma.payment.groupBy({
      by: ['customerId'],
      where: {
        farmId,
        isVoided: false,
        paymentDate: { gte: period.fromDate, lte: period.toDate },
      },
      _sum: { amountKes: true },
    }),
  ]);

  const delMap = new Map(
    periodDeliveries.map((d) => [
      d.customerId,
      {
        litres: round2(toNumber(d._sum.quantityLitres)),
        billedCents: toCents(d._sum.totalAmountKes ?? 0),
        deliveriesCount: d._count.id,
      },
    ]),
  );
  const payMap = new Map(
    periodPayments.map((p) => [p.customerId, toCents(p._sum.amountKes ?? 0)]),
  );

  let totalPeriodLitres = 0;
  let totalPeriodBilledCents = 0;
  let totalPeriodPaidCents = 0;
  let totalOutstandingCents = 0;
  let totalCreditCents = 0;

  const rows = customers.map((c) => {
    const del = delMap.get(c.id) ?? { litres: 0, billedCents: 0, deliveriesCount: 0 };
    const paidCents = payMap.get(c.id) ?? 0;
    const bal = allTimeBalances.get(c.id) ?? {
      totalBilledKes: 0,
      totalPaidKes: 0,
      outstandingBalanceKes: 0,
      creditBalanceKes: 0,
    };

    totalPeriodLitres += del.litres;
    totalPeriodBilledCents += del.billedCents;
    totalPeriodPaidCents += paidCents;
    totalOutstandingCents += toCents(bal.outstandingBalanceKes);
    totalCreditCents += toCents(bal.creditBalanceKes);

    return {
      customerId: c.id,
      name: c.name,
      phone: c.phone,
      status: c.status,
      agreedPricePerLitre: toNumber(c.agreedPricePerLitre),
      deliveriesCount: del.deliveriesCount,
      periodLitres: del.litres,
      periodBilledKes: fromCents(del.billedCents),
      periodPaidKes: fromCents(paidCents),
      outstandingBalanceKes: bal.outstandingBalanceKes,
      creditBalanceKes: bal.creditBalanceKes,
    };
  });

  return {
    type: 'customers' as const,
    period: { from: period.fromStr, to: period.toStr, days: period.days },
    summary: {
      totalCustomers: customers.length,
      activeCustomers: customers.filter((c) => c.status === 'ACTIVE').length,
      periodLitresDelivered: round2(totalPeriodLitres),
      periodBilledKes: fromCents(totalPeriodBilledCents),
      periodCollectedKes: fromCents(totalPeriodPaidCents),
      totalOutstandingKes: fromCents(totalOutstandingCents),
      totalCreditKes: fromCents(totalCreditCents),
    },
    customers: rows.sort((a, b) => b.outstandingBalanceKes - a.outstandingBalanceKes),
  };
}

export async function buildFinancesReport(
  farmId: string,
  period: { fromStr: string; toStr: string; fromDate: Date; toDate: Date; days: number },
) {
  const [summary, expenses, otherIncomes] = await Promise.all([
    getFinanceSummary(farmId, {
      days: period.days,
      from: period.fromStr,
      to: period.toStr,
    }),
    listExpenses(farmId, {
      from: period.fromStr,
      to: period.toStr,
      limit: 200,
    }),
    listOtherIncome(farmId, {
      from: period.fromStr,
      to: period.toStr,
      limit: 200,
    }),
  ]);

  return {
    type: 'finances' as const,
    period: summary.period,
    kpis: summary.kpis,
    expenseBreakdown: summary.expenseBreakdown,
    expenses,
    otherIncomes,
  };
}

export async function buildHealthFeedReport(
  farmId: string,
  period: { fromStr: string; toStr: string; fromDate: Date; toDate: Date; days: number },
  animalId?: string,
) {
  const [
    checkIns,
    treatments,
    vaccinations,
    allActiveWithdrawals,
    feedItems,
    feedingLogs,
    animals,
  ] = await Promise.all([
    listCheckIns(farmId, { animalId, from: period.fromStr, to: period.toStr, limit: 200 }),
    listTreatments(farmId, { animalId, limit: 100, includeFinancials: true }),
    listVaccinations(farmId, { animalId, limit: 100 }),
    getActiveMilkWithdrawals(farmId),
    listFeedItems(farmId, true),
    listFeedingLogs(farmId, { animalId, from: period.fromStr, to: period.toStr, limit: 200 }),
    prisma.animal.findMany({
      where: { farmId, archivedAt: null, ...(animalId ? { id: animalId } : {}) },
      select: { id: true, name: true, tagNumber: true, breed: true, status: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  const activeWithdrawals = animalId
    ? allActiveWithdrawals.filter((w) => w.animalId === animalId)
    : allActiveWithdrawals;
  const periodTreatments = treatments.filter(
    (tr) => tr.treatmentDate >= period.fromStr && tr.treatmentDate <= period.toStr,
  );
  const overdueVaccines = vaccinations.filter((v) => v.dueStatus === 'OVERDUE');
  const lowStockFeeds = feedItems.filter((f) => f.isLowStock);

  const byAnimalMap = new Map<
    string,
    {
      animalId: string;
      animalName: string;
      tagNumber: string;
      breed: string;
      status: string;
      checkInsCount: number;
      attentionFlagsCount: number;
      treatmentsCount: number;
      activeWithdrawalsCount: number;
      vaccinationsCount: number;
      overdueVaccinationsCount: number;
    }
  >();

  for (const a of animals) {
    byAnimalMap.set(a.id, {
      animalId: a.id,
      animalName: a.name,
      tagNumber: a.tagNumber,
      breed: a.breed,
      status: a.status,
      checkInsCount: 0,
      attentionFlagsCount: 0,
      treatmentsCount: 0,
      activeWithdrawalsCount: 0,
      vaccinationsCount: 0,
      overdueVaccinationsCount: 0,
    });
  }

  for (const ci of checkIns) {
    const row = byAnimalMap.get(ci.animalId);
    if (row) {
      row.checkInsCount += 1;
      if (ci.needsAttention) row.attentionFlagsCount += 1;
    }
  }
  for (const tr of periodTreatments) {
    const row = byAnimalMap.get(tr.animalId);
    if (row) row.treatmentsCount += 1;
  }
  for (const wd of activeWithdrawals) {
    const row = byAnimalMap.get(wd.animalId);
    if (row) row.activeWithdrawalsCount += 1;
  }
  for (const v of vaccinations) {
    const row = byAnimalMap.get(v.animalId);
    if (row) {
      row.vaccinationsCount += 1;
      if (v.dueStatus === 'OVERDUE') row.overdueVaccinationsCount += 1;
    }
  }

  const selectedAnimal = animalId ? (animals[0] ?? null) : null;

  return {
    type: 'health-feed' as const,
    period: { from: period.fromStr, to: period.toStr, days: period.days },
    selectedAnimal,
    summary: {
      checkInsCount: checkIns.length,
      attentionFlagsCount: checkIns.filter((c) => c.needsAttention).length,
      treatmentsInPeriodCount: periodTreatments.length,
      activeWithdrawalsCount: activeWithdrawals.length,
      overdueVaccinationsCount: overdueVaccines.length,
      totalFeedTypes: feedItems.length,
      lowStockFeedsCount: lowStockFeeds.length,
      feedingLogsCount: feedingLogs.length,
    },
    byAnimal: Array.from(byAnimalMap.values()),
    activeWithdrawals,
    checkIns,
    treatments: periodTreatments,
    vaccinations,
    feedItems,
    feedingLogs,
  };
}

export async function getReportData(
  farmId: string,
  options: { type: ReportType; from?: string; to?: string; days: number; animalId?: string },
) {
  const period = resolvePeriod(options);
  switch (options.type) {
    case 'milk':
      return buildMilkReport(farmId, period);
    case 'customers':
      return buildCustomersReport(farmId, period);
    case 'finances':
      return buildFinancesReport(farmId, period);
    case 'health-feed':
      return buildHealthFeedReport(farmId, period, options.animalId);
  }
}

export async function buildExportFile(
  farmId: string,
  options: {
    type: ReportType;
    format: ExportFormat;
    from?: string;
    to?: string;
    days: number;
    animalId?: string;
  },
): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
  period: { from: string; to: string };
}> {
  const farm = await prisma.farm.findFirst({
    where: { id: farmId, archivedAt: null },
    select: { name: true },
  });
  const farmName = farm?.name ?? 'Moo Farm';
  const period = resolvePeriod(options);
  const generatedAtLabel = getNairobiDateTimeLabel(new Date());
  const periodLabel = `${period.fromStr} to ${period.toStr}`;

  let spec: ExportDocumentSpec;

  if (options.type === 'milk') {
    const data = await buildMilkReport(farmId, period);
    spec = {
      title: 'Milk Production Report',
      subtitle: 'Herd production, per-cow totals, and daily output',
      farmName,
      periodLabel,
      generatedAtLabel,
      summaryItems: [
        { label: 'Total Milk Produced', value: `${data.summary.totalLitres} L` },
        { label: 'Available for Sale', value: `${data.summary.availableForSaleLitres} L` },
        { label: 'Morning / Evening', value: `${data.summary.morningLitres} L / ${data.summary.eveningLitres} L` },
        { label: 'Daily Average', value: `${data.summary.averageDailyLitres} L (${data.summary.recordedDays} days)` },
        { label: 'Home Use / Spoiled', value: `${data.summary.homeUseLitres} L / ${data.summary.spoiledLitres} L` },
        { label: 'Withheld (Withdrawal)', value: `${data.summary.withheldLitres} L` },
      ],
      sheets: [
        {
          name: 'By Cow',
          title: 'Milk Production by Cow',
          columns: [
            { header: 'Cow Name', width: 22 },
            { header: 'Tag', width: 14 },
            { header: 'Breed', width: 16 },
            { header: 'Sessions', width: 12 },
            { header: 'Morning (L)', width: 14 },
            { header: 'Evening (L)', width: 14 },
            { header: 'Total (L)', width: 14 },
            { header: 'Withheld (L)', width: 14 },
          ],
          rows: data.byCow.map((c) => [
            c.animalName,
            c.tagNumber,
            c.breed,
            c.sessions,
            c.morningLitres,
            c.eveningLitres,
            c.totalLitres,
            c.withheldLitres,
          ]),
        },
        {
          name: 'Daily Totals',
          title: 'Daily Milk Production',
          columns: [
            { header: 'Date', width: 14 },
            { header: 'Morning (L)', width: 14 },
            { header: 'Evening (L)', width: 14 },
            { header: 'Total (L)', width: 14 },
            { header: 'Home (L)', width: 12 },
            { header: 'Spoiled (L)', width: 12 },
            { header: 'Withheld (L)', width: 14 },
            { header: 'For Sale (L)', width: 14 },
          ],
          rows: data.daily.map((d) => [
            d.date,
            d.morningLitres,
            d.eveningLitres,
            d.totalLitres,
            d.homeUseLitres,
            d.spoiledLitres,
            d.withheldLitres,
            d.availableForSaleLitres,
          ]),
        },
      ],
    };
  } else if (options.type === 'customers') {
    const data = await buildCustomersReport(farmId, period);
    spec = {
      title: 'Customers & Balances Report',
      subtitle: 'Milk deliveries, payments collected, and KES balances',
      farmName,
      periodLabel,
      generatedAtLabel,
      summaryItems: [
        { label: 'Active / Total Customers', value: `${data.summary.activeCustomers} / ${data.summary.totalCustomers}` },
        { label: 'Period Litres Delivered', value: `${data.summary.periodLitresDelivered} L` },
        { label: 'Period Billed', value: fmtKes(data.summary.periodBilledKes) },
        { label: 'Period Collected', value: fmtKes(data.summary.periodCollectedKes) },
        { label: 'Total Outstanding Balance', value: fmtKes(data.summary.totalOutstandingKes) },
        { label: 'Customer Credit Balances', value: fmtKes(data.summary.totalCreditKes) },
      ],
      sheets: [
        {
          name: 'Customers',
          title: 'Customer Deliveries & Account Balances',
          columns: [
            { header: 'Customer', width: 22 },
            { header: 'Phone', width: 16 },
            { header: 'Rate (KES/L)', width: 14 },
            { header: 'Litres', width: 12 },
            { header: 'Period Billed', width: 16 },
            { header: 'Period Paid', width: 16 },
            { header: 'Outstanding KES', width: 18 },
          ],
          rows: data.customers.map((c) => [
            c.name,
            c.phone,
            c.agreedPricePerLitre,
            c.periodLitres,
            c.periodBilledKes,
            c.periodPaidKes,
            c.outstandingBalanceKes,
          ]),
        },
      ],
    };
  } else if (options.type === 'finances') {
    const data = await buildFinancesReport(farmId, period);
    spec = {
      title: 'Financial & Cash Flow Report',
      subtitle: 'Cash flow, expenses, other income, and cost-per-litre KES analytics',
      farmName,
      periodLabel,
      generatedAtLabel,
      summaryItems: [
        { label: 'Total Cash In', value: fmtKes(data.kpis.totalCashInKes) },
        { label: 'Total Expenses', value: fmtKes(data.kpis.totalExpensesKes) },
        { label: 'Net Cash Flow', value: fmtKes(data.kpis.netCashFlowKes) },
        { label: 'Milk Collected / Other Income', value: `${fmtKes(data.kpis.milkRevenueCollectedKes)} / ${fmtKes(data.kpis.otherIncomeKes)}` },
        {
          label: 'Cost per Litre',
          value: data.kpis.costPerLitreKes !== null ? `${fmtKes(data.kpis.costPerLitreKes)}/L` : 'N/A',
        },
        {
          label: 'Net Margin per Litre',
          value: data.kpis.netMarginPerLitreKes !== null ? `${fmtKes(data.kpis.netMarginPerLitreKes)}/L` : 'N/A',
        },
      ],
      sheets: [
        {
          name: 'Expense Breakdown',
          title: 'Expenses by Category',
          columns: [
            { header: 'Category', width: 24 },
            { header: 'Amount (KES)', width: 18 },
            { header: 'Share (%)', width: 14 },
          ],
          rows: data.expenseBreakdown.map((b) => [b.category, b.amountKes, b.sharePct]),
        },
        {
          name: 'Expenses',
          title: 'Farm Expense Ledger',
          columns: [
            { header: 'Date', width: 14 },
            { header: 'Category', width: 16 },
            { header: 'Description', width: 28 },
            { header: 'Method', width: 12 },
            { header: 'Vendor', width: 18 },
            { header: 'Amount (KES)', width: 16 },
          ],
          rows: data.expenses.map((e) => [
            e.expenseDate,
            e.category,
            e.description,
            e.paymentMethod,
            e.vendorName ?? '',
            e.amountKes,
          ]),
        },
        {
          name: 'Other Income',
          title: 'Other Farm Income',
          columns: [
            { header: 'Date', width: 14 },
            { header: 'Category', width: 18 },
            { header: 'Description', width: 28 },
            { header: 'Method', width: 12 },
            { header: 'Payer', width: 18 },
            { header: 'Amount (KES)', width: 16 },
          ],
          rows: data.otherIncomes.map((i) => [
            i.incomeDate,
            i.category,
            i.description,
            i.paymentMethod,
            i.payerName ?? '',
            i.amountKes,
          ]),
        },
      ],
    };
  } else {
    const data = await buildHealthFeedReport(farmId, period, options.animalId);
    spec = {
      title: data.selectedAnimal
        ? `Animal Health History — ${data.selectedAnimal.name} (${data.selectedAnimal.tagNumber})`
        : 'Health & Feed Operations Report',
      subtitle: data.selectedAnimal
        ? 'Per-animal check-ins, treatments, milk withdrawals, vaccinations, and feeding'
        : 'Treatments, milk withdrawals, vaccinations, per-animal health, and feed inventory',
      farmName,
      periodLabel,
      generatedAtLabel,
      summaryItems: [
        { label: 'Health Check-Ins (Attention)', value: `${data.summary.checkInsCount} (${data.summary.attentionFlagsCount})` },
        { label: 'Active Milk Withdrawals', value: String(data.summary.activeWithdrawalsCount) },
        { label: 'Treatments in Period', value: String(data.summary.treatmentsInPeriodCount) },
        { label: 'Overdue Vaccinations', value: String(data.summary.overdueVaccinationsCount) },
        { label: 'Feed Types (Low Stock)', value: `${data.summary.totalFeedTypes} (${data.summary.lowStockFeedsCount})` },
        { label: 'Feeding Logs in Period', value: String(data.summary.feedingLogsCount) },
      ],
      sheets: [
        {
          name: 'By Animal',
          title: 'Health History by Animal',
          columns: [
            { header: 'Cow', width: 20 },
            { header: 'Tag', width: 12 },
            { header: 'Check-Ins (Attn)', width: 16 },
            { header: 'Treatments', width: 12 },
            { header: 'Withdrawals', width: 12 },
            { header: 'Vaccines (Overdue)', width: 18 },
          ],
          rows: data.byAnimal.map((a) => [
            a.animalName,
            a.tagNumber,
            `${a.checkInsCount} (${a.attentionFlagsCount})`,
            a.treatmentsCount,
            a.activeWithdrawalsCount,
            `${a.vaccinationsCount} (${a.overdueVaccinationsCount})`,
          ]),
        },
        {
          name: 'Treatments',
          title: 'Illness & Treatment Logs',
          columns: [
            { header: 'Date', width: 14 },
            { header: 'Cow', width: 18 },
            { header: 'Condition', width: 22 },
            { header: 'Medication', width: 18 },
            { header: 'Status', width: 14 },
            { header: 'Safe To Sell', width: 14 },
          ],
          rows: data.treatments.map((tr) => [
            tr.treatmentDate,
            `${tr.animalName} (${tr.animalTag})`,
            tr.conditionName,
            tr.medicationName ?? '',
            tr.status,
            tr.safeToSellDate ?? 'None',
          ]),
        },
        {
          name: 'Vaccinations',
          title: 'Vaccination Schedule & History',
          columns: [
            { header: 'Date Given', width: 14 },
            { header: 'Cow', width: 18 },
            { header: 'Vaccine', width: 20 },
            { header: 'Next Due', width: 14 },
            { header: 'Status', width: 12 },
            { header: 'Vet', width: 16 },
          ],
          rows: data.vaccinations.map((v) => [
            v.administeredDate,
            `${v.animalName} (${v.animalTag})`,
            v.vaccineName,
            v.nextDueDate ?? 'None',
            v.dueStatus,
            v.administeredBy ?? '',
          ]),
        },
        {
          name: 'Feed Stock',
          title: 'Feed Stock Inventory',
          columns: [
            { header: 'Feed Name', width: 22 },
            { header: 'Category', width: 16 },
            { header: 'Current Stock', width: 16 },
            { header: 'Threshold', width: 14 },
            { header: 'Status', width: 16 },
            { header: 'Est. Days Left', width: 14 },
          ],
          rows: data.feedItems.map((f) => [
            f.name,
            f.category,
            `${f.currentStock} ${f.unit}`,
            `${f.lowStockThreshold} ${f.unit}`,
            f.stockLevel,
            f.estimatedDaysRemaining ?? 'N/A',
          ]),
        },
      ],
    };
  }

  const safeSlug = options.type.replace(/[^a-z0-9-]/gi, '');
  const filename = `moo-farm-${safeSlug}-${period.fromStr}-to-${period.toStr}.${options.format}`;

  if (options.format === 'xlsx') {
    return {
      buffer: generateExcelBuffer(spec),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename,
      period: { from: period.fromStr, to: period.toStr },
    };
  }

  return {
    buffer: generatePdfBuffer(spec),
    contentType: 'application/pdf',
    filename,
    period: { from: period.fromStr, to: period.toStr },
  };
}
