import { describe, expect, it } from 'vitest';
import { parseMpesaMessage } from '../lib/mpesaParser';

describe('parseMpesaMessage', () => {
  it('parses incoming customer M-Pesa confirmation SMS', () => {
    const parsed = parseMpesaMessage(
      'SJK82X9Q1P Confirmed. Ksh1,500.00 received from JOHN KAMAU 0712345678 on 21/12/26 at 10:15 AM. New M-PESA balance is Ksh14,200.00.',
    );
    expect(parsed).toEqual({
      referenceCode: 'SJK82X9Q1P',
      amountKes: 1500,
      date: '2026-12-21',
      counterparty: 'JOHN KAMAU',
      phone: '0712345678',
      direction: 'IN',
    });
  });

  it('parses outgoing agrovet/paybill M-Pesa confirmation SMS', () => {
    const parsed = parseMpesaMessage(
      'UB12XYZ99A Confirmed. Ksh12,450.50 paid to KIAMBU AGROVET on 5/12/2026 at 3:40 PM.',
    );
    expect(parsed).toEqual({
      referenceCode: 'UB12XYZ99A',
      amountKes: 12450.5,
      date: '2026-12-05',
      counterparty: 'KIAMBU AGROVET',
      phone: null,
      direction: 'OUT',
    });
  });

  it('returns null for non-M-Pesa text', () => {
    expect(parseMpesaMessage('Hello world')).toBeNull();
  });
});
