import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Download, FileSpreadsheet, FileText, Lock } from 'lucide-react';
import { AlertBanner, Badge, Button, Card, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiDownloadBlob, apiRequest } from '../lib/apiClient';
import {
  formatKes,
  formatLitres,
  formatNairobiDate,
  getNairobiTodayDate,
} from '../lib/formatters';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  AnyReportData,
  ReportExportFormat,
  ReportType,
} from '../types/api';

function shiftDate(dateStr: string, deltaDays: number): string {
  const dt = new Date(`${dateStr}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ReportsPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canView = perms.has('reports.view');
  const canExport = perms.has('reports.export');

  const reqType = searchParams.get('type') as ReportType | null;
  const activeType: ReportType =
    reqType === 'customers' || reqType === 'finances' || reqType === 'health-feed'
      ? reqType
      : 'milk';

  const todayStr = getNairobiTodayDate();
  const [fromDate, setFromDate] = useState(shiftDate(todayStr, -29));
  const [toDate, setToDate] = useState(todayStr);
  const [selectedAnimalId, setSelectedAnimalId] = useState<string>('');
  const [exportingFormat, setExportingFormat] = useState<ReportExportFormat | null>(null);
  const [exportFeedback, setExportFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId) && canView && activeType === 'health-feed',
  });

  const animalQuerySuffix =
    activeType === 'health-feed' && selectedAnimalId ? `&animalId=${selectedAnimalId}` : '';

  const reportQuery = useQuery({
    queryKey: [
      'farm-report',
      farmId,
      activeType,
      fromDate,
      toDate,
      activeType === 'health-feed' ? selectedAnimalId : '',
    ],
    queryFn: () =>
      apiRequest<{ report: AnyReportData }>(
        `/farms/${farmId}/reports/data?type=${activeType}&from=${fromDate}&to=${toDate}${animalQuerySuffix}`,
      ),
    enabled: Boolean(farmId) && canView && Boolean(fromDate) && Boolean(toDate),
  });

  function applyPreset(preset: '7d' | '30d' | '90d' | 'month') {
    const today = getNairobiTodayDate();
    setToDate(today);
    if (preset === '7d') setFromDate(shiftDate(today, -6));
    else if (preset === '30d') setFromDate(shiftDate(today, -29));
    else if (preset === '90d') setFromDate(shiftDate(today, -89));
    else setFromDate(`${today.slice(0, 7)}-01`);
  }

  async function handleExport(format: ReportExportFormat) {
    if (!farmId || !canExport) return;
    setExportFeedback(null);
    setExportingFormat(format);
    try {
      const fallback = `moo-farm-${activeType}-${fromDate}-to-${toDate}.${format}`;
      const { blob, filename } = await apiDownloadBlob(
        `/farms/${farmId}/reports/export?type=${activeType}&format=${format}&from=${fromDate}&to=${toDate}${animalQuerySuffix}`,
        fallback,
      );
      triggerBrowserDownload(blob, filename);
      setExportFeedback({
        tone: 'success',
        msg: tFmt(t.reports.exportSuccess, { filename }),
      });
    } catch (err) {
      setExportFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.reports.exportError,
      });
    } finally {
      setExportingFormat(null);
    }
  }

  if (!canView) {
    return (
      <Card className="py-10 text-center space-y-3">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-extrabold text-slate-900">{t.reports.noAccessTitle}</h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">{t.reports.noAccessBody}</p>
      </Card>
    );
  }

  const report = reportQuery.data?.report;

  const tabs: { key: ReportType; label: string }[] = [
    { key: 'milk', label: t.reports.tabMilk },
    { key: 'customers', label: t.reports.tabCustomers },
    { key: 'finances', label: t.reports.tabFinances },
    { key: 'health-feed', label: t.reports.tabHealthFeed },
  ];

  return (
    <div className="space-y-5">
      {/* Header + Export Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.reports.title}</h1>
          <p className="text-sm text-slate-600">{t.reports.subtitle}</p>
        </div>

        {canExport && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="md"
              loading={exportingFormat === 'pdf'}
              disabled={exportingFormat !== null}
              onClick={() => void handleExport('pdf')}
            >
              <FileText className="h-4 w-4" />
              {t.reports.exportPdfBtn}
            </Button>
            <Button
              type="button"
              size="md"
              variant="secondary"
              loading={exportingFormat === 'xlsx'}
              disabled={exportingFormat !== null}
              onClick={() => void handleExport('xlsx')}
            >
              <FileSpreadsheet className="h-4 w-4" />
              {t.reports.exportExcelBtn}
            </Button>
          </div>
        )}
      </div>

      {exportFeedback && (
        <AlertBanner tone={exportFeedback.tone} message={exportFeedback.msg} />
      )}

      {/* Report Type Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setSearchParams({ type: tab.key })}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
              activeType === tab.key
                ? 'bg-[#1b6b3a] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Date Range Controls */}
      <Card className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => applyPreset('7d')}
            className="rounded-full border border-slate-200 bg-[#f6f9f4] px-3 py-1 text-xs font-bold text-slate-700 hover:border-[#1b6b3a]"
          >
            {t.reports.preset7d}
          </button>
          <button
            type="button"
            onClick={() => applyPreset('30d')}
            className="rounded-full border border-slate-200 bg-[#f6f9f4] px-3 py-1 text-xs font-bold text-slate-700 hover:border-[#1b6b3a]"
          >
            {t.reports.preset30d}
          </button>
          <button
            type="button"
            onClick={() => applyPreset('90d')}
            className="rounded-full border border-slate-200 bg-[#f6f9f4] px-3 py-1 text-xs font-bold text-slate-700 hover:border-[#1b6b3a]"
          >
            {t.reports.preset90d}
          </button>
          <button
            type="button"
            onClick={() => applyPreset('month')}
            className="rounded-full border border-slate-200 bg-[#f6f9f4] px-3 py-1 text-xs font-bold text-slate-700 hover:border-[#1b6b3a]"
          >
            {t.reports.presetThisMonth}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label={t.reports.fromLabel}
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            label={t.reports.toLabel}
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>

        {report && (
          <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <Download className="h-3.5 w-3.5 text-[#1b6b3a]" />
            {tFmt(t.reports.periodRangeLabel, {
              from: formatNairobiDate(report.period.from, locale),
              to: formatNairobiDate(report.period.to, locale),
              days: report.period.days,
            })}
          </p>
        )}
      </Card>

      {/* Report Body */}
      {reportQuery.isLoading ? (
        <Card className="py-8 text-center">
          <p className="text-sm text-slate-500">{t.reports.loadingReport}</p>
        </Card>
      ) : reportQuery.error ? (
        <AlertBanner
          tone="error"
          message={
            reportQuery.error instanceof Error ? reportQuery.error.message : t.reports.loadError
          }
        />
      ) : !report ? null : (
        <>
          {/* 1. MILK PRODUCTION REPORT */}
          {report.type === 'milk' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.milkTotalProduced}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
                    {formatLitres(report.summary.totalLitres)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">{t.reports.milkForSale}</p>
                  <p className="mt-1 text-2xl font-extrabold text-slate-900">
                    {formatLitres(report.summary.availableForSaleLitres)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">{t.reports.milkAvgDaily}</p>
                  <p className="mt-1 text-2xl font-extrabold text-slate-900">
                    {formatLitres(report.summary.averageDailyLitres)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">{t.reports.milkWithheld}</p>
                  <p
                    className={`mt-1 text-2xl font-extrabold ${
                      report.summary.withheldLitres > 0 ? 'text-red-700' : 'text-slate-900'
                    }`}
                  >
                    {formatLitres(report.summary.withheldLitres)}
                  </p>
                </Card>
              </div>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.milkByCowTitle}
                </h2>
                {report.byCow.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colCow}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colSessions}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colMorning}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colEvening}</th>
                          <th className="py-2 pl-2 text-right">{t.reports.colTotal}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.byCow.map((cow) => (
                          <tr key={cow.animalId}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-900">
                              {cow.animalName}{' '}
                              <span className="text-xs font-mono text-slate-500">
                                ({cow.tagNumber})
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-600">
                              {cow.sessions}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {formatLitres(cow.morningLitres)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {formatLitres(cow.eveningLitres)}
                            </td>
                            <td className="py-2.5 pl-2 text-right font-extrabold text-[#1b6b3a]">
                              {formatLitres(cow.totalLitres)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.milkDailyTitle}
                </h2>
                {report.daily.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colDate}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colMorning}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colEvening}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colTotal}</th>
                          <th className="py-2 pl-2 text-right">{t.reports.colForSale}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.daily.map((d) => (
                          <tr key={d.date}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-900">
                              {formatNairobiDate(d.date, locale)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {formatLitres(d.morningLitres)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {formatLitres(d.eveningLitres)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-bold text-slate-900">
                              {formatLitres(d.totalLitres)}
                            </td>
                            <td className="py-2.5 pl-2 text-right font-bold text-[#1b6b3a]">
                              {formatLitres(d.availableForSaleLitres)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* 2. CUSTOMERS & BALANCES REPORT */}
          {report.type === 'customers' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.custPeriodLitres}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
                    {formatLitres(report.summary.periodLitresDelivered)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.custPeriodBilled}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-slate-900">
                    {formatKes(report.summary.periodBilledKes)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.custPeriodCollected}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-emerald-700">
                    {formatKes(report.summary.periodCollectedKes)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.custTotalOutstanding}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-amber-700">
                    {formatKes(report.summary.totalOutstandingKes)}
                  </p>
                </Card>
              </div>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.custTableTitle}
                </h2>
                {report.customers.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colCustomer}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colRate}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colLitres}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colBilled}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colPaid}</th>
                          <th className="py-2 pl-2 text-right">{t.reports.colOutstanding}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.customers.map((c) => (
                          <tr key={c.customerId}>
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-slate-900">{c.name}</p>
                              <p className="text-xs text-slate-500">{c.phone}</p>
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-600">
                              {formatKes(c.agreedPricePerLitre)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {formatLitres(c.periodLitres)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {formatKes(c.periodBilledKes)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-emerald-700 font-semibold">
                              {formatKes(c.periodPaidKes)}
                            </td>
                            <td
                              className={`py-2.5 pl-2 text-right font-extrabold ${
                                c.outstandingBalanceKes > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {formatKes(c.outstandingBalanceKes)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* 3. FINANCES & CASH FLOW REPORT */}
          {report.type === 'finances' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <p className="text-xs font-semibold text-slate-500">{t.finances.kpiCashIn}</p>
                  <p className="mt-1 text-2xl font-extrabold text-emerald-700">
                    {formatKes(report.kpis.totalCashInKes)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.finances.kpiTotalExpenses}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-red-700">
                    {formatKes(report.kpis.totalExpensesKes)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.finances.kpiNetCashFlow}
                  </p>
                  <p
                    className={`mt-1 text-2xl font-extrabold ${
                      report.kpis.netCashFlowKes >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {formatKes(report.kpis.netCashFlowKes)}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.finances.kpiCostPerLitre}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
                    {report.kpis.costPerLitreKes !== null
                      ? `${formatKes(report.kpis.costPerLitreKes)}/L`
                      : '—'}
                  </p>
                </Card>
              </div>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.finExpenseBreakdownTitle}
                </h2>
                {report.expenseBreakdown.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="space-y-2.5">
                    {report.expenseBreakdown.map((b) => (
                      <div key={b.category} className="flex items-center justify-between text-sm">
                        <span className="font-semibold text-slate-800">
                          {t.statuses.expenseCategory[b.category]}
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatKes(b.amountKes)} ({b.sharePct}%)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.finExpensesTableTitle}
                </h2>
                {report.expenses.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colDate}</th>
                          <th className="py-2 px-2">{t.reports.colCategory}</th>
                          <th className="py-2 px-2">{t.reports.colDescription}</th>
                          <th className="py-2 px-2">{t.reports.colMethod}</th>
                          <th className="py-2 pl-2 text-right">{t.reports.colAmount}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.expenses.map((e) => (
                          <tr key={e.id}>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {formatNairobiDate(e.expenseDate, locale)}
                            </td>
                            <td className="py-2.5 px-2">
                              <Badge tone="amber">{t.statuses.expenseCategory[e.category]}</Badge>
                            </td>
                            <td className="py-2.5 px-2 font-semibold text-slate-900">
                              {e.description}
                            </td>
                            <td className="py-2.5 px-2 text-slate-600">
                              {t.statuses.paymentMethod[e.paymentMethod]}
                            </td>
                            <td className="py-2.5 pl-2 text-right font-bold text-red-700">
                              {formatKes(e.amountKes)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* 4. HEALTH & FEED OPS REPORT */}
          {report.type === 'health-feed' && (
            <div className="space-y-4">
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label
                    htmlFor="report-animal-filter"
                    className="text-sm font-semibold text-slate-800"
                  >
                    {t.reports.filterByAnimalLabel}
                  </label>
                  <select
                    id="report-animal-filter"
                    value={selectedAnimalId}
                    onChange={(e) => setSelectedAnimalId(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
                  >
                    <option value="">{t.reports.allAnimalsOption}</option>
                    {(animalsQuery.data?.animals ?? []).map((cow) => (
                      <option key={cow.id} value={cow.id}>
                        {cow.name} ({cow.tagNumber})
                      </option>
                    ))}
                  </select>
                </div>
              </Card>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <p className="text-xs font-semibold text-slate-500">{t.reports.hfCheckIns}</p>
                  <p className="mt-1 text-2xl font-extrabold text-slate-900">
                    {report.summary.checkInsCount}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {tFmt(t.reports.hfAttentionSub, { count: report.summary.attentionFlagsCount })}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.hfActiveWithdrawals}
                  </p>
                  <p
                    className={`mt-1 text-2xl font-extrabold ${
                      report.summary.activeWithdrawalsCount > 0 ? 'text-red-700' : 'text-[#1b6b3a]'
                    }`}
                  >
                    {report.summary.activeWithdrawalsCount}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.hfOverdueVaccines}
                  </p>
                  <p
                    className={`mt-1 text-2xl font-extrabold ${
                      report.summary.overdueVaccinationsCount > 0
                        ? 'text-amber-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {report.summary.overdueVaccinationsCount}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs font-semibold text-slate-500">
                    {t.reports.hfLowStockFeeds}
                  </p>
                  <p
                    className={`mt-1 text-2xl font-extrabold ${
                      report.summary.lowStockFeedsCount > 0 ? 'text-amber-700' : 'text-[#1b6b3a]'
                    }`}
                  >
                    {report.summary.lowStockFeedsCount}
                  </p>
                </Card>
              </div>

              {report.byAnimal && report.byAnimal.length > 0 && (
                <Card>
                  <h2 className="text-base font-bold text-slate-900 mb-3">
                    {t.reports.healthByAnimalTitle}
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colCow}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colCheckInsAttn}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colTreatments}</th>
                          <th className="py-2 pl-2 text-right">{t.reports.colVaccinesOverdue}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.byAnimal.map((a) => (
                          <tr key={a.animalId}>
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-slate-900">{a.animalName}</p>
                              <p className="text-xs text-slate-500">
                                {a.tagNumber} • {a.breed}
                              </p>
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {a.checkInsCount} ({a.attentionFlagsCount})
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-700">
                              {a.treatmentsCount}
                            </td>
                            <td className="py-2.5 pl-2 text-right font-semibold text-slate-900">
                              {a.vaccinationsCount} ({a.overdueVaccinationsCount})
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.hfTreatmentsTitle}
                </h2>
                {report.treatments.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colDate}</th>
                          <th className="py-2 px-2">{t.reports.colCow}</th>
                          <th className="py-2 px-2">{t.reports.colCondition}</th>
                          <th className="py-2 px-2">{t.reports.colMedication}</th>
                          <th className="py-2 px-2">{t.reports.colStatus}</th>
                          <th className="py-2 pl-2">{t.reports.colSafeDate}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.treatments.map((tr) => (
                          <tr key={tr.id}>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {formatNairobiDate(tr.treatmentDate, locale)}
                            </td>
                            <td className="py-2.5 px-2 font-semibold text-slate-900">
                              {tr.animalName}
                            </td>
                            <td className="py-2.5 px-2 text-slate-800">{tr.conditionName}</td>
                            <td className="py-2.5 px-2 text-slate-600">
                              {tr.medicationName ?? '—'}
                            </td>
                            <td className="py-2.5 px-2">
                              <Badge tone={tr.status === 'RECOVERED' ? 'green' : 'amber'}>
                                {t.statuses.treatment[tr.status]}
                              </Badge>
                            </td>
                            <td className="py-2.5 pl-2 text-slate-700">
                              {tr.safeToSellDate
                                ? formatNairobiDate(tr.safeToSellDate, locale)
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.hfVaccinationsTitle}
                </h2>
                {report.vaccinations.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colDate}</th>
                          <th className="py-2 px-2">{t.reports.colCow}</th>
                          <th className="py-2 px-2">{t.health.vaccineNameLabel}</th>
                          <th className="py-2 px-2">{t.reports.colNextDue}</th>
                          <th className="py-2 pl-2">{t.reports.colStatus}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.vaccinations.map((v) => (
                          <tr key={v.id}>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {formatNairobiDate(v.administeredDate, locale)}
                            </td>
                            <td className="py-2.5 px-2 font-semibold text-slate-900">
                              {v.animalName}
                            </td>
                            <td className="py-2.5 px-2 text-slate-800">{v.vaccineName}</td>
                            <td className="py-2.5 px-2 text-slate-600">
                              {v.nextDueDate ? formatNairobiDate(v.nextDueDate, locale) : '—'}
                            </td>
                            <td className="py-2.5 pl-2">
                              <Badge
                                tone={
                                  v.dueStatus === 'OVERDUE'
                                    ? 'red'
                                    : v.dueStatus === 'DUE_SOON'
                                      ? 'amber'
                                      : 'green'
                                }
                              >
                                {t.statuses.vaccinationDue[v.dueStatus]}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card>
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t.reports.hfFeedStockTitle}
                </h2>
                {report.feedItems.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.reports.noDataInPeriod}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 pr-3">{t.reports.colFeedName}</th>
                          <th className="py-2 px-2">{t.reports.colCategory}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colStock}</th>
                          <th className="py-2 px-2 text-right">{t.reports.colThreshold}</th>
                          <th className="py-2 pl-2">{t.reports.colStatus}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.feedItems.map((f) => (
                          <tr key={f.id}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-900">{f.name}</td>
                            <td className="py-2.5 px-2 text-slate-600">
                              {t.statuses.feedCategory[f.category]}
                            </td>
                            <td className="py-2.5 px-2 text-right font-bold text-slate-900">
                              {f.currentStock} {t.statuses.feedUnit[f.unit]}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-600">
                              {f.lowStockThreshold} {t.statuses.feedUnit[f.unit]}
                            </td>
                            <td className="py-2.5 pl-2">
                              <Badge
                                tone={
                                  f.stockLevel === 'OUT_OF_STOCK'
                                    ? 'red'
                                    : f.stockLevel === 'LOW_STOCK'
                                      ? 'amber'
                                      : 'green'
                                }
                              >
                                {t.statuses.feedStockLevel[f.stockLevel]}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
