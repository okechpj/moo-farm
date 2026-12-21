import { z } from 'zod';

export const REPORT_TYPES = ['milk', 'customers', 'finances', 'health-feed'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const EXPORT_FORMATS = ['pdf', 'xlsx'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format')
  .optional();

export const reportQuerySchema = z.object({
  query: z.object({
    type: z.enum(REPORT_TYPES).default('milk'),
    from: optionalDateStr,
    to: optionalDateStr,
    days: z.coerce.number().int().min(1).max(365).default(30),
    animalId: z.string().uuid().optional(),
  }),
});

export const exportReportQuerySchema = z.object({
  query: z.object({
    type: z.enum(REPORT_TYPES).default('milk'),
    format: z.enum(EXPORT_FORMATS).default('pdf'),
    from: optionalDateStr,
    to: optionalDateStr,
    days: z.coerce.number().int().min(1).max(365).default(30),
    animalId: z.string().uuid().optional(),
  }),
});
