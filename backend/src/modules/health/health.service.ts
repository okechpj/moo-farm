import {
  AppetiteLevel,
  CowMood,
  HealthTreatmentStatus,
  MembershipStatus,
  Prisma,
  RoleCode,
  WaterIntakeLevel,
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
import {
  dispatchMessage,
  getMessagingCapabilities,
  MessagingChannel,
} from '../../utils/messaging';
import { round2, toNumber } from '../../utils/numbers';

export type VaccinationDueStatus = 'OVERDUE' | 'DUE_SOON' | 'UPCOMING' | 'NONE';
export type VaccinationScheduleType = 'DISEASE_DRIVEN' | 'AGE_DRIVEN' | 'ROUTINE';
export type AutoReminderMilestone = '3_DAY' | '1_DAY';

const VACCINATION_DUE_SOON_DAYS = 14;
const VAX_META_PREFIX = '[VAX_META:';

export function encodeVaccinationMetadataNotes(input: {
  scheduleType?: VaccinationScheduleType;
  targetDisease?: string | null;
  targetAgeLabel?: string | null;
  reason?: string | null;
  notes?: string | null;
}): string | null {
  const scheduleType = input.scheduleType ?? 'ROUTINE';
  const targetDisease = input.targetDisease?.trim() || null;
  const targetAgeLabel = input.targetAgeLabel?.trim() || null;
  const reason = input.reason?.trim() || null;
  const plainNotes = input.notes?.trim() || null;

  if (scheduleType === 'ROUTINE' && !targetDisease && !targetAgeLabel && !reason) {
    return plainNotes;
  }

  const metaParts = [`type=${scheduleType}`];
  if (targetDisease) metaParts.push(`disease=${targetDisease.replace(/[|\]]/g, '')}`);
  if (targetAgeLabel) metaParts.push(`age=${targetAgeLabel.replace(/[|\]]/g, '')}`);
  if (reason) metaParts.push(`reason=${reason.replace(/[|\]]/g, '')}`);
  const header = `${VAX_META_PREFIX}${metaParts.join('|')}]`;
  const combined = plainNotes ? `${header} ${plainNotes}` : header;
  return combined.slice(0, 500);
}

export function decodeVaccinationMetadataNotes(rawNotes: string | null | undefined): {
  scheduleType: VaccinationScheduleType;
  targetDisease: string | null;
  targetAgeLabel: string | null;
  reason: string | null;
  notes: string | null;
} {
  if (!rawNotes || !rawNotes.startsWith(VAX_META_PREFIX)) {
    return {
      scheduleType: 'ROUTINE',
      targetDisease: null,
      targetAgeLabel: null,
      reason: null,
      notes: rawNotes ?? null,
    };
  }

  const closeIdx = rawNotes.indexOf(']');
  if (closeIdx === -1) {
    return {
      scheduleType: 'ROUTINE',
      targetDisease: null,
      targetAgeLabel: null,
      reason: null,
      notes: rawNotes,
    };
  }

  const metaBody = rawNotes.slice(VAX_META_PREFIX.length, closeIdx);
  const rest = rawNotes.slice(closeIdx + 1).trim() || null;

  let scheduleType: VaccinationScheduleType = 'ROUTINE';
  let targetDisease: string | null = null;
  let targetAgeLabel: string | null = null;
  let reason: string | null = null;

  for (const part of metaBody.split('|')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!val) continue;
    if (key === 'type' && (val === 'DISEASE_DRIVEN' || val === 'AGE_DRIVEN' || val === 'ROUTINE')) {
      scheduleType = val;
    } else if (key === 'disease') {
      targetDisease = val;
    } else if (key === 'age') {
      targetAgeLabel = val;
    } else if (key === 'reason') {
      reason = val;
    }
  }

  return { scheduleType, targetDisease, targetAgeLabel, reason, notes: rest };
}

export function formatAnimalAgeLabel(
  dateOfBirthStr: string | null | undefined,
  refDateStr: string,
): string | null {
  if (!dateOfBirthStr) return null;
  const dobMs = new Date(`${dateOfBirthStr}T00:00:00.000Z`).getTime();
  const refMs = new Date(`${refDateStr}T00:00:00.000Z`).getTime();
  if (Number.isNaN(dobMs) || Number.isNaN(refMs) || refMs < dobMs) return null;
  const totalDays = Math.floor((refMs - dobMs) / (24 * 60 * 60 * 1000));
  const totalMonths = Math.floor(totalDays / 30.4375);
  if (totalMonths < 1) return `${totalDays}d`;
  if (totalMonths < 12) return `${totalMonths}m`;
  const years = Math.floor(totalMonths / 12);
  const remMonths = totalMonths % 12;
  return remMonths > 0 ? `${years}y ${remMonths}m` : `${years}y`;
}

export function getAutoReminderMilestone(daysUntilDue: number | null): AutoReminderMilestone | null {
  if (daysUntilDue === 3) return '3_DAY';
  if (daysUntilDue === 1) return '1_DAY';
  return null;
}

/**
 * Pure helper: flags a cow as needing attention if mood, appetite, water intake,
 * or fever temperature indicates a potential health concern.
 */
export function evaluateNeedsAttention(input: {
  mood: CowMood;
  appetite: AppetiteLevel;
  waterIntake: WaterIntakeLevel;
  temperatureC?: number | null;
  explicitFlag?: boolean;
}): boolean {
  if (input.explicitFlag === true) return true;
  if (input.mood === CowMood.LETHARGIC || input.mood === CowMood.DISTRESSED) return true;
  if (input.appetite === AppetiteLevel.REDUCED || input.appetite === AppetiteLevel.NONE) return true;
  if (input.waterIntake === WaterIntakeLevel.LOW) return true;
  if (
    input.temperatureC !== undefined &&
    input.temperatureC !== null &&
    (input.temperatureC >= 39.5 || input.temperatureC <= 37.5)
  ) {
    return true;
  }
  return false;
}

/**
 * Pure helper: computes integer day difference (targetDate - baseDate) for YYYY-MM-DD strings.
 */
export function diffCalendarDays(baseDateStr: string, targetDateStr: string): number {
  const base = parseDateOnly(baseDateStr).getTime();
  const target = parseDateOnly(targetDateStr).getTime();
  return Math.round((target - base) / 86_400_000);
}

/**
 * Pure helper: evaluates whether a treatment's milk withdrawal window is active on referenceDateStr.
 * `withdrawalEndDate` is inclusive (milk is safe to sell starting the day AFTER withdrawalEndDate).
 */
export function computeWithdrawalStatus(
  treatmentDateStr: string,
  withdrawalEndDateStr: string | null,
  referenceDateStr: string = getNairobiDateString(),
): {
  isActive: boolean;
  daysRemaining: number;
  safeToSellDate: string | null;
} {
  if (!withdrawalEndDateStr) {
    return { isActive: false, daysRemaining: 0, safeToSellDate: null };
  }
  const safeToSellDate = shiftDateString(withdrawalEndDateStr, 1);
  const started = diffCalendarDays(treatmentDateStr, referenceDateStr) >= 0;
  const remainingInclusive = diffCalendarDays(referenceDateStr, withdrawalEndDateStr) + 1;
  const isActive = started && remainingInclusive > 0;
  return {
    isActive,
    daysRemaining: isActive ? remainingInclusive : 0,
    safeToSellDate,
  };
}

