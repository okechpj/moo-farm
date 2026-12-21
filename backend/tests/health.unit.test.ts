import { AppetiteLevel, CowMood, WaterIntakeLevel } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  computeVaccinationDueStatus,
  computeWithdrawalStatus,
  composeHealthDigestMessage,
  composeTreatmentReminderMessage,
  composeVaccinationReminderMessage,
  decodeVaccinationMetadataNotes,
  encodeVaccinationMetadataNotes,
  evaluateNeedsAttention,
  formatAnimalAgeLabel,
  getAutoReminderMilestone,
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
      animalBreed: 'Friesian',
      animalAgeLabel: '2y 4m',
      vaccineName: 'FMD Booster',
      nextDueDate: '2026-12-24',
      dueStatus: 'DUE_SOON',
      daysUntilDue: 3,
      vetName: 'Dr. Kamau',
      scheduleType: 'DISEASE_DRIVEN',
      targetDisease: 'Foot & Mouth Disease',
      reason: 'Annual herd protection',
      locale: 'en',
    });
    expect(vacMsgEn).toContain('In 3 days');
    expect(vacMsgEn).toContain('Daisy (Tag: KE-001, Breed: Friesian, Age: 2y 4m)');
    expect(vacMsgEn).toContain('Vet: Dr. Kamau');
    expect(vacMsgEn).toContain('Foot & Mouth Disease');
    expect(vacMsgEn).toContain('Annual herd protection');

    const vacMsgSw = composeVaccinationReminderMessage({
      farmName: 'Kiambu Green Dairy',
      animalName: 'Daisy',
      tagNumber: 'KE-001',
      vaccineName: 'FMD Booster',
      nextDueDate: '2026-12-22',
      dueStatus: 'DUE_SOON',
      daysUntilDue: 1,
      vetName: 'Dkt. Kamau',
      scheduleType: 'AGE_DRIVEN',
      targetAgeLabel: '6 months',
      locale: 'sw',
    });
    expect(vacMsgSw).toContain('UKUMBUSHO WA CHANJO');
    expect(vacMsgSw).toContain('Kesho (bado siku 1)');
    expect(vacMsgSw).toContain('Daktari: Dkt. Kamau');
    expect(vacMsgSw).toContain('6 months');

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

  it('encodes/decodes disease-driven & age-driven vaccination metadata and detects 3-day / 1-day auto milestones', () => {
    const encoded = encodeVaccinationMetadataNotes({
      scheduleType: 'AGE_DRIVEN',
      targetDisease: 'Brucellosis',
      targetAgeLabel: '6 months',
      reason: 'Heifer calf immunity',
      notes: 'Keep cold chain',
    });
    expect(encoded).toContain('[VAX_META:');

    const decoded = decodeVaccinationMetadataNotes(encoded);
    expect(decoded).toEqual({
      scheduleType: 'AGE_DRIVEN',
      targetDisease: 'Brucellosis',
      targetAgeLabel: '6 months',
      reason: 'Heifer calf immunity',
      notes: 'Keep cold chain',
    });

    expect(getAutoReminderMilestone(3)).toBe('3_DAY');
    expect(getAutoReminderMilestone(1)).toBe('1_DAY');
    expect(getAutoReminderMilestone(2)).toBeNull();
    expect(getAutoReminderMilestone(0)).toBeNull();
    expect(formatAnimalAgeLabel('2025-06-21', '2026-12-21')).toBe('1y 6m');
  });
});
