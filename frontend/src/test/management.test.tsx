import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { listOutboxItems, resetAllOfflineStorageForTests } from '../db/localDb';
import { CustomersPage } from '../pages/CustomersPage';
import { SettingsPage } from '../pages/SettingsPage';
import { useAuthStore } from '../stores/authStore';
import { useSyncStore } from '../stores/syncStore';
import { AuthSessionPayload, DailyChecklistResponse, FarmMemberItem } from '../types/api';

const FARM_ONE = {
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
  role: { code: 'FARM_OWNER' as const, name: 'Farm Owner' },
  permissions: [
    'farm.view',
    'farm.manage',
    'users.manage',
    'audit.view',
    'customers.view',
    'customers.manage',
    'deliveries.view',
    'deliveries.create',
    'deliveries.update',
    'payments.view',
    'payments.create',
    'payments.manage',
  ],
  joinedAt: '2026-10-01T08:00:00.000Z',
};

const FARM_TWO = {
  membershipId: 'm-owner-2',
  farmId: 'farm-2',
  farm: {
    id: 'farm-2',
    name: 'Nakuru Annex Farm',
    location: 'Naivasha',
    timezone: 'Africa/Nairobi',
    currency: 'KES',
    milkDropAlertThresholdPct: 15,
    milkDropBaselineDays: 7,
  },
  role: { code: 'FARM_OWNER' as const, name: 'Farm Owner' },
  permissions: FARM_ONE.permissions,
  joinedAt: '2026-10-10T08:00:00.000Z',
};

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
  memberships: [FARM_ONE, FARM_TWO],
  configurablePermissions: [
    { key: 'payments.view', module: 'payments', description: 'View customer balances' },
    { key: 'payments.create', module: 'payments', description: 'Record customer payments' },
  ],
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
      farm: FARM_ONE.farm,
      role: { code: 'FARM_ASSISTANT', name: 'Farm Assistant' },
      permissions: ['farm.view', 'customers.view', 'deliveries.view', 'deliveries.create'],
      joinedAt: '2026-10-05T08:00:00.000Z',
    },
  ],
  configurablePermissions: [],
};

const SAMPLE_MEMBERS: FarmMemberItem[] = [
  {
    membershipId: 'm-owner-1',
    status: 'ACTIVE',
    joinedAt: '2026-10-01T08:00:00.000Z',
    user: {
      id: 'u-owner-1',
      fullName: 'Grace Wanjiku',
      phone: '+254711111222',
      email: 'grace@example.com',
      accountType: 'OWNER',
      lastLoginAt: '2026-12-15T06:00:00.000Z',
    },
    role: { code: 'FARM_OWNER', name: 'Farm Owner' },
    effectivePermissions: FARM_ONE.permissions,
    configurablePermissions: { 'payments.view': true, 'payments.create': true },
  },
  {
    membershipId: 'm-asst-1',
    status: 'ACTIVE',
    joinedAt: '2026-10-05T08:00:00.000Z',
    user: {
      id: 'u-asst-1',
      fullName: 'Peter Kamau',
      phone: '+254722111222',
      email: null,
      accountType: 'ASSISTANT',
      lastLoginAt: '2026-12-15T07:00:00.000Z',
    },
    role: { code: 'FARM_ASSISTANT', name: 'Farm Assistant' },
    effectivePermissions: ['farm.view', 'milk.create'],
    configurablePermissions: { 'payments.view': false, 'payments.create': false },
  },
];