/**
 * Pure helper: evaluates vaccination due status relative to referenceDateStr.
 */
export function computeVaccinationDueStatus(
  nextDueDateStr: string | null,
  referenceDateStr: string = getNairobiDateString(),
): { dueStatus: VaccinationDueStatus; daysUntilDue: number | null } {
  if (!nextDueDateStr) {
    return { dueStatus: 'NONE', daysUntilDue: null };
  }
  const daysUntilDue = diffCalendarDays(referenceDateStr, nextDueDateStr);
  if (daysUntilDue < 0) {
    return { dueStatus: 'OVERDUE', daysUntilDue };
  }
  if (daysUntilDue <= VACCINATION_DUE_SOON_DAYS) {
    return { dueStatus: 'DUE_SOON', daysUntilDue };
  }
  return { dueStatus: 'UPCOMING', daysUntilDue };
}

function serializeCheckIn(c: {
  id: string;
  farmId: string;
  animalId: string;
  checkInDate: Date;
  mood: CowMood;
  appetite: AppetiteLevel;
  waterIntake: WaterIntakeLevel;
  temperatureC: Prisma.Decimal | null;
  needsAttention: boolean;
  notes: string | null;
  version: number;
  createdAt: Date;
  animal: { id: string; name: string; tagNumber: string };
  recordedBy: { id: string; fullName: string };
}) {
  return {
    id: c.id,
    farmId: c.farmId,
    animalId: c.animalId,
    animalName: c.animal.name,
    animalTag: c.animal.tagNumber,
    checkInDate: formatDateOnly(c.checkInDate),
    mood: c.mood,
    appetite: c.appetite,
    waterIntake: c.waterIntake,
    temperatureC: c.temperatureC !== null ? toNumber(c.temperatureC) : null,
    needsAttention: c.needsAttention,
    notes: c.notes,
    recordedBy: c.recordedBy,
    version: c.version,
    createdAt: c.createdAt,
  };
}

function serializeVaccination(
  v: {
    id: string;
    farmId: string;
    animalId: string;
    vaccineName: string;
    administeredDate: Date;
    nextDueDate: Date | null;
    dose: string | null;
    administeredBy: string | null;
    batchNumber: string | null;
    notes: string | null;
    version: number;
    createdAt: Date;
    animal: {
      id: string;
      name: string;
      tagNumber: string;
      breed?: string | null;
      dateOfBirth?: Date | null;
    };
    recordedBy: { id: string; fullName: string };
  },
  todayStr: string,
) {
  const nextDueDate = v.nextDueDate ? formatDateOnly(v.nextDueDate) : null;
  const { dueStatus, daysUntilDue } = computeVaccinationDueStatus(nextDueDate, todayStr);
  const decoded = decodeVaccinationMetadataNotes(v.notes);
  const dobStr = v.animal.dateOfBirth ? formatDateOnly(v.animal.dateOfBirth) : null;

  return {
    id: v.id,
    farmId: v.farmId,
    animalId: v.animalId,
    animalName: v.animal.name,
    animalTag: v.animal.tagNumber,
    animalBreed: v.animal.breed ?? null,
    animalAgeLabel: formatAnimalAgeLabel(dobStr, todayStr),
    vaccineName: v.vaccineName,
    administeredDate: formatDateOnly(v.administeredDate),
    nextDueDate,
    dueStatus,
    daysUntilDue,
    dose: v.dose,
    administeredBy: v.administeredBy,
    batchNumber: v.batchNumber,
    scheduleType: decoded.scheduleType,
    targetDisease: decoded.targetDisease,
    targetAgeLabel: decoded.targetAgeLabel,
    reason: decoded.reason,
    notes: decoded.notes,
    recordedBy: v.recordedBy,
    version: v.version,
    createdAt: v.createdAt,
  };
}

function serializeTreatment(
  tr: {
    id: string;
    farmId: string;
    animalId: string;
    conditionName: string;
    symptoms: string | null;
    medicationName: string | null;
    dosage: string | null;
    vetName: string | null;
    treatmentDate: Date;
    withdrawalEndDate: Date | null;
    status: HealthTreatmentStatus;
    costKes: Prisma.Decimal | null;
    notes: string | null;
    version: number;
    createdAt: Date;
    animal: { id: string; name: string; tagNumber: string };
    recordedBy: { id: string; fullName: string };
  },
  todayStr: string,
  includeFinancials: boolean,
) {
  const treatmentDate = formatDateOnly(tr.treatmentDate);
  const withdrawalEndDate = tr.withdrawalEndDate ? formatDateOnly(tr.withdrawalEndDate) : null;
  const withdrawal = computeWithdrawalStatus(treatmentDate, withdrawalEndDate, todayStr);

  return {
    id: tr.id,
    farmId: tr.farmId,
    animalId: tr.animalId,
    animalName: tr.animal.name,
    animalTag: tr.animal.tagNumber,
    conditionName: tr.conditionName,
    symptoms: tr.symptoms,
    medicationName: tr.medicationName,
    dosage: tr.dosage,
    vetName: tr.vetName,
    treatmentDate,
    withdrawalEndDate,
    safeToSellDate: withdrawal.safeToSellDate,
    isWithdrawalActive: withdrawal.isActive,
    withdrawalDaysRemaining: withdrawal.daysRemaining,
    status: tr.status,
    costKes: includeFinancials && tr.costKes !== null ? toNumber(tr.costKes) : null,
    notes: tr.notes,
    recordedBy: tr.recordedBy,
    version: tr.version,
    createdAt: tr.createdAt,
  };
}

export interface ActiveMilkWithdrawalAlert {
  treatmentId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  conditionName: string;
  medicationName: string | null;
  treatmentDate: string;
  withdrawalEndDate: string;
  safeToSellDate: string;
  daysRemaining: number;
}

/**
 * Returns active milk withdrawal alerts for a farm on a given Nairobi calendar date.
 * Used by Health summary, Dashboard, and MilkPage warning banners.
 */
export async function getActiveMilkWithdrawals(
  farmId: string,
  referenceDateStr: string = getNairobiDateString(),
): Promise<ActiveMilkWithdrawalAlert[]> {
  const refDate = parseDateOnly(referenceDateStr);

  const active = await prisma.healthTreatment.findMany({
    where: {
      farmId,
      treatmentDate: { lte: refDate },
      withdrawalEndDate: { gte: refDate },
      animal: { archivedAt: null },
    },
    include: {
      animal: { select: { id: true, name: true, tagNumber: true } },
    },
    orderBy: [{ withdrawalEndDate: 'asc' }, { createdAt: 'desc' }],
  });

  return active.map((tr) => {
    const treatmentDate = formatDateOnly(tr.treatmentDate);
    const withdrawalEndDate = formatDateOnly(tr.withdrawalEndDate!);
    const status = computeWithdrawalStatus(treatmentDate, withdrawalEndDate, referenceDateStr);
    return {
      treatmentId: tr.id,
      animalId: tr.animalId,
      animalName: tr.animal.name,
      animalTag: tr.animal.tagNumber,
      conditionName: tr.conditionName,
      medicationName: tr.medicationName,
      treatmentDate,
      withdrawalEndDate,
      safeToSellDate: status.safeToSellDate!,
      daysRemaining: status.daysRemaining,
    };
  });
}

