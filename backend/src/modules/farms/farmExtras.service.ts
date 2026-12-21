import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Request } from 'express';
import { prisma } from '../../config/prisma';
import { recordAuditLog } from '../../utils/audit';
import { getNairobiDateString, parseDateOnly } from '../../utils/date';
import { Errors } from '../../utils/errors';
import { normalizePhoneNumber } from '../../utils/phone';

export type WeatherCondition = 'SUNNY' | 'CLOUDY' | 'RAINY' | 'STORMY' | 'DRY';
export type FarmContactRole = 'VET' | 'AI_TECHNICIAN' | 'AGROVET' | 'TRANSPORTER' | 'OTHER';
export type AttachmentCategory = 'PHOTO' | 'VOICE_NOTE';
export type AttachmentTargetType = 'ANIMAL' | 'HEALTH' | 'BREEDING' | 'FARM';

export interface WeatherLogEntry {
  id: string;
  date: string;
  condition: WeatherCondition;
  rainfallMm: number | null;
  temperatureC: number | null;
  notes: string | null;
  recordedBy: string;
  createdAt: Date;
}

export interface FarmContactEntry {
  id: string;
  name: string;
  role: FarmContactRole;
  phone: string;
  organization: string | null;
  location: string | null;
  notes: string | null;
  createdAt: Date;
}

export interface FarmAttachmentEntry {
  id: string;
  targetType: AttachmentTargetType;
  targetId: string | null;
  category: AttachmentCategory;
  title: string;
  mimeType: string;
  dataUrl: string;
  notes: string | null;
  recordedBy: string;
  createdAt: Date;
}

export async function listWeatherLogs(farmId: string, limit = 30): Promise<WeatherLogEntry[]> {
  const logs = await prisma.auditLog.findMany({
    where: { farmId, action: 'farm.weather_logged' },
    include: { actor: { select: { fullName: true } } },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return logs.map((l) => {
    const d = (l.afterData ?? {}) as Record<string, unknown>;
    return {
      id: l.id,
      date: String(d.date ?? getNairobiDateString(l.createdAt)),
      condition: (d.condition as WeatherCondition) ?? 'SUNNY',
      rainfallMm: d.rainfallMm !== null && d.rainfallMm !== undefined ? Number(d.rainfallMm) : null,
      temperatureC:
        d.temperatureC !== null && d.temperatureC !== undefined ? Number(d.temperatureC) : null,
      notes: d.notes ? String(d.notes) : null,
      recordedBy: l.actor?.fullName ?? 'System',
      createdAt: l.createdAt,
    };
  });
}

export async function createWeatherLog(
  farmId: string,
  actorUserId: string,
  input: {
    date?: string;
    condition: WeatherCondition;
    rainfallMm?: number | null;
    temperatureC?: number | null;
    notes?: string | null;
  },
  req: Request,
): Promise<WeatherLogEntry> {
  const dateStr = input.date || getNairobiDateString();
  parseDateOnly(dateStr, 'date');
  const id = randomUUID();

  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'farm.weather_logged',
    entityType: 'WeatherLog',
    entityId: id,
    afterData: {
      date: dateStr,
      condition: input.condition,
      rainfallMm: input.rainfallMm ?? null,
      temperatureC: input.temperatureC ?? null,
      notes: input.notes?.trim() || null,
    },
    req,
  });

  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    select: { fullName: true },
  });

  return {
    id,
    date: dateStr,
    condition: input.condition,
    rainfallMm: input.rainfallMm ?? null,
    temperatureC: input.temperatureC ?? null,
    notes: input.notes?.trim() || null,
    recordedBy: actor?.fullName ?? 'You',
    createdAt: new Date(),
  };
}

