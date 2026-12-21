import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Edit3,
  ExternalLink,
  HeartPulse,
  MessageSquare,
  Plus,
  ShieldAlert,
  Stethoscope,
  Syringe,
  X,
} from 'lucide-react';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import {
  formatKes,
  formatNairobiDate,
  getNairobiTodayDate,
} from '../lib/formatters';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  AppetiteLevel,
  CowMood,
  HealthCheckInItem,
  HealthReminderStatusData,
  HealthReminderTargetType,
  HealthSummaryData,
  HealthTreatmentItem,
  HealthTreatmentStatus,
  MessagingChannel,
  SendHealthReminderResult,
  VaccinationItem,
  VaccinationScheduleType,
  WaterIntakeLevel,
} from '../types/api';

type TabKey = 'check-ins' | 'treatments' | 'vaccinations';

const MOOD_OPTIONS: CowMood[] = ['HAPPY', 'CALM', 'RESTLESS', 'LETHARGIC', 'DISTRESSED'];
const APPETITE_OPTIONS: AppetiteLevel[] = ['NORMAL', 'REDUCED', 'NONE'];
const WATER_OPTIONS: WaterIntakeLevel[] = ['NORMAL', 'LOW', 'HIGH'];
const TREATMENT_STATUS_OPTIONS: HealthTreatmentStatus[] = ['ONGOING', 'FOLLOW_UP', 'RECOVERED'];

