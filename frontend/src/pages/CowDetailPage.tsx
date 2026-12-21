import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  Camera,
  Droplets,
  Edit3,
  Mic,
  Moon,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { formatKes, formatLitres, formatNairobiDate } from '../lib/formatters';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalDetailItem,
  AnimalItem,
  AnimalOrigin,
  AnimalStatus,
  FarmAttachmentItem,
} from '../types/api';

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

export function CowDetailPage() {
  const t = useT();
  const navigate = useNavigate();
  const { animalId = '' } = useParams<{ animalId: string }>();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canUpdate = perms.has('animals.update');
  const canArchive = perms.has('animals.archive');
  const canRecordMilk = perms.has('milk.create');

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageFeedback, setPageFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);

  // Photo & Voice Note attachments state
  const [attTitle, setAttTitle] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedAudioMime, setRecordedAudioMime] = useState<string>('audio/webm');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const attachmentsQuery = useQuery({
    queryKey: ['animal-attachments', farmId, animalId],
    queryFn: () =>
      apiRequest<{ attachments: FarmAttachmentItem[] }>(
        `/farms/${farmId}/attachments?targetType=ANIMAL&targetId=${animalId}`,
      ),
    enabled: Boolean(farmId) && Boolean(animalId),
  });

  const addAttachmentMutation = useMutation({
    mutationFn: (payload: {
      category: 'PHOTO' | 'VOICE_NOTE';
      title: string;
      mimeType: string;
      dataUrl: string;
    }) =>
      apiRequest<{ attachment: FarmAttachmentItem }>(`/farms/${farmId}/attachments`, {
        method: 'POST',
        body: {
          targetType: 'ANIMAL',
          targetId: animalId,
          ...payload,
        },
      }),
    onSuccess: () => {
      setAttTitle('');
      setRecordedAudioUrl(null);
      queryClient.invalidateQueries({ queryKey: ['animal-attachments', farmId, animalId] });
    },
    onError: (err) => {
      setPageFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : 'Could not save attachment.',
      });
    },
  });

  const removeAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      apiRequest(`/farms/${farmId}/attachments/${attachmentId}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['animal-attachments', farmId, animalId] });
    },
  });

  function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      addAttachmentMutation.mutate({
        category: 'PHOTO',
        title: attTitle.trim() || file.name,
        mimeType: file.type || 'image/jpeg',
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function startVoiceRecording() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setPageFeedback({ tone: 'error', msg: t.extras.voiceUnsupported });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mime });
        stream.getTracks().forEach((tr) => tr.stop());
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setRecordedAudioMime(mime);
            setRecordedAudioUrl(reader.result);
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setPageFeedback({ tone: 'error', msg: t.extras.voiceUnsupported });
    }
  }

  function stopVoiceRecording() {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
  }

  // Edit form fields
  const [name, setName] = useState('');
  const [tagNumber, setTagNumber] = useState('');
  const [breed, setBreed] = useState('Friesian');
  const [status, setStatus] = useState<AnimalStatus>('MILKING');
  const [origin, setOrigin] = useState<AnimalOrigin>('PURCHASED');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [acquiredDate, setAcquiredDate] = useState('');
  const [purchasePriceKes, setPurchasePriceKes] = useState('');
  const [notes, setNotes] = useState('');

  const detailQuery = useQuery({
    queryKey: ['animal-detail', farmId, animalId],
    queryFn: () =>
      apiRequest<{ animal: AnimalDetailItem }>(`/farms/${farmId}/animals/${animalId}`),
    enabled: Boolean(farmId) && Boolean(animalId),
  });

  const animal = detailQuery.data?.animal;

  function openEditModal(current: AnimalDetailItem) {
    setName(current.name);
    setTagNumber(current.tagNumber);
    setBreed(current.breed);
    setStatus(current.status);
    setOrigin(current.origin);
    setDateOfBirth(current.dateOfBirth ?? '');
    setAcquiredDate(current.acquiredDate ?? '');
    setPurchasePriceKes(
      current.purchasePriceKes !== null ? String(current.purchasePriceKes) : '',
    );
    setNotes(current.notes ?? '');
    setFormError(null);
    setEditModalOpen(true);
  }

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!animal) throw new Error('Cow not loaded');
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

      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Animal',
        operation: 'UPDATE',
        entityId: animal.id,
        baseVersion: animal.version,
        payload,
        label: tFmt(t.cows.syncLabelUpdate, {
          name: payload.name,
          tag: payload.tagNumber,
        }),
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/animals/${animal.id}`, {
            method: 'PATCH',
            body: payload,
          }),
        onOptimisticQueue: async () => {
          const patchDetail = (prev: { animal: AnimalDetailItem } | null | undefined) => {
            if (!prev?.animal) return prev ?? null;
            return {
              animal: {
                ...prev.animal,
                ...payload,
                _pendingSync: true,
              },
            };
          };
          const patchList = (prev: { animals: AnimalItem[] } | null | undefined) => {
            if (!prev?.animals) return prev ?? null;
            return {
              animals: prev.animals.map((a) =>
                a.id === animal.id ? { ...a, ...payload, _pendingSync: true } : a,
              ),
            };
          };

          queryClient.setQueryData<{ animal: AnimalDetailItem }>(
            ['animal-detail', farmId, animalId],
            (prev) => patchDetail(prev) ?? prev,
          );
          queryClient.setQueryData<{ animals: AnimalItem[] }>(['animals', farmId], (prev) =>
            patchList(prev) ?? prev,
          );
          await Promise.all([
            patchCachedEndpoint<{ animal: AnimalDetailItem }>(
              farmId,
              `/farms/${farmId}/animals/${animalId}`,
              (prev) => patchDetail(prev),
            ),
            patchCachedEndpoint<{ animals: AnimalItem[] }>(
              farmId,
              `/farms/${farmId}/animals`,
              (prev) => patchList(prev),
            ),
          ]);
        },
      });
    },
    onSuccess: (outcome) => {
      setEditModalOpen(false);
      if (outcome.queued) {
        setPageFeedback({ tone: 'info', msg: t.cows.savedOffline });
      } else {
        setPageFeedback({ tone: 'success', msg: t.cows.updatedSuccess });
        queryClient.invalidateQueries({ queryKey: ['animal-detail', farmId, animalId] });
        queryClient.invalidateQueries({ queryKey: ['animals', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t.cows.saveError);
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (current: AnimalDetailItem) =>
      executeOfflineAwareMutation({
        farmId,
        entityType: 'Animal',
        operation: 'ARCHIVE',
        entityId: current.id,
        baseVersion: current.version,
        payload: {},
        label: tFmt(t.cows.syncLabelArchive, {
          name: current.name,
          tag: current.tagNumber,
        }),
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/animals/${current.id}/archive`, { method: 'POST' }),
        onOptimisticQueue: async () => {
          const removeFromList = (prev: { animals: AnimalItem[] } | null | undefined) => ({
            animals: (prev?.animals ?? []).filter((a) => a.id !== current.id),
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
        setPageFeedback({ tone: 'info', msg: t.cows.archivedOffline });
      } else {
        queryClient.invalidateQueries({ queryKey: ['animals', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
        navigate('/cows', { replace: true });
      }
    },
    onError: (err) => {
      setPageFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.cows.saveError,
      });
    },
  });

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-6 w-36 animate-pulse rounded-lg bg-slate-200" />
        <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
        <div className="h-52 animate-pulse rounded-2xl bg-white border border-slate-200" />
      </div>
    );
  }

  if (detailQuery.error || !animal) {
    return (
      <div className="space-y-4">
        <Link
          to="/cows"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1b6b3a] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {t.cows.backToCows}
        </Link>
        <AlertBanner
          tone="error"
          message={
            detailQuery.error instanceof Error ? detailQuery.error.message : t.cows.detailLoadError
          }
        />
      </div>
    );
  }

  const isArchived = Boolean(animal.archivedAt);
  const recentMilk = animal.recentMilk ?? [];
  const recentTotalLitres = Number(
    recentMilk.reduce((sum, rec) => sum + rec.quantityLitres, 0).toFixed(2),
  );
  const avgPerSessionLitres =
    recentMilk.length > 0 ? Number((recentTotalLitres / recentMilk.length).toFixed(2)) : 0;

  return (
    <div className="space-y-5">
      <Link
        to="/cows"
        className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1b6b3a] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {t.cows.backToCows}
      </Link>

      {pageFeedback && <AlertBanner tone={pageFeedback.tone} message={pageFeedback.msg} />}

      {/* Cow Hero Profile Card */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <InitialsAvatar name={animal.name} size="lg" tone="green" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-extrabold text-slate-900 truncate">{animal.name}</h1>
                <Badge tone={getStatusTone(animal.status)}>
                  {t.statuses.animal[animal.status]}
                </Badge>
                {isArchived && <Badge tone="slate">{t.cows.archivedBadge}</Badge>}
                {animal._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
              </div>
              <p className="mt-0.5 text-sm font-semibold text-slate-600">
                {t.cows.tagLabel}{' '}
                <span className="font-mono text-slate-900">{animal.tagNumber}</span> •{' '}
                {animal.breed}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#e6f2ea] px-4 py-2.5 text-right">
            <p className="text-xs font-semibold text-[#14532d]">{t.cows.todaysMilk}</p>
            <p className="text-2xl font-extrabold text-[#1b6b3a]">
              {formatLitres(animal.todayLitres ?? 0)}
            </p>
          </div>
        </div>

        {/* Action Row */}
        {!isArchived && (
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
                loading={archiveMutation.isPending}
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
        )}
      </Card>

      {/* Profile Metadata Card */}
      <Card className="space-y-4">
        <h2 className="text-base font-bold text-slate-900">{t.cows.profileDetailsTitle}</h2>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl bg-[#f6f9f4] p-4">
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
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <p className="text-xs font-semibold text-slate-500">{t.cows.notesLabel}</p>
            <p className="mt-0.5 text-sm text-slate-700">{animal.notes}</p>
          </div>
        )}
      </Card>

      {/* Recent Milking History Card */}
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t.cows.recentMilkTitle}</h2>
          {recentMilk.length > 0 && (
            <p className="text-xs text-slate-500 mt-0.5">
              {tFmt(t.cows.recentMilkSubtitle, { count: recentMilk.length })}
            </p>
          )}
        </div>

        {recentMilk.length > 0 && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl bg-[#f6f9f4] p-3">
                <p className="text-xs font-semibold text-slate-500">{t.cows.recentSessionsLabel}</p>
                <p className="mt-0.5 text-lg font-extrabold text-slate-900">{recentMilk.length}</p>
              </div>
              <div className="rounded-xl bg-[#f6f9f4] p-3">
                <p className="text-xs font-semibold text-slate-500">{t.cows.recentTotalLabel}</p>
                <p className="mt-0.5 text-lg font-extrabold text-[#1b6b3a]">
                  {formatLitres(recentTotalLitres)}
                </p>
              </div>
              <div className="rounded-xl bg-[#f6f9f4] p-3">
                <p className="text-xs font-semibold text-slate-500">{t.cows.avgPerSessionLabel}</p>
                <p className="mt-0.5 text-lg font-extrabold text-slate-900">
                  {formatLitres(avgPerSessionLitres)}
                </p>
              </div>
            </div>

            {(() => {
              const byDate = new Map<string, number>();
              for (const rec of recentMilk) {
                byDate.set(rec.recordDate, (byDate.get(rec.recordDate) ?? 0) + rec.quantityLitres);
              }
              const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
              const curveData = sortedDates.map((d, idx) => {
                const start = Math.max(0, idx - 6);
                const slice = sortedDates.slice(start, idx + 1);
                const avg =
                  slice.reduce((sum, key) => sum + (byDate.get(key) ?? 0), 0) / slice.length;
                return {
                  date: d.slice(5),
                  dailyLitres: Number((byDate.get(d) ?? 0).toFixed(2)),
                  rollingAvgLitres: Number(avg.toFixed(2)),
                };
              });
              if (curveData.length < 2) return null;
              return (
                <div className="pt-2">
                  <p className="text-xs font-bold text-slate-700 mb-2">
                    {t.extras.lactationCurveTitle}
                  </p>
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={curveData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Line
                          type="monotone"
                          dataKey="dailyLitres"
                          name={t.extras.lactationDailyLabel}
                          stroke="#1b6b3a"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                        <Line
                          type="monotone"
                          dataKey="rollingAvgLitres"
                          name={t.extras.lactationAvgLabel}
                          stroke="#0284c7"
                          strokeWidth={2}
                          strokeDasharray="4 4"
                          dot={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {recentMilk.length === 0 ? (
          <div className="py-4 text-center space-y-3">
            <p className="text-sm text-slate-500">{t.cows.recentMilkEmpty}</p>
            {!isArchived && canRecordMilk && animal.status === 'MILKING' && (
              <Link
                to={`/milk?animalId=${animal.id}`}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1b6b3a] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#15562e]"
              >
                <Droplets className="h-4 w-4" />
                {t.cows.recordMilk}
              </Link>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentMilk.map((rec) => (
              <div
                key={rec.id}
                className="py-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-extrabold text-[#1b6b3a]">
                      {formatLitres(rec.quantityLitres)}
                    </span>
                    <Badge tone={rec.session === 'MORNING' ? 'amber' : 'blue'}>
                      {rec.session === 'MORNING' ? (
                        <Sun className="h-3 w-3" />
                      ) : (
                        <Moon className="h-3 w-3" />
                      )}
                      {t.statuses.session[rec.session]}
                    </Badge>
                    <span className="text-xs font-semibold text-slate-700">
                      {formatNairobiDate(rec.recordDate, locale)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {tFmt(t.cows.recordedBy, { name: rec.recordedByName })}
                    {rec.homeUseLitres > 0
                      ? ` • ${t.cows.homeShort}: ${formatLitres(rec.homeUseLitres)}`
                      : ''}
                    {rec.soldLitres > 0
                      ? ` • ${t.cows.soldShort}: ${formatLitres(rec.soldLitres)}`
                      : ''}
                    {rec.spoiledLitres > 0
                      ? ` • ${t.cows.spoiledShort}: ${formatLitres(rec.spoiledLitres)}`
                      : ''}
                  </p>
                  {rec.notes && <p className="mt-0.5 text-xs text-slate-600">{rec.notes}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Photos & Voice Notes Card */}
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t.extras.attachmentsTitle}</h2>
          <p className="text-xs text-slate-500">{t.extras.attachmentsSubtitle}</p>
        </div>

        <div className="space-y-3 rounded-xl bg-[#f6f9f4] p-3.5">
          <Input
            label={t.extras.attachmentTitlePlaceholder}
            placeholder={t.extras.attachmentTitlePlaceholder}
            value={attTitle}
            onChange={(e) => setAttTitle(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50">
              <Camera className="h-4 w-4 text-[#1b6b3a]" />
              {t.extras.addPhotoBtn}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handlePhotoSelected}
              />
            </label>

            {!isRecording ? (
              <Button
                type="button"
                size="md"
                variant="outline"
                onClick={() => void startVoiceRecording()}
              >
                <Mic className="h-4 w-4 text-red-600" />
                {t.extras.recordVoiceBtn}
              </Button>
            ) : (
              <Button type="button" size="md" variant="danger" onClick={stopVoiceRecording}>
                <Square className="h-4 w-4" />
                {t.extras.stopRecordingBtn}
              </Button>
            )}
          </div>

          {recordedAudioUrl && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2.5 border border-slate-200">
              <audio controls src={recordedAudioUrl} className="h-8 flex-1" />
              <Button
                type="button"
                size="md"
                loading={addAttachmentMutation.isPending}
                onClick={() =>
                  addAttachmentMutation.mutate({
                    category: 'VOICE_NOTE',
                    title: attTitle.trim() || 'Voice Note',
                    mimeType: recordedAudioMime,
                    dataUrl: recordedAudioUrl,
                  })
                }
              >
                {t.extras.saveVoiceBtn}
              </Button>
            </div>
          )}
        </div>

        {(attachmentsQuery.data?.attachments?.length ?? 0) === 0 ? (
          <p className="text-sm text-slate-500">{t.extras.noAttachments}</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {attachmentsQuery.data?.attachments.map((att) => (
              <div
                key={att.id}
                className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-900 truncate">{att.title}</p>
                  <button
                    type="button"
                    aria-label={t.common.close}
                    onClick={() => removeAttachmentMutation.mutate(att.id)}
                    className="rounded-lg p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {att.category === 'PHOTO' ? (
                  <img
                    src={att.dataUrl}
                    alt={att.title}
                    className="w-full h-40 object-cover rounded-lg border border-slate-100"
                  />
                ) : (
                  <audio controls src={att.dataUrl} className="w-full h-9" />
                )}
                <p className="text-[11px] text-slate-500">
                  {att.recordedBy} • {formatNairobiDate(att.createdAt, locale)}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Edit Cow Modal */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-cow-detail-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="edit-cow-detail-modal-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {tFmt(t.cows.modalEditTitle, { name: animal.name })}
              </h2>
              <button
                type="button"
                aria-label={t.cows.closeModalAria}
                onClick={() => setEditModalOpen(false)}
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
                updateMutation.mutate();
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
                  <label
                    htmlFor="detail-cow-status"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.cows.currentStatusLabel}
                  </label>
                  <select
                    id="detail-cow-status"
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
                  onClick={() => setEditModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={updateMutation.isPending} className="flex-1">
                  {t.common.saveChanges}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
