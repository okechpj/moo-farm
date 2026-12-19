import { BreedingEventType, BreedingStatus, PregnancyCheckResult } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  BOVINE_GESTATION_DAYS,
  computeCalvingUrgency,
  computeExpectedCalvingDateStr,
  inferBreedingStatus,
} from '../src/modules/breeding/breeding.service';
import { createBreedingRecordSchema } from '../src/modules/breeding/breeding.schema';

describe('Breeding Management Logic (Unit)', () => {
  it('infers breeding status accurately from eventType and pregnancyResult', () => {
    expect(inferBreedingStatus({ eventType: BreedingEventType.HEAT })).toBe(
      BreedingStatus.HEAT_OBSERVED,
    );
    expect(inferBreedingStatus({ eventType: BreedingEventType.INSEMINATION })).toBe(
      BreedingStatus.INSEMINATED,
    );
    expect(
      inferBreedingStatus({
        eventType: BreedingEventType.PREGNANCY_CHECK,
        pregnancyResult: PregnancyCheckResult.POSITIVE,
      }),
    ).toBe(BreedingStatus.PREGNANT);
    expect(
      inferBreedingStatus({
        eventType: BreedingEventType.PREGNANCY_CHECK,
        pregnancyResult: PregnancyCheckResult.NEGATIVE,
      }),
    ).toBe(BreedingStatus.FAILED);
    expect(inferBreedingStatus({ eventType: BreedingEventType.CALVING })).toBe(
      BreedingStatus.CALVED,
    );
  });

  it('auto-calculates expected calving date (+283 days) for insemination and positive pregnancy check', () => {
    expect(BOVINE_GESTATION_DAYS).toBe(283);

    const expected = computeExpectedCalvingDateStr(
      BreedingEventType.INSEMINATION,
      '2026-01-01',
      null,
      null,
    );
    expect(expected).toBe('2026-10-11');

    const explicit = computeExpectedCalvingDateStr(
      BreedingEventType.INSEMINATION,
      '2026-01-01',
      '2026-10-20',
      null,
    );
    expect(explicit).toBe('2026-10-20');

    expect(
      computeExpectedCalvingDateStr(BreedingEventType.HEAT, '2026-01-01', null, null),
    ).toBeNull();
  });

  it('classifies calving reminder urgency (OVERDUE, DUE_SOON, UPCOMING, NONE)', () => {
    expect(computeCalvingUrgency('2026-12-15', '2026-12-19')).toEqual({
      daysUntilCalving: -4,
      calvingAlertLevel: 'OVERDUE',
    });
    expect(computeCalvingUrgency('2026-12-25', '2026-12-19')).toEqual({
      daysUntilCalving: 6,
      calvingAlertLevel: 'DUE_SOON',
    });
    expect(computeCalvingUrgency('2027-01-15', '2026-12-19')).toEqual({
      daysUntilCalving: 27,
      calvingAlertLevel: 'UPCOMING',
    });
    expect(computeCalvingUrgency('2027-05-01', '2026-12-19')).toEqual({
      daysUntilCalving: 133,
      calvingAlertLevel: 'NONE',
    });
  });

  it('validates createBreedingRecordSchema', () => {
    const valid = createBreedingRecordSchema.safeParse({
      body: {
        animalId: '11111111-1111-4111-8111-111111111111',
        eventType: 'INSEMINATION',
        eventDate: '2026-12-19',
        inseminationMethod: 'AI',
        sireName: 'Fresian Star',
        costKes: 1500,
      },
    });
    expect(valid.success).toBe(true);
  });
});