function addDaysToDateStr(dateStr: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const dt = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function HealthPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canCreateCheckIn = perms.has('health.create');
  const canManageHealth = perms.has('health.manage');
  const canViewExpenses = perms.has('expenses.view');

  const reqTab = searchParams.get('tab') as TabKey | null;
  const activeTab: TabKey =
    reqTab === 'treatments' || reqTab === 'vaccinations' ? reqTab : 'check-ins';

  // Queries
  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId),
  });

  const summaryQuery = useQuery({
    queryKey: ['health-summary', farmId],
    queryFn: () => apiRequest<HealthSummaryData>(`/farms/${farmId}/health/summary`),
    enabled: Boolean(farmId),
  });

  const checkInsQuery = useQuery({
    queryKey: ['health-check-ins', farmId],
    queryFn: () =>
      apiRequest<{ checkIns: HealthCheckInItem[] }>(`/farms/${farmId}/health/check-ins?limit=40`),
    enabled: Boolean(farmId) && activeTab === 'check-ins',
  });

  const treatmentsQuery = useQuery({
    queryKey: ['health-treatments', farmId],
    queryFn: () =>
      apiRequest<{ treatments: HealthTreatmentItem[] }>(
        `/farms/${farmId}/health/treatments?limit=50`,
      ),
    enabled: Boolean(farmId) && activeTab === 'treatments',
  });

  const vaccinationsQuery = useQuery({
    queryKey: ['health-vaccinations', farmId],
    queryFn: () =>
      apiRequest<{ vaccinations: VaccinationItem[] }>(
        `/farms/${farmId}/health/vaccinations?limit=50`,
      ),
    enabled: Boolean(farmId) && activeTab === 'vaccinations',
  });

  const animals = animalsQuery.data?.animals ?? [];
  const activeAnimals = animals.filter((a) => a.status !== 'SOLD' && a.status !== 'DECEASED');

  // Daily Check-In form state
  const [checkInAnimalId, setCheckInAnimalId] = useState(searchParams.get('animalId') ?? '');
  const [checkInDate, setCheckInDate] = useState(getNairobiTodayDate());
  const [mood, setMood] = useState<CowMood>('CALM');
  const [appetite, setAppetite] = useState<AppetiteLevel>('NORMAL');
  const [waterIntake, setWaterIntake] = useState<WaterIntakeLevel>('NORMAL');
  const [temperatureC, setTemperatureC] = useState('');
  const [checkInNotes, setCheckInNotes] = useState('');
  const [checkInFeedback, setCheckInFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  useEffect(() => {
    if (!checkInAnimalId && activeAnimals.length > 0) {
      setCheckInAnimalId(activeAnimals[0].id);
    }
  }, [checkInAnimalId, activeAnimals]);

  const createCheckInMutation = useMutation({
    mutationFn: () => {
      const payload = {
        animalId: checkInAnimalId,
        checkInDate,
        mood,
        appetite,
        waterIntake,
        temperatureC: temperatureC !== '' ? Number(temperatureC) : null,
        notes: checkInNotes.trim() || null,
      };
      const animal = activeAnimals.find((a) => a.id === checkInAnimalId);
      const label = animal ? `Health check-in: ${animal.name}` : 'Health check-in';
      return executeOfflineAwareMutation<{ checkIn: HealthCheckInItem }>({
        farmId,
        entityType: 'HealthCheckIn',
        operation: 'CREATE',
        payload,
        label,
        onlineRequest: (entityId) =>
          apiRequest<{ checkIn: HealthCheckInItem }>(`/farms/${farmId}/health/check-ins`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const tempVal = payload.temperatureC;
          const needsAttention =
            mood === 'RESTLESS' ||
            mood === 'LETHARGIC' ||
            mood === 'DISTRESSED' ||
            appetite !== 'NORMAL' ||
            waterIntake === 'LOW' ||
            (tempVal !== null && (tempVal >= 39.5 || tempVal <= 37.5));
          const optimistic: HealthCheckInItem = {
            id: entityId,
            farmId,
            animalId: checkInAnimalId,
            animalName: animal?.name ?? '',
            animalTag: animal?.tagNumber ?? '',
            checkInDate,
            mood,
            appetite,
            waterIntake,
            temperatureC: tempVal,
            needsAttention,
            notes: payload.notes,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ checkIns: HealthCheckInItem[] }>(
            farmId,
            `/farms/${farmId}/health/check-ins?limit=50`,
            (cur) => ({ checkIns: [optimistic, ...(cur?.checkIns ?? [])] }),
          );
          queryClient.setQueryData<{ checkIns: HealthCheckInItem[] }>(
            ['health-check-ins', farmId],
            (cur) => ({ checkIns: [optimistic, ...(cur?.checkIns ?? [])] }),
          );
        },
      });
    },
    onSuccess: () => {
      setTemperatureC('');
      setCheckInNotes('');
      setMood('CALM');
      setAppetite('NORMAL');
      setWaterIntake('NORMAL');
      setCheckInFeedback({ tone: 'success', msg: t.health.checkInSaved });
      queryClient.invalidateQueries({ queryKey: ['health-check-ins', farmId] });
      queryClient.invalidateQueries({ queryKey: ['health-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setCheckInFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.health.checkInError,
      });
    },
  });

  // Treatment modal state
  const [treatmentModalOpen, setTreatmentModalOpen] = useState(false);
  const [editingTreatment, setEditingTreatment] = useState<HealthTreatmentItem | null>(null);
  const [trAnimalId, setTrAnimalId] = useState('');
  const [trCondition, setTrCondition] = useState('');
  const [trSymptoms, setTrSymptoms] = useState('');
  const [trMedication, setTrMedication] = useState('');
  const [trDosage, setTrDosage] = useState('');
  const [trVet, setTrVet] = useState('');
  const [trDate, setTrDate] = useState(getNairobiTodayDate());
  const [trWithdrawalDays, setTrWithdrawalDays] = useState('0');
  const [trWithdrawalEnd, setTrWithdrawalEnd] = useState('');
  const [trStatus, setTrStatus] = useState<HealthTreatmentStatus>('ONGOING');
  const [trCost, setTrCost] = useState('');
  const [trNotes, setTrNotes] = useState('');
  const [trError, setTrError] = useState<string | null>(null);
  const [treatmentFeedback, setTreatmentFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  function openAddTreatment() {
    setEditingTreatment(null);
    setTrAnimalId(activeAnimals[0]?.id ?? '');
    setTrCondition('');
    setTrSymptoms('');
    setTrMedication('');
    setTrDosage('');
    setTrVet('');
    setTrDate(getNairobiTodayDate());
    setTrWithdrawalDays('0');
    setTrWithdrawalEnd('');
    setTrStatus('ONGOING');
    setTrCost('');
    setTrNotes('');
    setTrError(null);
    setTreatmentModalOpen(true);
  }

  function openEditTreatment(tr: HealthTreatmentItem) {
    setEditingTreatment(tr);
    setTrAnimalId(tr.animalId);
    setTrCondition(tr.conditionName);
    setTrSymptoms(tr.symptoms ?? '');
    setTrMedication(tr.medicationName ?? '');
    setTrDosage(tr.dosage ?? '');
    setTrVet(tr.vetName ?? '');
    setTrDate(tr.treatmentDate);
    setTrWithdrawalDays('0');
    setTrWithdrawalEnd(tr.withdrawalEndDate ?? '');
    setTrStatus(tr.status);
    setTrCost(tr.costKes !== null ? String(tr.costKes) : '');
    setTrNotes(tr.notes ?? '');
    setTrError(null);
    setTreatmentModalOpen(true);
  }

  const saveTreatmentMutation = useMutation({
    mutationFn: () => {
      if (editingTreatment) {
        const payload = {
          conditionName: trCondition.trim(),
          symptoms: trSymptoms.trim() || null,
          medicationName: trMedication.trim() || null,
          dosage: trDosage.trim() || null,
          vetName: trVet.trim() || null,
          withdrawalEndDate: trWithdrawalEnd || null,
          status: trStatus,
          ...(canViewExpenses ? { costKes: trCost !== '' ? Number(trCost) : null } : {}),
          notes: trNotes.trim() || null,
        };
        return executeOfflineAwareMutation({
          farmId,
          entityType: 'HealthTreatment',
          operation: 'UPDATE',
          entityId: editingTreatment.id,
          baseVersion: editingTreatment.version,
          payload,
          label: `Update treatment: ${payload.conditionName}`,
          onlineRequest: () =>
            apiRequest(`/farms/${farmId}/health/treatments/${editingTreatment.id}`, {
              method: 'PATCH',
              body: payload,
            }),
          onOptimisticQueue: async () => {
            const updated: HealthTreatmentItem = {
              ...editingTreatment,
              conditionName: payload.conditionName,
              symptoms: payload.symptoms,
              medicationName: payload.medicationName,
              dosage: payload.dosage,
              vetName: payload.vetName,
              withdrawalEndDate: payload.withdrawalEndDate,
              status: payload.status,
              costKes:
                canViewExpenses && trCost !== '' ? Number(trCost) : editingTreatment.costKes,
              notes: payload.notes,
              version: editingTreatment.version + 1,
            };
            await patchCachedEndpoint<{ treatments: HealthTreatmentItem[] }>(
              farmId,
              `/farms/${farmId}/health/treatments?limit=60`,
              (cur) => ({
                treatments: (cur?.treatments ?? []).map((item) =>
                  item.id === editingTreatment.id ? updated : item,
                ),
              }),
            );
            queryClient.setQueryData<{ treatments: HealthTreatmentItem[] }>(
              ['health-treatments', farmId],
              (cur) => ({
                treatments: (cur?.treatments ?? []).map((item) =>
                  item.id === editingTreatment.id ? updated : item,
                ),
              }),
            );
          },
        });
      }
      const withdrawalDaysNum = Number(trWithdrawalDays || 0);
      const payload = {
        animalId: trAnimalId,
        conditionName: trCondition.trim(),
        symptoms: trSymptoms.trim() || null,
        medicationName: trMedication.trim() || null,
        dosage: trDosage.trim() || null,
        vetName: trVet.trim() || null,
        treatmentDate: trDate,
        withdrawalDays: withdrawalDaysNum > 0 ? withdrawalDaysNum : 0,
        status: trStatus,
        ...(canViewExpenses ? { costKes: trCost !== '' ? Number(trCost) : null } : {}),
        notes: trNotes.trim() || null,
      };
      const animal = activeAnimals.find((a) => a.id === trAnimalId);
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'HealthTreatment',
        operation: 'CREATE',
        payload,
        label: `Treatment: ${payload.conditionName}`,
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/health/treatments`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const endDate =
            withdrawalDaysNum > 0 && trDate ? addDaysToDateStr(trDate, withdrawalDaysNum - 1) : null;
          const optimistic: HealthTreatmentItem = {
            id: entityId,
            farmId,
            animalId: trAnimalId,
            animalName: animal?.name ?? '',
            animalTag: animal?.tagNumber ?? '',
            conditionName: payload.conditionName,
            symptoms: payload.symptoms,
            medicationName: payload.medicationName,
            dosage: payload.dosage,
            vetName: payload.vetName,
            treatmentDate: trDate,
            withdrawalEndDate: endDate,
            safeToSellDate: endDate ? addDaysToDateStr(endDate, 1) : null,
            isWithdrawalActive: Boolean(endDate && endDate >= getNairobiTodayDate()),
            withdrawalDaysRemaining: withdrawalDaysNum > 0 ? withdrawalDaysNum : 0,
            status: trStatus,
            costKes: canViewExpenses && trCost !== '' ? Number(trCost) : null,
            notes: payload.notes,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ treatments: HealthTreatmentItem[] }>(
            farmId,
            `/farms/${farmId}/health/treatments?limit=60`,
            (cur) => ({ treatments: [optimistic, ...(cur?.treatments ?? [])] }),
          );
          queryClient.setQueryData<{ treatments: HealthTreatmentItem[] }>(
            ['health-treatments', farmId],
            (cur) => ({ treatments: [optimistic, ...(cur?.treatments ?? [])] }),
          );
        },
      });
    },
    onSuccess: () => {
      setTreatmentModalOpen(false);
      setTreatmentFeedback({
        tone: 'success',
        msg: editingTreatment ? t.health.treatmentUpdated : t.health.treatmentSaved,
      });
      queryClient.invalidateQueries({ queryKey: ['health-treatments', farmId] });
      queryClient.invalidateQueries({ queryKey: ['health-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['milk-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setTrError(err instanceof ApiClientError ? err.message : t.health.treatmentError);
    },
  });

  const markRecoveredMutation = useMutation({
    mutationFn: (treatmentId: string) => {
      const target = (treatmentsQuery.data?.treatments ?? []).find((item) => item.id === treatmentId);
      const payload = { status: 'RECOVERED' as const };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'HealthTreatment',
        operation: 'UPDATE',
        entityId: treatmentId,
        baseVersion: target?.version,
        payload,
        label: `Mark recovered: ${target?.conditionName ?? 'Treatment'}`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/health/treatments/${treatmentId}`, {
            method: 'PATCH',
            body: payload,
          }),
        onOptimisticQueue: async () => {
          await patchCachedEndpoint<{ treatments: HealthTreatmentItem[] }>(
            farmId,
            `/farms/${farmId}/health/treatments?limit=60`,
            (cur) => ({
              treatments: (cur?.treatments ?? []).map((item) =>
                item.id === treatmentId
                  ? { ...item, status: 'RECOVERED', version: item.version + 1 }
                  : item,
              ),
            }),
          );
          queryClient.setQueryData<{ treatments: HealthTreatmentItem[] }>(
            ['health-treatments', farmId],
            (cur) => ({
              treatments: (cur?.treatments ?? []).map((item) =>
                item.id === treatmentId
                  ? { ...item, status: 'RECOVERED', version: item.version + 1 }
                  : item,
              ),
            }),
          );
        },
      });
    },
    onSuccess: () => {
      setTreatmentFeedback({ tone: 'success', msg: t.health.treatmentUpdated });
      queryClient.invalidateQueries({ queryKey: ['health-treatments', farmId] });
      queryClient.invalidateQueries({ queryKey: ['health-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
  });

  // Vaccination modal state
  const [vaccineModalOpen, setVaccineModalOpen] = useState(false);
  const [editingVaccine, setEditingVaccine] = useState<VaccinationItem | null>(null);
  const [vacAnimalId, setVacAnimalId] = useState('');
  const [vacName, setVacName] = useState('');
  const [vacAdminDate, setVacAdminDate] = useState(getNairobiTodayDate());
  const [vacNextDue, setVacNextDue] = useState('');
  const [vacDose, setVacDose] = useState('');
  const [vacBy, setVacBy] = useState('');
  const [vacBatch, setVacBatch] = useState('');
  const [vacScheduleType, setVacScheduleType] = useState<VaccinationScheduleType>('ROUTINE');
  const [vacTargetDisease, setVacTargetDisease] = useState('');
  const [vacTargetAge, setVacTargetAge] = useState('');
  const [vacReason, setVacReason] = useState('');
  const [vacNotes, setVacNotes] = useState('');
  const [vacError, setVacError] = useState<string | null>(null);
  const [vaccineFeedback, setVaccineFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  function openAddVaccine() {
    setEditingVaccine(null);
    setVacAnimalId(activeAnimals[0]?.id ?? '');
    setVacName('');
    setVacAdminDate(getNairobiTodayDate());
    setVacNextDue('');
    setVacDose('');
    setVacBy('');
    setVacBatch('');
    setVacScheduleType('ROUTINE');
    setVacTargetDisease('');
    setVacTargetAge('');
    setVacReason('');
    setVacNotes('');
    setVacError(null);
    setVaccineModalOpen(true);
  }

  function openEditVaccine(v: VaccinationItem) {
    setEditingVaccine(v);
    setVacAnimalId(v.animalId);
    setVacName(v.vaccineName);
    setVacAdminDate(v.administeredDate);
    setVacNextDue(v.nextDueDate ?? '');
    setVacDose(v.dose ?? '');
    setVacBy(v.administeredBy ?? '');
    setVacBatch(v.batchNumber ?? '');
    setVacScheduleType(v.scheduleType ?? 'ROUTINE');
    setVacTargetDisease(v.targetDisease ?? '');
    setVacTargetAge(v.targetAgeLabel ?? '');
    setVacReason(v.reason ?? '');
    setVacNotes(v.notes ?? '');
    setVacError(null);
    setVaccineModalOpen(true);
  }

  const saveVaccineMutation = useMutation({
    mutationFn: () => {
      const payload = {
        vaccineName: vacName.trim(),
        administeredDate: vacAdminDate,
        nextDueDate: vacNextDue || null,
        dose: vacDose.trim() || null,
        administeredBy: vacBy.trim() || null,
        batchNumber: vacBatch.trim() || null,
        scheduleType: vacScheduleType,
        targetDisease: vacTargetDisease.trim() || null,
        targetAgeLabel: vacScheduleType === 'AGE_DRIVEN' ? vacTargetAge.trim() || null : null,
        reason: vacReason.trim() || null,
        notes: vacNotes.trim() || null,
      };
      if (editingVaccine) {
        return executeOfflineAwareMutation({
          farmId,
          entityType: 'Vaccination',
          operation: 'UPDATE',
          entityId: editingVaccine.id,
          baseVersion: editingVaccine.version,
          payload,
          label: `Update vaccine: ${payload.vaccineName}`,
          onlineRequest: () =>
            apiRequest(`/farms/${farmId}/health/vaccinations/${editingVaccine.id}`, {
              method: 'PATCH',
              body: payload,
            }),
          onOptimisticQueue: async () => {
            const updated: VaccinationItem = {
              ...editingVaccine,
              vaccineName: payload.vaccineName,
              administeredDate: payload.administeredDate,
              nextDueDate: payload.nextDueDate,
              dose: payload.dose,
              administeredBy: payload.administeredBy,
              batchNumber: payload.batchNumber,
              notes: payload.notes,
              version: editingVaccine.version + 1,
            };
            await patchCachedEndpoint<{ vaccinations: VaccinationItem[] }>(
              farmId,
              `/farms/${farmId}/health/vaccinations?limit=60`,
              (cur) => ({
                vaccinations: (cur?.vaccinations ?? []).map((item) =>
                  item.id === editingVaccine.id ? updated : item,
                ),
              }),
            );
            queryClient.setQueryData<{ vaccinations: VaccinationItem[] }>(
              ['health-vaccinations', farmId],
              (cur) => ({
                vaccinations: (cur?.vaccinations ?? []).map((item) =>
                  item.id === editingVaccine.id ? updated : item,
                ),
              }),
            );
          },
        });
      }
      const createPayload = { ...payload, animalId: vacAnimalId };
      const animal = activeAnimals.find((a) => a.id === vacAnimalId);
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Vaccination',
        operation: 'CREATE',
        payload: createPayload,
        label: `Vaccination: ${payload.vaccineName}`,
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/health/vaccinations`, {
            method: 'POST',
            body: { ...createPayload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const optimistic: VaccinationItem = {
            id: entityId,
            farmId,
            animalId: vacAnimalId,
            animalName: animal?.name ?? '',
            animalTag: animal?.tagNumber ?? '',
            vaccineName: payload.vaccineName,
            administeredDate: payload.administeredDate,
            nextDueDate: payload.nextDueDate,
            dueStatus: 'UPCOMING',
            daysUntilDue: null,
            dose: payload.dose,
            administeredBy: payload.administeredBy,
            batchNumber: payload.batchNumber,
            notes: payload.notes,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ vaccinations: VaccinationItem[] }>(
            farmId,
            `/farms/${farmId}/health/vaccinations?limit=60`,
            (cur) => ({ vaccinations: [optimistic, ...(cur?.vaccinations ?? [])] }),
          );
          queryClient.setQueryData<{ vaccinations: VaccinationItem[] }>(
            ['health-vaccinations', farmId],
            (cur) => ({ vaccinations: [optimistic, ...(cur?.vaccinations ?? [])] }),
          );
        },
      });
    },
    onSuccess: () => {
      setVaccineModalOpen(false);
      setVaccineFeedback({
        tone: 'success',
        msg: editingVaccine ? t.health.vaccinationUpdated : t.health.vaccinationSaved,
      });
      queryClient.invalidateQueries({ queryKey: ['health-vaccinations', farmId] });
      queryClient.invalidateQueries({ queryKey: ['health-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setVacError(err instanceof ApiClientError ? err.message : t.health.vaccinationError);
    },
  });

  // Health Reminder (SMS / WhatsApp) Modal state
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderTargetType, setReminderTargetType] =
    useState<HealthReminderTargetType>('DIGEST');
  const [reminderTargetId, setReminderTargetId] = useState<string | undefined>(undefined);
  const [reminderTargetLabel, setReminderTargetLabel] = useState<string>('');
  const [reminderChannel, setReminderChannel] = useState<MessagingChannel>('WHATSAPP');
  const [reminderRecipientUserId, setReminderRecipientUserId] = useState<string>('');
  const [reminderCustomPhone, setReminderCustomPhone] = useState<string>('');
  const [reminderLocale, setReminderLocale] = useState<'en' | 'sw'>(locale);
  const [reminderCustomMessage, setReminderCustomMessage] = useState<string>('');
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderResult, setReminderResult] = useState<SendHealthReminderResult | null>(null);
  const [autoCheckMsg, setAutoCheckMsg] = useState<string | null>(null);

  const reminderStatusQuery = useQuery({
    queryKey: ['health-reminder-status', farmId],
    queryFn: () =>
      apiRequest<HealthReminderStatusData>(`/farms/${farmId}/health/reminders/status`),
    enabled: Boolean(farmId) && reminderModalOpen,
  });

  useEffect(() => {
    const recipients = reminderStatusQuery.data?.recipients ?? [];
    if (recipients.length > 0 && !reminderRecipientUserId) {
      setReminderRecipientUserId(recipients[0].userId);
    }
  }, [reminderStatusQuery.data, reminderRecipientUserId]);

  const openReminderModal = (
    targetType: HealthReminderTargetType,
    targetId?: string,
    label?: string,
  ) => {
    setReminderTargetType(targetType);
    setReminderTargetId(targetId);
    setReminderTargetLabel(label ?? '');
    setReminderLocale(locale);
    setReminderCustomMessage('');
    setReminderError(null);
    setReminderResult(null);
    setReminderModalOpen(true);
  };

  const sendReminderMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ reminder: SendHealthReminderResult }>(
        `/farms/${farmId}/health/reminders/send`,
        {
          method: 'POST',
          body: {
            channel: reminderChannel,
            targetType: reminderTargetType,
            ...(reminderTargetId ? { targetId: reminderTargetId } : {}),
            ...(reminderCustomPhone.trim()
              ? { recipientPhone: reminderCustomPhone.trim() }
              : reminderRecipientUserId
                ? { recipientUserId: reminderRecipientUserId }
                : {}),
            locale: reminderLocale,
            ...(reminderCustomMessage.trim()
              ? { customMessage: reminderCustomMessage.trim() }
              : {}),
          },
        },
      ),
    onSuccess: (res) => {
      setReminderError(null);
      setReminderResult(res.reminder);
      queryClient.invalidateQueries({ queryKey: ['health-reminder-status', farmId] });
    },
    onError: (err) => {
      setReminderError(err instanceof ApiClientError ? err.message : t.health.reminderError);
    },
  });

  const runAutoCheckMutation = useMutation({
    mutationFn: () =>
      apiRequest<{
        checkedCount: number;
        sentCount: number;
        skippedDuplicateCount: number;
      }>(`/farms/${farmId}/health/reminders/run-auto`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setReminderError(null);
      setAutoCheckMsg(
        tFmt(t.health.autoCheckResultMsg, {
          checked: res.checkedCount,
          sent: res.sentCount,
          skipped: res.skippedDuplicateCount,
        }),
      );
      queryClient.invalidateQueries({ queryKey: ['health-reminder-status', farmId] });
    },
    onError: (err) => {
      setReminderError(err instanceof ApiClientError ? err.message : t.health.reminderError);
    },
  });

  const summary = summaryQuery.data;
  const withdrawalDaysInt = Number(trWithdrawalDays || 0);
  const previewEndDate =
    !editingTreatment && withdrawalDaysInt > 0 && trDate
      ? addDaysToDateStr(trDate, withdrawalDaysInt - 1)
      : null;
  const previewSafeDate = previewEndDate ? addDaysToDateStr(previewEndDate, 1) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.health.title}</h1>
          <p className="text-sm text-slate-600">{t.health.subtitle}</p>
        </div>

        {canManageHealth && (
          <div className="flex flex-wrap gap-2">
            {activeAnimals.length > 0 && (
              <>
                <Button type="button" size="md" onClick={openAddTreatment}>
                  <Stethoscope className="h-4 w-4" />
                  {t.health.logTreatmentBtn}
                </Button>
                <Button type="button" size="md" variant="secondary" onClick={openAddVaccine}>
                  <Syringe className="h-4 w-4" />
                  {t.health.logVaccinationBtn}
                </Button>
              </>
            )}
            <Button
              type="button"
              size="md"
              variant="outline"
              onClick={() => openReminderModal('DIGEST')}
            >
              <Bell className="h-4 w-4" />
              {t.health.sendDigestBtn}
            </Button>
          </div>
        )}
      </div>

      {/* Active Milk Withdrawal Alerts */}
      {summary && summary.activeWithdrawals.length > 0 && (
        <div className="space-y-2">
          {summary.activeWithdrawals.map((alert) => (
            <AlertBanner
              key={alert.treatmentId}
              tone="error"
              title={tFmt(t.health.withdrawalBannerTitle, {
                name: alert.animalName,
                tag: alert.animalTag,
              })}
              message={tFmt(t.health.withdrawalBannerMsg, {
                safeDate: formatNairobiDate(alert.safeToSellDate, locale),
                days: alert.daysRemaining,
                condition: alert.conditionName,
                med: alert.medicationName ? ` (${alert.medicationName})` : '',
              })}
            />
          ))}
        </div>
      )}

      {/* Overdue / Due Soon Vaccination Reminders */}
      {summary && summary.vaccinationAlerts.length > 0 && (
        <div className="space-y-2">
          {summary.vaccinationAlerts.slice(0, 3).map((vac) => (
            <AlertBanner
              key={vac.id}
              tone="warning"
              title={tFmt(
                vac.dueStatus === 'OVERDUE'
                  ? t.health.vaccineOverdueBannerTitle
                  : t.health.vaccineDueSoonBannerTitle,
                { name: vac.animalName },
              )}
              message={tFmt(t.health.vaccineAlertMsg, {
                vaccine: vac.vaccineName,
                date: vac.nextDueDate ? formatNairobiDate(vac.nextDueDate, locale) : '',
                tag: vac.animalTag,
              })}
            />
          ))}
        </div>
      )}

      {/* Health Summary KPIs */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className={summary.activeWithdrawalsCount > 0 ? 'border-red-300 bg-red-50/40' : ''}>
            <p className="text-xs font-semibold text-slate-500">{t.health.kpiActiveWithdrawals}</p>
            <p
              className={`mt-1 text-2xl font-extrabold ${
                summary.activeWithdrawalsCount > 0 ? 'text-red-700' : 'text-[#1b6b3a]'
              }`}
            >
              {summary.activeWithdrawalsCount}
            </p>
          </Card>

          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.health.kpiCheckedInToday}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {tFmt(t.health.checkedInRatio, {
                done: summary.checkedInTodayCount,
                total: summary.totalActiveCows,
              })}
            </p>
          </Card>

          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.health.kpiOngoingTreatments}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {summary.ongoingTreatmentsCount}
            </p>
          </Card>

          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.health.kpiDueVaccines}</p>
            <p
              className={`mt-1 text-2xl font-extrabold ${
                summary.overdueVaccinationsCount > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {summary.overdueVaccinationsCount + summary.dueSoonVaccinationsCount}
            </p>
          </Card>
        </div>
      )}

      {/* Section Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'check-ins' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'check-ins'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {t.health.tabCheckIns}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'treatments' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'treatments'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {t.health.tabTreatments}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'vaccinations' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'vaccinations'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {t.health.tabVaccinations}
        </button>
      </div>

      {/* TAB 1: DAILY CHECK-INS */}
      {activeTab === 'check-ins' && (
        <div className="space-y-5">
          {canCreateCheckIn && (
            <Card className="border-2 border-[#1b6b3a]/20">
              <div className="flex items-center gap-2">
                <HeartPulse className="h-5 w-5 text-[#1b6b3a]" />
                <h2 className="text-lg font-extrabold text-slate-900">
                  {t.health.recordCheckInTitle}
                </h2>
              </div>

              {activeAnimals.length === 0 ? (
                <div className="mt-3 space-y-3">
                  <p className="text-sm text-slate-600">{t.health.addCowFirst}</p>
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
                    setCheckInFeedback(null);
                    createCheckInMutation.mutate();
                  }}
                  className="mt-4 space-y-4"
                >
                  {checkInFeedback && (
                    <AlertBanner tone={checkInFeedback.tone} message={checkInFeedback.msg} />
                  )}

                  {/* Single-cow auto-select OR multi-cow dropdown */}
                  {activeAnimals.length === 1 ? (
                    <div className="flex items-center gap-3 rounded-xl bg-[#f6f9f4] px-3.5 py-2.5">
                      <InitialsAvatar name={activeAnimals[0].name} size="sm" />
                      <div>
                        <p className="text-sm font-bold text-slate-900">{activeAnimals[0].name}</p>
                        <p className="text-xs text-slate-500">
                          {tFmt(t.health.autoSelectedTag, { tag: activeAnimals[0].tagNumber })}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="checkin-cow"
                        className="block text-sm font-semibold text-slate-800"
                      >
                        {t.health.selectCowLabel}
                      </label>
                      <select
                        id="checkin-cow"
                        value={checkInAnimalId}
                        onChange={(e) => setCheckInAnimalId(e.target.value)}
                        required
                        className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-semibold text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                      >
                        {activeAnimals.map((cow) => (
                          <option key={cow.id} value={cow.id}>
                            {cow.name} ({cow.tagNumber})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Mood Pills */}
                  <div className="space-y-1.5">
                    <span className="block text-sm font-semibold text-slate-800">
                      {t.health.moodLabel}
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {MOOD_OPTIONS.map((opt) => {
                        const isConcern = opt === 'LETHARGIC' || opt === 'DISTRESSED';
                        const active = mood === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setMood(opt)}
                            className={`min-h-[44px] rounded-xl border-2 px-2 text-xs sm:text-sm font-bold transition-colors ${
                              active
                                ? isConcern
                                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                                  : 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {t.statuses.mood[opt]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Appetite & Water Intake */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <span className="block text-sm font-semibold text-slate-800">
                        {t.health.appetiteLabel}
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {APPETITE_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setAppetite(opt)}
                            className={`min-h-[44px] rounded-xl border-2 text-xs sm:text-sm font-bold ${
                              appetite === opt
                                ? opt === 'NORMAL'
                                  ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                                  : 'border-amber-500 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {t.statuses.appetite[opt]}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="block text-sm font-semibold text-slate-800">
                        {t.health.waterIntakeLabel}
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {WATER_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setWaterIntake(opt)}
                            className={`min-h-[44px] rounded-xl border-2 text-xs sm:text-sm font-bold ${
                              waterIntake === opt
                                ? opt === 'LOW'
                                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                                  : 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {t.statuses.waterIntake[opt]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      label={t.health.checkInDateLabel}
                      type="date"
                      value={checkInDate}
                      onChange={(e) => setCheckInDate(e.target.value)}
                      required
                    />
                    <Input
                      label={t.health.temperatureLabel}
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="34"
                      max="44"
                      placeholder={t.health.temperaturePlaceholder}
                      value={temperatureC}
                      onChange={(e) => setTemperatureC(e.target.value)}
                    />
                  </div>

                  <Input
                    label={t.health.notesLabel}
                    placeholder={t.health.checkInNotesPlaceholder}
                    value={checkInNotes}
                    onChange={(e) => setCheckInNotes(e.target.value)}
                  />

                  <Button
                    type="submit"
                    loading={createCheckInMutation.isPending}
                    className="w-full"
                  >
                    {t.health.saveCheckInBtn}
                  </Button>
                </form>
              )}
            </Card>
          )}

          {/* Recent Check-Ins History */}
          <Card>
            <h2 className="text-base font-bold text-slate-900 mb-3">
              {t.health.recentCheckInsTitle}
            </h2>
            {checkInsQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.health.loadingHealth}</p>
            ) : checkInsQuery.data?.checkIns.length === 0 ? (
              <p className="text-sm text-slate-500">{t.health.noCheckIns}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {checkInsQuery.data?.checkIns.map((ci) => (
                  <div
                    key={ci.id}
                    className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/cows/${ci.animalId}`}
                          className="font-bold text-slate-900 hover:text-[#1b6b3a] hover:underline"
                        >
                          {ci.animalName}
                        </Link>
                        <span className="text-xs font-mono text-slate-500">{ci.animalTag}</span>
                        <Badge tone={ci.needsAttention ? 'amber' : 'green'}>
                          {ci.needsAttention ? (
                            <AlertTriangle className="h-3 w-3" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          {ci.needsAttention ? t.health.needsAttentionBadge : t.health.healthyBadge}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-600">
                        {t.health.moodLabel}: <strong>{t.statuses.mood[ci.mood]}</strong> •{' '}
                        {t.health.appetiteLabel}: <strong>{t.statuses.appetite[ci.appetite]}</strong>{' '}
                        • {t.health.waterIntakeLabel}:{' '}
                        <strong>{t.statuses.waterIntake[ci.waterIntake]}</strong>
                        {ci.temperatureC !== null
                          ? ` • ${tFmt(t.health.tempShort, { temp: ci.temperatureC })}`
                          : ''}
                      </p>
                      <p className="text-xs text-slate-500">
                        {formatNairobiDate(ci.checkInDate, locale)} •{' '}
                        {tFmt(t.health.recordedBy, { name: ci.recordedBy.fullName })}
                      </p>
                      {ci.notes && <p className="text-xs text-slate-700">{ci.notes}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: ILLNESS & TREATMENTS */}
      {activeTab === 'treatments' && (
        <div className="space-y-4">
          {treatmentFeedback && (
            <AlertBanner tone={treatmentFeedback.tone} message={treatmentFeedback.msg} />
          )}

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-base font-bold text-slate-900">{t.health.treatmentsTitle}</h2>
              {canManageHealth && activeAnimals.length > 0 && (
                <Button type="button" size="md" variant="outline" onClick={openAddTreatment}>
                  <Plus className="h-4 w-4" />
                  {t.health.logTreatmentBtn}
                </Button>
              )}
            </div>

            {treatmentsQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.health.loadingHealth}</p>
            ) : treatmentsQuery.data?.treatments.length === 0 ? (
              <p className="text-sm text-slate-500">{t.health.noTreatments}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {treatmentsQuery.data?.treatments.map((tr) => (
                  <div
                    key={tr.id}
                    className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-extrabold text-slate-900">
                          {tr.conditionName}
                        </span>
                        <Badge
                          tone={
                            tr.status === 'RECOVERED'
                              ? 'green'
                              : tr.status === 'FOLLOW_UP'
                                ? 'blue'
                                : 'amber'
                          }
                        >
                          {t.statuses.treatment[tr.status]}
                        </Badge>
                        {tr.isWithdrawalActive && (
                          <Badge tone="red">
                            <ShieldAlert className="h-3 w-3" />
                            {tFmt(t.health.withdrawalActiveBadge, {
                              days: tr.withdrawalDaysRemaining,
                            })}
                          </Badge>
                        )}
                      </div>

                      <p className="text-xs font-semibold text-slate-700">
                        <Link
                          to={`/cows/${tr.animalId}`}
                          className="text-[#1b6b3a] hover:underline"
                        >
                          {tr.animalName}
                        </Link>{' '}
                        ({tr.animalTag}) • {formatNairobiDate(tr.treatmentDate, locale)}
                        {tr.medicationName ? ` • ${tr.medicationName}` : ''}
                        {tr.dosage ? ` (${tr.dosage})` : ''}
                        {tr.vetName ? ` • ${tr.vetName}` : ''}
                        {tr.costKes !== null ? ` • ${formatKes(tr.costKes)}` : ''}
                      </p>

                      {tr.safeToSellDate && (
                        <p
                          className={`text-xs font-medium ${
                            tr.isWithdrawalActive ? 'text-red-700' : 'text-slate-500'
                          }`}
                        >
                          {tFmt(t.health.withdrawalSafeOn, {
                            date: formatNairobiDate(tr.safeToSellDate, locale),
                          })}
                        </p>
                      )}

                      {tr.symptoms && <p className="text-xs text-slate-600">{tr.symptoms}</p>}
                      {tr.notes && <p className="text-xs text-slate-500">{tr.notes}</p>}
                    </div>

                    {canManageHealth && (
                      <div className="flex flex-wrap gap-2">
                        {tr.status !== 'RECOVERED' && (
                          <Button
                            type="button"
                            size="md"
                            variant="secondary"
                            loading={markRecoveredMutation.isPending}
                            onClick={() => markRecoveredMutation.mutate(tr.id)}
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            {t.health.markRecoveredBtn}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="md"
                          variant="outline"
                          onClick={() =>
                            openReminderModal(
                              'TREATMENT',
                              tr.id,
                              `${tr.animalName} (${tr.animalTag}) — ${tr.conditionName}`,
                            )
                          }
                        >
                          <MessageSquare className="h-4 w-4" />
                          {t.health.sendReminderBtn}
                        </Button>
                        <Button
                          type="button"
                          size="md"
                          variant="outline"
                          onClick={() => openEditTreatment(tr)}
                        >
                          <Edit3 className="h-4 w-4" />
                          {t.common.edit}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: VACCINATIONS */}
      {activeTab === 'vaccinations' && (
        <div className="space-y-4">
          {vaccineFeedback && (
            <AlertBanner tone={vaccineFeedback.tone} message={vaccineFeedback.msg} />
          )}

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-base font-bold text-slate-900">{t.health.vaccinationsTitle}</h2>
              {canManageHealth && activeAnimals.length > 0 && (
                <Button type="button" size="md" variant="outline" onClick={openAddVaccine}>
                  <Plus className="h-4 w-4" />
                  {t.health.logVaccinationBtn}
                </Button>
              )}
            </div>

            {vaccinationsQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.health.loadingHealth}</p>
            ) : vaccinationsQuery.data?.vaccinations.length === 0 ? (
              <p className="text-sm text-slate-500">{t.health.noVaccinations}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {vaccinationsQuery.data?.vaccinations.map((v) => (
                  <div
                    key={v.id}
                    className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-extrabold text-slate-900">
                          {v.vaccineName}
                        </span>
                        <Badge
                          tone={
                            v.dueStatus === 'OVERDUE'
                              ? 'red'
                              : v.dueStatus === 'DUE_SOON'
                                ? 'amber'
                                : v.dueStatus === 'UPCOMING'
                                  ? 'green'
                                  : 'slate'
                          }
                        >
                          {t.statuses.vaccinationDue[v.dueStatus]}
                        </Badge>
                        {v.scheduleType && v.scheduleType !== 'ROUTINE' && (
                          <Badge tone="blue">
                            {v.scheduleType === 'AGE_DRIVEN'
                              ? `${t.health.scheduleAgeDriven}${v.targetAgeLabel ? `: ${v.targetAgeLabel}` : ''}`
                              : t.health.scheduleDiseaseDriven}
                          </Badge>
                        )}
                      </div>

                      <p className="text-xs font-semibold text-slate-700">
                        <Link
                          to={`/cows/${v.animalId}`}
                          className="text-[#1b6b3a] hover:underline"
                        >
                          {v.animalName}
                        </Link>{' '}
                        ({v.animalTag}) •{' '}
                        {tFmt(t.health.givenOn, {
                          date: formatNairobiDate(v.administeredDate, locale),
                        })}
                        {v.nextDueDate
                          ? ` • ${tFmt(t.health.nextDueOn, {
                              date: formatNairobiDate(v.nextDueDate, locale),
                            })}`
                          : ''}
                      </p>

                      {(v.targetDisease || v.reason) && (
                        <p className="text-xs text-slate-600">
                          {[v.targetDisease, v.reason].filter(Boolean).join(' — ')}
                        </p>
                      )}

                      {(v.dose || v.administeredBy || v.batchNumber) && (
                        <p className="text-xs text-slate-500">
                          {[v.dose, v.administeredBy, v.batchNumber].filter(Boolean).join(' • ')}
                        </p>
                      )}
                      {v.notes && <p className="text-xs text-slate-600">{v.notes}</p>}
                    </div>

                    {canManageHealth && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="md"
                          variant="outline"
                          onClick={() =>
                            openReminderModal(
                              'VACCINATION',
                              v.id,
                              `${v.animalName} (${v.animalTag}) — ${v.vaccineName}`,
                            )
                          }
                        >
                          <MessageSquare className="h-4 w-4" />
                          {t.health.sendReminderBtn}
                        </Button>
                        <Button
                          type="button"
                          size="md"
                          variant="outline"
                          onClick={() => openEditVaccine(v)}
                        >
                          <Edit3 className="h-4 w-4" />
                          {t.common.edit}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Add / Edit Treatment Modal */}
      {treatmentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="treatment-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="treatment-modal-title" className="text-lg font-extrabold text-slate-900">
                {editingTreatment
                  ? tFmt(t.health.treatmentModalEditTitle, { name: editingTreatment.animalName })
                  : t.health.treatmentModalAddTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setTreatmentModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {trError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={trError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setTrError(null);
                saveTreatmentMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              {!editingTreatment && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="tr-cow"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.health.selectCowLabel}
                  </label>
                  <select
                    id="tr-cow"
                    value={trAnimalId}
                    onChange={(e) => setTrAnimalId(e.target.value)}
                    required
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {activeAnimals.map((cow) => (
                      <option key={cow.id} value={cow.id}>
                        {cow.name} ({cow.tagNumber})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <Input
                label={t.health.conditionLabel}
                placeholder={t.health.conditionPlaceholder}
                value={trCondition}
                onChange={(e) => setTrCondition(e.target.value)}
                required
              />

              <Input
                label={t.health.symptomsLabel}
                placeholder={t.health.symptomsPlaceholder}
                value={trSymptoms}
                onChange={(e) => setTrSymptoms(e.target.value)}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.health.medicationLabel}
                  placeholder={t.health.medicationPlaceholder}
                  value={trMedication}
                  onChange={(e) => setTrMedication(e.target.value)}
                />
                <Input
                  label={t.health.dosageLabel}
                  placeholder={t.health.dosagePlaceholder}
                  value={trDosage}
                  onChange={(e) => setTrDosage(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.health.vetNameLabel}
                  placeholder={t.health.vetNamePlaceholder}
                  value={trVet}
                  onChange={(e) => setTrVet(e.target.value)}
                />
                {!editingTreatment ? (
                  <Input
                    label={t.health.treatmentDateLabel}
                    type="date"
                    value={trDate}
                    onChange={(e) => setTrDate(e.target.value)}
                    required
                  />
                ) : (
                  <Input
                    label={t.health.withdrawalEndDateLabel}
                    type="date"
                    value={trWithdrawalEnd}
                    onChange={(e) => setTrWithdrawalEnd(e.target.value)}
                  />
                )}
              </div>

              {!editingTreatment && (
                <div className="space-y-2">
                  <Input
                    label={t.health.withdrawalDaysLabel}
                    type="number"
                    min="0"
                    max="90"
                    value={trWithdrawalDays}
                    onChange={(e) => setTrWithdrawalDays(e.target.value)}
                    hint={t.health.withdrawalDaysHint}
                  />
                  {previewEndDate && previewSafeDate && (
                    <AlertBanner
                      tone="warning"
                      message={tFmt(t.health.withdrawalPreview, {
                        endDate: formatNairobiDate(previewEndDate, locale),
                        safeDate: formatNairobiDate(previewSafeDate, locale),
                      })}
                    />
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="tr-status"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.health.treatmentStatusLabel}
                  </label>
                  <select
                    id="tr-status"
                    value={trStatus}
                    onChange={(e) => setTrStatus(e.target.value as HealthTreatmentStatus)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {TREATMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {t.statuses.treatment[opt]}
                      </option>
                    ))}
                  </select>
                </div>

                {canViewExpenses && (
                  <Input
                    label={t.health.costKesLabel}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={t.health.costKesPlaceholder}
                    value={trCost}
                    onChange={(e) => setTrCost(e.target.value)}
                  />
                )}
              </div>

              <Input
                label={t.health.treatmentNotesLabel}
                placeholder={t.health.treatmentNotesPlaceholder}
                value={trNotes}
                onChange={(e) => setTrNotes(e.target.value)}
              />

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setTreatmentModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveTreatmentMutation.isPending} className="flex-1">
                  {editingTreatment ? t.common.saveChanges : t.health.saveTreatmentBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Vaccination Modal */}
      {vaccineModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="vaccine-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="vaccine-modal-title" className="text-lg font-extrabold text-slate-900">
                {editingVaccine
                  ? tFmt(t.health.vaccineModalEditTitle, { name: editingVaccine.animalName })
                  : t.health.vaccineModalAddTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setVaccineModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {vacError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={vacError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setVacError(null);
                saveVaccineMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              {!editingVaccine && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="vac-cow"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.health.selectCowLabel}
                  </label>
                  <select
                    id="vac-cow"
                    value={vacAnimalId}
                    onChange={(e) => setVacAnimalId(e.target.value)}
                    required
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {activeAnimals.map((cow) => (
                      <option key={cow.id} value={cow.id}>
                        {cow.name} ({cow.tagNumber})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <Input
                label={t.health.vaccineNameLabel}
                placeholder={t.health.vaccineNamePlaceholder}
                value={vacName}
                onChange={(e) => setVacName(e.target.value)}
                required
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.health.administeredDateLabel}
                  type="date"
                  value={vacAdminDate}
                  onChange={(e) => setVacAdminDate(e.target.value)}
                  required
                />
                <Input
                  label={t.health.nextDueDateLabel}
                  type="date"
                  value={vacNextDue}
                  onChange={(e) => setVacNextDue(e.target.value)}
                  hint={t.health.autoReminderDueHint}
                />
              </div>

              <div>
                <p className="text-sm font-semibold text-slate-800 mb-1.5">
                  {t.health.scheduleTypeLabel}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { key: 'DISEASE_DRIVEN', label: t.health.scheduleDiseaseDriven },
                      { key: 'AGE_DRIVEN', label: t.health.scheduleAgeDriven },
                      { key: 'ROUTINE', label: t.health.scheduleRoutine },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setVacScheduleType(opt.key)}
                      className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition-colors ${
                        vacScheduleType === opt.key
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <Input
                label={t.health.targetDiseaseLabel}
                placeholder={t.health.targetDiseasePlaceholder}
                value={vacTargetDisease}
                onChange={(e) => setVacTargetDisease(e.target.value)}
              />

              {vacScheduleType === 'AGE_DRIVEN' && (
                <Input
                  label={t.health.targetAgeLabel}
                  placeholder={t.health.targetAgePlaceholder}
                  value={vacTargetAge}
                  onChange={(e) => setVacTargetAge(e.target.value)}
                />
              )}

              <Input
                label={t.health.reasonLabel}
                placeholder={t.health.reasonPlaceholder}
                value={vacReason}
                onChange={(e) => setVacReason(e.target.value)}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.health.doseLabel}
                  placeholder={t.health.dosePlaceholder}
                  value={vacDose}
                  onChange={(e) => setVacDose(e.target.value)}
                />
                <Input
                  label={t.health.administeredByLabel}
                  placeholder={t.health.administeredByPlaceholder}
                  value={vacBy}
                  onChange={(e) => setVacBy(e.target.value)}
                />
              </div>

              <Input
                label={t.health.batchNumberLabel}
                placeholder={t.health.batchNumberPlaceholder}
                value={vacBatch}
                onChange={(e) => setVacBatch(e.target.value)}
              />

              <Input
                label={t.health.notesLabel}
                placeholder={t.health.vaccineNotesPlaceholder}
                value={vacNotes}
                onChange={(e) => setVacNotes(e.target.value)}
              />

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setVaccineModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveVaccineMutation.isPending} className="flex-1">
                  {editingVaccine ? t.common.saveChanges : t.health.saveVaccinationBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Send Health Reminder (SMS / WhatsApp) Modal */}
      {reminderModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reminder-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h2 id="reminder-modal-title" className="text-lg font-extrabold text-slate-900">
                  {t.health.reminderModalTitle}
                </h2>
                {reminderTargetLabel && (
                  <p className="text-xs font-semibold text-slate-600">{reminderTargetLabel}</p>
                )}
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setReminderModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {reminderError && <AlertBanner tone="error" message={reminderError} />}

              {reminderStatusQuery.data && (
                <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700 border border-slate-200">
                  <span>
                    {reminderChannel === 'WHATSAPP'
                      ? reminderStatusQuery.data.capabilities.whatsappConfigured
                        ? tFmt(t.health.reminderGatewayActive, {
                            provider: reminderStatusQuery.data.capabilities.whatsappProvider,
                          })
                        : t.health.reminderGatewayPreview
                      : reminderStatusQuery.data.capabilities.smsConfigured
                        ? tFmt(t.health.reminderGatewayActive, {
                            provider: reminderStatusQuery.data.capabilities.smsProvider,
                          })
                        : t.health.reminderGatewayPreview}
                  </span>
                </div>
              )}

              <div>
                <p className="text-sm font-semibold text-slate-700 mb-1.5">
                  {t.health.reminderChannelLabel}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(['WHATSAPP', 'SMS'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setReminderChannel(ch)}
                      className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition-colors ${
                        reminderChannel === ch
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {ch === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}
                    </button>
                  ))}
                </div>
              </div>

              {(reminderStatusQuery.data?.recipients.length ?? 0) > 0 && (
                <div>
                  <label
                    htmlFor="reminder-recipient-select"
                    className="block text-sm font-semibold text-slate-700 mb-1"
                  >
                    {t.health.reminderRecipientLabel}
                  </label>
                  <select
                    id="reminder-recipient-select"
                    value={reminderRecipientUserId}
                    onChange={(e) => setReminderRecipientUserId(e.target.value)}
                    disabled={Boolean(reminderCustomPhone.trim())}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 disabled:bg-slate-100"
                  >
                    {reminderStatusQuery.data?.recipients.map((r) => (
                      <option key={r.userId} value={r.userId}>
                        {r.fullName} ({r.phone}) — {r.roleName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <Input
                label={t.health.reminderCustomPhoneLabel}
                placeholder={t.health.reminderCustomPhonePlaceholder}
                value={reminderCustomPhone}
                onChange={(e) => setReminderCustomPhone(e.target.value)}
              />

              <div>
                <p className="text-sm font-semibold text-slate-700 mb-1.5">
                  {t.health.reminderLangLabel}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { code: 'en', label: 'English' },
                      { code: 'sw', label: 'Kiswahili' },
                    ] as const
                  ).map((lang) => (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => setReminderLocale(lang.code)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                        reminderLocale === lang.code
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {lang.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="reminder-custom-msg"
                  className="block text-sm font-semibold text-slate-700 mb-1"
                >
                  {t.health.reminderMessageLabel}
                </label>
                <textarea
                  id="reminder-custom-msg"
                  rows={3}
                  placeholder={t.health.reminderMessagePlaceholder}
                  value={reminderCustomMessage}
                  onChange={(e) => setReminderCustomMessage(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              {reminderResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-2.5">
                  <p className="text-xs font-bold text-emerald-900">
                    {reminderResult.mode === 'GATEWAY_SENT'
                      ? tFmt(t.health.reminderSentSuccess, {
                          provider: reminderResult.provider,
                          phone: reminderResult.recipientPhone,
                        })
                      : tFmt(t.health.reminderPreviewReady, {
                          phone: reminderResult.recipientPhone,
                        })}
                  </p>
                  <pre className="whitespace-pre-wrap rounded-lg bg-white p-2.5 text-xs text-slate-800 border border-emerald-100 font-sans">
                    {reminderResult.message}
                  </pre>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={reminderResult.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1b6b3a] px-3 py-2 text-xs font-bold text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t.health.reminderOpenWhatsApp}
                    </a>
                    <a
                      href={reminderResult.smsUrl}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {t.health.reminderOpenSms}
                    </a>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setReminderModalOpen(false)}
                >
                  {t.common.close}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  loading={runAutoCheckMutation.isPending}
                  onClick={() => runAutoCheckMutation.mutate()}
                >
                  {t.health.runAutoCheckBtn}
                </Button>
                <Button
                  type="button"
                  loading={sendReminderMutation.isPending}
                  onClick={() => sendReminderMutation.mutate()}
                  className="flex-1"
                >
                  <Bell className="h-4 w-4" />
                  {t.health.reminderSendNowBtn}
                </Button>
              </div>

              {autoCheckMsg && <AlertBanner tone="info" message={autoCheckMsg} />}

              {(reminderStatusQuery.data?.recentReminders.length ?? 0) > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    {t.health.reminderHistoryTitle}
                  </p>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {reminderStatusQuery.data?.recentReminders.slice(0, 5).map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg bg-slate-50 px-2.5 py-2 text-xs text-slate-700 border border-slate-100"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>
                            {item.channel} → {item.recipientName ?? item.recipientPhone}
                          </span>
                          <div className="flex items-center gap-1">
                            {item.isAutomatic && (
                              <Badge tone="blue">
                                {item.milestone === '1_DAY'
                                  ? t.health.autoBadge1d
                                  : t.health.autoBadge3d}
                              </Badge>
                            )}
                            <Badge tone={item.mode === 'GATEWAY_SENT' ? 'green' : 'slate'}>
                              {item.provider}
                            </Badge>
                          </div>
                        </div>
                        <p className="mt-0.5 text-slate-600 line-clamp-2">{item.messagePreview}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