export async function listFarmContacts(farmId: string): Promise<FarmContactEntry[]> {
  const logs = await prisma.auditLog.findMany({
    where: {
      farmId,
      action: { in: ['farm.contact_saved', 'farm.contact_removed'] },
    },
    orderBy: { createdAt: 'asc' },
  });

  const map = new Map<string, FarmContactEntry>();
  for (const l of logs) {
    if (!l.entityId) continue;
    if (l.action === 'farm.contact_removed') {
      map.delete(l.entityId);
      continue;
    }
    const d = (l.afterData ?? {}) as Record<string, unknown>;
    map.set(l.entityId, {
      id: l.entityId,
      name: String(d.name ?? ''),
      role: (d.role as FarmContactRole) ?? 'VET',
      phone: String(d.phone ?? ''),
      organization: d.organization ? String(d.organization) : null,
      location: d.location ? String(d.location) : null,
      notes: d.notes ? String(d.notes) : null,
      createdAt: l.createdAt,
    });
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveFarmContact(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    name: string;
    role: FarmContactRole;
    phone: string;
    organization?: string | null;
    location?: string | null;
    notes?: string | null;
  },
  req: Request,
): Promise<FarmContactEntry> {
  const contactId = input.id ?? randomUUID();
  const phone = normalizePhoneNumber(input.phone);

  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'farm.contact_saved',
    entityType: 'FarmContact',
    entityId: contactId,
    afterData: {
      name: input.name.trim(),
      role: input.role,
      phone,
      organization: input.organization?.trim() || null,
      location: input.location?.trim() || null,
      notes: input.notes?.trim() || null,
    },
    req,
  });

  return {
    id: contactId,
    name: input.name.trim(),
    role: input.role,
    phone,
    organization: input.organization?.trim() || null,
    location: input.location?.trim() || null,
    notes: input.notes?.trim() || null,
    createdAt: new Date(),
  };
}

export async function removeFarmContact(
  farmId: string,
  contactId: string,
  actorUserId: string,
  req: Request,
) {
  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'farm.contact_removed',
    entityType: 'FarmContact',
    entityId: contactId,
    req,
  });
  return { removed: true, contactId };
}

export async function listAttachments(
  farmId: string,
  filters?: { targetType?: AttachmentTargetType; targetId?: string; limit?: number },
): Promise<FarmAttachmentEntry[]> {
  const logs = await prisma.auditLog.findMany({
    where: {
      farmId,
      action: { in: ['farm.attachment_added', 'farm.attachment_removed'] },
    },
    include: { actor: { select: { fullName: true } } },
    orderBy: { createdAt: 'asc' },
  });

  const map = new Map<string, FarmAttachmentEntry>();
  for (const l of logs) {
    if (!l.entityId) continue;
    if (l.action === 'farm.attachment_removed') {
      map.delete(l.entityId);
      continue;
    }
    const d = (l.afterData ?? {}) as Record<string, unknown>;
    const tType = (d.targetType as AttachmentTargetType) ?? 'FARM';
    const tId = d.targetId ? String(d.targetId) : null;

    if (filters?.targetType && tType !== filters.targetType) continue;
    if (filters?.targetId && tId !== filters.targetId) continue;

    map.set(l.entityId, {
      id: l.entityId,
      targetType: tType,
      targetId: tId,
      category: (d.category as AttachmentCategory) ?? 'PHOTO',
      title: String(d.title ?? 'Attachment'),
      mimeType: String(d.mimeType ?? 'application/octet-stream'),
      dataUrl: String(d.dataUrl ?? ''),
      notes: d.notes ? String(d.notes) : null,
      recordedBy: l.actor?.fullName ?? 'System',
      createdAt: l.createdAt,
    });
  }

  return Array.from(map.values())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, filters?.limit ?? 50);
}

export async function addAttachment(
  farmId: string,
  actorUserId: string,
  input: {
    targetType: AttachmentTargetType;
    targetId?: string | null;
    category: AttachmentCategory;
    title: string;
    mimeType: string;
    dataUrl: string;
    notes?: string | null;
  },
  req: Request,
): Promise<FarmAttachmentEntry> {
  if (!input.dataUrl.startsWith('data:')) {
    throw Errors.validation('Attachment must be a valid base64 data URL.');
  }
  if (input.dataUrl.length > 3_500_000) {
    throw Errors.validation('Attachment is too large (max ~2.5 MB).');
  }

  const id = randomUUID();
  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'farm.attachment_added',
    entityType: 'Attachment',
    entityId: id,
    afterData: {
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      category: input.category,
      title: input.title.trim(),
      mimeType: input.mimeType,
      dataUrl: input.dataUrl,
      notes: input.notes?.trim() || null,
    },
    req,
  });

  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    select: { fullName: true },
  });

  return {
    id,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    category: input.category,
    title: input.title.trim(),
    mimeType: input.mimeType,
    dataUrl: input.dataUrl,
    notes: input.notes?.trim() || null,
    recordedBy: actor?.fullName ?? 'You',
    createdAt: new Date(),
  };
}

