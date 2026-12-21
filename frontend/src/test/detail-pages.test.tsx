import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { resetAllOfflineStorageForTests } from '../db/localDb';
import { CowDetailPage } from '../pages/CowDetailPage';
import { CowsPage } from '../pages/CowsPage';
import { CustomerDetailPage } from '../pages/CustomerDetailPage';
import { CustomersPage } from '../pages/CustomersPage';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalDetailItem,
  AuthSessionPayload,
  CustomerDetailItem,
  CustomerStatementData,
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
      permissions: [
        'farm.view',
        'animals.view',
        'animals.create',
        'animals.update',
        'animals.archive',
        'milk.view',
        'milk.create',
        'customers.view',
        'customers.manage',
        'deliveries.view',
        'deliveries.create',
        'deliveries.update',
        'payments.view',
        'payments.create',
        'expenses.view',
      ],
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
      permissions: [
        'farm.view',
        'animals.view',
        'milk.view',
        'milk.create',
        'customers.view',
        'deliveries.view',
        'deliveries.create',
      ],
      joinedAt: '2026-10-05T08:00:00.000Z',
    },
  ],
  configurablePermissions: [],
};

const SAMPLE_ANIMAL_DETAIL: AnimalDetailItem = {
  id: 'cow-1',
  farmId: 'farm-1',
  name: 'Daisy',
  tagNumber: 'KE-001',
  breed: 'Friesian',
  dateOfBirth: '2022-05-10',
  photoUrl: null,
  origin: 'PURCHASED',
  acquiredDate: '2023-08-01',
  purchasePriceKes: 120000,
  status: 'MILKING',
  notes: 'High producer in morning session',
  archivedAt: null,
  todayLitres: 18,
  version: 2,
  recentMilk: [
    {
      id: 'milk-1',
      recordDate: '2026-12-15',
      session: 'MORNING',
      quantityLitres: 10,
      homeUseLitres: 1,
      soldLitres: 9,
      spoiledLitres: 0,
      notes: 'Calm milking',
      recordedByName: 'Grace Wanjiku',
    },
    {
      id: 'milk-2',
      recordDate: '2026-12-15',
      session: 'EVENING',
      quantityLitres: 8,
      homeUseLitres: 0,
      soldLitres: 8,
      spoiledLitres: 0,
      notes: null,
      recordedByName: 'Peter Kamau',
    },
  ],
};

const SAMPLE_CUSTOMER_DETAIL: CustomerDetailItem = {
  id: 'cust-1',
  farmId: 'farm-1',
  name: 'Mama Njeri Shop',
  phone: '+254733000111',
  location: 'Limuru Town',
  agreedPricePerLitre: 60,
  expectedDailyLitres: 5,
  agreementNotes: 'Pays every Friday via M-Pesa',
  status: 'ACTIVE',
  balance: {
    totalBilledKes: 1500,
    totalPaidKes: 900,
    outstandingBalanceKes: 600,
    creditBalanceKes: 0,
  },
  version: 3,
  recentDeliveries: [
    {
      id: 'del-unpaid',
      deliveryDate: '2026-12-15',
      quantityLitres: 5,
      unitPriceKes: 60,
      totalAmountKes: 300,
      paidAmountKes: 0,
      deliveryStatus: 'DELIVERED',
      paymentStatus: 'UNPAID',
      notes: 'Morning drop',
    },
    {
      id: 'del-paid',
      deliveryDate: '2026-12-14',
      quantityLitres: 5,
      unitPriceKes: 60,
      totalAmountKes: 300,
      paidAmountKes: 300,
      deliveryStatus: 'DELIVERED',
      paymentStatus: 'PAID',
      notes: null,
    },
  ],
};

const SAMPLE_STATEMENT: CustomerStatementData = {
  customer: {
    id: 'cust-1',
    name: 'Mama Njeri Shop',
    phone: '+254733000111',
    location: 'Limuru Town',
    agreedPricePerLitre: 60,
    expectedDailyLitres: 5,
  },
  summary: {
    totalBilledKes: 1500,
    totalPaidKes: 900,
    outstandingBalanceKes: 600,
    creditBalanceKes: 0,
  },
  lines: [
    {
      id: 'line-1',
      date: '2026-12-14',
      type: 'DELIVERY',
      description: 'Milk delivery (5 L @ KES 60/L)',
      debitKes: 300,
      creditKes: 0,
      reference: 'PAID',
      runningBalanceKes: 300,
    },
    {
      id: 'line-2',
      date: '2026-12-14',
      type: 'PAYMENT',
      description: 'Payment received (MPESA)',
      debitKes: 0,
      creditKes: 300,
      reference: 'SJK123ABC',
      runningBalanceKes: 0,
    },
  ],
};