function makeChecklistResponse(paidAmountKes = 0): DailyChecklistResponse {
  return {
    date: '2026-12-15',
    supplyBalance: {
      date: '2026-12-15',
      totalProducedLitres: 30,
      homeUseLitres: 2,
      spoiledLitres: 0,
      withheldLitres: 0,
      availableForSaleLitres: 28,
      totalCustomerDemandLitres: 10,
      deliveredLitres: 4,
      pendingDeliveryLitres: 0,
      unfulfilledDemandLitres: 6,
      supplyShortageLitres: 0,
      isSupplyShortage: false,
    },
    checklist: [
      {
        customerId: 'cust-1',
        name: 'Mama Njeri Shop',
        phone: '+254733000111',
        location: 'Limuru Town',
        agreedPricePerLitre: 60,
        expectedDailyLitres: 4,
        deliveredTodayLitres: 4,
        pendingTodayLitres: 0,
        remainingLitres: 0,
        isFulfilled: true,
        deliveries: [
          {
            id: 'del-1',
            farmId: 'farm-1',
            customerId: 'cust-1',
            customer: {
              id: 'cust-1',
              name: 'Mama Njeri Shop',
              phone: '+254733000111',
              location: 'Limuru Town',
            },
            deliveryDate: '2026-12-15',
            quantityLitres: 4,
            unitPriceKes: 60,
            totalAmountKes: 240,
            paidAmountKes,
            deliveryStatus: 'DELIVERED',
            paymentStatus:
              paidAmountKes === 0 ? 'UNPAID' : paidAmountKes >= 240 ? 'PAID' : 'PARTIALLY_PAID',
            notes: 'Morning drop',
            recordedBy: { id: 'u-owner-1', fullName: 'Grace Wanjiku' },
            version: 2,
            createdAt: '2026-12-15T06:30:00.000Z',
          },
        ],
      },
    ],
  };
}

