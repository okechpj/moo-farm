import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { resetAllOfflineStorageForTests } from '../db/localDb';
import { ReportsPage } from '../pages/ReportsPage';
import { useAuthStore } from '../stores/authStore';
import {
  AuthSessionPayload,
  CustomersReportData,
  MilkReportData,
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
      permissions: ['farm.view', 'reports.view', 'reports.export'],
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

const SAMPLE_MILK_REPORT: MilkReportData = {
  type: 'milk',
  period: { from: '2026-11-18', to: '2026-12-17', days: 30 },
  summary: {
    totalLitres: 420,
    morningLitres: 240,
    eveningLitres: 180,
    homeUseLitres: 20,
    soldLitres: 390,
    spoiledLitres: 5,
    withheldLitres: 5,
    availableForSaleLitres: 390,
    recordedDays: 28,
    averageDailyLitres: 15,
  },
  byCow: [
    {
      animalId: 'cow-1',
      animalName: 'Daisy',
      tagNumber: 'KE-001',
      breed: 'Friesian',
      sessions: 56,
      totalLitres: 420,
      morningLitres: 240,
      eveningLitres: 180,
      withheldLitres: 5,
    },
  ],
  daily: [
    {
      date: '2026-12-17',
      morningLitres: 9,
      eveningLitres: 7,
      totalLitres: 16,
      homeUseLitres: 1,
      spoiledLitres: 0,
      withheldLitres: 0,
      availableForSaleLitres: 15,
    },
  ],
};

const SAMPLE_CUSTOMERS_REPORT: CustomersReportData = {
  type: 'customers',
  period: { from: '2026-11-18', to: '2026-12-17', days: 30 },
  summary: {
    totalCustomers: 2,
    activeCustomers: 2,
    periodLitresDelivered: 120,
    periodBilledKes: 7200,
    periodCollectedKes: 6000,
    totalOutstandingKes: 1200,
    totalCreditKes: 0,
  },
  customers: [
    {
      customerId: 'cust-1',
      name: 'Mama Njeri Shop',
      phone: '+254733000111',
      status: 'ACTIVE',
      agreedPricePerLitre: 60,
      deliveriesCount: 20,
      periodLitres: 120,
      periodBilledKes: 7200,
      periodPaidKes: 6000,
      outstandingBalanceKes: 1200,
      creditBalanceKes: 0,
    },
  ],
};

function renderPage(initialEntries: string[] = ['/reports']) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <ReportsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Reports & Exports UI', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
  });

  it('loads milk & customer reports and downloads PDF and Excel (.xlsx) exports for owner', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    if (!URL.createObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', {
        writable: true,
        value: vi.fn(() => 'blob:mock-report'),
      });
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-report');
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', {
        writable: true,
        value: vi.fn(),
      });
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/reports/data') && u.includes('type=customers')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { report: SAMPLE_CUSTOMERS_REPORT } }),
        } as Response;
      }
      if (u.includes('/reports/data')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { report: SAMPLE_MILK_REPORT } }),
        } as Response;
      }
      if (u.includes('/reports/export') && u.includes('format=pdf')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="moo-farm-milk-report.pdf"',
          }),
          blob: async () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
        } as Response;
      }
      if (u.includes('/reports/export') && u.includes('format=xlsx')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({
            'Content-Type':
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': 'attachment; filename="moo-farm-customers-report.xlsx"',
          }),
          blob: async () => new Blob(['PK'], { type: 'application/octet-stream' }),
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
      expect(screen.getByText('Production by Cow')).toBeInTheDocument();
    });
    expect(screen.getByText('Daisy')).toBeInTheDocument();
    expect(screen.getAllByText('420 L').length).toBeGreaterThanOrEqual(1);

    // Export PDF
    fireEvent.click(screen.getByRole('button', { name: /Export PDF/i }));
    await waitFor(() => {
      expect(screen.getByText('Downloaded moo-farm-milk-report.pdf')).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/farms/farm-1/reports/export?type=milk&format=pdf'),
      expect.any(Object),
    );

    // Switch to Customers tab and Export Excel
    fireEvent.click(screen.getByRole('button', { name: 'Customers & Balances' }));
    await waitFor(() => {
      expect(screen.getByText('Mama Njeri Shop')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Export Excel/i }));
    await waitFor(() => {
      expect(screen.getByText('Downloaded moo-farm-customers-report.xlsx')).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/farms/farm-1/reports/export?type=customers&format=xlsx'),
      expect.any(Object),
    );
  });

  it('blocks access cleanly for assistant without reports.view permission', () => {
    useAuthStore.getState().setSession(ASSISTANT_SESSION);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    renderPage();

    expect(screen.getByText('Reports Access Restricted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export PDF/i })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
