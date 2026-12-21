import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { resetAllOfflineStorageForTests } from '../db/localDb';
import { HealthPage } from '../pages/HealthPage';
import { MilkPage } from '../pages/MilkPage';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  AuthSessionPayload,
  HealthCheckInItem,
  HealthSummaryData,
  HealthTreatmentItem,
  VaccinationItem,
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
        'milk.view',
        'milk.create',
        'health.view',
        'health.create',
        'health.manage',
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
      permissions: ['farm.view', 'animals.view', 'health.view', 'health.create'],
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

const SAMPLE_SUMMARY: HealthSummaryData = {
  nairobiDate: '2026-12-17',
  totalActiveCows: 1,
  checkedInTodayCount: 1,
  cowsNeedingAttentionCount: 1,
  ongoingTreatmentsCount: 1,
  activeWithdrawalsCount: 1,
  overdueVaccinationsCount: 1,
  dueSoonVaccinationsCount: 0,
  activeWithdrawals: [
    {
      treatmentId: 'tr-1',
      animalId: 'cow-1',
      animalName: 'Daisy',
      animalTag: 'KE-001',
      conditionName: 'Mastitis',
      medicationName: 'Penstrep',
      treatmentDate: '2026-12-16',
      withdrawalEndDate: '2026-12-19',
      safeToSellDate: '2026-12-20',
      daysRemaining: 3,
    },
  ],
  vaccinationAlerts: [
    {
      id: 'vac-1',
      farmId: 'farm-1',
      animalId: 'cow-1',
      animalName: 'Daisy',
      animalTag: 'KE-001',
      vaccineName: 'FMD Booster',
      administeredDate: '2026-06-01',
      nextDueDate: '2026-12-10',
      dueStatus: 'OVERDUE',
      daysUntilDue: -7,
      dose: '2 ml',
      administeredBy: 'Dr. Mwangi',
      batchNumber: null,
      notes: null,
      recordedBy: { id: 'u-owner-1', fullName: 'Grace Wanjiku' },
      version: 1,
      createdAt: '2026-06-01T08:00:00.000Z',
    },
  ],
  cowsNeedingAttention: [],
};

const SAMPLE_CHECKINS: HealthCheckInItem[] = [
  {
    id: 'ci-1',
    farmId: 'farm-1',
    animalId: 'cow-1',
    animalName: 'Daisy',
    animalTag: 'KE-001',
    checkInDate: '2026-12-17',
    mood: 'LETHARGIC',
    appetite: 'REDUCED',
    waterIntake: 'LOW',
    temperatureC: 39.8,
    needsAttention: true,
    notes: 'Warm udder, eating slowly',
    recordedBy: { id: 'u-asst-1', fullName: 'Peter Kamau' },
    version: 1,
    createdAt: '2026-12-17T06:00:00.000Z',
  },
];

const SAMPLE_TREATMENTS: HealthTreatmentItem[] = [
  {
    id: 'tr-1',
    farmId: 'farm-1',
    animalId: 'cow-1',
    animalName: 'Daisy',
    animalTag: 'KE-001',
    conditionName: 'Mastitis',
    symptoms: 'Swollen quarter',
    medicationName: 'Penstrep',
    dosage: '20 ml IM',
    vetName: 'Dr. Mwangi',
    treatmentDate: '2026-12-16',
    withdrawalEndDate: '2026-12-19',
    safeToSellDate: '2026-12-20',
    isWithdrawalActive: true,
    withdrawalDaysRemaining: 3,
    status: 'ONGOING',
    costKes: 1500,
    notes: 'Keep milk out of sale bucket',
    recordedBy: { id: 'u-owner-1', fullName: 'Grace Wanjiku' },
    version: 1,
    createdAt: '2026-12-16T09:00:00.000Z',
  },
];

const SAMPLE_VACCINATIONS: VaccinationItem[] = SAMPLE_SUMMARY.vaccinationAlerts;

