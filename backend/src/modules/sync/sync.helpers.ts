import { Prisma } from '@prisma/client';
import { formatDateOnly as formatDateOnlyUtil } from '../../utils/date';
import { toNumber } from '../../utils/numbers';

export function formatDateOnly(date: Date): string {
  return formatDateOnlyUtil(date);
}

export function toNumberOrNull(val: Prisma.Decimal | number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  return toNumber(val);
}
