import { describe, expect, it } from 'vitest';
import {
  composeCustomerReceiptMessage,
  composeCustomerStatementMessage,
  composePaymentReminderMessage,
  decodeCustomerAgreementNotes,
  encodeCustomerAgreementNotes,
} from '../src/modules/customers/customers.service';

describe('Customers module weekly quantity & SMS/WhatsApp messaging', () => {
  it('encodes and decodes weekly delivery frequency and expectedWeeklyLitres cleanly', () => {
    const encoded = encodeCustomerAgreementNotes({
      deliveryFrequency: 'WEEKLY',
      expectedWeeklyLitres: 35,
      agreementNotes: 'Deliver every Monday and Thursday',
    });
    expect(encoded).toContain('[CUST_META:');

    const decoded = decodeCustomerAgreementNotes(encoded, 5);
    expect(decoded).toEqual({
      deliveryFrequency: 'WEEKLY',
      expectedWeeklyLitres: 35,
      agreementNotes: 'Deliver every Monday and Thursday',
    });

    const plain = decodeCustomerAgreementNotes('Morning drop-off', 4);
    expect(plain).toEqual({
      deliveryFrequency: 'DAILY',
      expectedWeeklyLitres: 28,
      agreementNotes: 'Morning drop-off',
    });
  });

  it('composes English and Kiswahili statements, receipts, and payment reminders', () => {
    const stmtEn = composeCustomerStatementMessage({
      farmName: 'Kiambu Green Dairy',
      customerName: 'Mama Mboga Shop',
      totalBilledKes: 2400,
      totalPaidKes: 1500,
      outstandingBalanceKes: 900,
      creditBalanceKes: 0,
      recentLines: [
        {
          date: '2026-12-20',
          type: 'DELIVERY',
          description: 'Milk delivery (10 L @ KES 60/L)',
          debitKes: 600,
          creditKes: 0,
        },
      ],
      locale: 'en',
    });
    expect(stmtEn).toContain('Account Statement for Mama Mboga Shop');
    expect(stmtEn).toContain('Outstanding Balance: KES 900.00');

    const receiptSw = composeCustomerReceiptMessage({
      farmName: 'Kiambu Green Dairy',
      customerName: 'Mama Mboga Shop',
      amountKes: 1500,
      paymentDate: '2026-12-21',
      method: 'MPESA',
      referenceCode: 'UC12XYZ9',
      outstandingBalanceKes: 900,
      locale: 'sw',
    });
    expect(receiptSw).toContain('Risiti ya Malipo');
    expect(receiptSw).toContain('KES 1500.00');
    expect(receiptSw).toContain('Ref: UC12XYZ9');

    const reminderEn = composePaymentReminderMessage({
      farmName: 'Kiambu Green Dairy',
      customerName: 'Mama Mboga Shop',
      outstandingBalanceKes: 900,
      unpaidDeliveriesCount: 2,
      oldestUnpaidDate: '2026-12-18',
      locale: 'en',
    });
    expect(reminderEn).toContain('Payment Reminder');
    expect(reminderEn).toContain('KES 900.00');
    expect(reminderEn).toContain('since 2026-12-18');
  });
});
