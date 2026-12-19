import {
  AnimalStatus,
  BreedingEventType,
  BreedingStatus,
  InseminationMethod,
  PregnancyCheckResult,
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

export const BOVINE_GESTATION_DAYS = 283;
export const HEAT_CYCLE_DAYS = 21;

export function inferBreedingStatus(params: {
  eventType: BreedingEventType;
  pregnancyResult?: PregnancyCheckResult | null;
  explicitStatus?: BreedingStatus;
}): BreedingStatus {
  if (params.explicitStatus) return params.explicitStatus;
  switch (params.eventType) {
    case BreedingEventType.HEAT:
      return BreedingStatus.HEAT_OBSERVED;
    case BreedingEventType.INSEMINATION:
      return BreedingStatus.INSEMINATED;
    case BreedingEventType.PREGNANCY_CHECK:
      if (params.pregnancyResult === PregnancyCheckResult.POSITIVE) {
        return BreedingStatus.PREGNANT;
      }
      if (params.pregnancyResult === PregnancyCheckResult.NEGATIVE) {
        return BreedingStatus.FAILED;
      }
      return BreedingStatus.INSEMINATED;
    case BreedingEventType.CALVING:
      return BreedingStatus.CALVED;
    case BreedingEventType.ABORTION:
      return BreedingStatus.FAILED;
    case BreedingEventType.DRY_OFF:
      return BreedingStatus.PREGNANT;
    default:
      return BreedingStatus.OPEN;
  }
}

export function computeExpectedCalvingDateStr(
  eventType: BreedingEventType,
  eventDateStr: string,
  explicitExpectedStr?: string | null,
  pregnancyResult?: PregnancyCheckResult | null,
): string | null {
  if (explicitExpectedStr) return explicitExpectedStr;
  if (eventType === BreedingEventType.INSEMINATION) {
    return shiftDateString(eventDateStr, BOVINE_GESTATION_DAYS);
  }
  if (
    eventType === BreedingEventType.PREGNANCY_CHECK &&
    pregnancyResult === PregnancyCheckResult.POSITIVE
  ) {
    return shiftDateString(eventDateStr, BOVINE_GESTATION_DAYS);
  }
  return null;
}

export function computeCalvingUrgency(
  expectedCalvingDateStr: string | null,
  todayStr: string,
): { daysUntilCalving: number | null; calvingAlertLevel: 'OVERDUE' | 'DUE_SOON' | 'UPCOMING' | 'NONE' } {
  if (!expectedCalvingDateStr) {
    return { daysUntilCalving: null, calvingAlertLevel: 'NONE' };
  }
  const expectedMs = new Date(`${expectedCalvingDateStr}T00:00:00.000Z`).getTime();
  const todayMs = new Date(`${todayStr}T00:00:00.000Z`).getTime();
  const days = Math.round((expectedMs - todayMs) / (24 * 60 * 60 * 1000));
  if (days < 0) return { daysUntilCalving: days, calvingAlertLevel: 'OVERDUE' };
  if (days <= 14) return { daysUntilCalving: days, calvingAlertLevel: 'DUE_SOON' };
  if (days <= 45) return { daysUntilCalving: days, calvingAlertLevel: 'UPCOMING' };
  return { daysUntilCalving: days, calvingAlertLevel: 'NONE' };
}

type BreedingRecordWithRelations = Prisma.BreedingRecordGetPayload<{
  include: {
    animal: { select: { id: true; name: true; tagNumber: true; status: true } };
    recordedBy: { select: { id: true, fullName: true } };
  };
}>;

function serializeBreedingRecord(
  row: BreedingRecordWithRelations,
  includeFinancials: boolean,
  todayStr: string,
) {
  const eventDateStr = formatDateOnly(row.eventDate);
  const expectedStr = row.expectedCalvingDate ? formatDateOnly(row.expectedCalvingDate) : null;
  const actualStr = row.actualCalvingDate ? formatDateOnly(row.actualCalvingDate) : null;
  const isCompleted =
    row.breedingStatus === BreedingStatus.CALVED ||
    row.breedingStatus === BreedingStatus.FAILED ||
    Boolean(actualStr);

  const urgency = isCompleted
    ? { daysUntilCalving: null, calvingAlertLevel: 'NONE' as const }
    : computeCalvingUrgency(expectedStr, todayStr);

  return {
    id: row.id,
    farmId: row.farmId,
    animalId: row.animalId,
    animalName: row.animal.name,
    animalTag: row.animal.tagNumber,
    animalStatus: row.animal.status,
    eventType: row.eventType,
    eventDate: eventDateStr,
    breedingStatus: row.breedingStatus,
    inseminationMethod: row.inseminationMethod,
    sireName: row.sireName,
    sireBreed: row.sireBreed,
    aiBatchCode: row.aiBatchCode,
    technicianName: row.technicianName,
    pregnancyResult: row.pregnancyResult,
    expectedCalvingDate: expectedStr,
    actualCalvingDate: actualStr,
    daysUntilCalving: urgency.daysUntilCalving,
    calvingAlertLevel: urgency.calvingAlertLevel,
    calfSex: row.calfSex,
    calfTagNumber: row.calfTagNumber,
    calfName: row.calfName,
    ...(includeFinancials
      ? { costKes: row.costKes !== null ? toNumber(row.costKes) : null }
      : { costKes: null }),
    notes: row.notes,
    recordedBy: row.recordedBy,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getBreedingSummary(farmId: string) {
  const todayStr = getNairobiDateString();
  const thirtyDaysAgo = parseDateOnly(shiftDateString(todayStr, -30));

  const [records, pregnantAnimalsCount] = await Promise.all([
    prisma.breedingRecord.findMany({
      where: { farmId },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true, status: true, archivedAt: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
      orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.animal.count({
      where: { farmId, archivedAt: null, status: AnimalStatus.PREGNANT },
    }),
  ]);

  const activeRecords = records.filter((r) => r.animal.archivedAt === null);

  // Deduplicate latest record per cow to determine current calving/heat alerts
  const latestByAnimal = new Map<string, (typeof activeRecords)[number]>();
  for (const r of activeRecords) {
    if (!latestByAnimal.has(r.animalId)) {
      latestByAnimal.set(r.animalId, r);
    }
  }

  const calvingReminders: {
    recordId: string;
    animalId: string;
    animalName: string;
    animalTag: string;
    expectedCalvingDate: string;
    daysUntilCalving: number;
    calvingAlertLevel: 'OVERDUE' | 'DUE_SOON' | 'UPCOMING';
  }[] = [];

  const heatReminders: {
    recordId: string;
    animalId: string;
    animalName: string;
    animalTag: string;
    lastHeatDate: string;
    nextExpectedHeatDate: string;
    daysUntilHeat: number;
  }[] = [];

  for (const r of latestByAnimal.values()) {
    if (
      (r.breedingStatus === BreedingStatus.PREGNANT ||
        r.breedingStatus === BreedingStatus.INSEMINATED) &&
      r.expectedCalvingDate &&
      !r.actualCalvingDate
    ) {
      const expectedStr = formatDateOnly(r.expectedCalvingDate);
      const { daysUntilCalving, calvingAlertLevel } = computeCalvingUrgency(expectedStr, todayStr);
      if (daysUntilCalving !== null && calvingAlertLevel !== 'NONE') {
        calvingReminders.push({
          recordId: r.id,
          animalId: r.animalId,
          animalName: r.animal.name,
          animalTag: r.animal.tagNumber,
          expectedCalvingDate: expectedStr,
          daysUntilCalving,
          calvingAlertLevel,
        });
      }
    } else if (r.eventType === BreedingEventType.HEAT) {
      const lastHeatStr = formatDateOnly(r.eventDate);
      const nextHeatStr = shiftDateString(lastHeatStr, HEAT_CYCLE_DAYS);
      const nextMs = new Date(`${nextHeatStr}T00:00:00.000Z`).getTime();
      const todayMs = new Date(`${todayStr}T00:00:00.000Z`).getTime();
      const daysUntilHeat = Math.round((nextMs - todayMs) / (24 * 60 * 60 * 1000));
      if (daysUntilHeat >= -3 && daysUntilHeat <= 7) {
        heatReminders.push({
          recordId: r.id,
          animalId: r.animalId,
          animalName: r.animal.name,
          animalTag: r.animal.tagNumber,
          lastHeatDate: lastHeatStr,
          nextExpectedHeatDate: nextHeatStr,
          daysUntilHeat,
        });
      }
    }
  }

  calvingReminders.sort((a, b) => a.daysUntilCalving - b.daysUntilCalving);
  heatReminders.sort((a, b) => a.daysUntilHeat - b.daysUntilHeat);

  const recentEventsCount = activeRecords.filter((r) => r.eventDate >= thirtyDaysAgo).length;
  const dueWithin30DaysCount = calvingReminders.filter((c) => c.daysUntilCalving <= 30).length;
  const overdueCalvingCount = calvingReminders.filter((c) => c.daysUntilCalving < 0).length;

  return {
    nairobiDate: todayStr,
    pregnantCowsCount: pregnantAnimalsCount,
    dueWithin30DaysCount,
    overdueCalvingCount,
    recentEventsCount,
    calvingReminders,
    heatReminders,
  };
}

export async function listBreedingRecords(
  farmId: string,
  filters: {
    animalId?: string;
    eventType?: BreedingEventType;
    from?: string;
    to?: string;
    limit: number;
    includeFinancials: boolean;
  },
) {
  const todayStr = getNairobiDateString();
  const rows = await prisma.breedingRecord.findMany({
    where: {
      farmId,
      ...(filters.animalId ? { animalId: filters.animalId } : {}),
      ...(filters.eventType ? { eventType: filters.eventType } : {}),
      ...(filters.from || filters.to
        ? {
            eventDate: {
              ...(filters.from ? { gte: parseDateOnly(filters.from, 'from') } : {}),
              ...(filters.to ? { lte: parseDateOnly(filters.to, 'to') } : {}),
            },
          }
        : {}),
    },
    include: {
      animal: { select: { id: true, name: true, tagNumber: true, status: true } },
      recordedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map((r) => serializeBreedingRecord(r, filters.includeFinancials, todayStr));
}

export async function createBreedingRecord(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    animalId: string;
    eventType: BreedingEventType;
    eventDate?: string | null;
    breedingStatus?: BreedingStatus;
    inseminationMethod?: InseminationMethod | null;
    sireName?: string | null;
    sireBreed?: string | null;
    aiBatchCode?: string | null;
    technicianName?: string | null;
    pregnancyResult?: PregnancyCheckResult | null;
    expectedCalvingDate?: string | null;
    actualCalvingDate?: string | null;
    calfSex?: string | null;
    calfTagNumber?: string | null;
    calfName?: string | null;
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

  const todayStr = getNairobiDateString();
  const eventDateStr = input.eventDate ? input.eventDate : todayStr;
  const eventDate = parseDateOnly(eventDateStr, 'eventDate');

  const expectedCalvingStr = computeExpectedCalvingDateStr(
    input.eventType,
    eventDateStr,
    input.expectedCalvingDate || null,
    input.pregnancyResult ?? null,
  );
  const expectedCalvingDate = expectedCalvingStr
    ? parseDateOnly(expectedCalvingStr, 'expectedCalvingDate')
    : null;

  const actualCalvingStr =
    input.actualCalvingDate ||
    (input.eventType === BreedingEventType.CALVING ? eventDateStr : null);
  const actualCalvingDate = actualCalvingStr
    ? parseDateOnly(actualCalvingStr, 'actualCalvingDate')
    : null;

  const breedingStatus = inferBreedingStatus({
    eventType: input.eventType,
    pregnancyResult: input.pregnancyResult ?? null,
    explicitStatus: input.breedingStatus,
  });

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.breedingRecord.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        animalId: animal.id,
        eventType: input.eventType,
        eventDate,
        breedingStatus,
        inseminationMethod: input.inseminationMethod ?? null,
        sireName: input.sireName?.trim() || null,
        sireBreed: input.sireBreed?.trim() || null,
        aiBatchCode: input.aiBatchCode?.trim() || null,
        technicianName: input.technicianName?.trim() || null,
        pregnancyResult: input.pregnancyResult ?? null,
        expectedCalvingDate,
        actualCalvingDate,
        calfSex: input.calfSex?.trim() || null,
        calfTagNumber: input.calfTagNumber?.trim() || null,
        calfName: input.calfName?.trim() || null,
        costKes:
          input.costKes !== undefined && input.costKes !== null ? round2(input.costKes) : null,
        notes: input.notes?.trim() || null,
        recordedById: actorUserId,
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true, status: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    // Keep Animal.status aligned with confirmed pregnancy or calving
    if (
      breedingStatus === BreedingStatus.PREGNANT &&
      (animal.status === AnimalStatus.MILKING || animal.status === AnimalStatus.DRY)
    ) {
      await tx.animal.update({
        where: { id: animal.id },
        data: { status: AnimalStatus.PREGNANT, version: { increment: 1 } },
      });
    } else if (
      input.eventType === BreedingEventType.CALVING &&
      animal.status === AnimalStatus.PREGNANT
    ) {
      await tx.animal.update({
        where: { id: animal.id },
        data: { status: AnimalStatus.MILKING, version: { increment: 1 } },
      });
    }

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'breeding.recorded',
        entityType: 'BreedingRecord',
        entityId: row.id,
        afterData: {
          animalName: animal.name,
          eventType: row.eventType,
          eventDate: eventDateStr,
          breedingStatus: row.breedingStatus,
          expectedCalvingDate: expectedCalvingStr,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeBreedingRecord(created, includeFinancials, todayStr);
}

export async function updateBreedingRecord(
  farmId: string,
  recordId: string,
  actorUserId: string,
  input: {
    eventType?: BreedingEventType;
    eventDate?: string | null;
    breedingStatus?: BreedingStatus;
    inseminationMethod?: InseminationMethod | null;
    sireName?: string | null;
    sireBreed?: string | null;
    aiBatchCode?: string | null;
    technicianName?: string | null;
    pregnancyResult?: PregnancyCheckResult | null;
    expectedCalvingDate?: string | null;
    actualCalvingDate?: string | null;
    calfSex?: string | null;
    calfTagNumber?: string | null;
    calfName?: string | null;
    costKes?: number | null;
    notes?: string | null;
  },
  includeFinancials: boolean,
  req: Request,
) {
  const existing = await prisma.breedingRecord.findFirst({
    where: { id: recordId, farmId },
    include: { animal: { select: { id: true, name: true, status: true } } },
  });
  if (!existing) {
    throw Errors.notFound('Breeding record not found on this farm.');
  }

  const todayStr = getNairobiDateString();
  const nextEventType = input.eventType ?? existing.eventType;
  const nextEventDate =
    input.eventDate !== undefined && input.eventDate
      ? parseDateOnly(input.eventDate, 'eventDate')
      : existing.eventDate;
  const nextPregResult =
    input.pregnancyResult !== undefined ? input.pregnancyResult : existing.pregnancyResult;

  const nextStatus =
    input.breedingStatus ??
    inferBreedingStatus({
      eventType: nextEventType,
      pregnancyResult: nextPregResult,
    });

  const nextExpectedCalvingDate =
    input.expectedCalvingDate !== undefined
      ? input.expectedCalvingDate
        ? parseDateOnly(input.expectedCalvingDate, 'expectedCalvingDate')
        : null
      : existing.expectedCalvingDate;

  const nextActualCalvingDate =
    input.actualCalvingDate !== undefined
      ? input.actualCalvingDate
        ? parseDateOnly(input.actualCalvingDate, 'actualCalvingDate')
        : null
      : existing.actualCalvingDate;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.breedingRecord.update({
      where: { id: existing.id },
      data: {
        eventType: nextEventType,
        eventDate: nextEventDate,
        breedingStatus: nextStatus,
        ...(input.inseminationMethod !== undefined
          ? { inseminationMethod: input.inseminationMethod }
          : {}),
        ...(input.sireName !== undefined ? { sireName: input.sireName?.trim() || null } : {}),
        ...(input.sireBreed !== undefined ? { sireBreed: input.sireBreed?.trim() || null } : {}),
        ...(input.aiBatchCode !== undefined
          ? { aiBatchCode: input.aiBatchCode?.trim() || null }
          : {}),
        ...(input.technicianName !== undefined
          ? { technicianName: input.technicianName?.trim() || null }
          : {}),
        pregnancyResult: nextPregResult,
        expectedCalvingDate: nextExpectedCalvingDate,
        actualCalvingDate: nextActualCalvingDate,
        ...(input.calfSex !== undefined ? { calfSex: input.calfSex?.trim() || null } : {}),
        ...(input.calfTagNumber !== undefined
          ? { calfTagNumber: input.calfTagNumber?.trim() || null }
          : {}),
        ...(input.calfName !== undefined ? { calfName: input.calfName?.trim() || null } : {}),
        ...(input.costKes !== undefined
          ? { costKes: input.costKes !== null ? round2(input.costKes) : null }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
        version: { increment: 1 },
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true, status: true } },
        recordedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'breeding.updated',
        entityType: 'BreedingRecord',
        entityId: row.id,
        beforeData: {
          eventType: existing.eventType,
          breedingStatus: existing.breedingStatus,
        },
        afterData: {
          eventType: row.eventType,
          breedingStatus: row.breedingStatus,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeBreedingRecord(updated, includeFinancials, todayStr);
}
