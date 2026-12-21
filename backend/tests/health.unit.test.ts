import { AppetiteLevel, CowMood, WaterIntakeLevel } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  computeVaccinationDueStatus,
  computeWithdrawalStatus,
  composeHealthDigestMessage,
  composeTreatmentReminderMessage,
  composeVaccinationReminderMessage,
  evaluateNeedsAttention,
} from '../src/modules/health/health.service';
import {
  buildSmsDeepLink,
  buildWhatsAppDeepLink,
  dispatchMessage,
} from '../src/utils/messaging';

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

  it('composes English and Kiswahili vaccination, treatment, and digest reminder messages', () => {
    const vacMsgEn = composeVaccinationReminderMessage({
      farmName: 'Kiambu Green Dairy',
      animalName: 'Daisy',
      tagNumber: 'KE-001',
      vaccineName: 'FMD Booster',
      nextDueDate: '2026-12-15',
      dueStatus: 'OVERDUE',
      daysUntilDue: -2,
      locale: 'en',
    });
    expect(vacMsgEn).toContain('OVERDUE VACCINATION');
    expect(vacMsgEn).toContain('Daisy (KE-001)');
    expect(vacMsgEn).toContain('FMD Booster');

    const vacMsgSw = composeVaccinationReminderMessage({
      farmName: 'Kiambu Green Dairy',
      animalName: 'Daisy',
      tagNumber: 'KE-001',
      vaccineName: 'FMD Booster',
      nextDueDate: '2026-12-25',
      dueStatus: 'DUE_SOON',
      daysUntilDue: 4,
      locale: 'sw',
    });
    expect(vacMsgSw).toContain('Ukumbusho wa Chanjo');
    expect(vacMsgSw).toContain('bado siku 4');

    const trMsg = composeTreatmentReminderMessage({
      farmName: 'Kiambu Green Dairy',
      animalName: 'Daisy',
      tagNumber: 'KE-001',
      conditionName: 'Mastitis',
      medicationName: 'Penstrep',
      status: 'ONGOING',
      withdrawalEndDate: '2026-12-23',
      safeToSellDate: '2026-12-24',
      isWithdrawalActive: true,
      daysRemaining: 3,
      locale: 'en',
    });
    expect(trMsg).toContain('Milk Withdrawal Alert');
    expect(trMsg).toContain('2026-12-24');

    const digest = composeHealthDigestMessage({
      farmName: 'Kiambu Green Dairy',
      todayStr: '2026-12-21',
      vaccinationAlerts: [
        {
          animalName: 'Daisy',
          animalTag: 'KE-001',
          vaccineName: 'FMD Booster',
          nextDueDate: '2026-12-20',
          dueStatus: 'OVERDUE',
        },
      ],
      activeWithdrawals: [
        {
          animalName: 'Daisy',
          animalTag: 'KE-001',
          conditionName: 'Mastitis',
          safeToSellDate: '2026-12-24',
        },
      ],
      ongoingTreatmentsCount: 1,
      locale: 'en',
    });
    expect(digest).toContain('Upcoming/Overdue Vaccinations (1)');
    expect(digest).toContain('Active Milk Withdrawals (1)');
  });

  it('builds valid WhatsApp and SMS deep links and dispatches in preview mode when no gateway keys are set', async () => {
    expect(buildWhatsAppDeepLink('+254711111222', 'Hello Daisy')).toBe(
      'https://wa.me/254711111222?text=Hello%20Daisy',
    );
    expect(buildSmsDeepLink('+254711111222', 'Hello Daisy')).toBe(
      'sms:+254711111222?body=Hello%20Daisy',
    );

    const res = await dispatchMessage({
      channel: 'WHATSAPP',
      toPhone: '0711111222',
      message: 'Test vaccination reminder',
    });
    expect(res.recipientPhone).toBe('+254711111222');
    expect(res.mode).toBe('PREVIEW_ONLY');
    expect(res.provider).toBe('log');
    expect(res.whatsappUrl).toContain('https://wa.me/254711111222');
  });
});