export async function removeAttachment(
  farmId: string,
  attachmentId: string,
  actorUserId: string,
  req: Request,
) {
  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'farm.attachment_removed',
    entityType: 'Attachment',
    entityId: attachmentId,
    req,
  });
  return { removed: true, attachmentId };
}

export async function exportFullFarmBackup(farmId: string) {
  const [
    farm,
    animals,
    milkProductions,
    customers,
    milkDeliveries,
    payments,
    healthCheckIns,
    vaccinations,
    healthTreatments,
    expenses,
    otherIncomes,
    feedItems,
    feedingLogs,
    breedingRecords,
    farmTasks,
    weatherLogs,
    contacts,
    attachments,
  ] = await Promise.all([
    prisma.farm.findFirst({ where: { id: farmId, archivedAt: null } }),
    prisma.animal.findMany({ where: { farmId } }),
    prisma.milkProduction.findMany({ where: { farmId } }),
    prisma.customer.findMany({ where: { farmId } }),
    prisma.milkDelivery.findMany({ where: { farmId } }),
    prisma.payment.findMany({ where: { farmId } }),
    prisma.healthCheckIn.findMany({ where: { farmId } }),
    prisma.vaccination.findMany({ where: { farmId } }),
    prisma.healthTreatment.findMany({ where: { farmId } }),
    prisma.farmExpense.findMany({ where: { farmId } }),
    prisma.otherIncome.findMany({ where: { farmId } }),
    prisma.feedItem.findMany({ where: { farmId } }),
    prisma.feedingLog.findMany({ where: { farmId } }),
    prisma.breedingRecord.findMany({ where: { farmId } }),
    prisma.farmTask.findMany({ where: { farmId } }),
    listWeatherLogs(farmId, 200),
    listFarmContacts(farmId),
    listAttachments(farmId, { limit: 200 }),
  ]);

  if (!farm) throw Errors.notFound('Farm not found');

  return {
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    farm,
    counts: {
      animals: animals.length,
      milkProductions: milkProductions.length,
      customers: customers.length,
      milkDeliveries: milkDeliveries.length,
      payments: payments.length,
      healthCheckIns: healthCheckIns.length,
      vaccinations: vaccinations.length,
      healthTreatments: healthTreatments.length,
      expenses: expenses.length,
      otherIncomes: otherIncomes.length,
      feedItems: feedItems.length,
      feedingLogs: feedingLogs.length,
      breedingRecords: breedingRecords.length,
      farmTasks: farmTasks.length,
      weatherLogs: weatherLogs.length,
      contacts: contacts.length,
      attachments: attachments.length,
    },
    data: {
      animals,
      milkProductions,
      customers,
      milkDeliveries,
      payments,
      healthCheckIns,
      vaccinations,
      healthTreatments,
      expenses,
      otherIncomes,
      feedItems,
      feedingLogs,
      breedingRecords,
      farmTasks,
      weatherLogs,
      contacts,
      attachments,
    },
  };
}

