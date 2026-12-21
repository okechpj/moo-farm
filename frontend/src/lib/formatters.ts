import { LocaleCode, MilkingSession } from '../types/api';

export const NAIROBI_TZ = 'Africa/Nairobi';

export function formatKes(amount: number | string): string {
  const numeric = typeof amount === 'string' ? Number(amount) : amount;
  if (Number.isNaN(numeric)) return 'KES 0.00';
  return new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency: 'KES',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}

export function formatLitres(litres: number | string): string {
  const numeric = typeof litres === 'string' ? Number(litres) : litres;
  if (Number.isNaN(numeric)) return '0 L';
  const formatted = Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(2).replace(/0$/, '');
  return `${formatted} L`;
}

export function getNairobiTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: NAIROBI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getDefaultMilkingSession(): MilkingSession {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: NAIROBI_TZ,
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  return Number(hourStr) < 13 ? 'MORNING' : 'EVENING';
}

export function formatNairobiDateTime(isoString: string, locale: LocaleCode = 'en'): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat(locale === 'sw' ? 'sw-KE' : 'en-KE', {
    timeZone: NAIROBI_TZ,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatNairobiDate(isoString: string, locale: LocaleCode = 'en'): string {
  const date = new Date(isoString.length === 10 ? `${isoString}T00:00:00Z` : isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat(locale === 'sw' ? 'sw-KE' : 'en-KE', {
    timeZone: isoString.length === 10 ? 'UTC' : NAIROBI_TZ,
    dateStyle: 'medium',
  }).format(date);
}

/**
 * Generates clean 1-2 character initials for cow and user profile placeholders.
 */
export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatActionLabel(action: string, locale: LocaleCode = 'en'): string {
  const mapEn: Record<string, string> = {
    'auth.registered': 'Owner account registered',
    'auth.login': 'Signed in',
    'auth.logout': 'Signed out',
    'farm.created': 'Farm created',
    'farm.updated': 'Farm settings updated',
    'farm.archived': 'Farm archived',
    'invitation.created': 'Assistant invited',
    'invitation.accepted': 'Assistant joined farm',
    'invitation.revoked': 'Invitation cancelled',
    'member.permissions_updated': 'Assistant permissions updated',
    'member.status_updated': 'Assistant access status changed',
    'animal.created': 'Cow added to herd',
    'animal.updated': 'Cow profile updated',
    'animal.archived': 'Cow archived',
    'milk.recorded': 'Milk production recorded',
    'milk.corrected': 'Milk record corrected',
    'customer.created': 'Customer added',
    'customer.updated': 'Customer updated',
    'customer.message_sent': 'Customer statement / receipt / reminder sent',
    'customer.auto_payment_reminder_sent': 'Automatic customer payment reminder sent',
    'delivery.recorded': 'Milk delivery recorded',
    'delivery.updated': 'Milk delivery updated',
    'payment.recorded': 'Customer payment recorded',
    'payment.voided': 'Payment voided',
    'health.checkin_recorded': 'Daily cow health check-in recorded',
    'health.vaccination_recorded': 'Cow vaccination recorded',
    'health.vaccination_updated': 'Cow vaccination updated',
    'health.treatment_recorded': 'Illness / treatment logged',
    'health.treatment_updated': 'Treatment record updated',
    'health.reminder_sent': 'Health SMS / WhatsApp reminder sent',
    'health.auto_vaccination_reminder_sent': 'Automatic vaccination reminder sent (3d / 1d)',
    'expense.recorded': 'Farm expense recorded',
    'expense.voided': 'Farm expense voided',
    'income.recorded': 'Other farm income recorded',
    'income.voided': 'Other farm income voided',
    'feed.item_created': 'Feed item added to inventory',
    'feed.item_updated': 'Feed item updated',
    'feed.restocked': 'Feed stock restocked',
    'feed.stock_adjusted': 'Feed stock adjusted',
    'feed.feeding_recorded': 'Daily cow feeding recorded',
    'report.exported': 'Farm report exported',
  };
  const mapSw: Record<string, string> = {
    'auth.registered': 'Akaunti ya mmiliki imesajiliwa',
    'auth.login': 'Ameingia',
    'auth.logout': 'Ametoka',
    'farm.created': 'Shamba limeundwa',
    'farm.updated': 'Mipangilio ya shamba imesasishwa',
    'farm.archived': 'Shamba limehifadhiwa',
    'invitation.created': 'Msaidizi amealikwa',
    'invitation.accepted': 'Msaidizi amejiunga na shamba',
    'invitation.revoked': 'Mwaliko umeghairiwa',
    'member.permissions_updated': 'Ruhusa za msaidizi zimesasishwa',
    'member.status_updated': 'Hali ya ufikiaji wa msaidizi imebadilishwa',
    'animal.created': 'Ng’ombe ameongezwa kwenye mifugo',
    'animal.updated': 'Wasifu wa ng’ombe umesasishwa',
    'animal.archived': 'Ng’ombe amehifadhiwa',
    'milk.recorded': 'Uzalishaji wa maziwa umerekodiwa',
    'milk.corrected': 'Rekodi ya maziwa imesahihishwa',
    'customer.created': 'Mteja ameongezwa',
    'customer.updated': 'Mteja amesasishwa',
    'customer.message_sent': 'Taarifa / risiti / ukumbusho umetumwa kwa mteja',
    'customer.auto_payment_reminder_sent': 'Ukumbusho wa kiotomatiki wa malipo umetumwa kwa mteja',
    'delivery.recorded': 'Usambazaji wa maziwa umerekodiwa',
    'delivery.updated': 'Usambazaji wa maziwa umesasishwa',
    'payment.recorded': 'Malipo ya mteja yamerekodiwa',
    'payment.voided': 'Malipo yamebatilishwa',
    'health.checkin_recorded': 'Ukaguzi wa kila siku wa afya ya ng’ombe umerekodiwa',
    'health.vaccination_recorded': 'Chanjo ya ng’ombe imerekodiwa',
    'health.vaccination_updated': 'Rekodi ya chanjo imesasishwa',
    'health.treatment_recorded': 'Ugonjwa / matibabu yamerekodiwa',
    'health.treatment_updated': 'Rekodi ya matibabu imesasishwa',
    'health.reminder_sent': 'Ukumbusho wa afya wa SMS / WhatsApp umetumwa',
    'health.auto_vaccination_reminder_sent': 'Ukumbusho wa kiotomatiki wa chanjo umetumwa (siku 3 / 1)',
    'expense.recorded': 'Gharama ya shamba imerekodiwa',
    'expense.voided': 'Gharama ya shamba imebatilishwa',
    'income.recorded': 'Mapato mengine ya shamba yamerekodiwa',
    'income.voided': 'Mapato mengine yamebatilishwa',
    'feed.item_created': 'Aina ya chakula imeongezwa kwenye hifadhi',
    'feed.item_updated': 'Maelezo ya chakula yamesasishwa',
    'feed.restocked': 'Hifadhi ya chakula imeongezwa',
    'feed.stock_adjusted': 'Hifadhi ya chakula imerekebishwa',
    'feed.feeding_recorded': 'Ulishaji wa kila siku umerekodiwa',
    'report.exported': 'Ripoti ya shamba imepakuliwa',
  };
  const map = locale === 'sw' ? mapSw : mapEn;
  return map[action] ?? action.replace(/[._]/g, ' ');
}
