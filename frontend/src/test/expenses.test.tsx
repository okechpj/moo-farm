import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { resetAllOfflineStorageForTests } from '../db/localDb';
import { ExpensesPage } from '../pages/ExpensesPage';
import { useAuthStore } from '../stores/authStore';
import {
  AuthSessionPayload,
  FarmExpenseItem,
  FinanceSummaryData,
  OtherIncomeItem,
} from '../types/api';

const OWNER_SESSION: AuthSessionPayload = {
  accessToken: 'owner-token',
  user: {
    id: 'u-owner-1',
    fullName: 'Grace Wanjiku',
    phone: '+254711111222',
    email: 'grace@example.com',
    accountType: 'OWNER',
    preferredLocale: 'en',
  },
  memberships: [
    {
      membershipId: 'm-owner-1',
      farmId: 'farm-1',
      farm: {
        id: 'farm-1',
        name: 'Kiambu Green Dairy',
        location: 'Limuru',
        timezone: 'Africa/Nairobi',
        currency: 'KES',
        milkDropAlertThresholdPct: 20,
        milkDropBaselineDays: 7,
      },
      role: { code: 'FARM_OWNER', name: 'Farm Owner' },
      permissions: ['farm.view', 'expenses.view', 'expenses.manage'],
      joinedAt: '2026-10-01T08:00:00.000Z',
    },
  ],
  configurablePermissions: [],
};

const ASSISTANT_SESSION: AuthSessionPayload = {
  accessToken: 'asst-token',
  user: {
    id: 'u-asst-1',
    fullName: 'Peter Kamau',
    phone: '+254722111222',
    email: null,
    accountType: 'ASSISTANT',
    preferredLocale: 'en',
  },
  memberships: [
    {
      membershipId: 'm-asst-1',
      farmId: 'farm-1',
      farm: OWNER_SESSION.memberships[0].farm,
      role: { code: 'FARM_ASSISTANT', name: 'Farm Assistant' },
      permissions: ['farm.view', 'milk.view', 'milk.create'],
      joinedAt: '2026-10-05T08:00:00.000Z',
    },
  ],
  configurablePermissions: [],
};

const SAMPLE_SUMMARY: FinanceSummaryData = {
  period: { from: '2026-11-18', to: '2026-12-17', days: 30, grouping: 'day' },
  kpis: {
    milkRevenueCollectedKes: 30000,
    milkBilledKes: 33000,
    otherIncomeKes: 5000,
    totalCashInKes: 35000,
    totalExpensesKes: 15000,
    netCashFlowKes: 20000,
    totalLitresProduced: 500,
    totalLitresDelivered: 480,
    costPerLitreKes: 30,
    revenuePerLitreKes: 60,
    billedPerLitreKes: 68.75,
    netMarginPerLitreKes: 40,
  },
  expenseBreakdown: [
    { category: 'FEED', amountKes: 12000, sharePct: 80 },
    { category: 'VETERINARY', amountKes: 3000, sharePct: 20 },
  ],
  cashFlowSeries: [
    { period: '2026-12-16', cashInKes: 15000, expensesKes: 5000, netKes: 10000 },
    { period: '2026-12-17', cashInKes: 20000, expensesKes: 10000, netKes: 10000 },
  ],
  perAnimalProfit: [
    {
      animalId: 'cow-1',
      animalName: 'Daisy',
      tagNumber: 'KE-001',
      status: 'MILKING',
      milkLitres: 320,
      sellableLitres: 320,
      milkRevenueKes: 21120,
      feedCostKes: 6000,
      healthCostKes: 1500,
      breedingCostKes: 0,
      totalDirectCostKes: 7500,
      netDirectProfitKes: 13620,
      profitPerLitreKes: 42.56,
    },
  ],
};

const SAMPLE_EXPENSES: FarmExpenseItem[] = [
  {
    id: 'exp-1',
    farmId: 'farm-1',
    expenseDate: '2026-12-17',
    category: 'FEED',
    description: '4 bags Dairy Meal 70kg',
    amountKes: 12000,
    paymentMethod: 'MPESA',
    vendorName: 'Kiambu Agrovet',
    referenceCode: 'SJK1122AA',
    notes: null,
    isVoided: false,
    voidReason: null,
    voidedAt: null,
    recordedBy: { id: 'u-owner-1', fullName: 'Grace Wanjiku' },
    version: 1,
    createdAt: '2026-12-17T08:00:00.000Z',
  },
];

