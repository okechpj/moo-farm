import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Lock,
  Plus,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { MpesaPasteHelper } from '../components/MpesaPasteHelper';
import { AlertBanner, Badge, Button, Card, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import {
  formatKes,
  formatLitres,
  formatNairobiDate,
  getNairobiTodayDate,
} from '../lib/formatters';
import { useAuthStore } from '../stores/authStore';
import {
  ExpenseCategory,
  FarmExpenseItem,
  FinanceSummaryData,
  OtherIncomeCategory,
  OtherIncomeItem,
  PaymentMethod,
} from '../types/api';

type TabKey = 'overview' | 'expenses' | 'other-income';
type PeriodDays = 7 | 30 | 90 | 365;

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'FEED',
  'VETERINARY',
  'LABOR',
  'EQUIPMENT',
  'UTILITIES',
  'TRANSPORT',
  'BREEDING',
  'OTHER',
];

const OTHER_INCOME_CATEGORIES: OtherIncomeCategory[] = [
  'LIVESTOCK_SALE',
  'MANURE_SALE',
  'BREEDING_SERVICE',
  'SUBSIDY_GRANT',
  'OTHER',
];

const PAYMENT_METHODS: PaymentMethod[] = ['MPESA', 'CASH', 'BANK', 'OTHER'];

