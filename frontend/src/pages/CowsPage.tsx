import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Archive, ChevronRight, Droplets, Edit3, Plus, X } from 'lucide-react';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { formatKes, formatLitres, formatNairobiDate } from '../lib/formatters';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import { AnimalItem, AnimalOrigin, AnimalStatus } from '../types/api';

const STATUS_TONES: { value: AnimalStatus; tone: 'green' | 'amber' | 'blue' | 'slate' | 'red' }[] = [
  { value: 'MILKING', tone: 'green' },
  { value: 'PREGNANT', tone: 'blue' },
  { value: 'DRY', tone: 'amber' },
  { value: 'SOLD', tone: 'slate' },
  { value: 'DECEASED', tone: 'red' },
  { value: 'OTHER', tone: 'slate' },
];

function getStatusTone(status: AnimalStatus) {
  return STATUS_TONES.find((s) => s.value === status)?.tone ?? 'slate';
}

export function CowsPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canCreate = perms.has('animals.create');
  const canUpdate = perms.has('animals.update');
  const canArchive = perms.has('animals.archive');
  const canRecordMilk = perms.has('milk.create');

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAnimal, setEditingAnimal] = useState<AnimalItem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageFeedback, setPageFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);

  // Form fields
  const [name, setName] = useState('');
  const [tagNumber, setTagNumber] = useState('');
  const [breed, setBreed] = useState('Friesian');
  const [status, setStatus] = useState<AnimalStatus>('MILKING');
  const [origin, setOrigin] = useState<AnimalOrigin>('PURCHASED');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [acquiredDate, setAcquiredDate] = useState('');
  const [purchasePriceKes, setPurchasePriceKes] = useState('');
  const [notes, setNotes] = useState('');

  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId),
  });

  function openAddModal() {
    setEditingAnimal(null);
    setName('');
    setTagNumber('');
    setBreed('Friesian');
    setStatus('MILKING');
    setOrigin('PURCHASED');
    setDateOfBirth('');
    setAcquiredDate('');
    setPurchasePriceKes('');
    setNotes('');
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(animal: AnimalItem) {
    setEditingAnimal(animal);
    setName(animal.name);
    setTagNumber(animal.tagNumber);
    setBreed(animal.breed);
    setStatus(animal.status);
    setOrigin(animal.origin);
    setDateOfBirth(animal.dateOfBirth ?? '');
    setAcquiredDate(animal.acquiredDate ?? '');
    setPurchasePriceKes(animal.purchasePriceKes !== null ? String(animal.purchasePriceKes) : '');
    setNotes(animal.notes ?? '');
    setFormError(null);
    setModalOpen(true);
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        tagNumber: tagNumber.trim().toUpperCase(),
        breed: breed.trim(),
        status,
        origin,
        dateOfBirth: dateOfBirth || null,
        acquiredDate: acquiredDate || null,
        purchasePriceKes:
          origin === 'PURCHASED' && purchasePriceKes !== '' ? Number(purchasePriceKes) : null,
        notes: notes.trim() || null,
      };

      const isEdit = Boolean(editingAnimal);

      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Animal',
        operation: isEdit ? 'UPDATE' : 'CREATE',
        entityId: editingAnimal?.id,
        baseVersion: editingAnimal?.version,
        payload,
        label: tFmt(isEdit ? t.cows.syncLabelUpdate : t.cows.syncLabelAdd, {
          name: payload.name,
          tag: payload.tagNumber,
        }),
        onlineRequest: (entityId) =>
          editingAnimal
            ? apiRequest(`/farms/${farmId}/animals/${editingAnimal.id}`, {
                method: 'PATCH',
                body: payload,
              })
            : apiRequest(`/farms/${farmId}/animals`, {
                method: 'POST',
                body: { ...payload, id: entityId },
              }),
        onOptimisticQueue: async (entityId) => {
          const applyListUpdate = (prev: { animals: AnimalItem[] } | null | undefined) => {
            const list = prev?.animals ?? [];
            if (editingAnimal) {
              return {
                animals: list.map((a) =>
                  a.id === editingAnimal.id
                    ? { ...a, ...payload, _pendingSync: true }
                    : a,
                ),
              };
            }
            const optimisticCow: AnimalItem = {
              id: entityId,
              farmId,
              name: payload.name,
              tagNumber: payload.tagNumber,
              breed: payload.breed,
              dateOfBirth: payload.dateOfBirth,
              photoUrl: null,
              origin: payload.origin,
              acquiredDate: payload.acquiredDate,
              purchasePriceKes: payload.purchasePriceKes,
              status: payload.status,
              notes: payload.notes,
              archivedAt: null,
              todayLitres: 0,
              version: 1,
              _pendingSync: true,
            };
            return { animals: [...list, optimisticCow] };
          };

          queryClient.setQueryData<{ animals: AnimalItem[] }>(['animals', farmId], (prev) =>
            applyListUpdate(prev),
          );
          await patchCachedEndpoint<{ animals: AnimalItem[] }>(
            farmId,
            `/farms/${farmId}/animals`,
            (prev) => applyListUpdate(prev),
          );
        },
      });
    },
    onSuccess: (outcome) => {
      setModalOpen(false);
      if (outcome.queued) {
        setPageFeedback({
          tone: 'info',
          msg: t.cows.savedOffline,
        });
      } else {
        setPageFeedback({
          tone: 'success',
          msg: editingAnimal ? t.cows.updatedSuccess : t.cows.addedSuccess,
        });
        queryClient.invalidateQueries({ queryKey: ['animals', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t.cows.saveError);
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (animal: AnimalItem) =>
      executeOfflineAwareMutation({
        farmId,
        entityType: 'Animal',
        operation: 'ARCHIVE',
        entityId: animal.id,
        baseVersion: animal.version,
        payload: {},
        label: tFmt(t.cows.syncLabelArchive, {
          name: animal.name,
          tag: animal.tagNumber,
        }),
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/animals/${animal.id}/archive`, { method: 'POST' }),
        onOptimisticQueue: async () => {
          const removeFromList = (prev: { animals: AnimalItem[] } | null | undefined) => ({
            animals: (prev?.animals ?? []).filter((a) => a.id !== animal.id),
          });
          queryClient.setQueryData<{ animals: AnimalItem[] }>(['animals', farmId], (prev) =>
            removeFromList(prev),
          );
          await patchCachedEndpoint<{ animals: AnimalItem[] }>(
            farmId,
            `/farms/${farmId}/animals`,
            (prev) => removeFromList(prev),
          );
        },
      }),
    onSuccess: (outcome) => {
      if (outcome.queued) {
        setPageFeedback({
          tone: 'info',
          msg: t.cows.archivedOffline,
        });
      } else {
        queryClient.invalidateQueries({ queryKey: ['animals', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
  });

  const animals = animalsQuery.data?.animals ?? [];
  const filteredAnimals =
    statusFilter === 'ALL' ? animals : animals.filter((a) => a.status === statusFilter);
  const isSingleCow = animals.length === 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">
            {isSingleCow ? t.cows.titleSingular : t.cows.titlePlural}
          </h1>
          <p className="text-sm text-slate-600">
            {animals.length === 0
              ? t.cows.subtitleEmpty
              : isSingleCow
                ? t.cows.subtitleSingle
                : tFmt(t.cows.subtitleMultiple, { count: animals.length })}
          </p>
        </div>

        {canCreate && (
          <Button type="button" onClick={openAddModal}>
            <Plus className="h-5 w-5" />
            {t.cows.addCow}
          </Button>
        )}
      </div>

      {pageFeedback && <AlertBanner tone={pageFeedback.tone} message={pageFeedback.msg} />}

      {/* Filter pills only needed once there are multiple cows */}
      {animals.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold ${
              statusFilter === 'ALL'
                ? 'bg-[#1b6b3a] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {tFmt(t.cows.allFilter, { count: animals.length })}
          </button>
          {STATUS_TONES.slice(0, 4).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFilter(opt.value)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold ${
                statusFilter === opt.value
                  ? 'bg-[#1b6b3a] text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {t.statuses.animal[opt.value]}
            </button>
          ))}
        </div>
      )}

      {animalsQuery.isLoading ? (
        <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
      ) : animalsQuery.error ? (
        <AlertBanner
          tone="error"
          message={
            animalsQuery.error instanceof Error
              ? animalsQuery.error.message
              : t.cows.loadError
          }
        />
      ) : filteredAnimals.length === 0 ? (
        <Card className="text-center py-10 space-y-3">
          <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-[#e6f2ea] text-[#1b6b3a] text-xl font-extrabold">
            MC
          </div>
          <h2 className="text-lg font-bold text-slate-900">
            {animals.length === 0 ? t.cows.emptyTitle : t.cows.emptyFilterTitle}
          </h2>
          <p className="text-sm text-slate-600 max-w-sm mx-auto">
            {animals.length === 0 ? t.cows.emptyDescription : t.cows.emptyFilterDescription}
          </p>
          {animals.length === 0 && canCreate && (
            <div className="pt-2">
              <Button type="button" onClick={openAddModal}>
                <Plus className="h-5 w-5" />
                {t.cows.addFirstCow}
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div className={isSingleCow ? 'space-y-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
          {filteredAnimals.map((animal) => (
            <Card key={animal.id} className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <Link
                  to={`/cows/${animal.id}`}
                  className="group flex items-center gap-3.5 min-w-0"
                >
                  <InitialsAvatar name={animal.name} size="lg" tone="green" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-extrabold text-slate-900 truncate group-hover:text-[#1b6b3a] transition-colors">
                        {animal.name}
                      </h2>
                      <Badge tone={getStatusTone(animal.status)}>
                        {t.statuses.animal[animal.status]}
                      </Badge>
                      {animal._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
                    </div>
                    <p className="text-sm font-semibold text-slate-600">
                      {t.cows.tagLabel}{' '}
                      <span className="font-mono text-slate-900">{animal.tagNumber}</span> •{' '}
                      {animal.breed}
                    </p>
                  </div>
                </Link>
              </div>

              {/* Quick Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl bg-[#f6f9f4] p-3.5">
                <div>
                  <p className="text-xs font-semibold text-slate-500">{t.cows.todaysMilk}</p>
                  <p className="text-lg font-extrabold text-[#1b6b3a]">
                    {formatLitres(animal.todayLitres ?? 0)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500">{t.cows.origin}</p>
                  <p className="text-sm font-bold text-slate-900">
                    {animal.origin === 'BORN_ON_FARM'
                      ? t.cows.originBornOnFarm
                      : t.cows.originPurchased}
                  </p>
                </div>
                {animal.dateOfBirth && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">{t.cows.dateOfBirth}</p>
                    <p className="text-sm font-bold text-slate-900">
                      {formatNairobiDate(animal.dateOfBirth, locale)}
                    </p>
                  </div>
                )}
                {animal.acquiredDate && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">{t.cows.dateAcquired}</p>
                    <p className="text-sm font-bold text-slate-900">
                      {formatNairobiDate(animal.acquiredDate, locale)}
                    </p>
                  </div>
                )}
                {animal.purchasePriceKes !== null && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">{t.cows.purchasePrice}</p>
                    <p className="text-sm font-bold text-slate-900">
                      {formatKes(animal.purchasePriceKes)}
                    </p>
                  </div>
                )}
              </div>

              {animal.notes && (
                <p className="text-sm text-slate-600 bg-slate-50 rounded-xl px-3.5 py-2.5">
                  {animal.notes}
                </p>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {canRecordMilk && animal.status === 'MILKING' && (
                  <Link
                    to={`/milk?animalId=${animal.id}`}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#1b6b3a] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#15562e]"
                  >
                    <Droplets className="h-4 w-4" />
                    {t.cows.recordMilk}
                  </Link>
                )}

                <Link
                  to={`/cows/${animal.id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#e6f2ea] px-4 py-2.5 text-sm font-bold text-[#14532d] hover:bg-[#d4eadb]"
                >
                  {t.cows.viewDetails}
                  <ChevronRight className="h-4 w-4" />
                </Link>

                {canUpdate && (
                  <Button
                    type="button"
                    size="md"
                    variant="outline"
                    onClick={() => openEditModal(animal)}
                  >
                    <Edit3 className="h-4 w-4" />
                    {t.common.edit}
                  </Button>
                )}

                {canArchive && (
                  <Button
                    type="button"
                    size="md"
                    variant="ghost"
                    onClick={() => {
                      if (
                        window.confirm(
                          tFmt(t.cows.archiveConfirm, {
                            name: animal.name,
                            tag: animal.tagNumber,
                          }),
                        )
                      ) {
                        archiveMutation.mutate(animal);
                      }
                    }}
                  >
                    <Archive className="h-4 w-4" />
                    {t.common.archive}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Add / Edit Cow Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-lg font-extrabold text-slate-900">
                {editingAnimal
                  ? tFmt(t.cows.modalEditTitle, { name: editingAnimal.name })
                  : t.cows.modalAddTitle}
              </h2>
              <button
                type="button"
                aria-label={t.cows.closeModalAria}
                onClick={() => setModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="mt-4">
                <AlertBanner tone="error" message={formError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFormError(null);
                saveMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.cows.cowNameLabel}
                  placeholder={t.cows.cowNamePlaceholder}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                <Input
                  label={t.cows.tagNumberLabel}
                  placeholder={t.cows.tagNumberPlaceholder}
                  value={tagNumber}
                  onChange={(e) => setTagNumber(e.target.value.toUpperCase())}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.cows.breedLabel}
                  placeholder={t.cows.breedPlaceholder}
                  value={breed}
                  onChange={(e) => setBreed(e.target.value)}
                  required
                />

                <div className="space-y-1.5">
                  <label htmlFor="cow-status" className="block text-sm font-semibold text-slate-800">
                    {t.cows.currentStatusLabel}
                  </label>
                  <select
                    id="cow-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as AnimalStatus)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {STATUS_TONES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {t.statuses.animal[opt.value]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">{t.cows.origin}</span>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['PURCHASED', 'BORN_ON_FARM'] as AnimalOrigin[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setOrigin(opt)}
                      className={`min-h-[46px] rounded-xl border-2 text-sm font-bold ${
                        origin === opt
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {opt === 'PURCHASED' ? t.cows.originPurchasedBtn : t.cows.originBornBtn}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.cows.dobOptionalLabel}
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                />
                <Input
                  label={t.cows.acquiredOptionalLabel}
                  type="date"
                  value={acquiredDate}
                  onChange={(e) => setAcquiredDate(e.target.value)}
                />
              </div>

              {origin === 'PURCHASED' && (
                <Input
                  label={t.cows.purchasePriceOptionalLabel}
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder={t.cows.purchasePricePlaceholder}
                  value={purchasePriceKes}
                  onChange={(e) => setPurchasePriceKes(e.target.value)}
                />
              )}

              <Input
                label={t.cows.notesOptionalLabel}
                placeholder={t.cows.notesPlaceholder}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />

              <div className="flex gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveMutation.isPending} className="flex-1">
                  {editingAnimal ? t.common.saveChanges : t.cows.addCow}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