function renderWithRouter(ui: React.ReactElement, initialEntries: string[] = ['/health']) {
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

describe('Animal Health & Check-Ins UI', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await resetAllOfflineStorageForTests();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setOnline(true);
    useAuthStore.getState().setLocale('en');
  });

  it('displays withdrawal & overdue vaccine alerts, logs daily check-in, treatment, and vaccination for owner', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animals: [SAMPLE_COW] } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/health/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: SAMPLE_SUMMARY }),
        } as Response;
      }
      if (u.includes('/farms/farm-1/health/check-ins') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { checkIns: SAMPLE_CHECKINS } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/health/check-ins') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { checkIn: SAMPLE_CHECKINS[0] } }),
        } as Response;
      }
      if (u.includes('/farms/farm-1/health/treatments') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { treatments: SAMPLE_TREATMENTS } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/health/treatments') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { treatment: SAMPLE_TREATMENTS[0] } }),
        } as Response;
      }
      if (u.includes('/farms/farm-1/health/vaccinations') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { vaccinations: SAMPLE_VACCINATIONS } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/health/vaccinations') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({ success: true, data: { vaccination: SAMPLE_VACCINATIONS[0] } }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: {} }),
      } as Response;
    });

    renderWithRouter(<HealthPage />);

    await waitFor(() => {
      expect(screen.getByText(/Milk Withdrawal Active — Daisy/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Vaccination Overdue — Daisy/i)).toBeInTheDocument();
    expect(screen.getByText('Needs Attention')).toBeInTheDocument();
    expect(screen.getByText('Warm udder, eating slowly')).toBeInTheDocument();

    // Submit a daily check-in
    fireEvent.click(screen.getByRole('button', { name: 'Happy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Check-In' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/health/check-ins',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"mood":"HAPPY"'),
        }),
      );
    });

    // Open Log Illness / Treatment modal and submit with withdrawal days
    fireEvent.click(screen.getByRole('button', { name: /Log Illness \/ Treatment/i }));
    const trDialog = screen.getByRole('dialog');
    fireEvent.change(within(trDialog).getByLabelText('Illness / Condition'), {
      target: { value: 'East Coast Fever' },
    });
    fireEvent.change(within(trDialog).getByLabelText('Milk Withdrawal Period (Days)'), {
      target: { value: '4' },
    });
    fireEvent.click(within(trDialog).getByRole('button', { name: 'Save Treatment' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/health/treatments',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"withdrawalDays":4'),
        }),
      );
    });

    // Open Log Vaccination modal and submit
    fireEvent.click(screen.getByRole('button', { name: /Log Vaccination/i }));
    const vacDialog = screen.getByRole('dialog');
    fireEvent.change(within(vacDialog).getByLabelText('Vaccine Name'), {
      target: { value: 'Lumpy Skin Disease' },
    });
    fireEvent.click(within(vacDialog).getByRole('button', { name: 'Save Vaccination' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/farms/farm-1/health/vaccinations',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"vaccineName":"Lumpy Skin Disease"'),
        }),
      );
    });
  });

  it('allows assistant to submit daily check-ins while hiding owner-only treatment and vaccine management buttons', async () => {
    useAuthStore.getState().setSession(ASSISTANT_SESSION);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith('/farms/farm-1/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animals: [SAMPLE_COW] } }),
        } as Response;
      }
      if (u.endsWith('/farms/farm-1/health/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: SAMPLE_SUMMARY }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { checkIns: SAMPLE_CHECKINS } }),
      } as Response;
    });

    renderWithRouter(<HealthPage />);

    await waitFor(() => {
      expect(screen.getByText(/Milk Withdrawal Active — Daisy/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save Check-In' })).toBeInTheDocument();
    });

    // Assistant can still see check-in form
    expect(screen.getByText('Record Daily Cow Check-In')).toBeInTheDocument();

    // Owner-only management buttons hidden
    expect(screen.queryByRole('button', { name: /Log Illness \/ Treatment/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Log Vaccination/i })).not.toBeInTheDocument();
  });

  it('shows active withdrawal warning and Withheld badge on MilkPage', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/animals')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { animals: [SAMPLE_COW] } }),
        } as Response;
      }
      if (u.includes('/milk/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              nairobiDate: '2026-12-17',
              today: {
                morningLitres: 10,
                eveningLitres: 0,
                totalLitres: 10,
                homeUseLitres: 0,
                soldLitres: 0,
                spoiledLitres: 0,
                withheldLitres: 10,
                availableForSaleLitres: 0,
              },
              weeklyTotalLitres: 10,
              monthly: {
                totalLitres: 10,
                homeUseLitres: 0,
                soldLitres: 0,
                spoiledLitres: 0,
                averageDailyLitres: 10,
                recordedDays: 1,
              },
              dailyTrend: [],
              productionAlerts: [],
              activeWithdrawals: SAMPLE_SUMMARY.activeWithdrawals,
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
              date: '2026-12-17',
              totalProducedLitres: 10,
              homeUseLitres: 0,
              spoiledLitres: 0,
              withheldLitres: 10,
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
        json: async () => ({
          success: true,
          data: {
            records: [
              {
                id: 'm-1',
                farmId: 'farm-1',
                animalId: 'cow-1',
                animalName: 'Daisy',
                animalTag: 'KE-001',
                recordDate: '2026-12-17',
                session: 'MORNING',
                quantityLitres: 10,
                homeUseLitres: 0,
                soldLitres: 0,
                spoiledLitres: 0,
                availableForSaleLitres: 0,
                isWithheld: true,
                notes: null,
                correctionReason: null,
                recordedBy: { id: 'u-owner-1', fullName: 'Grace Wanjiku', phone: '+254711111222' },
                version: 1,
                createdAt: '2026-12-17T06:00:00.000Z',
              },
            ],
          },
        }),
      } as Response;
    });

    renderWithRouter(<MilkPage />, ['/milk']);

    await waitFor(() => {
      expect(screen.getByText(/Milk Withdrawal Alert — Daisy/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/automatically be marked Withheld/i)).toBeInTheDocument();
    expect(screen.getByText('Withheld')).toBeInTheDocument();
  });

  it('opens SMS / WhatsApp reminder modal on HealthPage and dispatches vaccination reminder', async () => {
    useAuthStore.getState().setSession(OWNER_SESSION);

    let capturedReminderBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/animals')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: { animals: [SAMPLE_COW] } }) } as Response;
      }
      if (url.includes('/health/summary')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: SAMPLE_SUMMARY }) } as Response;
      }
      if (url.includes('/health/check-ins')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: { checkIns: [] } }) } as Response;
      }
      if (url.includes('/health/vaccinations')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { vaccinations: SAMPLE_SUMMARY.vaccinationAlerts } }),
        } as Response;
      }
      if (url.includes('/health/reminders/status')) {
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
              recipients: [
                {
                  userId: 'u-owner-1',
                  fullName: 'Grace Wanjiku',
                  phone: '+254711111222',
                  roleCode: 'FARM_OWNER',
                  roleName: 'Farm Owner',
                },
              ],
              recentReminders: [],
            },
          }),
        } as Response;
      }
      if (url.includes('/health/reminders/send') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        capturedReminderBody = body;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            success: true,
            data: {
              reminder: {
                delivered: false,
                mode: 'PREVIEW_ONLY',
                provider: 'log',
                channel: body.channel,
                recipientPhone: '+254711111222',
                recipientName: 'Grace Wanjiku',
                targetType: body.targetType,
                message: '[Kiambu Green Dairy] OVERDUE VACCINATION: Daisy (KE-001) is due for FMD Booster.',
                externalMessageId: null,
                whatsappUrl: 'https://wa.me/254711111222?text=OVERDUE',
                smsUrl: 'sms:+254711111222?body=OVERDUE',
                sentAt: '2026-12-21T06:10:00.000Z',
              },
            },
          }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) } as Response;
    });

    renderWithRouter(<HealthPage />, ['/health?tab=vaccinations']);

    await waitFor(() => {
      expect(screen.getByText('FMD Booster')).toBeInTheDocument();
    });

    const remindButtons = screen.getAllByRole('button', { name: /Send Reminder/i });
    fireEvent.click(remindButtons[0]);

    const dialog = await screen.findByRole('dialog', { name: /Send Health Reminder/i });
    expect(within(dialog).getByText(/Daisy \(KE-001\) — FMD Booster/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'SMS' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Send Reminder/i }));

    await waitFor(() => {
      expect(capturedReminderBody).toMatchObject({
        channel: 'SMS',
        targetType: 'VACCINATION',
        targetId: 'vac-1',
      });
    });

    expect(await within(dialog).findByRole('link', { name: /Open in WhatsApp/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Open SMS App/i })).toBeInTheDocument();
  });
});
