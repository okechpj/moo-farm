import { useEffect, useState } from 'react';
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
import { AlertTriangle, CheckCircle2, Edit3, Moon, Sun, X } from 'lucide-react';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import {
  formatLitres,
  formatNairobiDate,
  getDefaultMilkingSession,
  getNairobiTodayDate,
} from '../lib/formatters';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  MilkingSession,
  MilkRecordItem,
  MilkSummaryData,
  SupplyBalanceData,
} from '../types/api';

export function MilkPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canCreate = perms.has('milk.create');
  const canCorrect = perms.has('milk.update');

  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId),
  });

  const summaryQuery = useQuery({
    queryKey: ['milk-summary', farmId],
    queryFn: () => apiRequest<MilkSummaryData>(`/farms/${farmId}/milk/summary?days=14`),
    enabled: Boolean(farmId),
  });

  const supplyQuery = useQuery({
    queryKey: ['milk-supply-balance', farmId],
    queryFn: () => apiRequest<SupplyBalanceData>(`/farms/${farmId}/milk/supply-balance`),
    enabled: Boolean(farmId),
  });

  const recordsQuery = useQuery({
    queryKey: ['milk-records', farmId],
    queryFn: () => apiRequest<{ records: MilkRecordItem[] }>(`/farms/${farmId}/milk?limit=40`),
    enabled: Boolean(farmId),
  });

  const animals = animalsQuery.data?.animals ?? [];
  const activeMilkingAnimals = animals.filter((a) => a.status !== 'SOLD' && a.status !== 'DECEASED');

  // Record Milk Form State
  const [animalId, setAnimalId] = useState(searchParams.get('animalId') ?? '');
  const [recordDate, setRecordDate] = useState(getNairobiTodayDate());
  const [session, setSession] = useState<MilkingSession>(getDefaultMilkingSession());
  const [quantityLitres, setQuantityLitres] = useState('');
  const [homeUseLitres, setHomeUseLitres] = useState('');
  const [soldLitres, setSoldLitres] = useState('');
  const [spoiledLitres, setSpoiledLitres] = useState('');
  const [notes, setNotes] = useState('');
  const [showSplit, setShowSplit] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);

  // Auto-select sole active cow for 1-cow farm fast path
  useEffect(() => {
    if (!animalId && activeMilkingAnimals.length > 0) {
      setAnimalId(activeMilkingAnimals[0].id);
    }
  }, [animalId, activeMilkingAnimals]);

  // Correction modal state
  const [correcting, setCorrecting] = useState<MilkRecordItem | null>(null);
  const [corrQty, setCorrQty] = useState('');
  const [corrHome, setCorrHome] = useState('');
  const [corrSold, setCorrSold] = useState('');
  const [corrSpoiled, setCorrSpoiled] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrError, setCorrError] = useState<string | null>(null);

  const user = useAuthStore((s) => s.user);

  const recordMutation = useMutation({
    mutationFn: () => {
      const qty = Number(quantityLitres);
      const home = homeUseLitres ? Number(homeUseLitres) : 0;
      const sold = soldLitres ? Number(soldLitres) : 0;
      const spoiled = spoiledLitres ? Number(spoiledLitres) : 0;
      const selectedCow = animals.find((a) => a.id === animalId);

      const payload = {
        animalId,
        recordDate,
        session,
        quantityLitres: qty,
        homeUseLitres: home,
        soldLitres: sold,
        spoiledLitres: spoiled,
        notes: notes.trim() || undefined,
      };

      return executeOfflineAwareMutation({
        farmId,
        entityType: 'MilkProduction',
        operation: 'CREATE',
        payload,
        label: tFmt(t.milk.syncLabelRecord, {
          qty,
          session: t.statuses.session[session].toLowerCase(),
          cow: selectedCow ? ` (${selectedCow.name})` : '',
        }),
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/milk`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const optimisticRecord: MilkRecordItem = {
            id: entityId,
            farmId,
            animalId,
            animalName: selectedCow?.name ?? t.common.cow,
            animalTag: selectedCow?.tagNumber ?? '',
            recordDate,
            session,
            quantityLitres: qty,
            homeUseLitres: home,
            soldLitres: sold,
            spoiledLitres: spoiled,
            availableForSaleLitres: Math.max(0, Number((qty - home - spoiled).toFixed(2))),
            isWithheld: false,
            notes: notes.trim() || null,
            correctionReason: null,
            recordedBy: {
              id: user?.id ?? 'local',
              fullName: user?.fullName ?? t.common.you,
              phone: user?.phone ?? '',
            },
            version: 1,
            createdAt: new Date().toISOString(),
            _pendingSync: true,
          };

          const prependRecord = (prev: { records: MilkRecordItem[] } | null | undefined) => ({
            records: [optimisticRecord, ...(prev?.records ?? [])],
          });

          queryClient.setQueryData<{ records: MilkRecordItem[] }>(
            ['milk-records', farmId],
            (prev) => prependRecord(prev),
          );
          await patchCachedEndpoint<{ records: MilkRecordItem[] }>(
            farmId,
            `/farms/${farmId}/milk?limit=40`,
            (prev) => prependRecord(prev),
          );

          // Update today's summary counters optimistically when recording for today
          const todayStr = getNairobiTodayDate();
          if (recordDate === todayStr) {
            const updateSummary = (prev: MilkSummaryData | null | undefined) => {
              if (!prev) return null;
              const addMorning = session === 'MORNING' ? qty : 0;
              const addEvening = session === 'EVENING' ? qty : 0;
              const addAvail = Math.max(0, qty - home - spoiled);
              return {
                ...prev,
                today: {
                  ...prev.today,
                  morningLitres: Number((prev.today.morningLitres + addMorning).toFixed(2)),
                  eveningLitres: Number((prev.today.eveningLitres + addEvening).toFixed(2)),
                  totalLitres: Number((prev.today.totalLitres + qty).toFixed(2)),
                  homeUseLitres: Number((prev.today.homeUseLitres + home).toFixed(2)),
                  soldLitres: Number((prev.today.soldLitres + sold).toFixed(2)),
                  spoiledLitres: Number((prev.today.spoiledLitres + spoiled).toFixed(2)),
                  availableForSaleLitres: Number(
                    (prev.today.availableForSaleLitres + addAvail).toFixed(2),
                  ),
                },
                weeklyTotalLitres: Number((prev.weeklyTotalLitres + qty).toFixed(2)),
                monthly: {
                  ...prev.monthly,
                  totalLitres: Number((prev.monthly.totalLitres + qty).toFixed(2)),
                },
              };
            };

            queryClient.setQueryData<MilkSummaryData>(
              ['milk-summary', farmId],
              (prev) => updateSummary(prev) ?? prev,
            );
            await patchCachedEndpoint<MilkSummaryData>(
              farmId,
              `/farms/${farmId}/milk/summary?days=14`,
              (prev) => updateSummary(prev),
            );
          }
        },
      });
    },
    onSuccess: (outcome) => {
      setQuantityLitres('');
      setHomeUseLitres('');
      setSoldLitres('');
      setSpoiledLitres('');
      setNotes('');
      if (outcome.queued) {
        setFeedback({
          tone: 'info',
          msg: t.milk.savedOffline,
        });
      } else {
        setFeedback({ tone: 'success', msg: t.milk.savedOnline });
        queryClient.invalidateQueries({ queryKey: ['milk-summary', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-records', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['animals', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.milk.saveError,
      });
    },
  });

  const correctMutation = useMutation({
    mutationFn: () => {
      const target = correcting!;
      const payload = {
        quantityLitres: Number(corrQty),
        homeUseLitres: corrHome ? Number(corrHome) : 0,
        soldLitres: corrSold ? Number(corrSold) : 0,
        spoiledLitres: corrSpoiled ? Number(corrSpoiled) : 0,
        correctionReason: corrReason.trim(),
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'MilkProduction',
        operation: 'UPDATE',
        entityId: target.id,
        baseVersion: target.version,
        payload,
        label: tFmt(t.milk.syncLabelCorrect, {
          cow: target.animalName,
          date: target.recordDate,
        }),
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/milk/${target.id}/correct`, {
            method: 'POST',
            body: payload,
          }),
        onOptimisticQueue: async () => {
          const patchRecords = (prev: { records: MilkRecordItem[] } | null | undefined) => ({
            records: (prev?.records ?? []).map((r) =>
              r.id === target.id
                ? {
                    ...r,
                    quantityLitres: payload.quantityLitres,
                    homeUseLitres: payload.homeUseLitres,
                    soldLitres: payload.soldLitres,
                    spoiledLitres: payload.spoiledLitres,
                    correctionReason: payload.correctionReason,
                    _pendingSync: true,
                  }
                : r,
            ),
          });
          queryClient.setQueryData<{ records: MilkRecordItem[] }>(
            ['milk-records', farmId],
            (prev) => patchRecords(prev),
          );
          await patchCachedEndpoint<{ records: MilkRecordItem[] }>(
            farmId,
            `/farms/${farmId}/milk?limit=40`,
            (prev) => patchRecords(prev),
          );
        },
      });
    },
    onSuccess: (outcome) => {
      setCorrecting(null);
      setCorrError(null);
      if (outcome.queued) {
        setFeedback({
          tone: 'info',
          msg: t.milk.correctionOffline,
        });
      } else {
        queryClient.invalidateQueries({ queryKey: ['milk-summary', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-records', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setCorrError(err instanceof ApiClientError ? err.message : t.milk.correctionError);
    },
  });

  function openCorrection(rec: MilkRecordItem) {
    setCorrecting(rec);
    setCorrQty(String(rec.quantityLitres));
    setCorrHome(String(rec.homeUseLitres));
    setCorrSold(String(rec.soldLitres));
    setCorrSpoiled(String(rec.spoiledLitres));
    setCorrReason('');
    setCorrError(null);
  }

  const summary = summaryQuery.data;
  const supply = supplyQuery.data;
  const activeWithdrawals = summary?.activeWithdrawals ?? [];
  const selectedCowWithdrawal = activeWithdrawals.find((w) => w.animalId === animalId);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900">{t.milk.title}</h1>
        <p className="text-sm text-slate-600">{t.milk.subtitle}</p>
      </div>

      {/* Active Milk Withdrawal Alerts */}
      {activeWithdrawals.length > 0 && (
        <div className="space-y-2">
          {activeWithdrawals.map((w) => (
            <AlertBanner
              key={w.treatmentId}
              tone="error"
              title={tFmt(t.dashboard.withdrawalAlertTitle, { name: w.animalName })}
              message={tFmt(t.dashboard.withdrawalAlertMessage, {
                name: w.animalName,
                tag: w.animalTag,
                safeDate: formatNairobiDate(w.safeToSellDate, locale),
                days: w.daysRemaining,
                condition: w.conditionName,
                med: w.medicationName ? ` (${w.medicationName})` : '',
              })}
            />
          ))}
        </div>
      )}

      {/* Production Drop Alerts */}
      {summary && summary.productionAlerts.length > 0 && (
        <div className="space-y-2">
          {summary.productionAlerts.map((alert) => (
            <AlertBanner
              key={alert.animalId}
              tone="warning"
              title={tFmt(t.milk.dropAlertTitle, { name: alert.animalName })}
              message={tFmt(t.dashboard.milkDropAlertMessage, {
                name: alert.animalName,
                tag: alert.tagNumber,
                recent: alert.recentAvgLitres,
                drop: alert.dropPercent,
                days: alert.baselineDaysUsed,
                baseline: alert.baselineAvgLitres,
              })}
            />
          ))}
        </div>
      )}

      {/* Fast Record Milk Card */}
      {canCreate && (
        <Card className="border-2 border-[#1b6b3a]/20">
          <h2 className="text-lg font-extrabold text-slate-900">{t.milk.recordSessionTitle}</h2>

          {activeMilkingAnimals.length === 0 ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-slate-600">{t.milk.addCowFirst}</p>
              <Link
                to="/cows"
                className="inline-flex items-center justify-center rounded-xl bg-[#1b6b3a] px-4 py-2.5 text-sm font-bold text-white"
              >
                {t.milk.goToMyCows}
              </Link>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFeedback(null);
                recordMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              {feedback && <AlertBanner tone={feedback.tone} message={feedback.msg} />}

              {selectedCowWithdrawal && (
                <AlertBanner
                  tone="error"
                  message={tFmt(t.milk.withdrawalFormWarning, {
                    name: selectedCowWithdrawal.animalName,
                    endDate: formatNairobiDate(selectedCowWithdrawal.withdrawalEndDate, locale),
                    safeDate: formatNairobiDate(selectedCowWithdrawal.safeToSellDate, locale),
                  })}
                />
              )}

              {/* Single-cow auto-selected pill OR Multi-cow selector */}
              {activeMilkingAnimals.length === 1 ? (
                <div className="flex items-center gap-3 rounded-xl bg-[#f6f9f4] px-3.5 py-2.5">
                  <InitialsAvatar name={activeMilkingAnimals[0].name} size="sm" />
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {activeMilkingAnimals[0].name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {tFmt(t.milk.autoSelectedTag, { tag: activeMilkingAnimals[0].tagNumber })}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="milk-cow" className="block text-sm font-semibold text-slate-800">
                    {t.milk.selectCow}
                  </label>
                  <select
                    id="milk-cow"
                    value={animalId}
                    onChange={(e) => setAnimalId(e.target.value)}
                    required
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-semibold text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {activeMilkingAnimals.map((cow) => (
                      <option key={cow.id} value={cow.id}>
                        {cow.name} ({cow.tagNumber})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Large Morning / Evening Session Buttons */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSession('MORNING')}
                  className={`flex items-center justify-center gap-2 min-h-[54px] rounded-xl border-2 text-base font-bold transition-colors ${
                    session === 'MORNING'
                      ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <Sun className="h-5 w-5" />
                  {t.milk.morning}
                </button>
                <button
                  type="button"
                  onClick={() => setSession('EVENING')}
                  className={`flex items-center justify-center gap-2 min-h-[54px] rounded-xl border-2 text-base font-bold transition-colors ${
                    session === 'EVENING'
                      ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <Moon className="h-5 w-5" />
                  {t.milk.evening}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.milk.milkProducedLabel}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.1"
                  placeholder={t.milk.milkProducedPlaceholder}
                  value={quantityLitres}
                  onChange={(e) => setQuantityLitres(e.target.value)}
                  required
                />
                <Input
                  label={t.milk.dateLabel}
                  type="date"
                  value={recordDate}
                  onChange={(e) => setRecordDate(e.target.value)}
                  required
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowSplit((v) => !v)}
                  className="text-sm font-bold text-[#1b6b3a]"
                >
                  {showSplit ? t.milk.hideBreakdown : t.milk.showBreakdown}
                </button>

                {showSplit && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3.5">
                    <Input
                      label={t.milk.homeUseLabel}
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="0"
                      placeholder="0"
                      value={homeUseLitres}
                      onChange={(e) => setHomeUseLitres(e.target.value)}
                    />
                    <Input
                      label={t.milk.soldLabel}
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="0"
                      placeholder="0"
                      value={soldLitres}
                      onChange={(e) => setSoldLitres(e.target.value)}
                    />
                    <Input
                      label={t.milk.spoiledLabel}
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="0"
                      placeholder="0"
                      value={spoiledLitres}
                      onChange={(e) => setSpoiledLitres(e.target.value)}
                    />
                  </div>
                )}
              </div>

              <Input
                label={t.milk.notesLabel}
                placeholder={t.milk.notesPlaceholder}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />

              <Button type="submit" loading={recordMutation.isPending} className="w-full">
                {session === 'MORNING' ? t.milk.saveMorning : t.milk.saveEvening}
              </Button>
            </form>
          )}
        </Card>
      )}

      {/* Production Summary KPIs */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.milk.todayTotal}</p>
            <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
              {formatLitres(summary.today.totalLitres)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {t.milk.amLabel}: {formatLitres(summary.today.morningLitres)} • {t.milk.pmLabel}:{' '}
              {formatLitres(summary.today.eveningLitres)}
            </p>
          </Card>

          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.milk.availableForSale}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {formatLitres(summary.today.availableForSaleLitres)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {t.milk.homeShort}: {formatLitres(summary.today.homeUseLitres)} •{' '}
              {t.milk.spoiledShort}: {formatLitres(summary.today.spoiledLitres)}
            </p>
          </Card>

          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.milk.last7Days}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {formatLitres(summary.weeklyTotalLitres)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {tFmt(t.milk.avgPerDay, {
                litres: formatLitres(summary.monthly.averageDailyLitres),
              })}
            </p>
          </Card>

          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.milk.last30Days}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {formatLitres(summary.monthly.totalLitres)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {tFmt(t.milk.activeDays, { days: summary.monthly.recordedDays })}
            </p>
          </Card>
        </div>
      )}

      {/* Supply vs Customer Demand Banner */}
      {supply && supply.totalCustomerDemandLitres > 0 && (
        <Card className={supply.isSupplyShortage ? 'border-amber-300 bg-amber-50/40' : ''}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {supply.isSupplyShortage ? (
                <AlertTriangle className="h-5 w-5 text-amber-600" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              )}
              <h3 className="text-base font-bold text-slate-900">{t.milk.supplyVsDemand}</h3>
            </div>
            <Badge tone={supply.isSupplyShortage ? 'amber' : 'green'}>
              {supply.isSupplyShortage
                ? tFmt(t.milk.shortBy, { litres: formatLitres(supply.supplyShortageLitres) })
                : t.milk.supplyCovers}
            </Badge>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl bg-white p-2.5 border border-slate-200">
              <p className="text-xs text-slate-500">{t.milk.available}</p>
              <p className="text-base font-extrabold text-[#1b6b3a]">
                {formatLitres(supply.availableForSaleLitres)}
              </p>
            </div>
            <div className="rounded-xl bg-white p-2.5 border border-slate-200">
              <p className="text-xs text-slate-500">{t.milk.customerDemand}</p>
              <p className="text-base font-extrabold text-slate-900">
                {formatLitres(supply.totalCustomerDemandLitres)}
              </p>
            </div>
            <div className="rounded-xl bg-white p-2.5 border border-slate-200">
              <p className="text-xs text-slate-500">{t.milk.delivered}</p>
              <p className="text-base font-extrabold text-sky-700">
                {formatLitres(supply.deliveredLitres)}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* 14-Day Trend Chart */}
      {summary && (
        <Card>
          <h2 className="text-base font-bold text-slate-900 mb-3">{t.milk.dailyChartTitle}</h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary.dailyTrend}
                margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(d: string) => d.slice(5)}
                />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val: number) => `${val} L`} />
                <Legend />
                <Bar
                  dataKey="morningLitres"
                  name={t.milk.morningSeries}
                  stackId="a"
                  fill="#1b6b3a"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="eveningLitres"
                  name={t.milk.eveningSeries}
                  stackId="a"
                  fill="#65a30d"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Milk History List */}
      <Card>
        <h2 className="text-base font-bold text-slate-900 mb-3">{t.milk.recentHistory}</h2>
        {recordsQuery.isLoading ? (
          <p className="text-sm text-slate-500">{t.milk.loadingRecords}</p>
        ) : recordsQuery.data?.records.length === 0 ? (
          <p className="text-sm text-slate-500">{t.milk.noRecords}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {recordsQuery.data?.records.map((rec) => (
              <div
                key={rec.id}
                className="py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-extrabold text-[#1b6b3a]">
                      {formatLitres(rec.quantityLitres)}
                    </span>
                    <Badge tone={rec.session === 'MORNING' ? 'amber' : 'blue'}>
                      {t.statuses.session[rec.session]}
                    </Badge>
                    <Link
                      to={`/cows/${rec.animalId}`}
                      className="text-sm font-semibold text-slate-800 hover:text-[#1b6b3a] hover:underline"
                    >
                      {rec.animalName}
                    </Link>
                    {rec.isWithheld && <Badge tone="red">{t.milk.withheldBadge}</Badge>}
                    {rec._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatNairobiDate(rec.recordDate, locale)} •{' '}
                    {tFmt(t.milk.recordedBy, { name: rec.recordedBy.fullName })}
                    {rec.homeUseLitres > 0
                      ? ` • ${t.milk.homeShort}: ${formatLitres(rec.homeUseLitres)}`
                      : ''}
                    {rec.spoiledLitres > 0
                      ? ` • ${t.milk.spoiledShort}: ${formatLitres(rec.spoiledLitres)}`
                      : ''}
                  </p>
                  {rec.correctionReason && (
                    <p className="mt-0.5 text-xs font-medium text-amber-700">
                      {tFmt(t.milk.correctedPrefix, { reason: rec.correctionReason })}
                    </p>
                  )}
                </div>

                {canCorrect && (
                  <Button
                    type="button"
                    size="md"
                    variant="outline"
                    onClick={() => openCorrection(rec)}
                  >
                    <Edit3 className="h-4 w-4" />
                    {t.milk.correctBtn}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Formal Correction Modal */}
      {correcting && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[90vh] overflow-y-auto safe-bottom">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-lg font-extrabold text-slate-900">{t.milk.correctModalTitle}</h2>
              <button
                type="button"
                aria-label={t.milk.closeCorrectionAria}
                onClick={() => setCorrecting(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-600">
              {tFmt(t.milk.originalEntryNote, {
                litres: formatLitres(correcting.quantityLitres),
                cow: correcting.animalName,
                date: formatNairobiDate(correcting.recordDate, locale),
              })}
            </p>

            {corrError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={corrError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setCorrError(null);
                correctMutation.mutate();
              }}
              className="mt-4 space-y-3"
            >
              <Input
                label={t.milk.correctedQtyLabel}
                type="number"
                step="0.1"
                min="0.1"
                value={corrQty}
                onChange={(e) => setCorrQty(e.target.value)}
                required
              />
              <div className="grid grid-cols-3 gap-2">
                <Input
                  label={t.milk.homeShortLabel}
                  type="number"
                  step="0.1"
                  min="0"
                  value={corrHome}
                  onChange={(e) => setCorrHome(e.target.value)}
                />
                <Input
                  label={t.milk.soldShortLabel}
                  type="number"
                  step="0.1"
                  min="0"
                  value={corrSold}
                  onChange={(e) => setCorrSold(e.target.value)}
                />
                <Input
                  label={t.milk.spoiledShortLabel}
                  type="number"
                  step="0.1"
                  min="0"
                  value={corrSpoiled}
                  onChange={(e) => setCorrSpoiled(e.target.value)}
                />
              </div>
              <Input
                label={t.milk.correctionReasonLabel}
                placeholder={t.milk.correctionReasonPlaceholder}
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
                required
              />
              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setCorrecting(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={correctMutation.isPending} className="flex-1">
                  {t.milk.saveCorrection}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