function renderWithRouter(ui: React.ReactElement, initialEntries: string[] = ['/']) {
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

describe('Account, Farm, Assistant & Delivery Management UI', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
    useSyncStore.getState().reset();
  });

  // 1. User Profile Edit (PATCH /auth/me)
  it('updates user full name via PATCH /auth/me on My Account tab', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).endsWith('/auth/me') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { fullName: string };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { user: { ...OWNER_SESSION.user, fullName: body.fullName } },
          }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderWithRouter(<SettingsPage />, ['/settings?tab=account']);

    const nameInput = screen.getByLabelText('Full Name') as HTMLInputElement;
    const saveBtn = screen.getByRole('button', { name: 'Save Profile' });
    expect(nameInput.value).toBe('Grace Wanjiku');
    expect(saveBtn).toBeDisabled();

    fireEvent.change(nameInput, { target: { value: 'Grace Muthoni' } });
    expect(saveBtn).toBeEnabled();

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText('Your profile has been updated.')).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/auth/me',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ fullName: 'Grace Muthoni' }),
      }),
    );
    expect(useAuthStore.getState().user?.fullName).toBe('Grace Muthoni');
    expect(screen.getByRole('heading', { name: 'Grace Muthoni' })).toBeInTheDocument();
  });

  // 2. Archive Farm (DELETE /farms/:farmId) — multi-farm switches cleanly
  it('archives active farm after name confirmation and switches to remaining farm', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1') && init?.method === 'DELETE') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { archived: true, farmId: 'farm-1' } }),
        } as Response;
      }
      if (u.endsWith('/farms') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { farms: [FARM_TWO] } }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderWithRouter(<SettingsPage />, ['/settings?tab=farm']);

    fireEvent.click(screen.getByRole('button', { name: 'Archive Farm' }));

    const dialog = screen.getByRole('dialog');
    const confirmBtn = within(dialog).getByRole('button', { name: 'Confirm Archive Farm' });
    expect(confirmBtn).toBeDisabled();

    const confirmInput = within(dialog).getByLabelText(/Type "Kiambu Green Dairy" to confirm/i);
    fireEvent.change(confirmInput, { target: { value: 'Wrong Name' } });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(confirmInput, { target: { value: 'Kiambu Green Dairy' } });
    expect(confirmBtn).toBeEnabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText('Farm "Kiambu Green Dairy" has been archived.')).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/farms/farm-1',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(useAuthStore.getState().activeFarmId).toBe('farm-2');
    expect(useAuthStore.getState().memberships).toHaveLength(1);
    expect((screen.getByLabelText('Farm Name') as HTMLInputElement).value).toBe(
      'Nakuru Annex Farm',
    );
  });

  // 2b. Archive last farm redirects to /create-farm
  it('redirects owner to /create-farm when archiving their last remaining farm', async () => {
    useAuthStore.getState().setSession({
      ...OWNER_SESSION,
      memberships: [FARM_ONE],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1') && init?.method === 'DELETE') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { archived: true, farmId: 'farm-1' } }),
        } as Response;
      }
      if (u.endsWith('/farms')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { farms: [] } }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderWithRouter(
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/create-farm" element={<div>Create Farm Screen</div>} />
      </Routes>,
      ['/settings?tab=farm'],
    );

    fireEvent.click(screen.getByRole('button', { name: 'Archive Farm' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Type "Kiambu Green Dairy" to confirm/i), {
      target: { value: 'Kiambu Green Dairy' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm Archive Farm' }));

    await waitFor(() => {
      expect(screen.getByText('Create Farm Screen')).toBeInTheDocument();
    });
    expect(useAuthStore.getState().activeFarmId).toBeNull();
    expect(localStorage.getItem('moo_active_farm_id')).toBeNull();
  });

  // 3. Permanently Remove Assistant (status: 'REMOVED')
  it('permanently removes an assistant after confirmation and updates team list', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    let members = [...SAMPLE_MEMBERS];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/members/m-asst-1/status') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { status: string };
        if (body.status === 'REMOVED') {
          members = members.filter((m) => m.membershipId !== 'm-asst-1');
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { membershipId: 'm-asst-1', status: body.status },
          }),
        } as Response;
      }
      if (u.endsWith('/members')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { members } }),
        } as Response;
      }
      if (u.endsWith('/members/invitations')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { invitations: [] } }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderWithRouter(<SettingsPage />, ['/settings?tab=team']);

    await waitFor(() => {
      expect(screen.getByText('Peter Kamau')).toBeInTheDocument();
    });

    // Only one Remove button (for the assistant, never for the farm owner)
    const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
    expect(removeButtons).toHaveLength(1);

    fireEvent.click(removeButtons[0]);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Remove Peter Kamau permanently?')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Permanently' }));

    await waitFor(() => {
      expect(
        screen.getByText('Peter Kamau has been permanently removed from the farm.'),
      ).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/farms/farm-1/members/m-asst-1/status',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ status: 'REMOVED' }),
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText('Peter Kamau')).not.toBeInTheDocument();
    });
  });

  // 4a. Edit & Cancel Delivery (PATCH /deliveries/:deliveryId) for Owner
  it('allows owner to edit and cancel an unpaid delivery via PATCH /deliveries/:deliveryId', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    let checklistState = makeChecklistResponse(0);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes('/deliveries/del-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          quantityLitres?: number;
          deliveryStatus?: 'DELIVERED' | 'PENDING' | 'CANCELLED';
          notes?: string | null;
        };
        if (body.deliveryStatus === 'CANCELLED') {
          checklistState = {
            ...checklistState,
            checklist: [
              {
                ...checklistState.checklist[0],
                deliveredTodayLitres: 0,
                remainingLitres: 4,
                isFulfilled: false,
                deliveries: [],
              },
            ],
          };
        } else {
          const nextQty = body.quantityLitres ?? 4;
          checklistState = {
            ...checklistState,
            checklist: [
              {
                ...checklistState.checklist[0],
                deliveredTodayLitres: body.deliveryStatus === 'PENDING' ? 0 : nextQty,
                deliveries: [
                  {
                    ...checklistState.checklist[0].deliveries[0],
                    quantityLitres: nextQty,
                    totalAmountKes: nextQty * 60,
                    deliveryStatus: body.deliveryStatus ?? 'DELIVERED',
                    notes: body.notes ?? null,
                    version: 3,
                  },
                ],
              },
            ],
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { delivery: checklistState.checklist[0].deliveries[0] ?? { id: 'del-1' } },
          }),
        } as Response;
      }
      if (u.includes('/deliveries/daily-checklist')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: checklistState }),
        } as Response;
      }
      if (u.includes('/customers')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { customers: [] } }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderWithRouter(<CustomersPage />, ['/customers?tab=deliveries']);

    await waitFor(() => {
      expect(screen.getByText('Mama Njeri Shop')).toBeInTheDocument();
    });

    // Edit delivery
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editDialog = screen.getByRole('dialog');
    expect(within(editDialog).getByText('Edit Delivery — Mama Njeri Shop')).toBeInTheDocument();

    fireEvent.change(within(editDialog).getByLabelText('Quantity Delivered (Litres)'), {
      target: { value: '5.5' },
    });
    fireEvent.change(within(editDialog).getByLabelText('Delivery Status'), {
      target: { value: 'PENDING' },
    });
    fireEvent.change(within(editDialog).getByLabelText('Notes (Optional)'), {
      target: { value: 'Evening balance due' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(screen.getByText('Delivery updated!')).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/farms/farm-1/deliveries/del-1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          quantityLitres: 5.5,
          deliveryStatus: 'PENDING',
          notes: 'Evening balance due',
        }),
      }),
    );

    // Cancel delivery
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelDialog = screen.getByRole('dialog');
    expect(
      within(cancelDialog).getByText('Cancel Delivery for Mama Njeri Shop?'),
    ).toBeInTheDocument();

    fireEvent.click(within(cancelDialog).getByRole('button', { name: 'Cancel Delivery' }));

    await waitFor(() => {
      expect(screen.getByText('Delivery cancelled.')).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/farms/farm-1/deliveries/del-1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ deliveryStatus: 'CANCELLED' }),
      }),
    );
  });

  // 4b. Blocks cancelling a paid delivery & hides edit/cancel from assistants without deliveries.update
  it('blocks cancelling a delivery with recorded payments and hides actions from assistants', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    const paidChecklist = makeChecklistResponse(120);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/deliveries/daily-checklist')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: paidChecklist }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { customers: [] } }),
      } as Response;
    });

    const ownerView = renderWithRouter(<CustomersPage />, ['/customers?tab=deliveries']);

    await waitFor(() => {
      expect(screen.getByText('Mama Njeri Shop')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelDialog = screen.getByRole('dialog');
    expect(within(cancelDialog).getByText(/Void the payment first before cancelling/i)).toBeInTheDocument();
    expect(within(cancelDialog).getByRole('button', { name: 'Cancel Delivery' })).toBeDisabled();
    ownerView.unmount();

    // Now render as Farm Assistant without deliveries.update permission
    useAuthStore.getState().setSession(ASSISTANT_SESSION);
    renderWithRouter(<CustomersPage />, ['/customers?tab=deliveries']);

    await waitFor(() => {
      expect(screen.getByText('Mama Njeri Shop')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  // 4c. Offline queueing for delivery cancellation
  it('queues delivery cancellation offline into Dexie outbox with baseVersion', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    const checklist = makeChecklistResponse(0);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/deliveries/daily-checklist')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: checklist }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { customers: [] } }),
      } as Response;
    });

    renderWithRouter(<CustomersPage />, ['/customers?tab=deliveries']);

    await waitFor(() => {
      expect(screen.getByText('Mama Njeri Shop')).toBeInTheDocument();
    });

    // Switch offline before cancelling
    useAuthStore.getState().setOnline(false);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelDialog = screen.getByRole('dialog');
    fireEvent.click(within(cancelDialog).getByRole('button', { name: 'Cancel Delivery' }));

    await waitFor(() => {
      expect(
        screen.getByText(
          'Delivery cancellation queued offline — will sync automatically when back online.',
        ),
      ).toBeInTheDocument();
    });

    const outbox = await listOutboxItems('farm-1');
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      entityType: 'MilkDelivery',
      entityId: 'del-1',
      operation: 'UPDATE',
      baseVersion: 2,
      payload: { deliveryStatus: 'CANCELLED' },
      status: 'PENDING_SYNC',
    });
  });
});
