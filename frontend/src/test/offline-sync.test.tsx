import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { listOutboxItems, resetAllOfflineStorageForTests } from '../db/localDb';
import { apiRequest, tryRefreshSession } from '../lib/apiClient';
import { executeOfflineAwareMutation, syncFarmNow } from '../lib/syncEngine';
import { MilkPage } from '../pages/MilkPage';
import { useAuthStore } from '../stores/authStore';
import { useSyncStore } from '../stores/syncStore';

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
        'animals.view',
        'animals.create',
        'milk.view',
        'milk.create',
        'milk.update',
        'customers.view',
        'deliveries.view',
        'deliveries.create',
      ],
      joinedAt: new Date().toISOString(),
    },
  ],
  configurablePermissions: [],
};

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

describe('Offline-First Caching, Mutation Queueing & Sync Engine', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useSyncStore.getState().reset();
  });

  it('caches GET responses locally and serves cached data seamlessly while offline', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          animals: [{ id: 'cow-1', name: 'Daisy', tagNumber: 'KE-001' }],
        },
      }),
    } as Response);

    const onlineData = await apiRequest<{ animals: { id: string; name: string }[] }>(
      '/farms/f-1/animals',
    );
    expect(onlineData.animals).toHaveLength(1);
    expect(onlineData.animals[0].name).toBe('Daisy');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Go offline — must return cached data without hitting fetch
    useAuthStore.getState().setOnline(false);
    const offlineData = await apiRequest<{ animals: { id: string; name: string }[] }>(
      '/farms/f-1/animals',
    );
    expect(offlineData.animals[0].name).toBe('Daisy');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('preserves offline session on network error during refresh, but clears on 401', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    // Simulate browser reload (memory state cleared, cached meta remains)
    useAuthStore.setState({
      accessToken: null,
      user: null,
      memberships: [],
      isOfflineSession: false,
    });

    // Offline refresh restores cached session instead of locking farmer out
    useAuthStore.getState().setOnline(false);
    const okOffline = await tryRefreshSession();
    expect(okOffline).toBe(false);
    expect(useAuthStore.getState().isOfflineSession).toBe(true);
    expect(useAuthStore.getState().user?.fullName).toBe('Grace Wanjiku');

    // Online 401 clears session completely
    useAuthStore.getState().setOnline(true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ success: false }),
    } as Response);

    const okOnline = await tryRefreshSession();
    expect(okOnline).toBe(false);
    expect(useAuthStore.getState().isOfflineSession).toBe(false);
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('queues milk recording offline on MilkPage and updates UI immediately with Pending Sync badge', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    // Prime online GET caches first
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
                  id: '11111111-1111-4111-8111-111111111111',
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
                  todayLitres: 0,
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
                morningLitres: 0,
                eveningLitres: 0,
                totalLitres: 0,
                homeUseLitres: 0,
                soldLitres: 0,
                spoiledLitres: 0,
                withheldLitres: 0,
                availableForSaleLitres: 0,
              },
              weeklyTotalLitres: 0,
              monthly: {
                totalLitres: 0,
                homeUseLitres: 0,
                soldLitres: 0,
                spoiledLitres: 0,
                averageDailyLitres: 0,
                recordedDays: 0,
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
              totalProducedLitres: 0,
              homeUseLitres: 0,
              spoiledLitres: 0,
              withheldLitres: 0,
              availableForSaleLitres: 0,
              totalCustomerDemandLitres: 0,
              deliveredLitres: 0,
              pendingDeliveryLitres: 0,
              unfulfilledDemandLitres: 0,
              supplyShortageLitres: 0,
              isSupplyShortage: false,
            },
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { records: [] } }),
      } as Response;
    });

    renderWithQuery(<MilkPage />);

    await waitFor(() => {
      expect(screen.getByText('Daisy')).toBeInTheDocument();
    });

    // Switch offline and submit a milking session
    useAuthStore.getState().setOnline(false);

    fireEvent.change(screen.getByLabelText(/Milk Produced/i), {
      target: { value: '12.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save (Morning|Evening) Milk/i }));

    await waitFor(() => {
      expect(screen.getByText(/Milk record saved offline/i)).toBeInTheDocument();
    });

    expect(screen.getByText('Pending Sync')).toBeInTheDocument();
    expect(screen.getAllByText('12.5 L').length).toBeGreaterThan(0);

    const outbox = await listOutboxItems('f-1');
    expect(outbox).toHaveLength(1);
    expect(outbox[0].entityType).toBe('MilkProduction');
    expect(outbox[0].status).toBe('PENDING_SYNC');
  });

  it('replays outbox via POST /sync, clears APPLIED items, and surfaces CONFLICT items in SyncStatusModal', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    useAuthStore.getState().setOnline(false);

    const m1 = await executeOfflineAwareMutation({
      farmId: 'f-1',
      entityType: 'MilkProduction',
      operation: 'CREATE',
      payload: { animalId: '11111111-1111-4111-8111-111111111111', quantityLitres: 10 },
      label: 'Record 10 L morning milk (Daisy)',
      onlineRequest: async () => ({}),
    });

    const m2 = await executeOfflineAwareMutation({
      farmId: 'f-1',
      entityType: 'Animal',
      operation: 'UPDATE',
      entityId: '11111111-1111-4111-8111-111111111111',
      baseVersion: 1,
      payload: { notes: 'Offline note' },
      label: 'Update cow Daisy (KE-001)',
      onlineRequest: async () => ({}),
    });

    expect(m1.queued).toBe(true);
    expect(m2.queued).toBe(true);
    expect(useSyncStore.getState().items).toHaveLength(2);

    // Go back online and sync
    useAuthStore.getState().setOnline(true);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/f-1/sync') && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              serverTime: '2026-12-14T20:00:00.000Z',
              summary: { total: 2, applied: 1, conflicts: 1, rejected: 0 },
              results: [
                {
                  clientMutationId: m1.clientMutationId,
                  entityType: 'MilkProduction',
                  entityId: m1.entityId,
                  operation: 'CREATE',
                  status: 'APPLIED',
                  alreadyProcessed: false,
                  serverVersion: 1,
                },
                {
                  clientMutationId: m2.clientMutationId,
                  entityType: 'Animal',
                  entityId: m2.entityId,
                  operation: 'UPDATE',
                  status: 'CONFLICT',
                  alreadyProcessed: false,
                  serverVersion: 2,
                  conflictDetails: {
                    code: 'VERSION_CONFLICT',
                    message: 'This record was updated on another device (expected v1, server is at v2).',
                  },
                },
              ],
            },
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            serverTime: '2026-12-14T20:00:00.000Z',
            isDelta: false,
            since: null,
            changes: {
              animals: [],
              milkRecords: [],
              customers: [],
              deliveries: [],
              payments: [],
            },
          },
        }),
      } as Response;
    });

    const summary = await syncFarmNow('f-1');
    expect(summary.ran).toBe(true);
    expect(summary.applied).toBe(1);
    expect(summary.conflicts).toBe(1);

    // Only the conflict item remains in the outbox
    const remaining = await listOutboxItems('f-1');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].status).toBe('CONFLICT');

    // Render AppShell and verify conflict badge + SyncStatusModal opens with conflict details
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<div>Dashboard</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const syncBtn = screen.getByRole('button', { name: /Open offline sync status/i });
    expect(syncBtn).toHaveTextContent(/1 conflict/i);

    fireEvent.click(syncBtn);

    expect(screen.getByText('Offline Sync Queue')).toBeInTheDocument();
    expect(screen.getByText('Update cow Daisy (KE-001)')).toBeInTheDocument();
    expect(
      screen.getByText(/This record was updated on another device/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dismiss/i })).toBeInTheDocument();
  });
});