export async function restoreFarmBackup(
  farmId: string,
  actorUserId: string,
  payload: {
    backupVersion?: number;
    data?: {
      animals?: Array<Record<string, unknown>>;
      customers?: Array<Record<string, unknown>>;
      feedItems?: Array<Record<string, unknown>>;
      farmTasks?: Array<Record<string, unknown>>;
      contacts?: Array<Record<string, unknown>>;
    };
  },
  req: Request,
) {
  if (!payload || typeof payload !== 'object' || !payload.data) {
    throw Errors.validation('Invalid backup file format: missing data object.');
  }

  const { animals = [], customers = [], feedItems = [], farmTasks = [], contacts = [] } =
    payload.data;

  let restoredAnimals = 0;
  let restoredCustomers = 0;
  let restoredFeedItems = 0;
  let restoredTasks = 0;
  let restoredContacts = 0;

  await prisma.$transaction(async (tx) => {
    for (const a of animals) {
      const id = String(a.id ?? '');
      const tagNumber = String(a.tagNumber ?? '').trim();
      const name = String(a.name ?? '').trim();
      if (!id || !tagNumber || !name) continue;
      const existing = await tx.animal.findFirst({
        where: { farmId, OR: [{ id }, { tagNumber }] },
      });
      if (!existing) {
        await tx.animal.create({
          data: {
            id,
            farmId,
            name,
            tagNumber,
            breed: String(a.breed ?? 'Friesian'),
            dateOfBirth: a.dateOfBirth ? new Date(String(a.dateOfBirth)) : null,
            origin: (a.origin as 'PURCHASED' | 'BORN_ON_FARM') ?? 'PURCHASED',
            status:
              (a.status as 'MILKING' | 'DRY' | 'PREGNANT' | 'SOLD' | 'DECEASED' | 'OTHER') ??
              'MILKING',
            notes: a.notes ? String(a.notes) : null,
            createdById: actorUserId,
          },
        });
        restoredAnimals += 1;
      }
    }

    for (const c of customers) {
      const id = String(c.id ?? '');
      const name = String(c.name ?? '').trim();
      const phone = String(c.phone ?? '').trim();
      if (!id || !name || !phone) continue;
      const existing = await tx.customer.findFirst({ where: { id, farmId } });
      if (!existing) {
        await tx.customer.create({
          data: {
            id,
            farmId,
            name,
            phone,
            location: c.location ? String(c.location) : null,
            agreedPricePerLitre: new Prisma.Decimal(Number(c.agreedPricePerLitre ?? 60)),
            expectedDailyLitres: new Prisma.Decimal(Number(c.expectedDailyLitres ?? 0)),
            agreementNotes: c.agreementNotes ? String(c.agreementNotes) : null,
            status: (c.status as 'ACTIVE' | 'PAUSED' | 'INACTIVE') ?? 'ACTIVE',
            createdById: actorUserId,
          },
        });
        restoredCustomers += 1;
      }
    }

    for (const f of feedItems) {
      const id = String(f.id ?? '');
      const name = String(f.name ?? '').trim();
      if (!id || !name) continue;
      const existing = await tx.feedItem.findFirst({
        where: { farmId, OR: [{ id }, { name }] },
      });
      if (!existing) {
        await tx.feedItem.create({
          data: {
            id,
            farmId,
            name,
            category: (f.category as 'CONCENTRATE' | 'HAY' | 'SILAGE' | 'FODDER' | 'MINERAL' | 'SUPPLEMENT' | 'OTHER') ?? 'OTHER',
            unit: (f.unit as 'KG' | 'BALES' | 'BAGS' | 'LITRES') ?? 'KG',
            currentStock: new Prisma.Decimal(Number(f.currentStock ?? 0)),
            lowStockThreshold: new Prisma.Decimal(Number(f.lowStockThreshold ?? 10)),
            unitCostKes:
              f.unitCostKes !== null && f.unitCostKes !== undefined
                ? new Prisma.Decimal(Number(f.unitCostKes))
                : null,
          },
        });
        restoredFeedItems += 1;
      }
    }

    for (const t of farmTasks) {
      const id = String(t.id ?? '');
      const title = String(t.title ?? '').trim();
      if (!id || !title) continue;
      const existing = await tx.farmTask.findFirst({ where: { id, farmId } });
      if (!existing) {
        await tx.farmTask.create({
          data: {
            id,
            farmId,
            title,
            description: t.description ? String(t.description) : null,
            dueDate: t.dueDate ? new Date(String(t.dueDate)) : null,
            createdById: actorUserId,
          },
        });
        restoredTasks += 1;
      }
    }
  });

  for (const ct of contacts) {
    const id = String(ct.id ?? '');
    const name = String(ct.name ?? '').trim();
    const phone = String(ct.phone ?? '').trim();
    if (!id || !name || !phone) continue;
    await saveFarmContact(
      farmId,
      actorUserId,
      {
        id,
        name,
        role: (ct.role as FarmContactRole) ?? 'VET',
        phone,
        organization: ct.organization ? String(ct.organization) : null,
        location: ct.location ? String(ct.location) : null,
        notes: ct.notes ? String(ct.notes) : null,
      },
      req,
    );
    restoredContacts += 1;
  }

  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'farm.backup_restored',
    entityType: 'Farm',
    entityId: farmId,
    afterData: {
      restoredAnimals,
      restoredCustomers,
      restoredFeedItems,
      restoredTasks,
      restoredContacts,
    },
    req,
  });

  return {
    restored: {
      animals: restoredAnimals,
      customers: restoredCustomers,
      feedItems: restoredFeedItems,
      farmTasks: restoredTasks,
      contacts: restoredContacts,
    },
  };
}
