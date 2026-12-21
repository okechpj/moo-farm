import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { resetAllOfflineStorageForTests } from '../db/localDb';
import { getTranslations } from '../i18n/translations';
import { flushPendingLocaleSync, getPendingLocaleSync, updatePreferredLocale } from '../lib/localeSync';
import { AppShell } from '../components/AppShell';
import { CowsPage } from '../pages/CowsPage';
import { CustomersPage } from '../pages/CustomersPage';
import { DashboardPage } from '../pages/DashboardPage';
import { MilkPage } from '../pages/MilkPage';
import { SettingsPage } from '../pages/SettingsPage';
import { useAuthStore } from '../stores/authStore';

const OWNER_SESSION = {
  accessToken: 'test-token',
  user: {
    id: 'u-owner-1',
    fullName: 'Grace Wanjiku',
    phone: '+254711111222',
    email: 'grace@example.com',
    accountType: 'OWNER' as const,
    preferredLocale: 'en',
  },
  memberships: [
    {
      membershipId: 'm-1',
      farmId: 'f-1',
      farm: {
        id: 'f-1',
        name: 'Kiambu Green Dairy',
        location: 'Limuru',
        timezone: 'Africa/Nairobi',
        currency: 'KES',
        milkDropAlertThresholdPct: 20,
        milkDropBaselineDays: 7,
      },
      role: { code: 'FARM_OWNER' as const, name: 'Farm Owner' },
      permissions: [
        'farm.view',
        'farm.manage',
        'users.manage',
        'audit.view',
        'animals.view',
        'animals.create',
        'animals.update',
        'animals.archive',
        'milk.view',
        'milk.create',
        'milk.update',
        'customers.view',
        'customers.manage',
        'deliveries.view',
        'deliveries.create',
        'payments.view',
        'payments.create',
        'payments.manage',
      ],
      joinedAt: new Date().toISOString(),
    },
  ],
  configurablePermissions: [],
};

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function collectLeafEntries(obj: Record<string, unknown>, prefix = ''): [string, string][] {
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      entries.push([path, value]);
    } else if (value && typeof value === 'object') {
      entries.push(...collectLeafEntries(value as Record<string, unknown>, path));
    }
  }
  return entries;
}

