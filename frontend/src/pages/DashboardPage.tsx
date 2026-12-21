import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  Banknote,
  Calendar,
  CloudRain,
  Droplets,
  MapPin,
  Plus,
  Truck,
  UserPlus,
} from 'lucide-react';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { apiRequest } from '../lib/apiClient';
import {
  formatActionLabel,
  formatKes,
  formatLitres,
  formatNairobiDate,
  formatNairobiDateTime,
} from '../lib/formatters';
import { useAuthStore } from '../stores/authStore';
import { FarmDashboardData, WeatherCondition, WeatherLogItem } from '../types/api';

export function DashboardPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const isOnline = useAuthStore((s) => s.isOnline);
  const queryClient = useQueryClient();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId;

  const [weatherCondition, setWeatherCondition] = useState<WeatherCondition>('SUNNY');
  const [weatherRainfall, setWeatherRainfall] = useState('');
  const [weatherTemp, setWeatherTemp] = useState('');
  const [weatherNotes, setWeatherNotes] = useState('');

  const weatherQuery = useQuery({
    queryKey: ['farm-weather', farmId],
    queryFn: () => apiRequest<{ logs: WeatherLogItem[] }>(`/farms/${farmId}/weather`),
    enabled: Boolean(farmId),
  });

  const logWeatherMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/farms/${farmId}/weather`, {
        method: 'POST',
        body: {
          condition: weatherCondition,
          rainfallMm: weatherRainfall !== '' ? Number(weatherRainfall) : null,
          temperatureC: weatherTemp !== '' ? Number(weatherTemp) : null,
          notes: weatherNotes.trim() || null,
        },
      }),
    onSuccess: () => {
      setWeatherRainfall('');
      setWeatherTemp('');
      setWeatherNotes('');
      queryClient.invalidateQueries({ queryKey: ['farm-weather', farmId] });
    },
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['farm-dashboard', farmId],
    queryFn: () => apiRequest<FarmDashboardData>(`/farms/${farmId}/dashboard`),
    enabled: Boolean(farmId),
  });

  if (!farmId) {
    return (
      <Card>
        <p className="text-slate-700">{t.dashboard.noActiveFarm}</p>
      </Card>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-36 animate-pulse rounded-2xl bg-white border border-slate-200" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="h-28 animate-pulse rounded-2xl bg-white border border-slate-200" />
          <div className="h-28 animate-pulse rounded-2xl bg-white border border-slate-200" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <AlertBanner
        tone="error"
        title={t.dashboard.loadErrorTitle}
        message={error instanceof Error ? error.message : t.dashboard.loadErrorFallback}
      />
    );
  }

  const perms = new Set(data.viewer.permissions);
  const isOwner = data.viewer.roleCode === 'FARM_OWNER';

  return (
    <div className="space-y-5">
      {!isOnline && (
        <AlertBanner
          tone="info"
          title={t.dashboard.offlineTitle}
          message={t.dashboard.offlineMessage}
        />
      )}

      {/* Today's Milk & Farm Hero */}
      <Card className="bg-gradient-to-br from-[#1b6b3a] to-[#14532d] text-white border-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
              {data.farm.name}
            </p>
            <p className="mt-1 text-3xl font-extrabold">
              {formatLitres(data.milkToday.totalLitres)}
              <span className="ml-2 text-sm font-semibold text-emerald-100">
                {t.dashboard.todaysMilk}
              </span>
            </p>
            <p className="mt-1 text-sm text-emerald-100">
              {t.dashboard.morning}: {formatLitres(data.milkToday.morningLitres)} •{' '}
              {t.dashboard.evening}: {formatLitres(data.milkToday.eveningLitres)} •{' '}
              {t.dashboard.forSale}: {formatLitres(data.milkToday.availableForSaleLitres)}
            </p>
          </div>

          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white">
            {isOwner ? t.roles.FARM_OWNER : t.roles.FARM_ASSISTANT}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-emerald-100">
          {data.farm.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" />
              {data.farm.location}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Calendar className="h-3.5 w-3.5" />
            {locale === 'sw' && data.clock.nairobiDate
              ? formatNairobiDate(data.clock.nairobiDate, locale)
              : data.clock.nairobiLabel}
          </span>
        </div>

        {/* Thumb-Friendly Daily Primary Actions */}
        <div className="mt-5 grid grid-cols-2 gap-3">
          {perms.has('milk.create') && (
            <Link
              to="/milk"
              className="flex items-center justify-center gap-2 min-h-[48px] rounded-xl bg-white text-[#14532d] font-extrabold text-sm hover:bg-emerald-50"
            >
              <Droplets className="h-4 w-4" />
              {t.dashboard.recordMilk}
            </Link>
          )}
          {perms.has('deliveries.create') && (
            <Link
              to="/customers?tab=deliveries"
              className="flex items-center justify-center gap-2 min-h-[48px] rounded-xl bg-white/15 text-white border border-white/25 font-bold text-sm hover:bg-white/20"
            >
              <Truck className="h-4 w-4" />
              {t.dashboard.logDelivery}
            </Link>
          )}
        </div>
      </Card>

      {/* Important Operational Alerts */}
      {(data.activeWithdrawals ?? []).map((w) => (
        <AlertBanner
          key={w.treatmentId}
          tone="error"
          title={tFmt(t.dashboard.withdrawalAlertTitle, { name: w.animalName })}
          message={tFmt(t.dashboard.withdrawalAlertMessage, {
            name: w.animalName,
            tag: w.animalTag,
            safeDate: w.safeToSellDate,
            days: w.daysRemaining,
            condition: w.conditionName,
            med: w.medicationName ? ` (${w.medicationName})` : '',
          })}
        />
      ))}

      {(data.upcomingVaccinations ?? []).slice(0, 3).map((v) => (
        <AlertBanner
          key={v.id}
          tone={v.dueStatus === 'OVERDUE' ? 'error' : 'warning'}
          title={tFmt(
            v.dueStatus === 'OVERDUE'
              ? t.dashboard.upcomingVacOverdueTitle
              : t.dashboard.upcomingVacDueTitle,
            { name: v.animalName },
          )}
          message={tFmt(t.dashboard.upcomingVacMessage, {
            vaccine: v.vaccineName,
            date: v.nextDueDate ? formatNairobiDate(v.nextDueDate, locale) : '',
            tag: v.animalTag,
          })}
        />
      ))}

      {data.productionAlerts.map((alert) => (
        <AlertBanner
          key={alert.animalId}
          tone="warning"
          title={tFmt(t.dashboard.milkDropAlertTitle, { name: alert.animalName })}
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

      {data.deliveriesToday.isSupplyShortage && (
        <AlertBanner
          tone="warning"
          title={t.dashboard.supplyShortageTitle}
          message={tFmt(t.dashboard.supplyShortageMessage, {
            demand: formatLitres(data.deliveriesToday.expectedDemandLitres),
            available: formatLitres(data.milkToday.availableForSaleLitres),
            shortage: formatLitres(data.deliveriesToday.supplyShortageLitres),
          })}
        />
      )}

      {(data.lowStockFeedAlerts ?? []).map((f) => (
        <AlertBanner
          key={f.feedItemId}
          tone={f.stockLevel === 'OUT_OF_STOCK' ? 'error' : 'warning'}
          title={tFmt(t.dashboard.lowFeedAlertTitle, { name: f.name })}
          message={tFmt(t.dashboard.lowFeedAlertMessage, {
            name: f.name,
            stock: f.currentStock,
            unit: t.statuses.feedUnit[f.unit],
            threshold: f.lowStockThreshold,
            days:
              f.estimatedDaysRemaining !== null
                ? tFmt(t.dashboard.lowFeedDaysSuffix, { days: f.estimatedDaysRemaining })
                : '',
          })}
        />
      ))}

      {/* Single-Cow Hero OR Herd Overview */}
      {data.herd.primaryCow ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <InitialsAvatar name={data.herd.primaryCow.name} size="lg" />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-extrabold text-slate-900">
                    {data.herd.primaryCow.name}
                  </h2>
                  <Badge tone="green">
                    {t.statuses.animal[data.herd.primaryCow.status] ?? data.herd.primaryCow.status}
                  </Badge>
                </div>
                <p className="text-xs text-slate-600">
                  {tFmt(t.dashboard.tagPrefix, { tag: data.herd.primaryCow.tagNumber })} •{' '}
                  {data.herd.primaryCow.breed}
                </p>
              </div>
            </div>
            <Link
              to={`/cows/${data.herd.primaryCow.id}`}
              className="rounded-xl bg-[#e6f2ea] px-4 py-2 text-xs font-bold text-[#14532d]"
            >
              {t.dashboard.viewProfile}
            </Link>
          </div>
        </Card>
      ) : data.herd.totalActiveCows === 0 ? (
        <Card className="border-dashed border-2 border-[#1b6b3a]/30 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {t.dashboard.addFirstCowTitle}
              </h2>
              <p className="text-sm text-slate-600">{t.dashboard.addFirstCowSubtitle}</p>
            </div>
            {perms.has('animals.create') && (
              <Link
                to="/cows"
                className="inline-flex items-center gap-2 rounded-xl bg-[#1b6b3a] px-4 py-2.5 text-sm font-bold text-white"
              >
                <Plus className="h-4 w-4" />
                {t.dashboard.addCow}
              </Link>
            )}
          </div>
        </Card>
      ) : (
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-500">{t.dashboard.herdOverview}</p>
              <p className="text-xl font-extrabold text-slate-900">
                {tFmt(t.dashboard.herdCounts, {
                  active: data.herd.totalActiveCows,
                  milking: data.herd.milkingCowsCount,
                })}
              </p>
            </div>
            <Link
              to="/cows"
              className="rounded-xl bg-[#e6f2ea] px-4 py-2 text-xs font-bold text-[#14532d]"
            >
              {t.dashboard.viewHerd}
            </Link>
          </div>
        </Card>
      )}

      {/* Key Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Card>
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-sky-50 p-3 text-sky-700">
              <Truck className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500">{t.dashboard.deliveriesToday}</p>
              <p className="text-xl font-extrabold text-slate-900">
                {tFmt(t.dashboard.deliveriesDone, { count: data.deliveriesToday.completedCount })}
                {data.deliveriesToday.pendingCount > 0
                  ? ` • ${tFmt(t.dashboard.deliveriesPending, { count: data.deliveriesToday.pendingCount })}`
                  : ''}
              </p>
              <p className="text-xs text-slate-500">
                {tFmt(t.dashboard.deliveriesProgress, {
                  delivered: formatLitres(data.deliveriesToday.deliveredLitres),
                  expected: formatLitres(data.deliveriesToday.expectedDemandLitres),
                })}
              </p>
            </div>
          </div>
        </Card>

        {data.outstandingBalances !== null && (
          <Card>
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-amber-50 p-3 text-amber-700">
                <Banknote className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {t.dashboard.outstandingBalances}
                </p>
                <p className="text-xl font-extrabold text-slate-900">
                  {formatKes(data.outstandingBalances.totalOutstandingKes)}
                </p>
                <p className="text-xs text-slate-500">
                  {tFmt(t.dashboard.customersWithBalance, {
                    count: data.outstandingBalances.customersWithBalanceCount,
                  })}
                </p>
              </div>
            </div>
          </Card>
        )}

        {isOwner && (
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-[#e6f2ea] p-3 text-[#1b6b3a]">
                  <UserPlus className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500">{t.dashboard.activeTeam}</p>
                  <p className="text-xl font-extrabold text-slate-900">
                    {tFmt(t.dashboard.activeMembers, { count: data.team.activeMembersCount })}
                  </p>
                  {data.team.pendingInvitationsCount !== null && (
                    <p className="text-xs text-slate-500">
                      {tFmt(t.dashboard.pendingInvitesCount, {
                        count: data.team.pendingInvitationsCount,
                      })}
                    </p>
                  )}
                </div>
              </div>
              <Link to="/settings?tab=team" className="text-xs font-bold text-[#1b6b3a]">
                {t.dashboard.manage}
              </Link>
            </div>
          </Card>
        )}
      </div>

      {/* Owner-only Recent Activity */}
      {data.recentActivity !== null && (
        <Card>
          <div className="flex items-center justify-between mb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Activity className="h-5 w-5 text-[#1b6b3a]" />
              {t.dashboard.recentActivity}
            </h2>
            <Link to="/settings?tab=audit" className="text-xs font-bold text-[#1b6b3a]">
              {t.dashboard.viewAll}
            </Link>
          </div>

          {data.recentActivity.length === 0 ? (
            <p className="text-sm text-slate-500">{t.dashboard.noActivity}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recentActivity.map((item) => (
                <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {formatActionLabel(item.action, locale)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {tFmt(t.dashboard.byActor, { name: item.actorName })}
                      {item.actorPhone ? ` (${item.actorPhone})` : ''}
                    </p>
                  </div>
                  <Badge tone="slate">{formatNairobiDateTime(item.createdAt, locale)}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Weather & Rainfall Notes */}
      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <CloudRain className="h-5 w-5 text-sky-600" />
          <h2 className="text-base font-bold text-slate-900">{t.extras.weatherTitle}</h2>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            logWeatherMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {t.extras.weatherConditionLabel}
            </label>
            <select
              value={weatherCondition}
              onChange={(e) => setWeatherCondition(e.target.value as WeatherCondition)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
            >
              {(['SUNNY', 'CLOUDY', 'RAINY', 'STORMY', 'DRY'] as const).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <Input
            label={t.extras.rainfallMmLabel}
            type="number"
            step="0.1"
            min="0"
            placeholder="0"
            value={weatherRainfall}
            onChange={(e) => setWeatherRainfall(e.target.value)}
          />
          <Input
            label={t.extras.weatherTempLabel}
            type="number"
            step="0.5"
            placeholder="24"
            value={weatherTemp}
            onChange={(e) => setWeatherTemp(e.target.value)}
          />
          <Button type="submit" loading={logWeatherMutation.isPending}>
            {t.extras.logWeatherBtn}
          </Button>
          <div className="sm:col-span-4">
            <Input
              label={t.health.notesLabel}
              placeholder={t.extras.weatherNotesPlaceholder}
              value={weatherNotes}
              onChange={(e) => setWeatherNotes(e.target.value)}
            />
          </div>
        </form>

        {(weatherQuery.data?.logs?.length ?? 0) === 0 ? (
          <p className="text-xs text-slate-500">{t.extras.noWeatherLogs}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {weatherQuery.data?.logs.slice(0, 4).map((w) => (
              <div key={w.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-slate-900">{w.condition}</span>
                  {w.rainfallMm !== null && ` • ${w.rainfallMm} mm`}
                  {w.temperatureC !== null && ` • ${w.temperatureC}°C`}
                  {w.notes && <p className="text-slate-600">{w.notes}</p>}
                </div>
                <span className="text-slate-500">{formatNairobiDate(w.date, locale)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
