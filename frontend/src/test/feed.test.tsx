import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { resetAllOfflineStorageForTests } from '../db/localDb';
import { FeedPage } from '../pages/FeedPage';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  AuthSessionPayload,
  FeedingLogItem,
  FeedItem,
  FeedSummaryData,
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
      permissions: ['farm.view', 'animals.view', 'feed.view', 'feed.create', 'feed.manage', 'expenses.view'],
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
      permissions: ['farm.view', 'animals.view', 'feed.view', 'feed.create'],
      joinedAt: '2026-10-05T08:00:00.000Z',
    },
  ],
  configurablePermissions: [],
};

const SAMPLE_COW: AnimalItem = {
  id: 'cow-1',
  farmId: 'farm-1',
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
  todayLitres: 15,
  version: 1,
};

const SAMPLE_FEED_ITEMS: FeedItem[] = [
  {
    id: 'feed-1',
    farmId: 'farm-1',
    name: 'Dairy Meal',
    category: 'CONCENTRATE',
    unit: 'KG',
    currentStock: 12,
    lowStockThreshold: 20,
    stockLevel: 'LOW_STOCK',
    isLowStock: true,
    avgDailyUsage: 4,
    estimatedDaysRemaining: 3,
    unitCostKes: 65,
    supplierName: 'Kiambu Agrovet',
    notes: null,
    version: 1,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-17T08:00:00.000Z',
  },
];

const SAMPLE_SUMMARY: FeedSummaryData = {
  nairobiDate: '2026-12-17',
  totalFeedTypes: 1,
  lowStockCount: 1,
  outOfStockCount: 0,
  todayFeedingsCount: 1,
  lowStockAlerts: [
    {
      feedItemId: 'feed-1',
      name: 'Dairy Meal',
      category: 'CONCENTRATE',
      unit: 'KG',
      currentStock: 12,
      lowStockThreshold: 20,
      stockLevel: 'LOW_STOCK',
      estimatedDaysRemaining: 3,
    },
  ],
};

const SAMPLE_LOGS: FeedingLogItem[] = [
  {
    id: 'log-1',
    farmId: 'farm-1',
    feedItemId: 'feed-1',
    feedName: 'Dairy Meal',
    feedUnit: 'KG',
    feedCategory: 'CONCENTRATE',
    animalId: 'cow-1',
    animalName: 'Daisy',
    animalTag: 'KE-001',
    feedingDate: '2026-12-17',
    session: 'MORNING',
    quantityUsed: 4,
    notes: 'Mixed with mineral lick',
    recordedBy: { id: 'u-asst-1', fullName: 'Peter Kamau' },
    version: 1,
    createdAt: '2026-12-17T06:30:00.000Z',
  },
];

function renderPage(initialEntries: string[] = ['/feed']) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <FeedPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Feed Management UI', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
  });

  it('displays low-stock alerts, logs daily feeding, adds feed type, and restocks inventory for owner', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/feed/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: SAMPLE_SUMMARY }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/feed/items') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { items: SAMPLE_FEED_ITEMS } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/feed/items') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { item: SAMPLE_FEED_ITEMS[0] } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/feed/items/feed-1/restock') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { feedItem: SAMPLE_FEED_ITEMS[0] } }),
        } as Response;
      }
      if (u.includes('/farms/farm-1/feed/logs') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { logs: SAMPLE_LOGS } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/feed/logs') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { feedingLog: SAMPLE_LOGS[0], remainingStock: 8 } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animals: [SAMPLE_COW] } }),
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
      expect(screen.getByText('Low Stock — Dairy Meal')).toBeInTheDocument();
      expect(screen.getByText('Mixed with mineral lick')).toBeInTheDocument();
    });

    // Record daily feeding
    fireEvent.change(screen.getByLabelText(/Quantity Fed \(kg\)/i), {
      target: { value: '3.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Feeding Log' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/feed/logs',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"quantityUsed":3.5'),
        }),
      );
    });

    // Add feed type modal
    fireEvent.click(screen.getByRole('button', { name: /Add Feed Type/i }));
    const addDialog = screen.getByRole('dialog');
    fireEvent.change(within(addDialog).getByLabelText('Feed Name'), {
      target: { value: 'Rhodes Hay' },
    });
    fireEvent.click(within(addDialog).getByRole('button', { name: 'Save Feed Item' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/feed/items',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"name":"Rhodes Hay"'),
        }),
      );
    });

    // Switch to Stock Inventory tab and restock Dairy Meal
    fireEvent.click(screen.getByRole('button', { name: /Stock Inventory \(1\)/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Restock/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Restock/i }));
    const restockDialog = screen.getByRole('dialog');
    fireEvent.change(within(restockDialog).getByLabelText(/Quantity Added \(kg\)/i), {
      target: { value: '70' },
    });
    fireEvent.click(within(restockDialog).getByRole('button', { name: 'Confirm Restock' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/feed/items/feed-1/restock',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"quantityAdded":70'),
        }),
      );
    });
  });

  it('allows assistant to log daily feeding and view low-stock alerts while hiding owner-only inventory management controls', async () => {
    useAuthStore.getState().setSession(ASSISTANT_SESSION);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/feed/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: SAMPLE_SUMMARY }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/feed/items')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { items: [{ ...SAMPLE_FEED_ITEMS[0], unitCostKes: null }] },
          }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animals: [SAMPLE_COW] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { logs: SAMPLE_LOGS } }),
      } as Response;
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Low Stock — Dairy Meal')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save Feeding Log' })).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /Add Feed Type/i })).not.toBeInTheDocument();

    // Switch to Inventory tab — assistant sees stock levels but no Restock/Adjust/Edit buttons
    fireEvent.click(screen.getByRole('button', { name: /Stock Inventory \(1\)/i }));
    await waitFor(() => {
      expect(screen.getByText('Dairy Meal')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Restock/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Adjust/i })).not.toBeInTheDocument();
  });
});
