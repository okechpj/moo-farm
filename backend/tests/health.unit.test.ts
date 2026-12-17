import { AppetiteLevel, CowMood, WaterIntakeLevel } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  computeVaccinationDueStatus,
  computeWithdrawalStatus,
  evaluateNeedsAttention,
} from '../src/modules/health/health.service';

describe('Health module analytics & domain rules', () => {
  it('flags needsAttention for abnormal mood, appetite, water intake, or fever temperature', () => {
    expect(
      evaluateNeedsAttention({
        mood: CowMood.CALM,
        appetite: AppetiteLevel.NORMAL,
        waterIntake: WaterIntakeLevel.NORMAL,
        temperatureC: 38.6,
      }),
    ).toBe(false);

    expect(
      evaluateNeedsAttention({
        mood: CowMood.LETHARGIC,
        appetite: AppetiteLevel.NORMAL,
        waterIntake: WaterIntakeLevel.NORMAL,
      }),
    ).toBe(true);

    expect(
      evaluateNeedsAttention({
        mood: CowMood.CALM,
        appetite: AppetiteLevel.REDUCED,
        waterIntake: WaterIntakeLevel.NORMAL,
      }),
    ).toBe(true);

    expect(
      evaluateNeedsAttention({
        mood: CowMood.HAPPY,
        appetite: AppetiteLevel.NORMAL,
        waterIntake: WaterIntakeLevel.LOW,
      }),
    ).toBe(true);

    expect(
      evaluateNeedsAttention({
        mood: CowMood.CALM,
        appetite: AppetiteLevel.NORMAL,
        waterIntake: WaterIntakeLevel.NORMAL,
        temperatureC: 40.1,
      }),
    ).toBe(true);
  });

  it('computes inclusive milk withdrawal periods and safe-to-sell dates accurately', () => {
    // 3-day withdrawal starting 2026-12-15 -> withheld through 2026-12-17, safe on 2026-12-18
    const day1 = computeWithdrawalStatus('2026-12-15', '2026-12-17', '2026-12-15');
    expect(day1).toEqual({
      isActive: true,
      daysRemaining: 3,
      safeToSellDate: '2026-12-18',
    });

    const lastDay = computeWithdrawalStatus('2026-12-15', '2026-12-17', '2026-12-17');
    expect(lastDay).toEqual({
      isActive: true,
      daysRemaining: 1,
      safeToSellDate: '2026-12-18',
    });

    const safeDay = computeWithdrawalStatus('2026-12-15', '2026-12-17', '2026-12-18');
    expect(safeDay).toEqual({
      isActive: false,
      daysRemaining: 0,
      safeToSellDate: '2026-12-18',
    });

    const noWithdrawal = computeWithdrawalStatus('2026-12-15', null, '2026-12-15');
    expect(noWithdrawal).toEqual({
      isActive: false,
      daysRemaining: 0,
      safeToSellDate: null,
    });
  });

  it('classifies vaccination due dates into OVERDUE, DUE_SOON, UPCOMING, and NONE', () => {
    expect(computeVaccinationDueStatus(null, '2026-12-17')).toEqual({
      dueStatus: 'NONE',
      daysUntilDue: null,
    });
    expect(computeVaccinationDueStatus('2026-12-15', '2026-12-17')).toEqual({
      dueStatus: 'OVERDUE',
      daysUntilDue: -2,
    });
    expect(computeVaccinationDueStatus('2026-12-25', '2026-12-17')).toEqual({
      dueStatus: 'DUE_SOON',
      daysUntilDue: 8,
    });
    expect(computeVaccinationDueStatus('2027-02-01', '2026-12-17')).toEqual({
      dueStatus: 'UPCOMING',
      daysUntilDue: 46,
    });
  });
});
