import {
  BreedingEventType,
  BreedingStatus,
  InseminationMethod,
  PregnancyCheckResult,
} from '@prisma/client';
import { z } from 'zod';

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
  .optional()
  .nullable()
  .or(z.literal(''));

export const createBreedingRecordSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    animalId: z.string().uuid('Valid cow ID is required'),
    eventType: z.nativeEnum(BreedingEventType),
    eventDate: optionalDateStr,
    breedingStatus: z.nativeEnum(BreedingStatus).optional(),
    inseminationMethod: z.nativeEnum(InseminationMethod).optional().nullable(),
    sireName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    sireBreed: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    aiBatchCode: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    technicianName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    pregnancyResult: z.nativeEnum(PregnancyCheckResult).optional().nullable(),
    expectedCalvingDate: optionalDateStr,
    actualCalvingDate: optionalDateStr,
    calfSex: z.string().trim().max(20).optional().nullable().or(z.literal('')),
    calfTagNumber: z.string().trim().max(50).optional().nullable().or(z.literal('')),
    calfName: z.string().trim().max(100).optional().nullable().or(z.literal('')),
    costKes: z.coerce.number().min(0).max(99999999).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const updateBreedingRecordSchema = z.object({
  body: z.object({
    eventType: z.nativeEnum(BreedingEventType).optional(),
    eventDate: optionalDateStr,
    breedingStatus: z.nativeEnum(BreedingStatus).optional(),
    inseminationMethod: z.nativeEnum(InseminationMethod).optional().nullable(),
    sireName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    sireBreed: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    aiBatchCode: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    technicianName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    pregnancyResult: z.nativeEnum(PregnancyCheckResult).optional().nullable(),
    expectedCalvingDate: optionalDateStr,
    actualCalvingDate: optionalDateStr,
    calfSex: z.string().trim().max(20).optional().nullable().or(z.literal('')),
    calfTagNumber: z.string().trim().max(50).optional().nullable().or(z.literal('')),
    calfName: z.string().trim().max(100).optional().nullable().or(z.literal('')),
    costKes: z.coerce.number().min(0).max(99999999).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listBreedingQuerySchema = z.object({
  query: z.object({
    animalId: z.string().uuid().optional(),
    eventType: z.nativeEnum(BreedingEventType).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(80),
  }),
});
