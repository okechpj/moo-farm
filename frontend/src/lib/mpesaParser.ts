export interface ParsedMpesaMessage {
  referenceCode: string;
  amountKes: number;
  date: string | null;
  counterparty: string | null;
  phone: string | null;
  direction: 'IN' | 'OUT' | 'UNKNOWN';
}

function normalizeMpesaDate(dateStr: string): string | null {
  const m = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const day = m[1].padStart(2, '0');
  const month = m[2].padStart(2, '0');
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${month}-${day}`;
}

/**
 * Parses a Safaricom M-Pesa confirmation SMS into structured payment/expense fields.
 */
export function parseMpesaMessage(raw: string): ParsedMpesaMessage | null {
  const text = raw.trim();
  if (!text) return null;

  const refMatch = text.match(/\b([A-Z0-9]{10})\b/);
  const amountMatch = text.match(/(?:Ksh|KES)\s*([\d,]+(?:\.\d{1,2})?)/i);

  if (!refMatch && !amountMatch) {
    return null;
  }

  const referenceCode = refMatch ? refMatch[1].toUpperCase() : '';
  const amountKes = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 0;
  if (!amountKes || Number.isNaN(amountKes)) {
    return null;
  }

  const dateMatch = text.match(/\bon\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\b/i);
  const date = dateMatch ? normalizeMpesaDate(dateMatch[1]) : null;

  const phoneMatch = text.match(/\b((?:\+?254|0)[17]\d{8})\b/);
  const phone = phoneMatch ? phoneMatch[1] : null;

  let direction: 'IN' | 'OUT' | 'UNKNOWN' = 'UNKNOWN';
  let counterparty: string | null = null;

  const receivedMatch = text.match(/received\s+from\s+([A-Za-z\s.'-]+?)(?:\s+(?:\+?254|0)[17]\d{8}|\s+on\s+\d|$)/i);
  const sentMatch = text.match(/(?:sent\s+to|paid\s+to)\s+([A-Za-z0-9\s.'&-]+?)(?:\s+(?:for\s+account|on\s+\d|\+?254\d|0[17]\d)|\.|$)/i);

  if (receivedMatch) {
    direction = 'IN';
    counterparty = receivedMatch[1].trim();
  } else if (sentMatch) {
    direction = 'OUT';
    counterparty = sentMatch[1].trim();
  }

  return {
    referenceCode,
    amountKes,
    date,
    counterparty,
    phone,
    direction,
  };
}