describe('Kiswahili / English i18n & PATCH /auth/me Sync', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
  });

  it('maintains 100% key parity and non-empty strings between en and sw dictionaries', () => {
    const enEntries = collectLeafEntries(getTranslations('en') as unknown as Record<string, unknown>);
    const swEntries = collectLeafEntries(getTranslations('sw') as unknown as Record<string, unknown>);

    const enKeys = enEntries.map(([k]) => k).sort();
    const swKeys = swEntries.map(([k]) => k).sort();

    expect(swKeys).toEqual(enKeys);
    for (const [k, val] of enEntries) {
      expect(val.trim().length, `Empty EN string at ${k}`).toBeGreaterThan(0);
    }
    for (const [k, val] of swEntries) {
      expect(val.trim().length, `Empty SW string at ${k}`).toBeGreaterThan(0);
    }
  });

  it('syncs language switch in AppShell navbar to PATCH /auth/me and translates UI immediately', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/auth/me') && init?.method === 'PATCH') {
        const parsed = JSON.parse(String(init.body)) as { preferredLocale: string };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              user: {
                ...OWNER_SESSION.user,
                preferredLocale: parsed.preferredLocale,
              },
            },
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: {} }),
      } as Response;
    });

    renderWithProviders(<AppShell />, ['/']);

    expect(screen.getAllByText('Dashboard').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Kiswahili' }));

    await waitFor(() => {
      expect(screen.getAllByText('Muhtasari').length).toBeGreaterThan(0);
    });

    expect(useAuthStore.getState().locale).toBe('sw');
    expect(useAuthStore.getState().user?.preferredLocale).toBe('sw');
    expect(localStorage.getItem('moo_locale')).toBe('sw');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/auth/me',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ preferredLocale: 'sw' }),
      }),
    );

    // Switch back to English and verify PATCH /auth/me sends 'en'
    fireEvent.click(screen.getByRole('button', { name: 'Badilisha kwenda English' }));

    await waitFor(() => {
      expect(screen.getAllByText('Dashboard').length).toBeGreaterThan(0);
    });

    expect(useAuthStore.getState().locale).toBe('en');
    expect(useAuthStore.getState().user?.preferredLocale).toBe('en');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/auth/me',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ preferredLocale: 'en' }),
      }),
    );
  });

  it('does not render language switch controls on SettingsPage', () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    renderWithProviders(<SettingsPage />, ['/settings?tab=account']);

    expect(screen.queryByText('Language / Lugha')).not.toBeInTheDocument();
  });

  it('queues offline language changes and flushes to PATCH /auth/me on reconnect', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    useAuthStore.getState().setOnline(false);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const offlineRes = await updatePreferredLocale('sw');
    expect(offlineRes.queuedOffline).toBe(true);
    expect(offlineRes.synced).toBe(false);
    expect(useAuthStore.getState().locale).toBe('sw');
    expect(getPendingLocaleSync()).toBe('sw');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Reconnect and flush
    useAuthStore.getState().setOnline(true);
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: { user: { ...OWNER_SESSION.user, preferredLocale: 'sw' } },
      }),
    } as Response);

    const flushed = await flushPendingLocaleSync();
    expect(flushed).toBe(true);
    expect(getPendingLocaleSync()).toBeNull();
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/auth/me',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ preferredLocale: 'sw' }),
      }),
    );
  });

  it('surfaces server error details and queues retry when PATCH /auth/me returns 503', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'Could not connect to the database. Please check DATABASE_URL in backend/.env.',
        },
      }),
    } as Response);

    const res = await updatePreferredLocale('sw');
    expect(res.synced).toBe(false);
    expect(res.error).toMatch(/HTTP 503: Could not connect to the database/i);
    expect(getPendingLocaleSync()).toBe('sw');
  });

  it('respects server preferredLocale on setSession including switching from sw back to en', () => {
    localStorage.setItem('moo_locale', 'sw');
    useAuthStore.getState().setLocale('sw');

    useAuthStore.getState().setSession({
      ...OWNER_SESSION,
      user: { ...OWNER_SESSION.user, preferredLocale: 'en' },
    });

    expect(useAuthStore.getState().locale).toBe('en');
    expect(localStorage.getItem('moo_locale')).toBe('en');

    useAuthStore.getState().setSession({
      ...OWNER_SESSION,
      user: { ...OWNER_SESSION.user, preferredLocale: 'sw' },
    });

    expect(useAuthStore.getState().locale).toBe('sw');
    expect(localStorage.getItem('moo_locale')).toBe('sw');
  });

  it('translates DashboardPage body fully into Kiswahili', async () => {
    useAuthStore.getState().setSession({
      ...OWNER_SESSION,
      user: { ...OWNER_SESSION.user, preferredLocale: 'sw' },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/weather')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { logs: [] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
          farm: { ...OWNER_SESSION.memberships[0].farm, activeMembersCount: 2 },
          viewer: {
            roleCode: 'FARM_OWNER',
            roleName: 'Farm Owner',
            permissions: OWNER_SESSION.memberships[0].permissions,
          },
          clock: {
            nairobiDate: '2026-12-14',
            nairobiLabel: 'Mon, Dec 14, 2026',
            timezone: 'Africa/Nairobi',
            currency: 'KES',
          },
          herd: {
            totalActiveCows: 1,
            milkingCowsCount: 1,
            primaryCow: {
              id: 'cow-1',
              name: 'Daisy',
              tagNumber: 'KE-001',
              breed: 'Friesian',
              status: 'MILKING',
              todayLitres: 18,
            },
          },
          milkToday: {
            morningLitres: 10,
            eveningLitres: 8,
            totalLitres: 18,
            homeUseLitres: 2,
            soldLitres: 16,
            spoiledLitres: 0,
            withheldLitres: 0,
            availableForSaleLitres: 16,
          },
          productionAlerts: [],
          deliveriesToday: {
            completedCount: 1,
            pendingCount: 1,
            deliveredLitres: 6,
            expectedDemandLitres: 10,
            unfulfilledDemandLitres: 4,
            supplyShortageLitres: 0,
            isSupplyShortage: false,
          },
          outstandingBalances: {
            totalOutstandingKes: 1200,
            customersWithBalanceCount: 2,
          },
          team: {
            activeMembersCount: 2,
            pendingInvitationsCount: 1,
          },
          recentActivity: [
            {
              id: 'act-1',
              action: 'milk.recorded',
              entityType: 'MilkProduction',
              entityId: 'm-1',
              actorName: 'Grace Wanjiku',
              actorPhone: '+254711111222',
              createdAt: '2026-12-14T07:00:00.000Z',
            },
          ],
        },
      }),
    } as Response;
    });

    renderWithProviders(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('maziwa ya leo')).toBeInTheDocument();
    });

    expect(screen.getByText('Rekodi Maziwa')).toBeInTheDocument();
    expect(screen.getByText('Rekodi Usambazaji')).toBeInTheDocument();
    expect(screen.getByText('Tazama Wasifu')).toBeInTheDocument();
    expect(screen.getByText('Anakamuliwa')).toBeInTheDocument();
    expect(screen.getByText('Usambazaji wa Leo')).toBeInTheDocument();
    expect(screen.getByText('Salio Linalodaiwa')).toBeInTheDocument();
    expect(screen.getByText('Shughuli za Hivi Karibuni')).toBeInTheDocument();
    expect(screen.getByText('Uzalishaji wa maziwa umerekodiwa')).toBeInTheDocument();
  });

  it('translates CowsPage, MilkPage, and CustomersPage into Kiswahili', async () => {
    useAuthStore.getState().setSession({
      ...OWNER_SESSION,
      user: { ...OWNER_SESSION.user, preferredLocale: 'sw' },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              animals: [
                {
                  id: 'cow-1',
                  farmId: 'f-1',
                  name: 'Daisy',
                  tagNumber: 'KE-001',
                  breed: 'Friesian',
                  dateOfBirth: null,
                  photoUrl: null,
                  origin: 'PURCHASED',
                  acquiredDate: null,
                  purchasePriceKes: null,
                  status: 'MILKING',
                  notes: null,
                  archivedAt: null,
                  todayLitres: 12,
                  version: 1,
                },
              ],
            },
          }),
        } as Response;
      }
      if (u.includes('/milk/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              nairobiDate: '2026-12-14',
              today: {
                morningLitres: 7,
                eveningLitres: 5,
                totalLitres: 12,
                homeUseLitres: 1,
                soldLitres: 11,
                spoiledLitres: 0,
                withheldLitres: 0,
                availableForSaleLitres: 11,
              },
              weeklyTotalLitres: 70,
              monthly: {
                totalLitres: 300,
                homeUseLitres: 20,
                soldLitres: 280,
                spoiledLitres: 0,
                averageDailyLitres: 10,
                recordedDays: 30,
              },
              dailyTrend: [],
              productionAlerts: [],
            },
          }),
        } as Response;
      }
      if (u.includes('/milk/supply-balance')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              date: '2026-12-14',
              totalProducedLitres: 12,
              homeUseLitres: 1,
              spoiledLitres: 0,
              withheldLitres: 0,
              availableForSaleLitres: 11,
              totalCustomerDemandLitres: 5,
              deliveredLitres: 0,
              pendingDeliveryLitres: 0,
              unfulfilledDemandLitres: 5,
              supplyShortageLitres: 0,
              isSupplyShortage: false,
            },
          }),
        } as Response;
      }
      if (u.includes('/deliveries/daily-checklist')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              date: '2026-12-14',
              supplyBalance: {
                date: '2026-12-14',
                totalProducedLitres: 12,
                homeUseLitres: 1,
                spoiledLitres: 0,
                withheldLitres: 0,
                availableForSaleLitres: 11,
                totalCustomerDemandLitres: 0,
                deliveredLitres: 0,
                pendingDeliveryLitres: 0,
                unfulfilledDemandLitres: 0,
                supplyShortageLitres: 0,
                isSupplyShortage: false,
              },
              checklist: [],
            },
          }),
        } as Response;
      }
      if (u.includes('/customers')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { customers: [] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { records: [] } }),
      } as Response;
    });

    // 1. CowsPage
    const cowsView = renderWithProviders(<CowsPage />);
    await waitFor(() => {
      expect(screen.getByText('Daisy')).toBeInTheDocument();
    });
    expect(screen.getByText('Ng’ombe Wangu')).toBeInTheDocument();
    expect(screen.getByText('Ongeza Ng’ombe')).toBeInTheDocument();
    expect(screen.getByText('Maziwa ya Leo')).toBeInTheDocument();
    expect(screen.getByText('Amenunuliwa')).toBeInTheDocument();
    expect(screen.getByText('Anakamuliwa')).toBeInTheDocument();
    cowsView.unmount();

    // 2. MilkPage
    const milkView = renderWithProviders(<MilkPage />);
    await waitFor(() => {
      expect(screen.getByText('Jumla ya Leo')).toBeInTheDocument();
    });
    expect(screen.getByText('Rekodi za Maziwa')).toBeInTheDocument();
    expect(screen.getByText('Rekodi Kipindi cha Kukamua')).toBeInTheDocument();
    expect(screen.getByText('Yanayopatikana kwa Mauzo')).toBeInTheDocument();
    expect(screen.getByText('Historia ya Ukamuaji ya Hivi Karibuni')).toBeInTheDocument();
    milkView.unmount();

    // 3. CustomersPage
    const custView = renderWithProviders(<CustomersPage />);
    await waitFor(() => {
      expect(screen.getByText('Wateja na Usambazaji')).toBeInTheDocument();
    });
    expect(screen.getByText('Usambazaji wa Kila Siku')).toBeInTheDocument();
    expect(screen.getByText('Wateja (0)')).toBeInTheDocument();
    expect(screen.getByText('Malipo')).toBeInTheDocument();
    expect(screen.getByText('Ongeza Mteja')).toBeInTheDocument();
    custView.unmount();
  });
});