function renderRoutes(initialEntries: string[]) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/cows" element={<CowsPage />} />
          <Route path="/cows/:animalId" element={<CowDetailPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/customers/:customerId" element={<CustomerDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Cow & Customer Detail Pages', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
  });

  it('loads CowDetailPage from GET /animals/:id, displays recent milk, and supports edit + archive for owner', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/animals/cow-1') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animal: SAMPLE_ANIMAL_DETAIL } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/animals/cow-1') && init?.method === 'PATCH') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { animal: { ...SAMPLE_ANIMAL_DETAIL, name: 'Daisy Mae' } },
          }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/animals/cow-1/archive') && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { archived: true, animalId: 'cow-1' } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animals: [] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: {} }),
      } as Response;
    });

    renderRoutes(['/cows/cow-1']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Daisy' })).toBeInTheDocument();
    });

    expect(screen.getByText('KE-001')).toBeInTheDocument();
    expect(screen.getByText(/120,000/)).toBeInTheDocument();
    expect(screen.getByText('High producer in morning session')).toBeInTheDocument();
    expect(screen.getByText('Recent Milking History')).toBeInTheDocument();
    expect(screen.getByText('Calm milking')).toBeInTheDocument();
    expect(screen.getByText(/Recorded by Grace Wanjiku/i)).toBeInTheDocument();
    expect(screen.getByText(/Recorded by Peter Kamau/i)).toBeInTheDocument();

    // Edit cow from detail page
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    const nameInput = within(dialog).getByLabelText('Cow Name');
    fireEvent.change(nameInput, { target: { value: 'Daisy Mae' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/animals/cow-1',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('"name":"Daisy Mae"'),
        }),
      );
    });

    // Archive cow navigates back to /cows
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/animals/cow-1/archive',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(screen.getByText('No cow added yet')).toBeInTheDocument();
    });
  });

  it('hides purchase price and owner-only actions on CowDetailPage for an assistant', async () => {
    useAuthStore.getState().setSession(ASSISTANT_SESSION);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/attachments')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { attachments: [] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            animal: {
              ...SAMPLE_ANIMAL_DETAIL,
              purchasePriceKes: null,
            },
          },
        }),
      } as Response;
    });

    renderRoutes(['/cows/cow-1']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Daisy' })).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /Record Milk/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(screen.queryByText('Purchase Price')).not.toBeInTheDocument();
  });

  it('navigates from CowsPage View Details link to CowDetailPage', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/animals/cow-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animal: SAMPLE_ANIMAL_DETAIL } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { animals: [SAMPLE_ANIMAL_DETAIL] } }),
      } as Response;
    });

    renderRoutes(['/cows']);

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /View Details/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('link', { name: /View Details/i }));

    await waitFor(() => {
      expect(screen.getByText('Recent Milking History')).toBeInTheDocument();
    });
  });

  it('loads CustomerDetailPage from GET /customers/:id, shows deliveries & statement tab, and supports actions', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/customers/cust-1') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { customer: SAMPLE_CUSTOMER_DETAIL } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/customers/cust-1/statement')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: SAMPLE_STATEMENT }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/deliveries') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { delivery: { id: 'del-new' } } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/payments') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { payment: { id: 'pay-new' } } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/deliveries/del-unpaid') && init?.method === 'PATCH') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { delivery: { id: 'del-unpaid' } } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: {} }),
      } as Response;
    });

    renderRoutes(['/customers/cust-1']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mama Njeri Shop' })).toBeInTheDocument();
    });

    expect(screen.getByText(/600\.00/)).toBeInTheDocument();
    expect(screen.getByText('Pays every Friday via M-Pesa')).toBeInTheDocument();
    expect(screen.getByText('Morning drop')).toBeInTheDocument();

    // Paid delivery blocks cancellation in Cancel modal
    const cancelBtns = screen.getAllByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelBtns[1]); // del-paid
    const paidCancelDialog = screen.getByRole('dialog');
    expect(
      within(paidCancelDialog).getByRole('button', { name: 'Cancel Delivery' }),
    ).toBeDisabled();
    fireEvent.click(within(paidCancelDialog).getByRole('button', { name: 'Keep Delivery' }));

    // Log Delivery modal sends POST /deliveries
    fireEvent.click(screen.getByRole('button', { name: /Log Delivery/i }));
    const delDialog = screen.getByRole('dialog');
    fireEvent.click(within(delDialog).getByRole('button', { name: 'Save Delivery' }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/deliveries',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"customerId":"cust-1"'),
        }),
      );
    });

    // Switch to Account Statement tab and load ledger
    fireEvent.click(screen.getByRole('button', { name: 'Account Statement' }));
    await waitFor(() => {
      expect(screen.getByText('Milk delivery (5 L @ KES 60/L)')).toBeInTheDocument();
      expect(screen.getByText('Payment received (MPESA)')).toBeInTheDocument();
    });
  });

  it('hides financial balances, statement tab, and owner controls on CustomerDetailPage for an assistant', async () => {
    useAuthStore.getState().setSession(ASSISTANT_SESSION);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          customer: {
            ...SAMPLE_CUSTOMER_DETAIL,
            balance: null,
          },
        },
      }),
    } as Response);

    renderRoutes(['/customers/cust-1']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mama Njeri Shop' })).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /Log Delivery/i })).toBeInTheDocument();
    expect(screen.queryByText('Outstanding Balance')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Account Statement' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record Payment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('navigates from CustomersPage View Details link to CustomerDetailPage', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/customers/cust-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { customer: SAMPLE_CUSTOMER_DETAIL } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { customers: [SAMPLE_CUSTOMER_DETAIL] } }),
      } as Response;
    });

    renderRoutes(['/customers?tab=customers']);

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /View Details/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('link', { name: /View Details/i }));

    await waitFor(() => {
      expect(screen.getByText('Supply Agreement & Summary')).toBeInTheDocument();
    });
  });

  it('displays weekly order quantity and sends statement/payment reminder via SMS or WhatsApp on CustomerDetailPage', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);
    let capturedMsgBody: Record<string, unknown> | null = null;

    const weeklyCustomer = {
      ...SAMPLE_CUSTOMER_DETAIL,
      deliveryFrequency: 'WEEKLY' as const,
      expectedWeeklyLitres: 35,
      expectedDailyLitres: 5,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/customers/cust-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { customer: weeklyCustomer } }),
        } as Response;
      }
      if (u.includes('/customers/reminders/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              capabilities: {
                smsConfigured: false,
                whatsappConfigured: false,
                smsProvider: 'log',
                whatsappProvider: 'log',
              },
              recentMessages: [],
            },
          }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/customers/cust-1/send-message') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        capturedMsgBody = body;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            success: true,
            data: {
              messageResult: {
                delivered: false,
                mode: 'PREVIEW_ONLY',
                provider: 'log',
                channel: body.channel,
                recipientPhone: '+254722111333',
                customerId: 'cust-1',
                customerName: 'Mama Njeri Shop',
                targetType: body.targetType,
                message: '[Kiambu Green Dairy] Account Statement for Mama Njeri Shop',
                externalMessageId: null,
                whatsappUrl: 'https://wa.me/254722111333?text=Statement',
                smsUrl: 'sms:+254722111333?body=Statement',
                sentAt: '2026-12-21T08:20:00.000Z',
              },
            },
          }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderRoutes(['/customers/cust-1']);

    await waitFor(() => {
      expect(screen.getByText('Weekly Order')).toBeInTheDocument();
    });
    expect(screen.getByText(/35(\.0)? L/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Send Statement/i }));
    const dialog = await screen.findByRole('dialog', { name: /Send via SMS \/ WhatsApp/i });

    fireEvent.click(within(dialog).getByRole('button', { name: /Send Reminder/i }));

    await waitFor(() => {
      expect(capturedMsgBody).toMatchObject({
        channel: 'WHATSAPP',
        targetType: 'STATEMENT',
      });
    });

    expect(await within(dialog).findByRole('link', { name: /Open in WhatsApp/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Open SMS App/i })).toBeInTheDocument();
  });
});
