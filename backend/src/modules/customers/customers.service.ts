import { CustomerStatus, DeliveryStatus, PaymentStatus } from '@prisma/client';
import { Request } from 'express';
import { prisma } from '../../config/prisma';
import { recordAuditLog } from '../../utils/audit';
import { formatDateOnly, getNairobiDateString, shiftDateString } from '../../utils/date';
import { Errors } from '../../utils/errors';
import {
  dispatchMessage,
  getMessagingCapabilities,
  MessagingChannel,
} from '../../utils/messaging';
import { fromCents, round2, toCents, toNumber } from '../../utils/numbers';
import { normalizePhoneNumber } from '../../utils/phone';

export type CustomerDeliveryFrequency = 'DAILY' | 'WEEKLY';
export type CustomerMessageTargetType = 'STATEMENT' | 'RECEIPT' | 'PAYMENT_REMINDER';

const CUST_META_PREFIX = '[CUST_META:';

export function encodeCustomerAgreementNotes(input: {
  deliveryFrequency?: CustomerDeliveryFrequency;
  expectedWeeklyLitres?: number | null;
  agreementNotes?: string | null;
}): string | null {
  const freq = input.deliveryFrequency ?? 'DAILY';
  const weekly =
    input.expectedWeeklyLitres !== undefined && input.expectedWeeklyLitres !== null
      ? round2(input.expectedWeeklyLitres)
      : null;
  const plainNotes = input.agreementNotes?.trim() || null;

  if (freq === 'DAILY' && weekly === null) {
    return plainNotes;
  }

  const metaParts = [`freq=${freq}`];
  if (weekly !== null) metaParts.push(`weekly=${weekly}`);
  const header = `${CUST_META_PREFIX}${metaParts.join('|')}]`;
  const combined = plainNotes ? `${header} ${plainNotes}` : header;
  return combined.slice(0, 500);
}

export function decodeCustomerAgreementNotes(
  rawNotes: string | null | undefined,
  expectedDailyLitres: number,
): {
  deliveryFrequency: CustomerDeliveryFrequency;
  expectedWeeklyLitres: number;
  agreementNotes: string | null;
} {
  const fallbackWeekly = round2(expectedDailyLitres * 7);
  if (!rawNotes || !rawNotes.startsWith(CUST_META_PREFIX)) {
    return {
      deliveryFrequency: 'DAILY',
      expectedWeeklyLitres: fallbackWeekly,
      agreementNotes: rawNotes ?? null,
    };
  }

  const closeIdx = rawNotes.indexOf(']');
  if (closeIdx === -1) {
    return {
      deliveryFrequency: 'DAILY',
      expectedWeeklyLitres: fallbackWeekly,
      agreementNotes: rawNotes,
    };
  }

  const metaBody = rawNotes.slice(CUST_META_PREFIX.length, closeIdx);
  const rest = rawNotes.slice(closeIdx + 1).trim() || null;
  let deliveryFrequency: CustomerDeliveryFrequency = 'DAILY';
  let expectedWeeklyLitres = fallbackWeekly;

  for (const part of metaBody.split('|')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 'freq' && (val === 'DAILY' || val === 'WEEKLY')) {
      deliveryFrequency = val;
    } else if (key === 'weekly') {
      const parsed = Number(val);
      if (!Number.isNaN(parsed) && parsed >= 0) {
        expectedWeeklyLitres = round2(parsed);
      }
    }
  }

  return { deliveryFrequency, expectedWeeklyLitres, agreementNotes: rest };
}