export function ExpensesPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canView = perms.has('expenses.view');
  const canManage = perms.has('expenses.manage');

  const reqTab = searchParams.get('tab') as TabKey | null;
  const activeTab: TabKey =
    reqTab === 'expenses' || reqTab === 'other-income' ? reqTab : 'overview';

  const [periodDays, setPeriodDays] = useState<PeriodDays>(30);
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'ALL'>('ALL');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; msg: string } | null>(null);

  // Queries
  const summaryQuery = useQuery({
    queryKey: ['finance-summary', farmId, periodDays],
    queryFn: () =>
      apiRequest<FinanceSummaryData>(`/farms/${farmId}/finances/summary?days=${periodDays}`),
    enabled: Boolean(farmId) && canView,
  });

  const expensesQuery = useQuery({
    queryKey: ['finance-expenses', farmId],
    queryFn: () =>
      apiRequest<{ expenses: FarmExpenseItem[] }>(`/farms/${farmId}/finances/expenses?limit=80`),
    enabled: Boolean(farmId) && canView,
  });

  const otherIncomeQuery = useQuery({
    queryKey: ['finance-other-income', farmId],
    queryFn: () =>
      apiRequest<{ incomes: OtherIncomeItem[] }>(`/farms/${farmId}/finances/other-income?limit=80`),
    enabled: Boolean(farmId) && canView,
  });

  // Add Expense Modal state
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('FEED');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(getNairobiTodayDate());
  const [expMethod, setExpMethod] = useState<PaymentMethod>('MPESA');
  const [expVendor, setExpVendor] = useState('');
  const [expRef, setExpRef] = useState('');
  const [expNotes, setExpNotes] = useState('');
  const [expError, setExpError] = useState<string | null>(null);

  function openAddExpense() {
    setExpCategory('FEED');
    setExpDesc('');
    setExpAmount('');
    setExpDate(getNairobiTodayDate());
    setExpMethod('MPESA');
    setExpVendor('');
    setExpRef('');
    setExpNotes('');
    setExpError(null);
    setExpenseModalOpen(true);
  }

  const createExpenseMutation = useMutation({
    mutationFn: () => {
      const payload = {
        category: expCategory,
        description: expDesc.trim(),
        amountKes: Number(expAmount),
        expenseDate: expDate,
        paymentMethod: expMethod,
        vendorName: expVendor.trim() || null,
        referenceCode: expRef.trim() || null,
        notes: expNotes.trim() || null,
      };
      return executeOfflineAwareMutation<{ expense: FarmExpenseItem }>({
        farmId,
        entityType: 'FarmExpense',
        operation: 'CREATE',
        payload,
        label: `Expense: ${payload.description}`,
        onlineRequest: (entityId) =>
          apiRequest<{ expense: FarmExpenseItem }>(`/farms/${farmId}/finances/expenses`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const optimistic: FarmExpenseItem = {
            id: entityId,
            farmId,
            expenseDate: expDate,
            category: expCategory,
            description: payload.description,
            amountKes: payload.amountKes,
            paymentMethod: expMethod,
            vendorName: payload.vendorName,
            referenceCode: payload.referenceCode,
            notes: payload.notes,
            isVoided: false,
            voidedAt: null,
            voidReason: null,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ expenses: FarmExpenseItem[] }>(
            farmId,
            `/farms/${farmId}/finances/expenses?limit=80`,
            (cur) => ({ expenses: [optimistic, ...(cur?.expenses ?? [])] }),
          );
          queryClient.setQueryData<{ expenses: FarmExpenseItem[] }>(
            ['finance-expenses', farmId],
            (cur) => ({ expenses: [optimistic, ...(cur?.expenses ?? [])] }),
          );
        },
      });
    },
    onSuccess: () => {
      setExpenseModalOpen(false);
      setFeedback({ tone: 'success', msg: t.finances.expenseSaved });
      queryClient.invalidateQueries({ queryKey: ['finance-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['finance-expenses', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setExpError(err instanceof ApiClientError ? err.message : t.finances.expenseError);
    },
  });

  const voidExpenseMutation = useMutation({
    mutationFn: ({ expenseId, reason }: { expenseId: string; reason: string }) => {
      const target = (expensesQuery.data?.expenses ?? []).find((e) => e.id === expenseId);
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'FarmExpense',
        operation: 'ARCHIVE',
        entityId: expenseId,
        baseVersion: target?.version,
        payload: { reason },
        label: `Void expense: ${target?.description ?? 'Expense'}`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/finances/expenses/${expenseId}/void`, {
            method: 'POST',
            body: { reason },
          }),
        onOptimisticQueue: async () => {
          const voidedAt = new Date().toISOString();
          await patchCachedEndpoint<{ expenses: FarmExpenseItem[] }>(
            farmId,
            `/farms/${farmId}/finances/expenses?limit=80`,
            (cur) => ({
              expenses: (cur?.expenses ?? []).map((item) =>
                item.id === expenseId
                  ? { ...item, isVoided: true, voidedAt, voidReason: reason, version: item.version + 1 }
                  : item,
              ),
            }),
          );
          queryClient.setQueryData<{ expenses: FarmExpenseItem[] }>(
            ['finance-expenses', farmId],
            (cur) => ({
              expenses: (cur?.expenses ?? []).map((item) =>
                item.id === expenseId
                  ? { ...item, isVoided: true, voidedAt, voidReason: reason, version: item.version + 1 }
                  : item,
              ),
            }),
          );
        },
      });
    },
    onSuccess: () => {
      setFeedback({ tone: 'success', msg: t.finances.expenseVoided });
      queryClient.invalidateQueries({ queryKey: ['finance-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['finance-expenses', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.finances.expenseError,
      });
    },
  });

  // Add Other Income Modal state
  const [incomeModalOpen, setIncomeModalOpen] = useState(false);
  const [incCategory, setIncCategory] = useState<OtherIncomeCategory>('LIVESTOCK_SALE');
  const [incDesc, setIncDesc] = useState('');
  const [incAmount, setIncAmount] = useState('');
  const [incDate, setIncDate] = useState(getNairobiTodayDate());
  const [incMethod, setIncMethod] = useState<PaymentMethod>('MPESA');
  const [incPayer, setIncPayer] = useState('');
  const [incRef, setIncRef] = useState('');
  const [incNotes, setIncNotes] = useState('');
  const [incError, setIncError] = useState<string | null>(null);

  function openAddIncome() {
    setIncCategory('LIVESTOCK_SALE');
    setIncDesc('');
    setIncAmount('');
    setIncDate(getNairobiTodayDate());
    setIncMethod('MPESA');
    setIncPayer('');
    setIncRef('');
    setIncNotes('');
    setIncError(null);
    setIncomeModalOpen(true);
  }

  const createIncomeMutation = useMutation({
    mutationFn: () => {
      const payload = {
        category: incCategory,
        description: incDesc.trim(),
        amountKes: Number(incAmount),
        incomeDate: incDate,
        paymentMethod: incMethod,
        payerName: incPayer.trim() || null,
        referenceCode: incRef.trim() || null,
        notes: incNotes.trim() || null,
      };
      return executeOfflineAwareMutation<{ income: OtherIncomeItem }>({
        farmId,
        entityType: 'OtherIncome',
        operation: 'CREATE',
        payload,
        label: `Other income: ${payload.description}`,
        onlineRequest: (entityId) =>
          apiRequest<{ income: OtherIncomeItem }>(`/farms/${farmId}/finances/other-income`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const optimistic: OtherIncomeItem = {
            id: entityId,
            farmId,
            incomeDate: incDate,
            category: incCategory,
            description: payload.description,
            amountKes: payload.amountKes,
            paymentMethod: incMethod,
            payerName: payload.payerName,
            referenceCode: payload.referenceCode,
            notes: payload.notes,
            isVoided: false,
            voidedAt: null,
            voidReason: null,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ incomes: OtherIncomeItem[] }>(
            farmId,
            `/farms/${farmId}/finances/other-income?limit=80`,
            (cur) => ({ incomes: [optimistic, ...(cur?.incomes ?? [])] }),
          );
          queryClient.setQueryData<{ incomes: OtherIncomeItem[] }>(
            ['finance-other-income', farmId],
            (cur) => ({ incomes: [optimistic, ...(cur?.incomes ?? [])] }),
          );
        },
      });
    },
    onSuccess: () => {
      setIncomeModalOpen(false);
      setFeedback({ tone: 'success', msg: t.finances.incomeSaved });
      queryClient.invalidateQueries({ queryKey: ['finance-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['finance-other-income', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setIncError(err instanceof ApiClientError ? err.message : t.finances.incomeError);
    },
  });

  const voidIncomeMutation = useMutation({
    mutationFn: ({ incomeId, reason }: { incomeId: string; reason: string }) => {
      const target = (otherIncomeQuery.data?.incomes ?? []).find((i) => i.id === incomeId);
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'OtherIncome',
        operation: 'ARCHIVE',
        entityId: incomeId,
        baseVersion: target?.version,
        payload: { reason },
        label: `Void income: ${target?.description ?? 'Income'}`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/finances/other-income/${incomeId}/void`, {
            method: 'POST',
            body: { reason },
          }),
        onOptimisticQueue: async () => {
          const voidedAt = new Date().toISOString();
          await patchCachedEndpoint<{ incomes: OtherIncomeItem[] }>(
            farmId,
            `/farms/${farmId}/finances/other-income?limit=80`,
            (cur) => ({
              incomes: (cur?.incomes ?? []).map((item) =>
                item.id === incomeId
                  ? { ...item, isVoided: true, voidedAt, voidReason: reason, version: item.version + 1 }
                  : item,
              ),
            }),
          );
          queryClient.setQueryData<{ incomes: OtherIncomeItem[] }>(
            ['finance-other-income', farmId],
            (cur) => ({
              incomes: (cur?.incomes ?? []).map((item) =>
                item.id === incomeId
                  ? { ...item, isVoided: true, voidedAt, voidReason: reason, version: item.version + 1 }
                  : item,
              ),
            }),
          );
        },
      });
    },
    onSuccess: () => {
      setFeedback({ tone: 'success', msg: t.finances.incomeVoided });
      queryClient.invalidateQueries({ queryKey: ['finance-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['finance-other-income', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.finances.incomeError,
      });
    },
  });

  if (!canView) {
    return (
      <Card className="py-10 text-center space-y-3">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-extrabold text-slate-900">{t.finances.noAccessTitle}</h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">{t.finances.noAccessBody}</p>
      </Card>
    );
  }

  const summary = summaryQuery.data;
  const kpis = summary?.kpis;
  const expenses = expensesQuery.data?.expenses ?? [];
  const filteredExpenses =
    categoryFilter === 'ALL' ? expenses : expenses.filter((e) => e.category === categoryFilter);
  const otherIncomes = otherIncomeQuery.data?.incomes ?? [];

  const periodOptions: { days: PeriodDays; label: string }[] = [
    { days: 7, label: t.finances.period7d },
    { days: 30, label: t.finances.period30d },
    { days: 90, label: t.finances.period90d },
    { days: 365, label: t.finances.period365d },
  ];

  return (
    <div className="space-y-5">
      {/* Header + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.finances.title}</h1>
          <p className="text-sm text-slate-600">{t.finances.subtitle}</p>
        </div>

        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="md" onClick={openAddExpense}>
              <Plus className="h-4 w-4" />
              {t.finances.addExpenseBtn}
            </Button>
            <Button type="button" size="md" variant="secondary" onClick={openAddIncome}>
              <ArrowDownLeft className="h-4 w-4" />
              {t.finances.addIncomeBtn}
            </Button>
          </div>
        )}
      </div>

      {feedback && <AlertBanner tone={feedback.tone} message={feedback.msg} />}

      {/* Period Filter Pills */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {periodOptions.map((opt) => (
          <button
            key={opt.days}
            type="button"
            onClick={() => setPeriodDays(opt.days)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold ${periodDays === opt.days
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
              }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Primary KPI Grid */}
      {summaryQuery.isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-2xl bg-white border border-slate-200"
            />
          ))}
        </div>
      ) : kpis ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">{t.finances.kpiCashIn}</p>
              <ArrowDownLeft className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1 text-2xl font-extrabold text-emerald-700">
              {formatKes(kpis.totalCashInKes)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {tFmt(t.finances.kpiCashInSub, {
                milk: formatKes(kpis.milkRevenueCollectedKes),
                other: formatKes(kpis.otherIncomeKes),
              })}
            </p>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">{t.finances.kpiTotalExpenses}</p>
              <ArrowUpRight className="h-4 w-4 text-red-600" />
            </div>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {formatKes(kpis.totalExpensesKes)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {tFmt(t.finances.kpiMilkBilledSub, { billed: formatKes(kpis.milkBilledKes) })}
            </p>
          </Card>

          <Card
            className={
              kpis.netCashFlowKes >= 0
                ? 'border-emerald-200 bg-emerald-50/30'
                : 'border-red-200 bg-red-50/30'
            }
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">{t.finances.kpiNetCashFlow}</p>
              {kpis.netCashFlowKes >= 0 ? (
                <TrendingUp className="h-4 w-4 text-emerald-700" />
              ) : (
                <TrendingDown className="h-4 w-4 text-red-700" />
              )}
            </div>
            <p
              className={`mt-1 text-2xl font-extrabold ${kpis.netCashFlowKes >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
            >
              {formatKes(kpis.netCashFlowKes)}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {kpis.netCashFlowKes >= 0 ? t.finances.kpiNetPositive : t.finances.kpiNetNegative}
            </p>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">{t.finances.kpiCostPerLitre}</p>
              <Wallet className="h-4 w-4 text-[#1b6b3a]" />
            </div>
            <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
              {kpis.costPerLitreKes !== null ? `${formatKes(kpis.costPerLitreKes)}/L` : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {kpis.totalLitresProduced > 0
                ? tFmt(t.finances.kpiCostPerLitreSub, {
                  litres: formatLitres(kpis.totalLitresProduced),
                })
                : t.finances.kpiNoMilkYet}
            </p>
          </Card>
        </div>
      ) : null}

      {/* Section Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'overview' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${activeTab === 'overview'
            ? 'bg-[#1b6b3a] text-white'
            : 'bg-white border border-slate-200 text-slate-700'
            }`}
        >
          {t.finances.tabOverview}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'expenses' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${activeTab === 'expenses'
            ? 'bg-[#1b6b3a] text-white'
            : 'bg-white border border-slate-200 text-slate-700'
            }`}
        >
          {tFmt(t.finances.tabExpenses, { count: expenses.length })}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'other-income' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${activeTab === 'other-income'
            ? 'bg-[#1b6b3a] text-white'
            : 'bg-white border border-slate-200 text-slate-700'
            }`}
        >
          {tFmt(t.finances.tabOtherIncome, { count: otherIncomes.length })}
        </button>
      </div>

      {/* TAB 1: CASH FLOW & COST-PER-LITRE ANALYTICS */}
      {activeTab === 'overview' && summary && kpis && (
        <div className="space-y-5">
          {/* Per-Litre Unit Economics */}
          <Card>
            <h2 className="text-base font-bold text-slate-900 mb-3">
              {t.finances.perLitreEconomicsTitle}
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl bg-[#f6f9f4] p-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {t.finances.costPerLitreLabel}
                </p>
                <p className="mt-0.5 text-lg font-extrabold text-slate-900">
                  {kpis.costPerLitreKes !== null ? `${formatKes(kpis.costPerLitreKes)}/L` : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {t.finances.revenuePerLitreLabel}
                </p>
                <p className="mt-0.5 text-lg font-extrabold text-emerald-700">
                  {kpis.revenuePerLitreKes !== null
                    ? `${formatKes(kpis.revenuePerLitreKes)}/L`
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {t.finances.avgSellingPriceLabel}
                </p>
                <p className="mt-0.5 text-lg font-extrabold text-slate-900">
                  {kpis.billedPerLitreKes !== null ? `${formatKes(kpis.billedPerLitreKes)}/L` : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {t.finances.netMarginPerLitreLabel}
                </p>
                <p
                  className={`mt-0.5 text-lg font-extrabold ${kpis.netMarginPerLitreKes !== null && kpis.netMarginPerLitreKes < 0
                    ? 'text-red-700'
                    : 'text-[#1b6b3a]'
                    }`}
                >
                  {kpis.netMarginPerLitreKes !== null
                    ? `${formatKes(kpis.netMarginPerLitreKes)}/L`
                    : '—'}
                </p>
              </div>
            </div>
          </Card>

          {/* Cash Flow Chart */}
          <Card>
            <h2 className="text-base font-bold text-slate-900 mb-3">
              {t.finances.cashFlowChartTitle}
            </h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={summary.cashFlowSeries}
                  margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="period"
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)}
                  />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: number) => formatKes(val)} />
                  <Legend />
                  <Bar
                    dataKey="cashInKes"
                    name={t.finances.cashInSeries}
                    fill="#1b6b3a"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="expensesKes"
                    name={t.finances.expensesSeries}
                    fill="#dc2626"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Expense Breakdown by Category */}
          <Card>
            <h2 className="text-base font-bold text-slate-900 mb-3">
              {t.finances.expenseBreakdownTitle}
            </h2>
            {summary.expenseBreakdown.length === 0 ? (
              <p className="text-sm text-slate-500">{t.finances.noExpensesInPeriod}</p>
            ) : (
              <div className="space-y-3">
                {summary.expenseBreakdown.map((item) => (
                  <div key={item.category} className="space-y-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold text-slate-800">
                        {t.statuses.expenseCategory[item.category]}
                      </span>
                      <span className="font-bold text-slate-900">
                        {formatKes(item.amountKes)}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          ({item.sharePct}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#1b6b3a]"
                        style={{ width: `${Math.min(100, Math.max(2, item.sharePct))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Profit Summary per Animal */}
          <Card>
            <div className="mb-3">
              <h2 className="text-base font-bold text-slate-900">
                {t.finances.perAnimalProfitTitle}
              </h2>
              <p className="text-xs text-slate-500">{t.finances.perAnimalProfitSubtitle}</p>
            </div>
            {!summary.perAnimalProfit || summary.perAnimalProfit.length === 0 ? (
              <p className="text-sm text-slate-500">{t.finances.perAnimalNoAnimals}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {summary.perAnimalProfit.map((row) => (
                  <div
                    key={row.animalId}
                    className="py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/cows/${row.animalId}`}
                          className="font-bold text-slate-900 hover:text-[#1b6b3a] hover:underline"
                        >
                          {row.animalName}
                        </Link>
                        <span className="text-xs font-mono text-slate-500">{row.tagNumber}</span>
                        <Badge tone="slate">{formatLitres(row.milkLitres)}</Badge>
                      </div>
                      <p className="text-xs text-slate-500">
                        {tFmt(t.finances.perAnimalCostBreakdown, {
                          feed: formatKes(row.feedCostKes),
                          vet: formatKes(row.healthCostKes),
                          breeding: formatKes(row.breedingCostKes),
                        })}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-right">
                      <div>
                        <p className="text-[11px] text-slate-500">{t.finances.perAnimalMilkRev}</p>
                        <p className="text-xs font-bold text-slate-900">
                          {formatKes(row.milkRevenueKes)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">
                          {t.finances.perAnimalDirectCosts}
                        </p>
                        <p className="text-xs font-bold text-slate-900">
                          {formatKes(row.totalDirectCostKes)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">
                          {t.finances.perAnimalNetProfit}
                        </p>
                        <p
                          className={`text-sm font-extrabold ${row.netDirectProfitKes >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                        >
                          {formatKes(row.netDirectProfitKes)}
                        </p>
                        {row.profitPerLitreKes !== null && (
                          <p className="text-[11px] text-slate-500">
                            {formatKes(row.profitPerLitreKes)}/L
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: EXPENSE LEDGER */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${categoryFilter === 'ALL'
                ? 'bg-[#1b6b3a] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
                }`}
            >
              {t.finances.allCategoriesFilter}
            </button>
            {EXPENSE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${categoryFilter === cat
                  ? 'bg-[#1b6b3a] text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
                  }`}
              >
                {t.statuses.expenseCategory[cat]}
              </button>
            ))}
          </div>

          <Card>
            <h2 className="text-base font-bold text-slate-900 mb-3">
              {t.finances.expensesListTitle}
            </h2>
            {expensesQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.finances.loadingFinances}</p>
            ) : filteredExpenses.length === 0 ? (
              <p className="text-sm text-slate-500">{t.finances.noExpensesYet}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredExpenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-extrabold text-red-700">
                          - {formatKes(exp.amountKes)}
                        </span>
                        <Badge tone="amber">{t.statuses.expenseCategory[exp.category]}</Badge>
                        <Badge tone="slate">{t.statuses.paymentMethod[exp.paymentMethod]}</Badge>
                      </div>
                      <p className="text-sm font-semibold text-slate-900">{exp.description}</p>
                      <p className="text-xs text-slate-500">
                        {formatNairobiDate(exp.expenseDate, locale)} •{' '}
                        {tFmt(t.finances.recordedBy, { name: exp.recordedBy.fullName })}
                        {exp.vendorName ? ` • ${exp.vendorName}` : ''}
                        {exp.referenceCode
                          ? ` • ${tFmt(t.finances.refPrefix, { ref: exp.referenceCode })}`
                          : ''}
                      </p>
                      {exp.notes && <p className="text-xs text-slate-600">{exp.notes}</p>}
                    </div>

                    {canManage && !exp.isVoided && (
                      <Button
                        type="button"
                        size="md"
                        variant="ghost"
                        loading={voidExpenseMutation.isPending}
                        onClick={() => {
                          const reason = window.prompt(
                            tFmt(t.finances.voidExpensePrompt, {
                              desc: exp.description,
                              amount: formatKes(exp.amountKes),
                            }),
                          );
                          if (reason && reason.trim().length >= 3) {
                            voidExpenseMutation.mutate({
                              expenseId: exp.id,
                              reason: reason.trim(),
                            });
                          }
                        }}
                      >
                        {t.finances.voidBtn}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: OTHER INCOME LEDGER */}
      {activeTab === 'other-income' && (
        <Card>
          <h2 className="text-base font-bold text-slate-900 mb-3">
            {t.finances.otherIncomeListTitle}
          </h2>
          {otherIncomeQuery.isLoading ? (
            <p className="text-sm text-slate-500">{t.finances.loadingFinances}</p>
          ) : otherIncomes.length === 0 ? (
            <p className="text-sm text-slate-500">{t.finances.noOtherIncomeYet}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {otherIncomes.map((inc) => (
                <div
                  key={inc.id}
                  className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-extrabold text-emerald-700">
                        + {formatKes(inc.amountKes)}
                      </span>
                      <Badge tone="green">{t.statuses.otherIncomeCategory[inc.category]}</Badge>
                      <Badge tone="slate">{t.statuses.paymentMethod[inc.paymentMethod]}</Badge>
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{inc.description}</p>
                    <p className="text-xs text-slate-500">
                      {formatNairobiDate(inc.incomeDate, locale)} •{' '}
                      {tFmt(t.finances.recordedBy, { name: inc.recordedBy.fullName })}
                      {inc.payerName ? ` • ${inc.payerName}` : ''}
                      {inc.referenceCode
                        ? ` • ${tFmt(t.finances.refPrefix, { ref: inc.referenceCode })}`
                        : ''}
                    </p>
                    {inc.notes && <p className="text-xs text-slate-600">{inc.notes}</p>}
                  </div>

                  {canManage && !inc.isVoided && (
                    <Button
                      type="button"
                      size="md"
                      variant="ghost"
                      loading={voidIncomeMutation.isPending}
                      onClick={() => {
                        const reason = window.prompt(
                          tFmt(t.finances.voidIncomePrompt, {
                            desc: inc.description,
                            amount: formatKes(inc.amountKes),
                          }),
                        );
                        if (reason && reason.trim().length >= 3) {
                          voidIncomeMutation.mutate({
                            incomeId: inc.id,
                            reason: reason.trim(),
                          });
                        }
                      }}
                    >
                      {t.finances.voidBtn}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Record Expense Modal */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-expense-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="record-expense-modal-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {t.finances.expenseModalTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setExpenseModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {expError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={expError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setExpError(null);
                createExpenseMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="exp-category"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {t.finances.categoryLabel}
                </label>
                <select
                  id="exp-category"
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                >
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {t.statuses.expenseCategory[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <Input
                label={t.finances.descriptionLabel}
                placeholder={t.finances.expenseDescPlaceholder}
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                required
              />

              <MpesaPasteHelper
                onParsed={(parsed) => {
                  setExpAmount(String(parsed.amountKes));
                  if (parsed.referenceCode) setExpRef(parsed.referenceCode);
                  if (parsed.date) setExpDate(parsed.date);
                  if (parsed.counterparty && !expVendor) setExpVendor(parsed.counterparty);
                  setExpMethod('MPESA');
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.finances.amountKesLabel}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="1"
                  placeholder={t.finances.amountPlaceholder}
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  required
                />
                <Input
                  label={t.finances.dateLabel}
                  type="date"
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">
                  {t.finances.paymentMethodLabel}
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setExpMethod(m)}
                      className={`min-h-[44px] rounded-xl border-2 text-xs sm:text-sm font-bold ${expMethod === m
                        ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                        : 'border-slate-200 bg-white text-slate-700'
                        }`}
                    >
                      {t.statuses.paymentMethod[m]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.finances.vendorLabel}
                  placeholder={t.finances.vendorPlaceholder}
                  value={expVendor}
                  onChange={(e) => setExpVendor(e.target.value)}
                />
                <Input
                  label={t.finances.referenceLabel}
                  placeholder={t.finances.referencePlaceholder}
                  value={expRef}
                  onChange={(e) => setExpRef(e.target.value.toUpperCase())}
                />
              </div>

              <Input
                label={t.finances.notesLabel}
                placeholder={t.finances.notesPlaceholder}
                value={expNotes}
                onChange={(e) => setExpNotes(e.target.value)}
              />

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setExpenseModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={createExpenseMutation.isPending} className="flex-1">
                  {t.finances.saveExpenseBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Other Income Modal */}
      {incomeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-income-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="record-income-modal-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {t.finances.incomeModalTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setIncomeModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {incError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={incError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setIncError(null);
                createIncomeMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="inc-category"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {t.finances.categoryLabel}
                </label>
                <select
                  id="inc-category"
                  value={incCategory}
                  onChange={(e) => setIncCategory(e.target.value as OtherIncomeCategory)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                >
                  {OTHER_INCOME_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {t.statuses.otherIncomeCategory[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <Input
                label={t.finances.descriptionLabel}
                placeholder={t.finances.incomeDescPlaceholder}
                value={incDesc}
                onChange={(e) => setIncDesc(e.target.value)}
                required
              />

              <MpesaPasteHelper
                onParsed={(parsed) => {
                  setExpAmount(String(parsed.amountKes));
                  if (parsed.referenceCode) setExpRef(parsed.referenceCode);
                  if (parsed.date) setExpDate(parsed.date);
                  if (parsed.counterparty && !expVendor) setExpVendor(parsed.counterparty);
                  setExpMethod('MPESA');
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.finances.amountKesLabel}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="1"
                  placeholder={t.finances.amountPlaceholder}
                  value={incAmount}
                  onChange={(e) => setIncAmount(e.target.value)}
                  required
                />
                <Input
                  label={t.finances.dateLabel}
                  type="date"
                  value={incDate}
                  onChange={(e) => setIncDate(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">
                  {t.finances.paymentMethodLabel}
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setIncMethod(m)}
                      className={`min-h-[44px] rounded-xl border-2 text-xs sm:text-sm font-bold ${incMethod === m
                        ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                        : 'border-slate-200 bg-white text-slate-700'
                        }`}
                    >
                      {t.statuses.paymentMethod[m]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.finances.payerLabel}
                  placeholder={t.finances.payerPlaceholder}
                  value={incPayer}
                  onChange={(e) => setIncPayer(e.target.value)}
                />
                <Input
                  label={t.finances.referenceLabel}
                  placeholder={t.finances.referencePlaceholder}
                  value={incRef}
                  onChange={(e) => setIncRef(e.target.value.toUpperCase())}
                />
              </div>

              <Input
                label={t.finances.notesLabel}
                placeholder={t.finances.notesPlaceholder}
                value={incNotes}
                onChange={(e) => setIncNotes(e.target.value)}
              />

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setIncomeModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={createIncomeMutation.isPending} className="flex-1">
                  {t.finances.saveIncomeBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
