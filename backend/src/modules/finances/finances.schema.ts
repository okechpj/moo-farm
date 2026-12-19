import { ExpenseCategory, OtherIncomeCategory, PaymentMethod } from '@prisma/client';
import { z } from 'zod';

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
  .optional()
  .nullable()
  .or(z.literal(''));

export const financeSummaryQuerySchema = z.object({
  query: z.object({
    days: z.coerce.number().int().min(7).max(365).default(30),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
});

export const createExpenseSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    expenseDate: optionalDateStr,
    category: z.nativeEnum(ExpenseCategory).default(ExpenseCategory.OTHER),
    description: z.string().trim().min(1, 'Expense description is required').max(200),
    amountKes: z.coerce.number().positive('Amount must be greater than zero').max(99999999),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    vendorName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    referenceCode: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listExpensesQuerySchema = z.object({
  query: z.object({
    category: z.nativeEnum(ExpenseCategory).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    includeVoided: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    limit: z.coerce.number().int().min(1).max(200).default(80),
  }),
});

export const createOtherIncomeSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    incomeDate: optionalDateStr,
    category: z.nativeEnum(OtherIncomeCategory).default(OtherIncomeCategory.OTHER),
    description: z.string().trim().min(1, 'Income description is required').max(200),
    amountKes: z.coerce.number().positive('Amount must be greater than zero').max(99999999),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    payerName: z.string().trim().max(120).optional().nullable().or(z.literal('')),
    referenceCode: z.string().trim().max(80).optional().nullable().or(z.literal('')),
    notes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  }),
});

export const listOtherIncomeQuerySchema = z.object({
  query: z.object({
    category: z.nativeEnum(OtherIncomeCategory).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    includeVoided: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    limit: z.coerce.number().int().min(1).max(200).default(80),
  }),
});

export const voidFinanceRecordSchema = z.object({
  body: z.object({
    reason: z.string().trim().min(3, 'Please provide a reason (at least 3 characters)').max(255),
  }),
});