function serializeCustomerFields(c: {
  id: string;
  farmId: string;
  name: string;
  phone: string;
  location: string | null;
  agreedPricePerLitre: unknown;
  expectedDailyLitres: unknown;
  agreementNotes: string | null;
  status: CustomerStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  const daily = toNumber(c.expectedDailyLitres as number);
  const decoded = decodeCustomerAgreementNotes(c.agreementNotes, daily);
  return {
    id: c.id,
    farmId: c.farmId,
    name: c.name,
    phone: c.phone,
    location: c.location,
    agreedPricePerLitre: toNumber(c.agreedPricePerLitre as number),
    expectedDailyLitres: daily,
    deliveryFrequency: decoded.deliveryFrequency,
    expectedWeeklyLitres: decoded.expectedWeeklyLitres,
    agreementNotes: decoded.agreementNotes,
    status: c.status,
    version: c.version,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export interface CustomerBalanceSummary {
  totalBilledKes: number;
  totalPaidKes: number;
  outstandingBalanceKes: number;
  creditBalanceKes: number;
}

export async function computeCustomerBalances(
  farmId: string,
  customerIds?: string[],
): Promise<Map<string, CustomerBalanceSummary>> {
  const deliveryWhere = {
    farmId,
    deliveryStatus: DeliveryStatus.DELIVERED,
    ...(customerIds ? { customerId: { in: customerIds } } : {}),
  };
  const paymentWhere = {
    farmId,
    isVoided: false,
    ...(customerIds ? { customerId: { in: customerIds } } : {}),
  };

  const [deliverySums, paymentSums] = await Promise.all([
    prisma.milkDelivery.groupBy({
      by: ['customerId'],
      where: deliveryWhere,
      _sum: { totalAmountKes: true },
    }),
    prisma.payment.groupBy({
      by: ['customerId'],
      where: paymentWhere,
      _sum: { amountKes: true },
    }),
  ]);

  const billedMap = new Map<string, number>(
    deliverySums.map((d) => [d.customerId, toCents(d._sum.totalAmountKes ?? 0)]),
  );
  const paidMap = new Map<string, number>(
    paymentSums.map((p) => [p.customerId, toCents(p._sum.amountKes ?? 0)]),
  );

  const allIds = new Set<string>([
    ...(customerIds ?? []),
    ...billedMap.keys(),
    ...paidMap.keys(),
  ]);

  const result = new Map<string, CustomerBalanceSummary>();
  for (const id of allIds) {
    const billedCents = billedMap.get(id) ?? 0;
    const paidCents = paidMap.get(id) ?? 0;
    const outstandingCents = Math.max(0, billedCents - paidCents);
    const creditCents = Math.max(0, paidCents - billedCents);
    result.set(id, {
      totalBilledKes: fromCents(billedCents),
      totalPaidKes: fromCents(paidCents),
      outstandingBalanceKes: fromCents(outstandingCents),
      creditBalanceKes: fromCents(creditCents),
    });
  }

  return result;
}

export async function listCustomers(
  farmId: string,
  options: { status?: CustomerStatus; includeBalances: boolean },
) {
  const customers = await prisma.customer.findMany({
    where: {
      farmId,
      archivedAt: null,
      ...(options.status ? { status: options.status } : {}),
    },
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
  });

  const balances = options.includeBalances
    ? await computeCustomerBalances(
        farmId,
        customers.map((c) => c.id),
      )
    : null;

  return customers.map((c) => {
    const bal = balances?.get(c.id);
    return {
      ...serializeCustomerFields(c),
      balance: bal ?? null,
    };
  });
}

export async function getCustomerById(
  farmId: string,
  customerId: string,
  includeBalances: boolean,
) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, farmId, archivedAt: null },
  });
  if (!customer) {
    throw Errors.notFound('Customer not found');
  }

  const balances = includeBalances ? await computeCustomerBalances(farmId, [customer.id]) : null;
  const recentDeliveries = await prisma.milkDelivery.findMany({
    where: { farmId, customerId: customer.id },
    orderBy: [{ deliveryDate: 'desc' }, { createdAt: 'desc' }],
    take: 15,
  });

  return {
    ...serializeCustomerFields(customer),
    balance: balances?.get(customer.id) ?? null,
    recentDeliveries: recentDeliveries.map((d) => ({
      id: d.id,
      deliveryDate: formatDateOnly(d.deliveryDate),
      quantityLitres: toNumber(d.quantityLitres),
      unitPriceKes: toNumber(d.unitPriceKes),
      totalAmountKes: toNumber(d.totalAmountKes),
      paidAmountKes: toNumber(d.paidAmountKes),
      deliveryStatus: d.deliveryStatus,
      paymentStatus: d.paymentStatus,
      notes: d.notes,
    })),
  };
}

