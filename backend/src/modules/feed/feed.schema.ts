import { FeedCategory, FeedUnit, MilkingSession } from '@prisma/client';
import { z } from 'zod';

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
  .optional()
  .nullable()
  .or(z.literal(''));

export const createFeedItemSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1, 'Feed name is required').max(120),
    category: z.nativeEnum(FeedCategory).default(FeedCategory.CONCENTRATE),
    unit: z.nativeEnum(FeedUnit).default(FeedUnit.KG),
    currentStock: z.coerce.number().min(0, 'Stock cannot be negative').max(9999999).default(0),
    lowStockThreshold: z.coerce.number().min(0, 'Threshold cannot be negative').max(9999999).default(10),
    unitCostKes: z.coerce.number().min(0).max(9999999).optional().nullable(),
    supplierName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const updateFeedItemSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(120).optional(),
    category: z.nativeEnum(FeedCategory).optional(),
    unit: z.nativeEnum(FeedUnit).optional(),
    lowStockThreshold: z.coerce.number().min(0).max(9999999).optional(),
    unitCostKes: z.coerce.number().min(0).max(9999999).optional().nullable(),
    supplierName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const restockFeedSchema = z.object({
  body: z.object({
    quantityAdded: z.coerce.number().positive('Restock quantity must be greater than zero').max(9999999),
    totalCostKes: z.coerce.number().min(0).max(99999999).optional().nullable(),
    supplierName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    movementDate: optionalDateStr,
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const adjustStockSchema = z.object({
  body: z.object({
    newStock: z.coerce.number().min(0, 'Stock cannot be negative').max(9999999),
    movementDate: optionalDateStr,
    notes: z.string().trim().min(2, 'Please provide a brief adjustment reason').max(500),
  }),
});

export const createFeedingLogSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    feedItemId: z.string().uuid('Valid feed item is required'),
    animalId: z.string().uuid().optional().nullable().or(z.literal('')),
    feedingDate: optionalDateStr,
    session: z.nativeEnum(MilkingSession).default(MilkingSession.MORNING),
    quantityUsed: z.coerce.number().positive('Quantity fed must be greater than zero').max(999999),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listFeedingLogsQuerySchema = z.object({
  query: z.object({
    feedItemId: z.string().uuid().optional(),
    animalId: z.string().uuid().optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(60),
  }),
});

export const listStockMovementsQuerySchema = z.object({
  query: z.object({
    feedItemId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
});
