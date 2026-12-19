import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Baby,
  Calendar,
  Edit3,
  Heart,
  Lock,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import { AlertBanner, Badge, Button, Card, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { formatKes, formatNairobiDate, getNairobiTodayDate } from '../lib/formatters';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  BreedingEventType,
  BreedingRecordItem,
  BreedingSummaryData,
  InseminationMethod,
  PregnancyCheckResult,
} from '../types/api';

function addDaysToDateStr(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function BreedingPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canView = perms.has('breeding.view');
  const canManage = perms.has('breeding.manage');
  const canViewExpenses = perms.has('expenses.view');

  const [filterAnimalId, setFilterAnimalId] = useState('');
  const [filterEventType, setFilterEventType] = useState<BreedingEventType | ''>('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; msg: string } | null>(
    null,
  );

  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId) && canView,
  });

  const summaryQuery = useQuery({
    queryKey: ['breeding-summary', farmId],
    queryFn: () => apiRequest<BreedingSummaryData>(`/farms/${farmId}/breeding/summary`),
    enabled: Boolean(farmId) && canView,
  });

  const recordsQuery = useQuery({
    queryKey: ['breeding-records', farmId],
    queryFn: () => apiRequest<{ records: BreedingRecordItem[] }>(`/farms/${farmId}/breeding?limit=80`),
    enabled: Boolean(farmId) && canView,
  });

  const activeAnimals = (animalsQuery.data?.animals ?? []).filter(
    (a) => !a.archivedAt && a.status !== 'SOLD' && a.status !== 'DECEASED',
  );

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<BreedingRecordItem | null>(null);
  const [animalId, setAnimalId] = useState('');
  const [eventType, setEventType] = useState<BreedingEventType>('INSEMINATION');
  const [eventDate, setEventDate] = useState(getNairobiTodayDate());
  const [method, setMethod] = useState<InseminationMethod>('AI');
  const [sireName, setSireName] = useState('');
  const [sireBreed, setSireBreed] = useState('');
  const [aiBatchCode, setAiBatchCode] = useState('');
  const [technicianName, setTechnicianName] = useState('');
  const [pregnancyResult, setPregnancyResult] = useState<PregnancyCheckResult>('POSITIVE');
  const [expectedCalvingDate, setExpectedCalvingDate] = useState('');
  const [actualCalvingDate, setActualCalvingDate] = useState('');
  const [calfName, setCalfName] = useState('');
  const [calfTagNumber, setCalfTagNumber] = useState('');
  const [calfSex, setCalfSex] = useState('');
  const [costKes, setCostKes] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  function openNewModal() {
    setEditingRecord(null);
    setAnimalId(activeAnimals[0]?.id ?? '');
    setEventType('INSEMINATION');
    setEventDate(getNairobiTodayDate());
    setMethod('AI');
    setSireName('');
    setSireBreed('');
    setAiBatchCode('');
    setTechnicianName('');
    setPregnancyResult('POSITIVE');
    setExpectedCalvingDate('');
    setActualCalvingDate('');
    setCalfName('');
    setCalfTagNumber('');
    setCalfSex('');
    setCostKes('');
    setNotes('');
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(rec: BreedingRecordItem) {
    setEditingRecord(rec);
    setAnimalId(rec.animalId);
    setEventType(rec.eventType);
    setEventDate(rec.eventDate);
    setMethod(rec.inseminationMethod ?? 'AI');
    setSireName(rec.sireName ?? '');
    setSireBreed(rec.sireBreed ?? '');
    setAiBatchCode(rec.aiBatchCode ?? '');
    setTechnicianName(rec.technicianName ?? '');
    setPregnancyResult(rec.pregnancyResult ?? 'POSITIVE');
    setExpectedCalvingDate(rec.expectedCalvingDate ?? '');
    setActualCalvingDate(rec.actualCalvingDate ?? '');
    setCalfName(rec.calfName ?? '');
    setCalfTagNumber(rec.calfTagNumber ?? '');
    setCalfSex(rec.calfSex ?? '');
    setCostKes(rec.costKes !== null ? String(rec.costKes) : '');
    setNotes(rec.notes ?? '');
    setFormError(null);
    setModalOpen(true);
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        animalId,
        eventType,
        eventDate,
        inseminationMethod: eventType === 'INSEMINATION' ? method : null,
        sireName: eventType === 'INSEMINATION' ? sireName.trim() || null : null,
        sireBreed: eventType === 'INSEMINATION' ? sireBreed.trim() || null : null,
        aiBatchCode: eventType === 'INSEMINATION' && method === 'AI' ? aiBatchCode.trim() || null : null,
        technicianName: technicianName.trim() || null,
        pregnancyResult: eventType === 'PREGNANCY_CHECK' ? pregnancyResult : null,
        expectedCalvingDate: expectedCalvingDate || null,
        actualCalvingDate:
          eventType === 'CALVING' ? actualCalvingDate || eventDate : actualCalvingDate || null,
        calfName: eventType === 'CALVING' ? calfName.trim() || null : null,
        calfTagNumber: eventType === 'CALVING' ? calfTagNumber.trim() || null : null,
        calfSex: eventType === 'CALVING' ? calfSex.trim() || null : null,
        ...(canViewExpenses ? { costKes: costKes !== '' ? Number(costKes) : null } : {}),
        notes: notes.trim() || null,
      };

      const cow = activeAnimals.find((a) => a.id === animalId);

      if (editingRecord) {
        return executeOfflineAwareMutation({
          farmId,
          entityType: 'BreedingRecord',
          operation: 'UPDATE',
          entityId: editingRecord.id,
          baseVersion: editingRecord.version,
          payload,
          label: `Update breeding: ${editingRecord.animalName} (${eventType})`,
          onlineRequest: () =>
            apiRequest(`/farms/${farmId}/breeding/${editingRecord.id}`, {
              method: 'PATCH',
              body: payload,
            }),
          onOptimisticQueue: async () => {
            const updated: BreedingRecordItem = {
              ...editingRecord,
              eventType,
              eventDate,
              inseminationMethod: payload.inseminationMethod,
              sireName: payload.sireName,
              sireBreed: payload.sireBreed,
              aiBatchCode: payload.aiBatchCode,
              technicianName: payload.technicianName,
              pregnancyResult: payload.pregnancyResult,
              expectedCalvingDate: payload.expectedCalvingDate,
              actualCalvingDate: payload.actualCalvingDate,
              calfName: payload.calfName,
              calfTagNumber: payload.calfTagNumber,
              calfSex: payload.calfSex,
              costKes: canViewExpenses && costKes !== '' ? Number(costKes) : editingRecord.costKes,
              notes: payload.notes,
              version: editingRecord.version + 1,
            };
            await patchCachedEndpoint<{ records: BreedingRecordItem[] }>(
              farmId,
              `/farms/${farmId}/breeding?limit=80`,
              (cur) => ({
                records: (cur?.records ?? []).map((r) => (r.id === editingRecord.id ? updated : r)),
              }),
            );
            queryClient.setQueryData<{ records: BreedingRecordItem[] }>(
              ['breeding-records', farmId],
              (cur) => ({
                records: (cur?.records ?? []).map((r) => (r.id === editingRecord.id ? updated : r)),
              }),
            );
          },
        });
      }

      return executeOfflineAwareMutation({
        farmId,
        entityType: 'BreedingRecord',
        operation: 'CREATE',
        payload,
        label: `Breeding: ${cow?.name ?? 'Cow'} (${eventType})`,
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/breeding`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const autoExpected =
            expectedCalvingDate ||
            (eventType === 'INSEMINATION' ||
            (eventType === 'PREGNANCY_CHECK' && pregnancyResult === 'POSITIVE')
              ? addDaysToDateStr(eventDate, 283)
              : null);
          const optimistic: BreedingRecordItem = {
            id: entityId,
            farmId,
            animalId,
            animalName: cow?.name ?? '',
            animalTag: cow?.tagNumber ?? '',
            animalStatus: cow?.status ?? 'MILKING',
            eventType,
            eventDate,
            breedingStatus:
              eventType === 'HEAT'
                ? 'HEAT_OBSERVED'
                : eventType === 'INSEMINATION'
                  ? 'INSEMINATED'
                  : eventType === 'PREGNANCY_CHECK'
                    ? pregnancyResult === 'POSITIVE'
                      ? 'PREGNANT'
                      : pregnancyResult === 'NEGATIVE'
                        ? 'FAILED'
                        : 'INSEMINATED'
                    : eventType === 'CALVING'
                      ? 'CALVED'
                      : eventType === 'ABORTION'
                        ? 'FAILED'
                        : 'PREGNANT',
            inseminationMethod: payload.inseminationMethod,
            sireName: payload.sireName,
            sireBreed: payload.sireBreed,
            aiBatchCode: payload.aiBatchCode,
            technicianName: payload.technicianName,
            pregnancyResult: payload.pregnancyResult,
            expectedCalvingDate: autoExpected,
            actualCalvingDate: payload.actualCalvingDate,
            daysUntilCalving: null,
            calvingAlertLevel: 'NONE',
            calfSex: payload.calfSex,
            calfTagNumber: payload.calfTagNumber,
            calfName: payload.calfName,
            costKes: canViewExpenses && costKes !== '' ? Number(costKes) : null,
            notes: payload.notes,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ records: BreedingRecordItem[] }>(
            farmId,
            `/farms/${farmId}/breeding?limit=80`,
            (cur) => ({ records: [optimistic, ...(cur?.records ?? [])] }),
          );
          queryClient.setQueryData<{ records: BreedingRecordItem[] }>(
            ['breeding-records', farmId],
            (cur) => ({ records: [optimistic, ...(cur?.records ?? [])] }),
          );
        },
      });
    },
    onSuccess: () => {
      setModalOpen(false);
      setFeedback({
        tone: 'success',
        msg: editingRecord ? t.breeding.updatedMsg : t.breeding.savedMsg,
      });
      queryClient.invalidateQueries({ queryKey: ['breeding-records', farmId] });
      queryClient.invalidateQueries({ queryKey: ['breeding-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['animals', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t.breeding.saveError);
    },
  });

  if (!canView) {
    return (
      <Card className="py-10 text-center space-y-3">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-extrabold text-slate-900">{t.breeding.noAccessTitle}</h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">{t.breeding.noAccessBody}</p>
      </Card>
    );
  }

  const summary = summaryQuery.data;
  const allRecords = recordsQuery.data?.records ?? [];
  const filteredRecords = allRecords.filter((r) => {
    if (filterAnimalId && r.animalId !== filterAnimalId) return false;
    if (filterEventType && r.eventType !== filterEventType) return false;
    return true;
  });

  const autoPreviewDate =
    !editingRecord &&
    !expectedCalvingDate &&
    eventDate &&
    (eventType === 'INSEMINATION' ||
      (eventType === 'PREGNANCY_CHECK' && pregnancyResult === 'POSITIVE'))
      ? addDaysToDateStr(eventDate, 283)
      : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.breeding.title}</h1>
          <p className="text-sm text-slate-600">{t.breeding.subtitle}</p>
        </div>

        {canManage && (
          <Button
            type="button"
            size="md"
            disabled={activeAnimals.length === 0}
            onClick={openNewModal}
          >
            <Plus className="h-4 w-4" />
            {t.breeding.recordEventBtn}
          </Button>
        )}
      </div>

      {feedback && <AlertBanner tone={feedback.tone} message={feedback.msg} />}

      {/* Summary KPIs */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.breeding.pregnantCows}</p>
            <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
              {summary.pregnantCowsCount}
            </p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.breeding.dueWithin30Days}</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-700">
              {summary.dueWithin30DaysCount}
            </p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.breeding.overdueCalvings}</p>
            <p className="mt-1 text-2xl font-extrabold text-red-700">
              {summary.overdueCalvingCount}
            </p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.breeding.recentEvents}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {summary.recentEventsCount}
            </p>
          </Card>
        </div>
      )}

      {/* Calving & Heat Reminders */}
      {summary && (summary.calvingReminders.length > 0 || summary.heatReminders.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {summary.calvingReminders.length > 0 && (
            <Card className="space-y-3 border-amber-200 bg-amber-50/40">
              <div className="flex items-center gap-2">
                <Baby className="h-5 w-5 text-amber-700" />
                <h2 className="text-base font-bold text-slate-900">
                  {t.breeding.calvingRemindersTitle}
                </h2>
              </div>
              <div className="divide-y divide-amber-200/60">
                {summary.calvingReminders.map((rem) => {
                  const tone =
                    rem.calvingAlertLevel === 'OVERDUE'
                      ? 'red'
                      : rem.calvingAlertLevel === 'DUE_SOON'
                        ? 'amber'
                        : 'blue';
                  const daysLabel =
                    rem.daysUntilCalving < 0
                      ? tFmt(t.breeding.overdueByDays, { days: Math.abs(rem.daysUntilCalving) })
                      : rem.daysUntilCalving === 0
                        ? t.breeding.dueToday
                        : tFmt(t.breeding.dueInDays, { days: rem.daysUntilCalving });

                  return (
                    <div
                      key={rem.recordId}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {rem.animalName} ({rem.animalTag})
                        </p>
                        <p className="text-xs text-slate-600">
                          {t.breeding.expectedDate}:{' '}
                          {formatNairobiDate(rem.expectedCalvingDate, locale)}
                        </p>
                      </div>
                      <Badge tone={tone}>
                        {rem.calvingAlertLevel === 'OVERDUE' && (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        {daysLabel}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {summary.heatReminders.length > 0 && (
            <Card className="space-y-3 border-emerald-200 bg-emerald-50/40">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-emerald-700" />
                <h2 className="text-base font-bold text-slate-900">
                  {t.breeding.heatRemindersTitle}
                </h2>
              </div>
              <div className="divide-y divide-emerald-200/60">
                {summary.heatReminders.map((rem) => (
                  <div
                    key={rem.recordId}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {rem.animalName} ({rem.animalTag})
                      </p>
                      <p className="text-xs text-slate-600">
                        {t.breeding.nextHeatDate}:{' '}
                        {formatNairobiDate(rem.nextExpectedHeatDate, locale)}
                      </p>
                    </div>
                    <Badge tone={rem.daysUntilHeat <= 0 ? 'amber' : 'green'}>
                      {rem.daysUntilHeat <= 0
                        ? t.breeding.dueToday
                        : tFmt(t.breeding.dueInDays, { days: rem.daysUntilHeat })}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Filters & Records List */}
      <Card className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">
              {t.breeding.cowLabel}
            </label>
            <select
              value={filterAnimalId}
              onChange={(e) => setFilterAnimalId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
            >
              <option value="">{t.breeding.filterAllCows}</option>
              {activeAnimals.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.tagNumber})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">
              {t.breeding.eventTypeLabel}
            </label>
            <select
              value={filterEventType}
              onChange={(e) => setFilterEventType(e.target.value as BreedingEventType | '')}
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
            >
              <option value="">{t.breeding.filterAllEvents}</option>
              {(Object.keys(t.breeding.eventTypes) as BreedingEventType[]).map((et) => (
                <option key={et} value={et}>
                  {t.breeding.eventTypes[et]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {recordsQuery.isLoading ? (
          <div className="space-y-3">
            <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Heart className="mx-auto h-10 w-10 text-slate-300" />
            <p className="text-sm font-semibold text-slate-600">{t.breeding.emptyRecords}</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredRecords.map((rec) => {
              const statusTone =
                rec.breedingStatus === 'PREGNANT'
                  ? 'green'
                  : rec.breedingStatus === 'CALVED'
                    ? 'blue'
                    : rec.breedingStatus === 'FAILED'
                      ? 'red'
                      : 'amber';

              return (
                <div
                  key={rec.id}
                  className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-extrabold text-slate-900">
                        {rec.animalName} ({rec.animalTag})
                      </p>
                      <Badge tone={statusTone}>{t.breeding.statuses[rec.breedingStatus]}</Badge>
                      <Badge tone="slate">{t.breeding.eventTypes[rec.eventType]}</Badge>
                    </div>

                    <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {formatNairobiDate(rec.eventDate, locale)}
                      </span>
                      {rec.inseminationMethod && (
                        <span>
                          {t.breeding.methods[rec.inseminationMethod]}
                          {rec.sireName ? ` • ${rec.sireName}` : ''}
                          {rec.sireBreed ? ` (${rec.sireBreed})` : ''}
                        </span>
                      )}
                      {rec.pregnancyResult && (
                        <span>{t.breeding.pregResults[rec.pregnancyResult]}</span>
                      )}
                      {rec.expectedCalvingDate && !rec.actualCalvingDate && (
                        <span className="font-semibold text-amber-800">
                          {t.breeding.expectedDate}:{' '}
                          {formatNairobiDate(rec.expectedCalvingDate, locale)}
                        </span>
                      )}
                      {rec.actualCalvingDate && (
                        <span className="font-semibold text-emerald-800">
                          {t.breeding.actualCalvingLabel}:{' '}
                          {formatNairobiDate(rec.actualCalvingDate, locale)}
                          {rec.calfName ? ` • ${rec.calfName}` : ''}
                        </span>
                      )}
                      {canViewExpenses && rec.costKes !== null && (
                        <span className="font-semibold text-slate-800">
                          {formatKes(rec.costKes)}
                        </span>
                      )}
                    </p>

                    {rec.notes && <p className="text-xs text-slate-500">{rec.notes}</p>}
                  </div>

                  {canManage && (
                    <Button
                      type="button"
                      size="md"
                      variant="outline"
                      onClick={() => openEditModal(rec)}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {t.common.edit}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Create / Edit Breeding Record Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="breeding-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[90vh] overflow-y-auto safe-bottom space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="breeding-modal-title" className="text-lg font-extrabold text-slate-900">
                {editingRecord ? t.breeding.editEventTitle : t.breeding.newEventTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && <AlertBanner tone="error" message={formError} />}

            <form
              onSubmit={(e: React.FormEvent) => {
                e.preventDefault();
                setFormError(null);
                saveMutation.mutate();
              }}
              className="space-y-4"
            >
              {!editingRecord && (
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                    {t.breeding.cowLabel}
                  </label>
                  <select
                    value={animalId}
                    onChange={(e) => setAnimalId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {activeAnimals.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.tagNumber})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                    {t.breeding.eventTypeLabel}
                  </label>
                  <select
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value as BreedingEventType)}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {(Object.keys(t.breeding.eventTypes) as BreedingEventType[]).map((et) => (
                      <option key={et} value={et}>
                        {t.breeding.eventTypes[et]}
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label={t.breeding.eventDateLabel}
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  required
                />
              </div>

              {eventType === 'INSEMINATION' && (
                <div className="space-y-3 rounded-xl bg-slate-50 p-3.5">
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                      {t.breeding.methodLabel}
                    </label>
                    <select
                      value={method}
                      onChange={(e) => setMethod(e.target.value as InseminationMethod)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                    >
                      <option value="AI">{t.breeding.methods.AI}</option>
                      <option value="NATURAL_BULL">{t.breeding.methods.NATURAL_BULL}</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label={t.breeding.sireNameLabel}
                      value={sireName}
                      onChange={(e) => setSireName(e.target.value)}
                    />
                    <Input
                      label={t.breeding.sireBreedLabel}
                      value={sireBreed}
                      onChange={(e) => setSireBreed(e.target.value)}
                    />
                  </div>
                  {method === 'AI' && (
                    <Input
                      label={t.breeding.aiBatchLabel}
                      value={aiBatchCode}
                      onChange={(e) => setAiBatchCode(e.target.value)}
                    />
                  )}
                  <Input
                    label={t.breeding.technicianLabel}
                    value={technicianName}
                    onChange={(e) => setTechnicianName(e.target.value)}
                  />
                </div>
              )}

              {eventType === 'PREGNANCY_CHECK' && (
                <div className="space-y-3 rounded-xl bg-slate-50 p-3.5">
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                      {t.breeding.pregnancyResultLabel}
                    </label>
                    <select
                      value={pregnancyResult}
                      onChange={(e) => setPregnancyResult(e.target.value as PregnancyCheckResult)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                    >
                      <option value="POSITIVE">{t.breeding.pregResults.POSITIVE}</option>
                      <option value="NEGATIVE">{t.breeding.pregResults.NEGATIVE}</option>
                      <option value="INCONCLUSIVE">{t.breeding.pregResults.INCONCLUSIVE}</option>
                    </select>
                  </div>
                  <Input
                    label={t.breeding.technicianLabel}
                    value={technicianName}
                    onChange={(e) => setTechnicianName(e.target.value)}
                  />
                </div>
              )}

              {(eventType === 'INSEMINATION' ||
                (eventType === 'PREGNANCY_CHECK' && pregnancyResult === 'POSITIVE')) && (
                <Input
                  label={t.breeding.expectedCalvingLabel}
                  type="date"
                  value={expectedCalvingDate}
                  hint={
                    autoPreviewDate
                      ? `${t.breeding.expectedCalvingHint} (${formatNairobiDate(autoPreviewDate, locale)})`
                      : t.breeding.expectedCalvingHint
                  }
                  onChange={(e) => setExpectedCalvingDate(e.target.value)}
                />
              )}

              {eventType === 'CALVING' && (
                <div className="space-y-3 rounded-xl bg-slate-50 p-3.5">
                  <Input
                    label={t.breeding.actualCalvingLabel}
                    type="date"
                    value={actualCalvingDate || eventDate}
                    onChange={(e) => setActualCalvingDate(e.target.value)}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Input
                      label={t.breeding.calfNameLabel}
                      value={calfName}
                      onChange={(e) => setCalfName(e.target.value)}
                    />
                    <Input
                      label={t.breeding.calfTagLabel}
                      value={calfTagNumber}
                      onChange={(e) => setCalfTagNumber(e.target.value)}
                    />
                    <Input
                      label={t.breeding.calfSexLabel}
                      placeholder="Female / Male"
                      value={calfSex}
                      onChange={(e) => setCalfSex(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {canViewExpenses && (
                <Input
                  label={t.breeding.costLabel}
                  type="number"
                  min="0"
                  step="0.01"
                  value={costKes}
                  onChange={(e) => setCostKes(e.target.value)}
                />
              )}

              <Input
                label={t.breeding.notesLabel}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveMutation.isPending}>
                  {editingRecord ? t.breeding.updateBtn : t.breeding.saveBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