export async function createCustomer(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    name: string;
    phone: string;
    location?: string | null;
    agreedPricePerLitre: number;
    deliveryFrequency?: CustomerDeliveryFrequency;
    expectedDailyLitres?: number;
    expectedWeeklyLitres?: number;
    agreementNotes?: string | null;
    status: CustomerStatus;
  },
  req: Request,
) {
  const normalizedPhone = normalizePhoneNumber(input.phone);
  const deliveryFrequency: CustomerDeliveryFrequency = input.deliveryFrequency ?? 'DAILY';
  const resolvedDaily =
    deliveryFrequency === 'WEEKLY' && input.expectedWeeklyLitres !== undefined
      ? round2(input.expectedWeeklyLitres / 7)
      : round2(input.expectedDailyLitres ?? 0);
  const resolvedWeekly =
    input.expectedWeeklyLitres !== undefined
      ? round2(input.expectedWeeklyLitres)
      : round2(resolvedDaily * 7);

  const encodedNotes = encodeCustomerAgreementNotes({
    deliveryFrequency,
    expectedWeeklyLitres: resolvedWeekly,
    agreementNotes: input.agreementNotes,
  });

  const created = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        name: input.name.trim(),
        phone: normalizedPhone,
        location: input.location?.trim() || null,
        agreedPricePerLitre: round2(input.agreedPricePerLitre),
        expectedDailyLitres: resolvedDaily,
        agreementNotes: encodedNotes,
        status: input.status,
        createdById: actorUserId,
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'customer.created',
        entityType: 'Customer',
        entityId: customer.id,
        afterData: {
          name: customer.name,
          phone: customer.phone,
          agreedPricePerLitre: toNumber(customer.agreedPricePerLitre),
          expectedDailyLitres: toNumber(customer.expectedDailyLitres),
          deliveryFrequency,
          expectedWeeklyLitres: resolvedWeekly,
        },
        req,
      },
      tx,
    );

    return customer;
  });

  return {
    ...serializeCustomerFields(created),
    balance: {
      totalBilledKes: 0,
      totalPaidKes: 0,
      outstandingBalanceKes: 0,
      creditBalanceKes: 0,
    },
  };
}

export async function updateCustomer(
  farmId: string,
  customerId: string,
  actorUserId: string,
  input: {
    name?: string;
    phone?: string;
    location?: string | null;
    agreedPricePerLitre?: number;
    deliveryFrequency?: CustomerDeliveryFrequency;
    expectedDailyLitres?: number;
    expectedWeeklyLitres?: number;
    agreementNotes?: string | null;
    status?: CustomerStatus;
  },
  req: Request,
) {
  const existing = await prisma.customer.findFirst({
    where: { id: customerId, farmId, archivedAt: null },
  });
  if (!existing) {
    throw Errors.notFound('Customer not found');
  }

  const normalizedPhone = input.phone ? normalizePhoneNumber(input.phone) : undefined;
  const existingDecoded = decodeCustomerAgreementNotes(
    existing.agreementNotes,
    toNumber(existing.expectedDailyLitres),
  );
  const nextFrequency = input.deliveryFrequency ?? existingDecoded.deliveryFrequency;

  let nextDaily: number | undefined;
  let nextWeekly = existingDecoded.expectedWeeklyLitres;

  if (nextFrequency === 'WEEKLY' && input.expectedWeeklyLitres !== undefined) {
    nextWeekly = round2(input.expectedWeeklyLitres);
    nextDaily = round2(nextWeekly / 7);
  } else if (input.expectedDailyLitres !== undefined) {
    nextDaily = round2(input.expectedDailyLitres);
    nextWeekly = round2(nextDaily * 7);
  } else if (input.expectedWeeklyLitres !== undefined) {
    nextWeekly = round2(input.expectedWeeklyLitres);
  }

  const hasMetaUpdate =
    input.deliveryFrequency !== undefined ||
    input.expectedWeeklyLitres !== undefined ||
    input.expectedDailyLitres !== undefined ||
    input.agreementNotes !== undefined;

  const nextEncodedNotes = hasMetaUpdate
    ? encodeCustomerAgreementNotes({
        deliveryFrequency: nextFrequency,
        expectedWeeklyLitres: nextWeekly,
        agreementNotes:
          input.agreementNotes !== undefined
            ? input.agreementNotes
            : existingDecoded.agreementNotes,
      })
    : undefined;

  const updated = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
        ...(input.location !== undefined
          ? { location: input.location ? input.location.trim() : null }
          : {}),
        ...(input.agreedPricePerLitre !== undefined
          ? { agreedPricePerLitre: round2(input.agreedPricePerLitre) }
          : {}),
        ...(nextDaily !== undefined ? { expectedDailyLitres: nextDaily } : {}),
        ...(nextEncodedNotes !== undefined ? { agreementNotes: nextEncodedNotes } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        version: { increment: 1 },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'customer.updated',
        entityType: 'Customer',
        entityId: customer.id,
        beforeData: {
          name: existing.name,
          agreedPricePerLitre: toNumber(existing.agreedPricePerLitre),
          expectedDailyLitres: toNumber(existing.expectedDailyLitres),
          status: existing.status,
        },
        afterData: {
          name: customer.name,
          agreedPricePerLitre: toNumber(customer.agreedPricePerLitre),
          expectedDailyLitres: toNumber(customer.expectedDailyLitres),
          deliveryFrequency: nextFrequency,
          expectedWeeklyLitres: nextWeekly,
          status: customer.status,
        },
        req,
      },
      tx,
    );

    return customer;
  });

  const balances = await computeCustomerBalances(farmId, [updated.id]);
  return {
    ...serializeCustomerFields(updated),
    balance: balances.get(updated.id) ?? null,
  };
}