const SAMPLE_OTHER_INCOME: OtherIncomeItem[] = [
  {
    id: 'inc-1',
    farmId: 'farm-1',
    incomeDate: '2026-12-16',
    category: 'MANURE_SALE',
    description: '10 bags compost manure',
    amountKes: 5000,
    paymentMethod: 'CASH',
    payerName: 'John Kamau',
    referenceCode: null,
    notes: null,
    isVoided: false,
    voidReason: null,
    voidedAt: null,
    recordedBy: { id: 'u-owner-1', fullName: 'Grace Wanjiku' },
    version: 1,
    createdAt: '2026-12-16T10:00:00.000Z',
  },
];

function renderPage(initialEntries: string[] = ['/expenses']) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <ExpensesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Expenses & Finances UI', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
  });

  it('displays cash flow KPIs, cost-per-litre analytics, records expense & other income, and supports voiding for owner', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    vi.spyOn(window, 'prompt').mockReturnValue('Entered duplicate receipt');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes('/finances/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: SAMPLE_SUMMARY }),
        } as Response;
      }
      if (u.includes('/finances/expenses') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { expenses: SAMPLE_EXPENSES } }),
        } as Response;
      }
      if (u.endsWith('/finances/expenses') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { expense: SAMPLE_EXPENSES[0] } }),
        } as Response;
      }
      if (u.endsWith('/finances/expenses/exp-1/void') && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { expense: { ...SAMPLE_EXPENSES[0], isVoided: true } },
          }),
        } as Response;
      }
      if (u.includes('/finances/other-income') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { incomes: SAMPLE_OTHER_INCOME } }),
        } as Response;
      }
      if (u.endsWith('/finances/other-income') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { income: SAMPLE_OTHER_INCOME[0] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: {} }),
      } as Response;
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Per-Litre Unit Economics (KES/L)')).toBeInTheDocument();
    });

    expect(screen.getByText(/35,000\.00/)).toBeInTheDocument();
    expect(screen.getByText(/15,000\.00/)).toBeInTheDocument();
    expect(screen.getByText(/20,000\.00/)).toBeInTheDocument();
    expect(screen.getAllByText(/30\.00\/L/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Profit Summary per Animal')).toBeInTheDocument();
    expect(screen.getByText('Daisy')).toBeInTheDocument();
    expect(screen.getByText(/13,620\.00/)).toBeInTheDocument();
    expect(screen.getByText('Feed & Supplements')).toBeInTheDocument();

    // Record a farm expense
    fireEvent.click(screen.getByRole('button', { name: /Record Expense/i }));
    const expDialog = screen.getByRole('dialog');
    fireEvent.change(within(expDialog).getByLabelText('Description'), {
      target: { value: 'Hay bales' },
    });
    fireEvent.change(within(expDialog).getByLabelText('Amount (KES)'), {
      target: { value: '4500' },
    });
    fireEvent.click(within(expDialog).getByRole('button', { name: 'Save Expense' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/finances/expenses',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"description":"Hay bales"'),
        }),
      );
    });

    // Record other income
    fireEvent.click(screen.getByRole('button', { name: /Record Other Income/i }));
    const incDialog = screen.getByRole('dialog');
    fireEvent.change(within(incDialog).getByLabelText('Description'), {
      target: { value: 'Bull calf sale' },
    });
    fireEvent.change(within(incDialog).getByLabelText('Amount (KES)'), {
      target: { value: '18000' },
    });
    fireEvent.click(within(incDialog).getByRole('button', { name: 'Save Income' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/finances/other-income',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"description":"Bull calf sale"'),
        }),
      );
    });

    // Switch to Expenses tab and void an expense
    fireEvent.click(screen.getByRole('button', { name: /Expenses \(1\)/i }));
    await waitFor(() => {
      expect(screen.getByText('4 bags Dairy Meal 70kg')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/finances/expenses/exp-1/void',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ reason: 'Entered duplicate receipt' }),
        }),
      );
    });
  });

  it('blocks financial data and shows restricted notice for assistant without expenses.view', async () => {
    useAuthStore.getState().setSession(ASSISTANT_SESSION);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    renderPage();

    expect(screen.getByText('Financial Access Restricted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record Expense/i })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
