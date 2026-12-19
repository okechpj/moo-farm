import { FarmTaskCategory, FarmTaskPriority, FarmTaskStatus } from '@prisma/client';
import { z } from 'zod';

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
  .optional()
  .nullable()
  .or(z.literal(''));

export const createTaskSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    title: z.string().trim().min(2, 'Task title must be at least 2 characters').max(140),
    description: z.string().trim().max(500).optional().nullable().or(z.literal('')),
    category: z.nativeEnum(FarmTaskCategory).default(FarmTaskCategory.OTHER),
    priority: z.nativeEnum(FarmTaskPriority).default(FarmTaskPriority.MEDIUM),
    dueDate: optionalDateStr,
    reminderAt: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')),
    animalId: z.string().uuid().optional().nullable().or(z.literal('')),
    assignedToId: z.string().uuid().optional().nullable().or(z.literal('')),
  }),
});

export const updateTaskSchema = z.object({
  body: z.object({
    title: z.string().trim().min(2).max(140).optional(),
    description: z.string().trim().max(500).optional().nullable().or(z.literal('')),
    category: z.nativeEnum(FarmTaskCategory).optional(),
    priority: z.nativeEnum(FarmTaskPriority).optional(),
    status: z.nativeEnum(FarmTaskStatus).optional(),
    dueDate: optionalDateStr,
    reminderAt: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')),
    animalId: z.string().uuid().optional().nullable().or(z.literal('')),
    assignedToId: z.string().uuid().optional().nullable().or(z.literal('')),
  }),
});

export const completeTaskSchema = z.object({
  body: z.object({
    completed: z.boolean().default(true),
  }),
});

export const listTasksQuerySchema = z.object({
  query: z.object({
    status: z.nativeEnum(FarmTaskStatus).optional(),
    priority: z.nativeEnum(FarmTaskPriority).optional(),
    category: z.nativeEnum(FarmTaskCategory).optional(),
    assignedToId: z.string().uuid().optional(),
    animalId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(80),
  }),
});