export async function getCustomerStatement(farmId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, farmId, archivedAt: null },
  });
  if (!customer) {
    throw Errors.notFound('Customer not found');
  }

  const [deliveries, payments, balances] = await Promise.all([
    prisma.milkDelivery.findMany({
      where: {
        farmId,
        customerId: customer.id,
        deliveryStatus: DeliveryStatus.DELIVERED,
      },
      orderBy: [{ deliveryDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.payment.findMany({
      where: {
        farmId,
        customerId: customer.id,
        isVoided: false,
      },
      orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
    }),
    computeCustomerBalances(farmId, [customer.id]),
  ]);

  type LedgerEntry = {
    id: string;
    date: string;
    createdAt: Date;
    type: 'DELIVERY' | 'PAYMENT';
    description: string;
    debitKes: number;
    creditKes: number;
    reference: string | null;
  };

  const entries: LedgerEntry[] = [
    ...deliveries.map((d) => ({
      id: d.id,
      date: formatDateOnly(d.deliveryDate),
      createdAt: d.createdAt,
      type: 'DELIVERY' as const,
      description: `Milk delivery (${toNumber(d.quantityLitres)} L @ KES ${toNumber(d.unitPriceKes)}/L)`,
      debitKes: toNumber(d.totalAmountKes),
      creditKes: 0,
      reference: d.paymentStatus,
    })),
    ...payments.map((p) => ({
      id: p.id,
      date: formatDateOnly(p.paymentDate),
      createdAt: p.createdAt,
      type: 'PAYMENT' as const,
      description: `Payment received (${p.method})`,
      debitKes: 0,
      creditKes: toNumber(p.amountKes),
      reference: p.referenceCode ?? null,
    })),
  ].sort((a, b) => {
    const dateDiff = a.date.localeCompare(b.date);
    if (dateDiff !== 0) return dateDiff;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  let runningCents = 0;
  const lines = entries.map((e) => {
    runningCents += toCents(e.debitKes) - toCents(e.creditKes);
    return {
      id: e.id,
      date: e.date,
      type: e.type,
      description: e.description,
      debitKes: e.debitKes,
      creditKes: e.creditKes,
      reference: e.reference,
      runningBalanceKes: fromCents(runningCents),
    };
  });

  return {
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      location: customer.location,
      agreedPricePerLitre: toNumber(customer.agreedPricePerLitre),
      expectedDailyLitres: toNumber(customer.expectedDailyLitres),
      ...decodeCustomerAgreementNotes(
        customer.agreementNotes,
        toNumber(customer.expectedDailyLitres),
      ),
    },
    summary: balances.get(customer.id) ?? {
      totalBilledKes: 0,
      totalPaidKes: 0,
      outstandingBalanceKes: 0,
      creditBalanceKes: 0,
    },
    lines,
  };
}

export function composeCustomerStatementMessage(params: {
  farmName: string;
  customerName: string;
  totalBilledKes: number;
  totalPaidKes: number;
  outstandingBalanceKes: number;
  creditBalanceKes: number;
  recentLines: Array<{
    date: string;
    type: 'DELIVERY' | 'PAYMENT';
    description: string;
    debitKes: number;
    creditKes: number;
  }>;
  locale: 'en' | 'sw';
}): string {
  const {
    farmName,
    customerName,
    totalBilledKes,
    totalPaidKes,
    outstandingBalanceKes,
    creditBalanceKes,
    recentLines,
    locale,
  } = params;

  const recentSnippet = recentLines
    .slice(-3)
    .map((l) =>
      l.type === 'DELIVERY'
        ? `- ${l.date}: +KES ${l.debitKes.toFixed(0)} (${l.description})`
        : `- ${l.date}: -KES ${l.creditKes.toFixed(0)} (${l.description})`,
    )
    .join('\n');

  if (locale === 'sw') {
    const balLine =
      outstandingBalanceKes > 0
        ? `Salio Linalodaiwa: KES ${outstandingBalanceKes.toFixed(2)}`
        : creditBalanceKes > 0
          ? `Salio la Ziada: KES ${creditBalanceKes.toFixed(2)}`
          : 'Salio: KES 0.00 (Imelipwa yote)';
    return [
      `[${farmName}] Taarifa ya Akaunti ya ${customerName}:`,
      `Jumla ya Maziwa: KES ${totalBilledKes.toFixed(2)}`,
      `Jumla Iliyolipwa: KES ${totalPaidKes.toFixed(2)}`,
      balLine,
      ...(recentSnippet ? [`Miamala ya hivi karibuni:\n${recentSnippet}`] : []),
      'Asante kwa biashara yako!',
    ].join('\n');
  }

  const balLine =
    outstandingBalanceKes > 0
      ? `Outstanding Balance: KES ${outstandingBalanceKes.toFixed(2)}`
      : creditBalanceKes > 0
        ? `Credit Balance: KES ${creditBalanceKes.toFixed(2)}`
        : 'Balance: KES 0.00 (Paid in full)';
  return [
    `[${farmName}] Account Statement for ${customerName}:`,
    `Total Billed: KES ${totalBilledKes.toFixed(2)}`,
    `Total Paid: KES ${totalPaidKes.toFixed(2)}`,
    balLine,
    ...(recentSnippet ? [`Recent activity:\n${recentSnippet}`] : []),
    'Thank you for your business!',
  ].join('\n');
}

export function composeCustomerReceiptMessage(params: {
  farmName: string;
  customerName: string;
  amountKes: number;
  paymentDate: string;
  method: string;
  referenceCode: string | null;
  outstandingBalanceKes: number;
  locale: 'en' | 'sw';
}): string {
  const {
    farmName,
    customerName,
    amountKes,
    paymentDate,
    method,
    referenceCode,
    outstandingBalanceKes,
    locale,
  } = params;

  const refText = referenceCode ? ` (Ref: ${referenceCode})` : '';
  if (locale === 'sw') {
    return `[${farmName}] Risiti ya Malipo: Asante ${customerName}! Tumepokea KES ${amountKes.toFixed(2)} tarehe ${paymentDate} kupitia ${method}${refText}. Salio lililobaki: KES ${outstandingBalanceKes.toFixed(2)}.`;
  }
  return `[${farmName}] Payment Receipt: Thank you ${customerName}! Received KES ${amountKes.toFixed(2)} on ${paymentDate} via ${method}${refText}. Remaining balance: KES ${outstandingBalanceKes.toFixed(2)}.`;
}

export function composePaymentReminderMessage(params: {
  farmName: string;
  customerName: string;
  outstandingBalanceKes: number;
  unpaidDeliveriesCount: number;
  oldestUnpaidDate: string | null;
  locale: 'en' | 'sw';
}): string {
  const {
    farmName,
    customerName,
    outstandingBalanceKes,
    unpaidDeliveriesCount,
    oldestUnpaidDate,
    locale,
  } = params;

  if (locale === 'sw') {
    const sinceText = oldestUnpaidDate ? ` (kuanzia ${oldestUnpaidDate})` : '';
    return `[${farmName}] Ukumbusho wa Malipo: Habari ${customerName}, una salio la KES ${outstandingBalanceKes.toFixed(2)} kwa usambazaji ${unpaidDeliveriesCount}${sinceText}. Tafadhali kamilisha malipo yako. Asante!`;
  }
  const sinceText = oldestUnpaidDate ? ` (since ${oldestUnpaidDate})` : '';
  return `[${farmName}] Payment Reminder: Hello ${customerName}, your outstanding milk balance is KES ${outstandingBalanceKes.toFixed(2)} across ${unpaidDeliveriesCount} delivery(ies)${sinceText}. Kindly settle at your convenience. Thank you!`;
}

export async function getCustomerMessagingStatus(farmId: string, customerId?: string) {
  const logs = await prisma.auditLog.findMany({
    where: {
      farmId,
      action: { in: ['customer.message_sent', 'customer.auto_payment_reminder_sent'] },
      ...(customerId ? { entityId: customerId } : {}),
    },
    include: {
      actor: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });

  return {
    capabilities: getMessagingCapabilities(),
    recentMessages: logs.map((log) => {
      const data = (log.afterData ?? {}) as Record<string, unknown>;
      return {
        id: log.id,
        channel: (data.channel as MessagingChannel | undefined) ?? 'WHATSAPP',
        targetType: (data.targetType as CustomerMessageTargetType | undefined) ?? 'STATEMENT',
        customerId: data.customerId ? String(data.customerId) : log.entityId,
        customerName: data.customerName ? String(data.customerName) : null,
        recipientPhone: String(data.recipientPhone ?? ''),
        provider: String(data.provider ?? 'log'),
        mode: String(data.mode ?? 'PREVIEW_ONLY'),
        messagePreview: String(data.messagePreview ?? ''),
        isAutomatic: log.action === 'customer.auto_payment_reminder_sent',
        sentBy:
          log.action === 'customer.auto_payment_reminder_sent'
            ? 'Auto Scheduler'
            : (log.actor?.fullName ?? 'System'),
        createdAt: log.createdAt,
      };
    }),
  };
}

export async function sendCustomerMessage(
  farmId: string,
  customerId: string,
  actorUserId: string,
  input: {
    channel: MessagingChannel;
    targetType: CustomerMessageTargetType;
    paymentId?: string;
    locale: 'en' | 'sw';
    customMessage?: string;
  },
  req: Request,
) {
  const [farm, customer] = await Promise.all([
    prisma.farm.findFirst({
      where: { id: farmId, archivedAt: null },
      select: { id: true, name: true },
    }),
    prisma.customer.findFirst({
      where: { id: customerId, farmId, archivedAt: null },
    }),
  ]);
  if (!farm) throw Errors.notFound('Farm not found');
  if (!customer) throw Errors.notFound('Customer not found');

  let defaultMessage = '';
  const balances = await computeCustomerBalances(farmId, [customer.id]);
  const bal = balances.get(customer.id) ?? {
    totalBilledKes: 0,
    totalPaidKes: 0,
    outstandingBalanceKes: 0,
    creditBalanceKes: 0,
  };

  if (input.targetType === 'STATEMENT') {
    const statement = await getCustomerStatement(farmId, customer.id);
    defaultMessage = composeCustomerStatementMessage({
      farmName: farm.name,
      customerName: customer.name,
      totalBilledKes: statement.summary.totalBilledKes,
      totalPaidKes: statement.summary.totalPaidKes,
      outstandingBalanceKes: statement.summary.outstandingBalanceKes,
      creditBalanceKes: statement.summary.creditBalanceKes,
      recentLines: statement.lines,
      locale: input.locale,
    });
  } else if (input.targetType === 'RECEIPT') {
    const payment = await prisma.payment.findFirst({
      where: { id: input.paymentId, farmId, customerId: customer.id, isVoided: false },
    });
    if (!payment) {
      throw Errors.notFound('Payment record not found for this customer.');
    }
    defaultMessage = composeCustomerReceiptMessage({
      farmName: farm.name,
      customerName: customer.name,
      amountKes: toNumber(payment.amountKes),
      paymentDate: formatDateOnly(payment.paymentDate),
      method: payment.method,
      referenceCode: payment.referenceCode,
      outstandingBalanceKes: bal.outstandingBalanceKes,
      locale: input.locale,
    });
  } else {
    const unpaidDeliveries = await prisma.milkDelivery.findMany({
      where: {
        farmId,
        customerId: customer.id,
        deliveryStatus: DeliveryStatus.DELIVERED,
        paymentStatus: { in: [PaymentStatus.UNPAID, PaymentStatus.PARTIALLY_PAID] },
      },
      orderBy: { deliveryDate: 'asc' },
      select: { deliveryDate: true },
    });
    defaultMessage = composePaymentReminderMessage({
      farmName: farm.name,
      customerName: customer.name,
      outstandingBalanceKes: bal.outstandingBalanceKes,
      unpaidDeliveriesCount: unpaidDeliveries.length,
      oldestUnpaidDate: unpaidDeliveries[0]
        ? formatDateOnly(unpaidDeliveries[0].deliveryDate)
        : null,
      locale: input.locale,
    });
  }

  const finalMessage = input.customMessage?.trim() || defaultMessage;
  const dispatchResult = await dispatchMessage({
    channel: input.channel,
    toPhone: customer.phone,
    message: finalMessage,
    metadata: {
      farmId,
      customerId: customer.id,
      targetType: input.targetType,
      paymentId: input.paymentId ?? null,
    },
  });

  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'customer.message_sent',
    entityType: 'Customer',
    entityId: customer.id,
    afterData: {
      channel: dispatchResult.channel,
      targetType: input.targetType,
      customerId: customer.id,
      customerName: customer.name,
      paymentId: input.paymentId ?? null,
      recipientPhone: dispatchResult.recipientPhone,
      provider: dispatchResult.provider,
      mode: dispatchResult.mode,
      externalMessageId: dispatchResult.externalMessageId,
      messagePreview: dispatchResult.message.slice(0, 240),
    },
    req,
  });

  return {
    ...dispatchResult,
    customerId: customer.id,
    customerName: customer.name,
    targetType: input.targetType,
    sentAt: new Date().toISOString(),
  };
}

export async function runCustomerPaymentAutoReminders(options?: {
  farmId?: string;
  todayStr?: string;
  actorUserId?: string;
}) {
  const todayStr = options?.todayStr ?? getNairobiDateString();
  const sevenDaysAgo = new Date(`${shiftDateString(todayStr, -7)}T00:00:00.000Z`);

  const customers = await prisma.customer.findMany({
    where: {
      ...(options?.farmId ? { farmId: options.farmId } : {}),
      archivedAt: null,
      status: CustomerStatus.ACTIVE,
      farm: { archivedAt: null },
    },
    include: {
      farm: { select: { id: true, name: true } },
    },
  });

  if (customers.length === 0) {
    return {
      todayStr,
      checkedCount: 0,
      sentCount: 0,
      skippedDuplicateCount: 0,
      results: [] as Array<{
        customerId: string;
        customerName: string;
        channel: MessagingChannel;
        outstandingBalanceKes: number;
        mode: string;
        provider: string;
      }>,
    };
  }

  const farmIds = Array.from(new Set(customers.map((c) => c.farmId)));
  const balancesByFarm = new Map<string, Map<string, CustomerBalanceSummary>>();
  for (const fId of farmIds) {
    const ids = customers.filter((c) => c.farmId === fId).map((c) => c.id);
    balancesByFarm.set(fId, await computeCustomerBalances(fId, ids));
  }

  const recentAutoLogs = await prisma.auditLog.findMany({
    where: {
      farmId: { in: farmIds },
      action: 'customer.auto_payment_reminder_sent',
      createdAt: { gte: sevenDaysAgo },
    },
    select: { entityId: true, afterData: true },
  });

  const recentlyReminded = new Set<string>();
  for (const log of recentAutoLogs) {
    const data = (log.afterData ?? {}) as Record<string, unknown>;
    recentlyReminded.add(`${log.entityId ?? ''}|${String(data.channel ?? '')}`);
  }

  const capabilities = getMessagingCapabilities();
  const channelsToSend: MessagingChannel[] = [];
  if (capabilities.smsConfigured) channelsToSend.push('SMS');
  if (capabilities.whatsappConfigured) channelsToSend.push('WHATSAPP');
  if (channelsToSend.length === 0) channelsToSend.push('WHATSAPP');

  let checkedCount = 0;
  let sentCount = 0;
  let skippedDuplicateCount = 0;
  const results: Array<{
    customerId: string;
    customerName: string;
    channel: MessagingChannel;
    outstandingBalanceKes: number;
    mode: string;
    provider: string;
  }> = [];

  for (const c of customers) {
    const bal = balancesByFarm.get(c.farmId)?.get(c.id);
    if (!bal || bal.outstandingBalanceKes <= 0) continue;

    checkedCount += 1;
    const unpaidDeliveries = await prisma.milkDelivery.findMany({
      where: {
        farmId: c.farmId,
        customerId: c.id,
        deliveryStatus: DeliveryStatus.DELIVERED,
        paymentStatus: { in: [PaymentStatus.UNPAID, PaymentStatus.PARTIALLY_PAID] },
      },
      orderBy: { deliveryDate: 'asc' },
      select: { deliveryDate: true },
    });

    const message = composePaymentReminderMessage({
      farmName: c.farm.name,
      customerName: c.name,
      outstandingBalanceKes: bal.outstandingBalanceKes,
      unpaidDeliveriesCount: unpaidDeliveries.length,
      oldestUnpaidDate: unpaidDeliveries[0]
        ? formatDateOnly(unpaidDeliveries[0].deliveryDate)
        : null,
      locale: 'en',
    });

    for (const channel of channelsToSend) {
      const dedupeKey = `${c.id}|${channel}`;
      if (recentlyReminded.has(dedupeKey)) {
        skippedDuplicateCount += 1;
        continue;
      }

      try {
        const dispatchResult = await dispatchMessage({
          channel,
          toPhone: c.phone,
          message,
          metadata: {
            farmId: c.farmId,
            customerId: c.id,
            targetType: 'PAYMENT_REMINDER',
            automatic: true,
          },
        });

        await recordAuditLog({
          farmId: c.farmId,
          actorUserId: options?.actorUserId ?? null,
          action: 'customer.auto_payment_reminder_sent',
          entityType: 'Customer',
          entityId: c.id,
          afterData: {
            channel: dispatchResult.channel,
            targetType: 'PAYMENT_REMINDER',
            customerId: c.id,
            customerName: c.name,
            outstandingBalanceKes: bal.outstandingBalanceKes,
            recipientPhone: dispatchResult.recipientPhone,
            provider: dispatchResult.provider,
            mode: dispatchResult.mode,
            externalMessageId: dispatchResult.externalMessageId,
            messagePreview: dispatchResult.message.slice(0, 240),
          },
        });

        recentlyReminded.add(dedupeKey);
        sentCount += 1;
        results.push({
          customerId: c.id,
          customerName: c.name,
          channel: dispatchResult.channel,
          outstandingBalanceKes: bal.outstandingBalanceKes,
          mode: dispatchResult.mode,
          provider: dispatchResult.provider,
        });
      } catch (err) {
        console.error(
          `[AutoPaymentReminder] Failed for customer ${c.id} (${channel}):`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  }

  return {
    todayStr,
    checkedCount,
    sentCount,
    skippedDuplicateCount,
    results,
  };
}
