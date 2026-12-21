import { CustomerStatus } from '@prisma/client';
import { z } from 'zod';

export const createCustomerSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2, 'Customer name is required').max(120),
    phone: z.string().trim().min(9, 'Enter a valid Kenyan phone number').max(25),
    location: z.string().trim().max(160).optional().nullable().or(z.literal('')),
    agreedPricePerLitre: z.coerce
      .number()
      .positive('Agreed price per litre (KES) must be greater than 0')
      .max(10000),
    deliveryFrequency: z.enum(['DAILY', 'WEEKLY']).default('DAILY'),
    expectedDailyLitres: z.coerce.number().min(0).max(500).default(0),
    expectedWeeklyLitres: z.coerce.number().min(0).max(3500).optional(),
    agreementNotes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
    status: z.nativeEnum(CustomerStatus).default(CustomerStatus.ACTIVE),
  }),
});

export const updateCustomerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(9).max(25).optional(),
    location: z.string().trim().max(160).optional().nullable().or(z.literal('')),
    agreedPricePerLitre: z.coerce.number().positive().max(10000).optional(),
    deliveryFrequency: z.enum(['DAILY', 'WEEKLY']).optional(),
    expectedDailyLitres: z.coerce.number().min(0).max(500).optional(),
    expectedWeeklyLitres: z.coerce.number().min(0).max(3500).optional(),
    agreementNotes: z.string().trim().max(500).optional().nullable().or(z.literal('')),
    status: z.nativeEnum(CustomerStatus).optional(),
  }),
});

export const listCustomersQuerySchema = z.object({
  query: z.object({
    status: z.nativeEnum(CustomerStatus).optional(),
  }),
});

export const sendCustomerMessageSchema = z.object({
  body: z
    .object({
      channel: z.enum(['SMS', 'WHATSAPP']),
      targetType: z.enum(['STATEMENT', 'RECEIPT', 'PAYMENT_REMINDER']),
      paymentId: z.string().uuid('Valid payment ID is required').optional(),
      locale: z.enum(['en', 'sw']).default('en'),
      customMessage: z.string().trim().max(1000).optional().or(z.literal('')),
    })
    .superRefine((val, ctx) => {
      if (val.targetType === 'RECEIPT' && !val.paymentId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['paymentId'],
          message: 'paymentId is required when sending a payment receipt',
        });
      }
    }),
});