/**
 * Checks if a specific cow is under an active milk withdrawal period on a given date.
 */
export async function isAnimalUnderWithdrawal(
  farmId: string,
  animalId: string,
  recordDate: Date,
): Promise<boolean> {
  const count = await prisma.healthTreatment.count({
    where: {
      farmId,
      animalId,
      treatmentDate: { lte: recordDate },
      withdrawalEndDate: { gte: recordDate },
    },
  });
  return count > 0;
}

export async function getHealthSummary(farmId: string) {
  const todayStr = getNairobiDateString();
  const todayDate = parseDateOnly(todayStr);

  const [
    totalActiveCows,
    todayCheckIns,
    activeWithdrawals,
    ongoingTreatmentsCount,
    scheduledVaccinations,
  ] = await Promise.all([
    prisma.animal.count({ where: { farmId, archivedAt: null } }),
    prisma.healthCheckIn.findMany({
      where: { farmId, checkInDate: todayDate },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    getActiveMilkWithdrawals(farmId, todayStr),
    prisma.healthTreatment.count({
      where: {
        farmId,
        status: { in: [HealthTreatmentStatus.ONGOING, HealthTreatmentStatus.FOLLOW_UP] },
        animal: { archivedAt: null },
      },
    }),
    prisma.vaccination.findMany({
      where: {
        farmId,
        nextDueDate: { not: null },
        animal: { archivedAt: null },
      },
      include: {
        animal: {
          select: { id: true, name: true, tagNumber: true, breed: true, dateOfBirth: true },
        },
        recordedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { nextDueDate: 'asc' },
      take: 50,
    }),
  ]);

  const checkedInCowIds = new Set(todayCheckIns.map((c) => c.animalId));
  const cowsNeedingAttention = todayCheckIns
    .filter((c) => c.needsAttention)
    .map(serializeCheckIn);

  const serializedVaccines = scheduledVaccinations.map((v) => serializeVaccination(v, todayStr));
  const vaccinationAlerts = serializedVaccines.filter(
    (v) => v.dueStatus === 'OVERDUE' || v.dueStatus === 'DUE_SOON',
  );

  return {
    nairobiDate: todayStr,
    totalActiveCows,
    checkedInTodayCount: checkedInCowIds.size,
    cowsNeedingAttentionCount: new Set(cowsNeedingAttention.map((c) => c.animalId)).size,
    ongoingTreatmentsCount,
    activeWithdrawalsCount: activeWithdrawals.length,
    overdueVaccinationsCount: vaccinationAlerts.filter((v) => v.dueStatus === 'OVERDUE').length,
    dueSoonVaccinationsCount: vaccinationAlerts.filter((v) => v.dueStatus === 'DUE_SOON').length,
    activeWithdrawals,
    vaccinationAlerts,
    cowsNeedingAttention,
  };
}

export async function listCheckIns(
  farmId: string,
  filters: { animalId?: string; from?: string; to?: string; limit: number },
) {
  const rows = await prisma.healthCheckIn.findMany({
    where: {
      farmId,
      ...(filters.animalId ? { animalId: filters.animalId } : {}),
      ...(filters.from || filters.to
        ? {
            checkInDate: {
              ...(filters.from ? { gte: parseDateOnly(filters.from, 'from') } : {}),
              ...(filters.to ? { lte: parseDateOnly(filters.to, 'to') } : {}),
            },
          }
        : {}),
    },
    include: {
      animal: { select: { id: true, name: true, tagNumber: true } },
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ checkInDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map(serializeCheckIn);
}

export async function createCheckIn(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    animalId: string;
    checkInDate?: string | null;
    mood: CowMood;
    appetite: AppetiteLevel;
    waterIntake: WaterIntakeLevel;
    temperatureC?: number | null;
    needsAttention?: boolean;
    notes?: string | null;
  },
  req: Request,
) {
  const animal = await prisma.animal.findFirst({
    where: { id: input.animalId, farmId, archivedAt: null },
  });
  if (!animal) {
    throw Errors.notFound('Selected cow was not found on this farm.');
  }

  const dateStr = input.checkInDate ? input.checkInDate : getNairobiDateString();
  const checkInDate = parseDateOnly(dateStr, 'checkInDate');
  const tempVal =
    input.temperatureC !== undefined && input.temperatureC !== null
      ? round2(input.temperatureC)
      : null;

  const needsAttention = evaluateNeedsAttention({
    mood: input.mood,
    appetite: input.appetite,
    waterIntake: input.waterIntake,
    temperatureC: tempVal,
    explicitFlag: input.needsAttention,
  });

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.healthCheckIn.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        animalId: animal.id,
        checkInDate,
        mood: input.mood,
        appetite: input.appetite,
        waterIntake: input.waterIntake,
        temperatureC: tempVal,
        needsAttention,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'health.checkin_recorded',
        entityType: 'HealthCheckIn',
        entityId: row.id,
        afterData: {
          animalName: animal.name,
          checkInDate: dateStr,
          mood: row.mood,
          appetite: row.appetite,
          waterIntake: row.waterIntake,
          needsAttention: row.needsAttention,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeCheckIn(created);
}

export async function listVaccinations(
  farmId: string,
  filters: { animalId?: string; limit: number },
) {
  const todayStr = getNairobiDateString();
  const rows = await prisma.vaccination.findMany({
    where: {
      farmId,
      ...(filters.animalId ? { animalId: filters.animalId } : {}),
    },
    include: {
      animal: {
        select: { id: true, name: true, tagNumber: true, breed: true, dateOfBirth: true },
      },
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ administeredDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map((v) => serializeVaccination(v, todayStr));
}

export async function createVaccination(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    animalId: string;
    vaccineName: string;
    administeredDate?: string | null;
    nextDueDate?: string | null;
    dose?: string | null;
    administeredBy?: string | null;
    batchNumber?: string | null;
    scheduleType?: VaccinationScheduleType;
    targetDisease?: string | null;
    targetAgeLabel?: string | null;
    reason?: string | null;
    notes?: string | null;
  },
  req: Request,
) {
  const animal = await prisma.animal.findFirst({
    where: { id: input.animalId, farmId, archivedAt: null },
  });
  if (!animal) {
    throw Errors.notFound('Selected cow was not found on this farm.');
  }

  const adminDateStr = input.administeredDate ? input.administeredDate : getNairobiDateString();
  const administeredDate = parseDateOnly(adminDateStr, 'administeredDate');
  const nextDueDate = input.nextDueDate ? parseDateOnly(input.nextDueDate, 'nextDueDate') : null;

  if (nextDueDate && nextDueDate < administeredDate) {
    throw Errors.validation('Next due date cannot be earlier than the administered date.');
  }

  const encodedNotes = encodeVaccinationMetadataNotes({
    scheduleType: input.scheduleType,
    targetDisease: input.targetDisease,
    targetAgeLabel: input.targetAgeLabel,
    reason: input.reason,
    notes: input.notes,
  });

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.vaccination.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        animalId: animal.id,
        vaccineName: input.vaccineName.trim(),
        administeredDate,
        nextDueDate,
        dose: input.dose?.trim() || null,
        administeredBy: input.administeredBy?.trim() || null,
        batchNumber: input.batchNumber?.trim() || null,
        notes: encodedNotes,
        recordedById: actorUserId,
      },
      include: {
        animal: {
          select: { id: true, name: true, tagNumber: true, breed: true, dateOfBirth: true },
        },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'health.vaccination_recorded',
        entityType: 'Vaccination',
        entityId: row.id,
        afterData: {
          animalName: animal.name,
          vaccineName: row.vaccineName,
          administeredDate: adminDateStr,
          nextDueDate: input.nextDueDate || null,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeVaccination(created, getNairobiDateString());
}

export async function updateVaccination(
  farmId: string,
  vaccinationId: string,
  actorUserId: string,
  input: {
    vaccineName?: string;
    administeredDate?: string | null;
    nextDueDate?: string | null;
    dose?: string | null;
    administeredBy?: string | null;
    batchNumber?: string | null;
    scheduleType?: VaccinationScheduleType;
    targetDisease?: string | null;
    targetAgeLabel?: string | null;
    reason?: string | null;
    notes?: string | null;
  },
  req: Request,
) {
  const existing = await prisma.vaccination.findFirst({
    where: { id: vaccinationId, farmId },
    include: { animal: { select: { name: true } } },
  });
  if (!existing) {
    throw Errors.notFound('Vaccination record not found.');
  }

  const nextAdminDate =
    input.administeredDate !== undefined
      ? input.administeredDate
        ? parseDateOnly(input.administeredDate, 'administeredDate')
        : existing.administeredDate
      : existing.administeredDate;

  const nextDue =
    input.nextDueDate !== undefined
      ? input.nextDueDate
        ? parseDateOnly(input.nextDueDate, 'nextDueDate')
        : null
      : existing.nextDueDate;

  if (nextDue && nextDue < nextAdminDate) {
    throw Errors.validation('Next due date cannot be earlier than the administered date.');
  }

  const prevDecoded = decodeVaccinationMetadataNotes(existing.notes);
  const hasMetaUpdate =
    input.scheduleType !== undefined ||
    input.targetDisease !== undefined ||
    input.targetAgeLabel !== undefined ||
    input.reason !== undefined ||
    input.notes !== undefined;

  const nextEncodedNotes = hasMetaUpdate
    ? encodeVaccinationMetadataNotes({
        scheduleType: input.scheduleType ?? prevDecoded.scheduleType,
        targetDisease:
          input.targetDisease !== undefined ? input.targetDisease : prevDecoded.targetDisease,
        targetAgeLabel:
          input.targetAgeLabel !== undefined ? input.targetAgeLabel : prevDecoded.targetAgeLabel,
        reason: input.reason !== undefined ? input.reason : prevDecoded.reason,
        notes: input.notes !== undefined ? input.notes : prevDecoded.notes,
      })
    : undefined;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.vaccination.update({
      where: { id: existing.id },
      data: {
        ...(input.vaccineName !== undefined ? { vaccineName: input.vaccineName.trim() } : {}),
        ...(input.administeredDate ? { administeredDate: nextAdminDate } : {}),
        ...(input.nextDueDate !== undefined ? { nextDueDate: nextDue } : {}),
        ...(input.dose !== undefined ? { dose: input.dose ? input.dose.trim() : null } : {}),
        ...(input.administeredBy !== undefined
          ? { administeredBy: input.administeredBy ? input.administeredBy.trim() : null }
          : {}),
        ...(input.batchNumber !== undefined
          ? { batchNumber: input.batchNumber ? input.batchNumber.trim() : null }
          : {}),
        ...(nextEncodedNotes !== undefined ? { notes: nextEncodedNotes } : {}),
        version: { increment: 1 },
      },
      include: {
        animal: {
          select: { id: true, name: true, tagNumber: true, breed: true, dateOfBirth: true },
        },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'health.vaccination_updated',
        entityType: 'Vaccination',
        entityId: row.id,
        afterData: {
          animalName: existing.animal.name,
          vaccineName: row.vaccineName,
          nextDueDate: row.nextDueDate ? formatDateOnly(row.nextDueDate) : null,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeVaccination(updated, getNairobiDateString());
}

export async function listTreatments(
  farmId: string,
  filters: {
    animalId?: string;
    status?: HealthTreatmentStatus;
    activeWithdrawalOnly?: boolean;
    limit: number;
    includeFinancials: boolean;
  },
) {
  const todayStr = getNairobiDateString();
  const todayDate = parseDateOnly(todayStr);

  const rows = await prisma.healthTreatment.findMany({
    where: {
      farmId,
      ...(filters.animalId ? { animalId: filters.animalId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.activeWithdrawalOnly
        ? {
            treatmentDate: { lte: todayDate },
            withdrawalEndDate: { gte: todayDate },
          }
        : {}),
    },
    include: {
      animal: { select: { id: true, name: true, tagNumber: true } },
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ treatmentDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map((tr) => serializeTreatment(tr, todayStr, filters.includeFinancials));
}

export async function createTreatment(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    animalId: string;
    conditionName: string;
    symptoms?: string | null;
    medicationName?: string | null;
    dosage?: string | null;
    vetName?: string | null;
    treatmentDate?: string | null;
    withdrawalDays?: number | null;
    withdrawalEndDate?: string | null;
    status: HealthTreatmentStatus;
    costKes?: number | null;
    notes?: string | null;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const animal = await prisma.animal.findFirst({
    where: { id: input.animalId, farmId, archivedAt: null },
  });
  if (!animal) {
    throw Errors.notFound('Selected cow was not found on this farm.');
  }

  const treatDateStr = input.treatmentDate ? input.treatmentDate : getNairobiDateString();
  const treatmentDate = parseDateOnly(treatDateStr, 'treatmentDate');

  let withdrawalEndDate: Date | null = null;
  let withdrawalEndStr: string | null = null;

  if (input.withdrawalEndDate) {
    withdrawalEndStr = input.withdrawalEndDate;
    withdrawalEndDate = parseDateOnly(withdrawalEndStr, 'withdrawalEndDate');
  } else if (input.withdrawalDays && input.withdrawalDays > 0) {
    // Inclusive withdrawal window: withdrawalDays = 3 starting Mon -> Mon, Tue, Wed (end = treatDate + 2)
    withdrawalEndStr = shiftDateString(treatDateStr, input.withdrawalDays - 1);
    withdrawalEndDate = parseDateOnly(withdrawalEndStr, 'withdrawalEndDate');
  }

  if (withdrawalEndDate && withdrawalEndDate < treatmentDate) {
    throw Errors.validation('Milk withdrawal end date cannot be earlier than the treatment date.');
  }

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.healthTreatment.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        animalId: animal.id,
        conditionName: input.conditionName.trim(),
        symptoms: input.symptoms?.trim() || null,
        medicationName: input.medicationName?.trim() || null,
        dosage: input.dosage?.trim() || null,
        vetName: input.vetName?.trim() || null,
        treatmentDate,
        withdrawalEndDate,
        status: input.status,
        costKes:
          input.costKes !== undefined && input.costKes !== null ? round2(input.costKes) : null,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'health.treatment_recorded',
        entityType: 'HealthTreatment',
        entityId: row.id,
        afterData: {
          animalName: animal.name,
          conditionName: row.conditionName,
          medicationName: row.medicationName,
          treatmentDate: treatDateStr,
          withdrawalEndDate: withdrawalEndStr,
          status: row.status,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeTreatment(created, getNairobiDateString(), includeFinancials);
}

export async function updateTreatment(
  farmId: string,
  treatmentId: string,
  actorUserId: string,
  input: {
    conditionName?: string;
    symptoms?: string | null;
    medicationName?: string | null;
    dosage?: string | null;
    vetName?: string | null;
    withdrawalEndDate?: string | null;
    status?: HealthTreatmentStatus;
    costKes?: number | null;
    notes?: string | null;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const existing = await prisma.healthTreatment.findFirst({
    where: { id: treatmentId, farmId },
    include: { animal: { select: { name: true } } },
  });
  if (!existing) {
    throw Errors.notFound('Treatment record not found.');
  }

  const nextWithdrawalEnd =
    input.withdrawalEndDate !== undefined
      ? input.withdrawalEndDate
        ? parseDateOnly(input.withdrawalEndDate, 'withdrawalEndDate')
        : null
      : existing.withdrawalEndDate;

  if (nextWithdrawalEnd && nextWithdrawalEnd < existing.treatmentDate) {
    throw Errors.validation('Milk withdrawal end date cannot be earlier than the treatment date.');
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.healthTreatment.update({
      where: { id: existing.id },
      data: {
        ...(input.conditionName !== undefined ? { conditionName: input.conditionName.trim() } : {}),
        ...(input.symptoms !== undefined
          ? { symptoms: input.symptoms ? input.symptoms.trim() : null }
          : {}),
        ...(input.medicationName !== undefined
          ? { medicationName: input.medicationName ? input.medicationName.trim() : null }
          : {}),
        ...(input.dosage !== undefined
          ? { dosage: input.dosage ? input.dosage.trim() : null }
          : {}),
        ...(input.vetName !== undefined
          ? { vetName: input.vetName ? input.vetName.trim() : null }
          : {}),
        ...(input.withdrawalEndDate !== undefined ? { withdrawalEndDate: nextWithdrawalEnd } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.costKes !== undefined
          ? { costKes: input.costKes !== null ? round2(input.costKes) : null }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes ? input.notes.trim() : null } : {}),
        version: { increment: 1 },
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'health.treatment_updated',
        entityType: 'HealthTreatment',
        entityId: row.id,
        beforeData: {
          status: existing.status,
          withdrawalEndDate: existing.withdrawalEndDate
            ? formatDateOnly(existing.withdrawalEndDate)
            : null,
        },
        afterData: {
          animalName: existing.animal.name,
          conditionName: row.conditionName,
          status: row.status,
          withdrawalEndDate: row.withdrawalEndDate
            ? formatDateOnly(row.withdrawalEndDate)
            : null,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeTreatment(updated, getNairobiDateString(), includeFinancials);
}

export type HealthReminderTargetType = 'VACCINATION' | 'TREATMENT' | 'DIGEST';

export function composeVaccinationReminderMessage(params: {
  farmName: string;
  animalName: string;
  tagNumber: string;
  animalBreed?: string | null;
  animalAgeLabel?: string | null;
  vaccineName: string;
  nextDueDate: string | null;
  dueStatus: VaccinationDueStatus;
  daysUntilDue: number | null;
  vetName?: string | null;
  scheduleType?: VaccinationScheduleType;
  targetDisease?: string | null;
  targetAgeLabel?: string | null;
  reason?: string | null;
  locale: 'en' | 'sw';
}): string {
  const {
    farmName,
    animalName,
    tagNumber,
    animalBreed,
    animalAgeLabel,
    vaccineName,
    nextDueDate,
    dueStatus,
    daysUntilDue,
    vetName,
    scheduleType,
    targetDisease,
    targetAgeLabel,
    reason,
    locale,
  } = params;

  const cowDetailsParts = [
    locale === 'sw' ? `Alama: ${tagNumber}` : `Tag: ${tagNumber}`,
    ...(animalBreed ? [locale === 'sw' ? `Aina: ${animalBreed}` : `Breed: ${animalBreed}`] : []),
    ...(animalAgeLabel
      ? [locale === 'sw' ? `Umri: ${animalAgeLabel}` : `Age: ${animalAgeLabel}`]
      : []),
  ];
  const cowLabel = `${animalName} (${cowDetailsParts.join(', ')})`;

  const vetLabel = vetName?.trim()
    ? vetName.trim()
    : locale === 'sw'
      ? 'Daktari wa Shamba'
      : 'Farm Vet (TBD)';

  const whyParts: string[] = [];
  if (scheduleType === 'AGE_DRIVEN') {
    whyParts.push(
      locale === 'sw'
        ? `Chanjo ya Umri${targetAgeLabel ? ` (${targetAgeLabel})` : ''}`
        : `Age-driven${targetAgeLabel ? ` (${targetAgeLabel})` : ''}`,
    );
  } else if (scheduleType === 'DISEASE_DRIVEN') {
    whyParts.push(locale === 'sw' ? 'Kulingana na Ugonjwa' : 'Disease-driven');
  }
  if (targetDisease) whyParts.push(targetDisease);
  if (reason) whyParts.push(reason);
  const whyText =
    whyParts.length > 0
      ? whyParts.join(' — ')
      : locale === 'sw'
        ? `Kinga ya ${vaccineName}`
        : `Routine ${vaccineName} protection`;

  if (locale === 'sw') {
    if (!nextDueDate) {
      return `[${farmName}] Ukumbusho wa Chanjo: ${cowLabel} — ${vaccineName}. Daktari: ${vetLabel}. Sababu: ${whyText}.`;
    }
    if (dueStatus === 'OVERDUE') {
      const overdueDays = Math.abs(daysUntilDue ?? 0);
      return `[${farmName}] CHANJO IMECHELEWA: ${cowLabel} anahitaji chanjo ya ${vaccineName}. Tarehe ilikuwa ${nextDueDate} (imechelewa siku ${overdueDays}). Daktari: ${vetLabel}. Sababu: ${whyText}.`;
    }
    const timingLabel =
      daysUntilDue === 1
        ? 'Kesho (bado siku 1)'
        : daysUntilDue !== null
          ? `Bado siku ${daysUntilDue}`
          : '';
    return `[${farmName}] UKUMBUSHO WA CHANJO${timingLabel ? ` (${timingLabel})` : ''}: ${cowLabel} atahitaji chanjo ya ${vaccineName} tarehe ${nextDueDate}. Daktari: ${vetLabel}. Sababu: ${whyText}.`;
  }

  if (!nextDueDate) {
    return `[${farmName}] Vaccination Reminder: ${cowLabel} — ${vaccineName}. Vet: ${vetLabel}. Reason: ${whyText}.`;
  }
  if (dueStatus === 'OVERDUE') {
    const overdueDays = Math.abs(daysUntilDue ?? 0);
    return `[${farmName}] OVERDUE VACCINATION: ${cowLabel} is due for ${vaccineName}. Due date was ${nextDueDate} (${overdueDays}d overdue). Vet: ${vetLabel}. Reason: ${whyText}.`;
  }
  const timingLabel =
    daysUntilDue === 1
      ? 'Tomorrow (in 1 day)'
      : daysUntilDue !== null
        ? `In ${daysUntilDue} days`
        : '';
  return `[${farmName}] VACCINATION REMINDER${timingLabel ? ` (${timingLabel})` : ''}: ${cowLabel} is due for ${vaccineName} on ${nextDueDate}. Vet: ${vetLabel}. Reason: ${whyText}.`;
}

export function composeTreatmentReminderMessage(params: {
  farmName: string;
  animalName: string;
  tagNumber: string;
  conditionName: string;
  medicationName: string | null;
  status: HealthTreatmentStatus;
  withdrawalEndDate: string | null;
  safeToSellDate: string | null;
  isWithdrawalActive: boolean;
  daysRemaining: number;
  locale: 'en' | 'sw';
}): string {
  const {
    farmName,
    animalName,
    tagNumber,
    conditionName,
    medicationName,
    status,
    withdrawalEndDate,
    safeToSellDate,
    isWithdrawalActive,
    daysRemaining,
    locale,
  } = params;

  const medSuffix = medicationName ? ` (${medicationName})` : '';
  if (locale === 'sw') {
    if (isWithdrawalActive && withdrawalEndDate) {
      return `[${farmName}] Tahadhari ya Matibabu & Maziwa: ${animalName} (${tagNumber}) anatibiwa ${conditionName}${medSuffix}. Usiuze maziwa hadi ${safeToSellDate ?? withdrawalEndDate} (bado siku ${daysRemaining}).`;
    }
    return `[${farmName}] Ukumbusho wa Matibabu (${status}): ${animalName} (${tagNumber}) — ${conditionName}${medSuffix}. Tafadhali fuatilia hali yake leo.`;
  }

  if (isWithdrawalActive && withdrawalEndDate) {
    return `[${farmName}] Treatment & Milk Withdrawal Alert: ${animalName} (${tagNumber}) — ${conditionName}${medSuffix}. Do not sell milk until ${safeToSellDate ?? withdrawalEndDate} (${daysRemaining}d remaining).`;
  }
  return `[${farmName}] Treatment Follow-up (${status}): ${animalName} (${tagNumber}) — ${conditionName}${medSuffix}. Please check cow recovery today.`;
}

export function composeHealthDigestMessage(params: {
  farmName: string;
  todayStr: string;
  vaccinationAlerts: Array<{
    animalName: string;
    animalTag: string;
    vaccineName: string;
    nextDueDate: string | null;
    dueStatus: VaccinationDueStatus;
  }>;
  activeWithdrawals: Array<{
    animalName: string;
    animalTag: string;
    conditionName: string;
    safeToSellDate: string | null;
  }>;
  ongoingTreatmentsCount: number;
  locale: 'en' | 'sw';
}): string {
  const {
    farmName,
    todayStr,
    vaccinationAlerts,
    activeWithdrawals,
    ongoingTreatmentsCount,
    locale,
  } = params;

  const vacLines = vaccinationAlerts.slice(0, 4).map((v) =>
    locale === 'sw'
      ? `- ${v.animalName} (${v.animalTag}): ${v.vaccineName} (${v.dueStatus === 'OVERDUE' ? 'imechelewa' : v.nextDueDate ?? ''})`
      : `- ${v.animalName} (${v.animalTag}): ${v.vaccineName} (${v.dueStatus === 'OVERDUE' ? 'OVERDUE' : v.nextDueDate ?? ''})`,
  );

  const wdLines = activeWithdrawals.slice(0, 4).map((w) =>
    locale === 'sw'
      ? `- ${w.animalName} (${w.animalTag}): ${w.conditionName} (zuia maziwa hadi ${w.safeToSellDate ?? ''})`
      : `- ${w.animalName} (${w.animalTag}): ${w.conditionName} (withhold milk until ${w.safeToSellDate ?? ''})`,
  );

  if (locale === 'sw') {
    const parts = [`[${farmName}] Muhtasari wa Afya (${todayStr}):`];
    if (vacLines.length > 0) {
      parts.push(`Chanjo zijazo/zilizochelewa (${vaccinationAlerts.length}):\n${vacLines.join('\n')}`);
    }
    if (wdLines.length > 0) {
      parts.push(`Maziwa yaliyozuiliwa (${activeWithdrawals.length}):\n${wdLines.join('\n')}`);
    }
    if (vacLines.length === 0 && wdLines.length === 0) {
      parts.push(
        ongoingTreatmentsCount > 0
          ? `Kuna matibabu ${ongoingTreatmentsCount} yanayoendelea. Hakuna chanjo zilizochelewa.`
          : 'Hakuna chanjo zilizochelewa au maziwa yaliyozuiliwa leo.',
      );
    }
    return parts.join('\n\n');
  }

  const parts = [`[${farmName}] Herd Health Reminder (${todayStr}):`];
  if (vacLines.length > 0) {
    parts.push(`Upcoming/Overdue Vaccinations (${vaccinationAlerts.length}):\n${vacLines.join('\n')}`);
  }
  if (wdLines.length > 0) {
    parts.push(`Active Milk Withdrawals (${activeWithdrawals.length}):\n${wdLines.join('\n')}`);
  }
  if (vacLines.length === 0 && wdLines.length === 0) {
    parts.push(
      ongoingTreatmentsCount > 0
        ? `${ongoingTreatmentsCount} ongoing treatment(s) require monitoring. No overdue vaccinations.`
        : 'No overdue vaccinations or active milk withdrawals today.',
    );
  }
  return parts.join('\n\n');
}

export async function getHealthReminderStatus(farmId: string) {
  const [memberships, recentLogs] = await Promise.all([
    prisma.farmMembership.findMany({
      where: {
        farmId,
        status: MembershipStatus.ACTIVE,
        user: { isActive: true },
      },
      include: {
        user: { select: { id: true, fullName: true, phone: true } },
        role: { select: { code: true, name: true } },
      },
      orderBy: { joinedAt: 'asc' },
    }),
    prisma.auditLog.findMany({
      where: {
        farmId,
        action: { in: ['health.reminder_sent', 'health.auto_vaccination_reminder_sent'] },
      },
      include: {
        actor: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  return {
    capabilities: getMessagingCapabilities(),
    recipients: memberships.map((m) => ({
      userId: m.user.id,
      fullName: m.user.fullName,
      phone: m.user.phone,
      roleCode: m.role.code,
      roleName: m.role.name,
    })),
    recentReminders: recentLogs.map((log) => {
      const data = ((log.afterData ?? log.metadata ?? {}) as Record<string, unknown>);
      return {
        id: log.id,
        channel: (data.channel as MessagingChannel | undefined) ?? 'SMS',
        targetType: (data.targetType as HealthReminderTargetType | undefined) ?? 'DIGEST',
        recipientPhone: String(data.recipientPhone ?? ''),
        recipientName: data.recipientName ? String(data.recipientName) : null,
        provider: String(data.provider ?? 'log'),
        mode: String(data.mode ?? 'PREVIEW_ONLY'),
        messagePreview: String(data.messagePreview ?? ''),
        isAutomatic: log.action === 'health.auto_vaccination_reminder_sent',
        milestone: data.milestone ? String(data.milestone) : null,
        sentBy:
          log.action === 'health.auto_vaccination_reminder_sent'
            ? 'Auto Scheduler'
            : (log.actor?.fullName ?? 'System'),
        createdAt: log.createdAt,
      };
    }),
  };
}

export async function sendHealthReminder(
  farmId: string,
  actorUserId: string,
  input: {
    channel: MessagingChannel;
    targetType: HealthReminderTargetType;
    targetId?: string;
    recipientUserId?: string;
    recipientPhone?: string;
    locale: 'en' | 'sw';
    customMessage?: string;
  },
  req: Request,
) {
  const todayStr = getNairobiDateString();
  const farm = await prisma.farm.findFirst({
    where: { id: farmId, archivedAt: null },
    select: { id: true, name: true },
  });
  if (!farm) {
    throw Errors.notFound('Farm was not found.');
  }

  let resolvedPhone = input.recipientPhone?.trim() || '';
  let recipientName: string | null = null;

  if (!resolvedPhone) {
    const targetUserId = input.recipientUserId ?? actorUserId;
    const membership = await prisma.farmMembership.findFirst({
      where: {
        farmId,
        userId: targetUserId,
        status: MembershipStatus.ACTIVE,
      },
      include: {
        user: { select: { id: true, fullName: true, phone: true } },
      },
    });
    if (!membership) {
      throw Errors.notFound('Selected farm member was not found on this farm.');
    }
    resolvedPhone = membership.user.phone;
    recipientName = membership.user.fullName;
  }

  let entityType: string = 'Farm';
  let entityId: string = farm.id;
  let defaultMessage = '';

  if (input.targetType === 'VACCINATION') {
    const vax = await prisma.vaccination.findFirst({
      where: { id: input.targetId, farmId, animal: { archivedAt: null } },
      include: {
        animal: {
          select: { id: true, name: true, tagNumber: true, breed: true, dateOfBirth: true },
        },
      },
    });
    if (!vax) {
      throw Errors.notFound('Vaccination record was not found on this farm.');
    }
    const nextDueStr = vax.nextDueDate ? formatDateOnly(vax.nextDueDate) : null;
    const dueInfo = computeVaccinationDueStatus(nextDueStr, todayStr);
    const decoded = decodeVaccinationMetadataNotes(vax.notes);
    const dobStr = vax.animal.dateOfBirth ? formatDateOnly(vax.animal.dateOfBirth) : null;
    entityType = 'Vaccination';
    entityId = vax.id;
    defaultMessage = composeVaccinationReminderMessage({
      farmName: farm.name,
      animalName: vax.animal.name,
      tagNumber: vax.animal.tagNumber,
      animalBreed: vax.animal.breed,
      animalAgeLabel: formatAnimalAgeLabel(dobStr, todayStr),
      vaccineName: vax.vaccineName,
      nextDueDate: nextDueStr,
      dueStatus: dueInfo.dueStatus,
      daysUntilDue: dueInfo.daysUntilDue,
      vetName: vax.administeredBy,
      scheduleType: decoded.scheduleType,
      targetDisease: decoded.targetDisease,
      targetAgeLabel: decoded.targetAgeLabel,
      reason: decoded.reason,
      locale: input.locale,
    });
  } else if (input.targetType === 'TREATMENT') {
    const tr = await prisma.healthTreatment.findFirst({
      where: { id: input.targetId, farmId, animal: { archivedAt: null } },
      include: { animal: { select: { id: true, name: true, tagNumber: true } } },
    });
    if (!tr) {
      throw Errors.notFound('Treatment record was not found on this farm.');
    }
    const treatmentDateStr = formatDateOnly(tr.treatmentDate);
    const withdrawalEndStr = tr.withdrawalEndDate ? formatDateOnly(tr.withdrawalEndDate) : null;
    const wd = computeWithdrawalStatus(treatmentDateStr, withdrawalEndStr, todayStr);
    entityType = 'HealthTreatment';
    entityId = tr.id;
    defaultMessage = composeTreatmentReminderMessage({
      farmName: farm.name,
      animalName: tr.animal.name,
      tagNumber: tr.animal.tagNumber,
      conditionName: tr.conditionName,
      medicationName: tr.medicationName,
      status: tr.status,
      withdrawalEndDate: withdrawalEndStr,
      safeToSellDate: wd.safeToSellDate,
      isWithdrawalActive: wd.isActive,
      daysRemaining: wd.daysRemaining,
      locale: input.locale,
    });
  } else {
    const summary = await getHealthSummary(farmId);
    defaultMessage = composeHealthDigestMessage({
      farmName: farm.name,
      todayStr,
      vaccinationAlerts: summary.vaccinationAlerts.map((v) => ({
        animalName: v.animalName,
        animalTag: v.animalTag,
        vaccineName: v.vaccineName,
        nextDueDate: v.nextDueDate,
        dueStatus: v.dueStatus,
      })),
      activeWithdrawals: summary.activeWithdrawals.map((w) => ({
        animalName: w.animalName,
        animalTag: w.animalTag,
        conditionName: w.conditionName,
        safeToSellDate: w.safeToSellDate,
      })),
      ongoingTreatmentsCount: summary.ongoingTreatmentsCount,
      locale: input.locale,
    });
  }

  const finalMessage = input.customMessage?.trim() || defaultMessage;

  const dispatchResult = await dispatchMessage({
    channel: input.channel,
    toPhone: resolvedPhone,
    message: finalMessage,
    metadata: {
      farmId,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
    },
  });

  await recordAuditLog({
    farmId,
    actorUserId,
    action: 'health.reminder_sent',
    entityType,
    entityId,
    afterData: {
      channel: dispatchResult.channel,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      recipientPhone: dispatchResult.recipientPhone,
      recipientName,
      provider: dispatchResult.provider,
      mode: dispatchResult.mode,
      externalMessageId: dispatchResult.externalMessageId,
      messagePreview: dispatchResult.message.slice(0, 240),
    },
    req,
  });

  return {
    ...dispatchResult,
    recipientName,
    targetType: input.targetType,
    sentAt: new Date().toISOString(),
  };
}

/**
 * Automatically checks for vaccinations due in exactly 3 days or 1 day and dispatches
 * SMS / WhatsApp reminders to each farm owner, deduplicated by vaccinationId + milestone + nextDueDate + channel.
 */
export async function runDueVaccinationAutoReminders(options?: {
  farmId?: string;
  todayStr?: string;
}) {
  const todayStr = options?.todayStr ?? getNairobiDateString();
  const targetIn1Day = parseDateOnly(shiftDateString(todayStr, 1));
  const targetIn3Days = parseDateOnly(shiftDateString(todayStr, 3));

  const dueVaccinations = await prisma.vaccination.findMany({
    where: {
      ...(options?.farmId ? { farmId: options.farmId } : {}),
      nextDueDate: { in: [targetIn1Day, targetIn3Days] },
      animal: { archivedAt: null },
      farm: { archivedAt: null },
    },
    include: {
      farm: { select: { id: true, name: true } },
      animal: {
        select: { id: true, name: true, tagNumber: true, breed: true, dateOfBirth: true },
      },
    },
  });

  if (dueVaccinations.length === 0) {
    return {
      todayStr,
      checkedCount: 0,
      sentCount: 0,
      skippedDuplicateCount: 0,
      results: [] as Array<{
        vaccinationId: string;
        milestone: AutoReminderMilestone;
        channel: MessagingChannel;
        recipientPhone: string;
        mode: string;
        provider: string;
      }>,
    };
  }

  const capabilities = getMessagingCapabilities();
  const channelsToSend: MessagingChannel[] = [];
  if (capabilities.smsConfigured) channelsToSend.push('SMS');
  if (capabilities.whatsappConfigured) channelsToSend.push('WHATSAPP');
  if (channelsToSend.length === 0) {
    // Fallback to preview-only log dispatch on SMS & WhatsApp so the owner still has ready-to-send records
    channelsToSend.push('WHATSAPP');
  }

  const farmIds = Array.from(new Set(dueVaccinations.map((v) => v.farmId)));
  const ownerMemberships = await prisma.farmMembership.findMany({
    where: {
      farmId: { in: farmIds },
      status: MembershipStatus.ACTIVE,
      role: { code: RoleCode.FARM_OWNER },
      user: { isActive: true },
    },
    include: {
      user: { select: { id: true, fullName: true, phone: true, preferredLocale: true } },
    },
    orderBy: { joinedAt: 'asc' },
  });

  const existingAutoLogs = await prisma.auditLog.findMany({
    where: {
      farmId: { in: farmIds },
      action: 'health.auto_vaccination_reminder_sent',
      entityId: { in: dueVaccinations.map((v) => v.id) },
    },
    select: { entityId: true, afterData: true },
  });

  const sentKeySet = new Set<string>();
  for (const log of existingAutoLogs) {
    const data = (log.afterData ?? {}) as Record<string, unknown>;
    const key = `${log.entityId ?? ''}|${String(data.milestone ?? '')}|${String(data.nextDueDate ?? '')}|${String(data.channel ?? '')}|${String(data.recipientPhone ?? '')}`;
    sentKeySet.add(key);
  }

  let sentCount = 0;
  let skippedDuplicateCount = 0;
  const results: Array<{
    vaccinationId: string;
    milestone: AutoReminderMilestone;
    channel: MessagingChannel;
    recipientPhone: string;
    mode: string;
    provider: string;
  }> = [];

  for (const vax of dueVaccinations) {
    const nextDueStr = vax.nextDueDate ? formatDateOnly(vax.nextDueDate) : null;
    if (!nextDueStr) continue;
    const dueInfo = computeVaccinationDueStatus(nextDueStr, todayStr);
    const milestone = getAutoReminderMilestone(dueInfo.daysUntilDue);
    if (!milestone) continue;

    const owners = ownerMemberships.filter((m) => m.farmId === vax.farmId);
    if (owners.length === 0) continue;

    const decoded = decodeVaccinationMetadataNotes(vax.notes);
    const dobStr = vax.animal.dateOfBirth ? formatDateOnly(vax.animal.dateOfBirth) : null;

    for (const owner of owners) {
      const ownerLocale: 'en' | 'sw' = owner.user.preferredLocale === 'sw' ? 'sw' : 'en';
      const message = composeVaccinationReminderMessage({
        farmName: vax.farm.name,
        animalName: vax.animal.name,
        tagNumber: vax.animal.tagNumber,
        animalBreed: vax.animal.breed,
        animalAgeLabel: formatAnimalAgeLabel(dobStr, todayStr),
        vaccineName: vax.vaccineName,
        nextDueDate: nextDueStr,
        dueStatus: dueInfo.dueStatus,
        daysUntilDue: dueInfo.daysUntilDue,
        vetName: vax.administeredBy,
        scheduleType: decoded.scheduleType,
        targetDisease: decoded.targetDisease,
        targetAgeLabel: decoded.targetAgeLabel,
        reason: decoded.reason,
        locale: ownerLocale,
      });

      for (const channel of channelsToSend) {
        const dedupeKey = `${vax.id}|${milestone}|${nextDueStr}|${channel}|${owner.user.phone}`;
        if (sentKeySet.has(dedupeKey)) {
          skippedDuplicateCount += 1;
          continue;
        }

        try {
          const dispatchResult = await dispatchMessage({
            channel,
            toPhone: owner.user.phone,
            message,
            metadata: {
              farmId: vax.farmId,
              targetType: 'VACCINATION',
              targetId: vax.id,
              milestone,
              automatic: true,
            },
          });

          await recordAuditLog({
            farmId: vax.farmId,
            actorUserId: owner.user.id,
            action: 'health.auto_vaccination_reminder_sent',
            entityType: 'Vaccination',
            entityId: vax.id,
            afterData: {
              channel: dispatchResult.channel,
              targetType: 'VACCINATION',
              targetId: vax.id,
              milestone,
              nextDueDate: nextDueStr,
              recipientPhone: dispatchResult.recipientPhone,
              recipientName: owner.user.fullName,
              provider: dispatchResult.provider,
              mode: dispatchResult.mode,
              externalMessageId: dispatchResult.externalMessageId,
              messagePreview: dispatchResult.message.slice(0, 240),
            },
          });

          sentKeySet.add(dedupeKey);
          sentCount += 1;
          results.push({
            vaccinationId: vax.id,
            milestone,
            channel: dispatchResult.channel,
            recipientPhone: dispatchResult.recipientPhone,
            mode: dispatchResult.mode,
            provider: dispatchResult.provider,
          });
        } catch (err) {
          console.error(
            `[AutoVaccinationReminder] Failed for vaccination ${vax.id} (${channel}):`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }
  }

  return {
    todayStr,
    checkedCount: dueVaccinations.length,
    sentCount,
    skippedDuplicateCount,
    results,
  };
}
