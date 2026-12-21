import {
  AppetiteLevel,
  CowMood,
  HealthTreatmentStatus,
  WaterIntakeLevel,
} from '@prisma/client';
import { z } from 'zod';

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
  .optional()
  .nullable()
  .or(z.literal(''));

export const createCheckInSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    animalId: z.string().uuid('Valid cow ID is required'),
    checkInDate: optionalDateStr,
    mood: z.nativeEnum(CowMood).default(CowMood.CALM),
    appetite: z.nativeEnum(AppetiteLevel).default(AppetiteLevel.NORMAL),
    waterIntake: z.nativeEnum(WaterIntakeLevel).default(WaterIntakeLevel.NORMAL),
    temperatureC: z.coerce.number().min(34).max(44).optional().nullable(),
    needsAttention: z.boolean().optional(),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listCheckInsQuerySchema = z.object({
  query: z.object({
    animalId: z.string().uuid().optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
});

export const createVaccinationSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    animalId: z.string().uuid('Valid cow ID is required'),
    vaccineName: z.string().trim().min(1, 'Vaccine name is required').max(120),
    administeredDate: optionalDateStr,
    nextDueDate: optionalDateStr,
    dose: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    administeredBy: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    batchNumber: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    scheduleType: z.enum(['DISEASE_DRIVEN', 'AGE_DRIVEN', 'ROUTINE']).optional(),
    targetDisease: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    targetAgeLabel: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    reason: z.string().trim().max(200).optional().nullable().or(z.literal('')),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const updateVaccinationSchema = z.object({
  body: z.object({
    vaccineName: z.string().trim().min(1).max(120).optional(),
    administeredDate: optionalDateStr,
    nextDueDate: optionalDateStr,
    dose: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    administeredBy: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    batchNumber: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    scheduleType: z.enum(['DISEASE_DRIVEN', 'AGE_DRIVEN', 'ROUTINE']).optional(),
    targetDisease: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    targetAgeLabel: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    reason: z.string().trim().max(200).optional().nullable().or(z.literal('')),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listVaccinationsQuerySchema = z.object({
  query: z.object({
    animalId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(60),
  }),
});

export const createTreatmentSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    animalId: z.string().uuid('Valid cow ID is required'),
    conditionName: z.string().trim().min(1, 'Illness or condition name is required').max(140),
    symptoms: z.string().trim().max(500).optional().nullable().or(z.literal('')),
    medicationName: z.string().trim().max(140).optional().nullable().or(z.literal('')),
    dosage: z.string().trim().max(100).optional().nullable().or(z.literal('')),
    vetName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    treatmentDate: optionalDateStr,
    withdrawalDays: z.coerce.number().int().min(0).max(90).optional().nullable(),
    withdrawalEndDate: optionalDateStr,
    status: z.nativeEnum(HealthTreatmentStatus).default(HealthTreatmentStatus.ONGOING),
    costKes: z.coerce.number().min(0).max(99999999).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const updateTreatmentSchema = z.object({
  body: z.object({
    conditionName: z.string().trim().min(1).max(140).optional(),
    symptoms: z.string().trim().max(500).optional().nullable().or(z.literal('')),
    medicationName: z.string().trim().max(140).optional().nullable().or(z.literal('')),
    dosage: z.string().trim().max(100).optional().nullable().or(z.literal('')),
    vetName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    withdrawalEndDate: optionalDateStr,
    status: z.nativeEnum(HealthTreatmentStatus).optional(),
    costKes: z.coerce.number().min(0).max(99999999).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listTreatmentsQuerySchema = z.object({
  query: z.object({
    animalId: z.string().uuid().optional(),
    status: z.nativeEnum(HealthTreatmentStatus).optional(),
    activeWithdrawalOnly: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    limit: z.coerce.number().int().min(1).max(200).default(60),
  }),
});

export const sendHealthReminderSchema = z.object({
  body: z
    .object({
      channel: z.enum(['SMS', 'WHATSAPP']),
      targetType: z.enum(['VACCINATION', 'TREATMENT', 'DIGEST']),
      targetId: z.string().uuid('Valid target record ID is required').optional(),
      recipientUserId: z.string().uuid('Valid farm member ID is required').optional(),
      recipientPhone: z.string().trim().min(7).max(20).optional().or(z.literal('')),
      locale: z.enum(['en', 'sw']).default('en'),
      customMessage: z.string().trim().max(1000).optional().or(z.literal('')),
    })
    .superRefine((val, ctx) => {
      if ((val.targetType === 'VACCINATION' || val.targetType === 'TREATMENT') && !val.targetId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetId'],
          message: 'targetId is required for vaccination or treatment reminders',
        });
      }
    }),
});
