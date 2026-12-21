import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Check,
  Copy,
  Download,
  Phone,
  Plus,
  Shield,
  Stethoscope,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { formatActionLabel, formatNairobiDateTime } from '../lib/formatters';
import { executeOfflineAwareMutation } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import {
  AuditLogItem,
  CreatedInvitationResponse,
  FarmBackupPayload,
  FarmContactItem,
  FarmContactRole,
  FarmInvitationItem,
  FarmMemberItem,
  FarmMembership,
  FarmRestoreResult,
  UserProfile,
} from '../types/api';

type TabKey = 'farm' | 'team' | 'audit' | 'account';

export function SettingsPage() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const user = useAuthStore((s) => s.user);
  const locale = useAuthStore((s) => s.locale);
  const configurablePermissions = useAuthStore((s) => s.configurablePermissions);
  const updateUser = useAuthStore((s) => s.updateUser);
  const updateMemberships = useAuthStore((s) => s.updateMemberships);
  const activeMembership = useAuthStore((s) => s.getActiveMembership());

  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);
  const canManageFarm = perms.has('farm.manage');
  const canManageUsers = perms.has('users.manage');
  const canViewAudit = perms.has('audit.view');

  // Vet & AI Contact Directory state
  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState<FarmContactRole>('VET');
  const [contactPhone, setContactPhone] = useState('');
  const [contactOrg, setContactOrg] = useState('');

  const contactsQuery = useQuery({
    queryKey: ['farm-contacts', farmId],
    queryFn: () => apiRequest<{ contacts: FarmContactItem[] }>(`/farms/${farmId}/contacts`),
    enabled: Boolean(farmId),
  });

  const saveContactMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/farms/${farmId}/contacts`, {
        method: 'POST',
        body: {
          name: contactName.trim(),
          role: contactRole,
          phone: contactPhone.trim(),
          organization: contactOrg.trim() || null,
        },
      }),
    onSuccess: () => {
      setContactName('');
      setContactPhone('');
      setContactOrg('');
      queryClient.invalidateQueries({ queryKey: ['farm-contacts', farmId] });
    },
  });

  const removeContactMutation = useMutation({
    mutationFn: (contactId: string) =>
      apiRequest(`/farms/${farmId}/contacts/${contactId}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['farm-contacts', farmId] });
    },
  });

  // Full Farm JSON Backup & Restore state
  const [backupFeedback, setBackupFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);

  async function handleDownloadBackup() {
    if (!farmId) return;
    setBackupFeedback(null);
    setIsDownloadingBackup(true);
    try {
      const backup = await apiRequest<FarmBackupPayload>(`/farms/${farmId}/backup`);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moo-farm-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setBackupFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.extras.backupError,
      });
    } finally {
      setIsDownloadingBackup(false);
    }
  }

  const restoreBackupMutation = useMutation({
    mutationFn: (payload: FarmBackupPayload) =>
      apiRequest<FarmRestoreResult>(`/farms/${farmId}/backup/restore`, {
        method: 'POST',
        body: payload,
      }),
    onSuccess: (res) => {
      setBackupFeedback({
        tone: 'success',
        msg: tFmt(t.extras.backupRestoredMsg, {
          animals: res.restored.animals ?? 0,
          customers: res.restored.customers ?? 0,
          feeds: res.restored.feedItems ?? 0,
          tasks: res.restored.farmTasks ?? 0,
          contacts: res.restored.contacts ?? 0,
        }),
      });
      queryClient.invalidateQueries();
    },
    onError: (err) => {
      setBackupFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.extras.backupError,
      });
    },
  });

  function handleRestoreFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result ?? '')) as FarmBackupPayload;
        restoreBackupMutation.mutate(parsed);
      } catch {
        setBackupFeedback({ tone: 'error', msg: t.extras.backupError });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  const defaultTab: TabKey = canManageFarm ? 'farm' : 'account';
  const requestedTab = searchParams.get('tab') as TabKey | null;
  const activeTab: TabKey =
    requestedTab &&
    ((requestedTab === 'farm' && canManageFarm) ||
      (requestedTab === 'team' && canManageUsers) ||
      (requestedTab === 'audit' && canViewAudit) ||
      requestedTab === 'account')
      ? requestedTab
      : defaultTab;

  function selectTab(tab: TabKey) {
    setSearchParams({ tab });
  }

  // Farm Settings Form State
  const [farmName, setFarmName] = useState(activeMembership?.farm.name ?? '');
  const [farmLocation, setFarmLocation] = useState(activeMembership?.farm.location ?? '');
  const [dropThreshold, setDropThreshold] = useState(
    String(activeMembership?.farm.milkDropAlertThresholdPct ?? 20),
  );
  const [baselineDays, setBaselineDays] = useState(
    String(activeMembership?.farm.milkDropBaselineDays ?? 7),
  );
  const [farmFeedback, setFarmFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  // Keep farm form synchronized when active farm switches or updates
  useEffect(() => {
    if (!activeMembership) return;
    setFarmName(activeMembership.farm.name);
    setFarmLocation(activeMembership.farm.location ?? '');
    setDropThreshold(String(activeMembership.farm.milkDropAlertThresholdPct));
    setBaselineDays(String(activeMembership.farm.milkDropBaselineDays));
  }, [
    activeMembership?.farmId,
    activeMembership?.farm.name,
    activeMembership?.farm.location,
    activeMembership?.farm.milkDropAlertThresholdPct,
    activeMembership?.farm.milkDropBaselineDays,
  ]);

  // Archive Farm Modal State
  const [archiveFarmModalOpen, setArchiveFarmModalOpen] = useState(false);
  const [archiveConfirmName, setArchiveConfirmName] = useState('');
  const [archiveFarmError, setArchiveFarmError] = useState<string | null>(null);

  const archiveFarmMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ archived: boolean; farmId: string }>(`/farms/${farmId}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      const archivedName = activeMembership?.farm.name ?? '';
      const list = await apiRequest<{ farms: FarmMembership[] }>('/farms', { skipCache: true });
      setArchiveFarmModalOpen(false);
      setArchiveConfirmName('');
      setArchiveFarmError(null);
      updateMemberships(list.farms);
      queryClient.clear();
      if (list.farms.length === 0) {
        navigate('/create-farm', { replace: true });
      } else {
        setFarmFeedback({
          tone: 'success',
          msg: tFmt(t.settings.farmArchivedSuccess, { name: archivedName }),
        });
      }
    },
    onError: (err) => {
      setArchiveFarmError(err instanceof ApiClientError ? err.message : t.settings.farmArchiveError);
    },
  });

  // Profile Edit State (PATCH /auth/me)
  const [profileFullName, setProfileFullName] = useState(user?.fullName ?? '');
  const [profileFeedback, setProfileFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  useEffect(() => {
    if (user?.fullName !== undefined) {
      setProfileFullName(user.fullName);
    }
  }, [user?.fullName]);

  const updateProfileMutation = useMutation({
    mutationFn: (fullName: string) =>
      apiRequest<{ user: UserProfile }>('/auth/me', {
        method: 'PATCH',
        body: { fullName },
      }),
    onSuccess: (res) => {
      if (res?.user) {
        updateUser(res.user);
      }
      setProfileFeedback({ tone: 'success', msg: t.settings.profileSaved });
    },
    onError: (err) => {
      setProfileFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.settings.profileSaveError,
      });
    },
  });

  const updateFarmMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: farmName,
        location: farmLocation.trim() || null,
        milkDropAlertThresholdPct: Number(dropThreshold),
        milkDropBaselineDays: Number(baselineDays),
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Farm',
        operation: 'UPDATE',
        entityId: farmId,
        payload,
        label: `Update farm settings: ${payload.name}`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}`, {
            method: 'PATCH',
            body: payload,
          }),
        onOptimisticQueue: () => {
          const currentMemberships = useAuthStore.getState().memberships;
          const updated = currentMemberships.map((m) =>
            m.farmId === farmId
              ? {
                  ...m,
                  farm: {
                    ...m.farm,
                    name: payload.name,
                    location: payload.location,
                    milkDropAlertThresholdPct: payload.milkDropAlertThresholdPct,
                    milkDropBaselineDays: payload.milkDropBaselineDays,
                  },
                }
              : m,
          );
          updateMemberships(updated);
        },
      });
    },
    onSuccess: async (outcome) => {
      if (!outcome.queued) {
        const list = await apiRequest<{ farms: FarmMembership[] }>('/farms');
        updateMemberships(list.farms);
      }
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      setFarmFeedback({ tone: 'success', msg: t.settings.farmSaved });
    },
    onError: (err) => {
      setFarmFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.settings.farmSaveError,
      });
    },
  });

  // Team & Invitations Queries
  const membersQuery = useQuery({
    queryKey: ['farm-members', farmId],
    queryFn: () => apiRequest<{ members: FarmMemberItem[] }>(`/farms/${farmId}/members`),
    enabled: Boolean(farmId) && canManageUsers && activeTab === 'team',
  });

  const invitationsQuery = useQuery({
    queryKey: ['farm-invitations', farmId],
    queryFn: () =>
      apiRequest<{ invitations: FarmInvitationItem[] }>(`/farms/${farmId}/members/invitations`),
    enabled: Boolean(farmId) && canManageUsers && activeTab === 'team',
  });

  const auditQuery = useQuery({
    queryKey: ['farm-audit', farmId],
    queryFn: () =>
      apiRequest<{ auditLogs: AuditLogItem[] }>(`/farms/${farmId}/audit-logs?limit=40`),
    enabled: Boolean(farmId) && canViewAudit && activeTab === 'audit',
  });

  // Invite Assistant Form State
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePerms, setInvitePerms] = useState<string[]>([]);
  const [createdInvite, setCreatedInvite] = useState<CreatedInvitationResponse | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const createInviteMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ invitation: CreatedInvitationResponse }>(
        `/farms/${farmId}/members/invitations`,
        {
          method: 'POST',
          body: {
            phone: invitePhone,
            inviteeName: inviteName.trim() || undefined,
            grantedPermissions: invitePerms,
          },
        },
      ),
    onSuccess: (res) => {
      setCreatedInvite(res.invitation);
      setInvitePhone('');
      setInviteName('');
      setInvitePerms([]);
      setInviteError(null);
      queryClient.invalidateQueries({ queryKey: ['farm-invitations', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setInviteError(err instanceof ApiClientError ? err.message : t.settings.inviteError);
    },
  });

  const togglePermMutation = useMutation({
    mutationFn: ({
      membershipId,
      key,
      value,
    }: {
      membershipId: string;
      key: string;
      value: boolean;
    }) =>
      apiRequest(`/farms/${farmId}/members/${membershipId}/permissions`, {
        method: 'PATCH',
        body: { permissions: { [key]: value } },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['farm-members', farmId] });
    },
  });

  const [teamFeedback, setTeamFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);
  const [removingMember, setRemovingMember] = useState<FarmMemberItem | null>(null);
  const [removeMemberError, setRemoveMemberError] = useState<string | null>(null);

  const updateStatusMutation = useMutation({
    mutationFn: ({
      membershipId,
      status,
    }: {
      membershipId: string;
      status: 'ACTIVE' | 'SUSPENDED' | 'REMOVED';
      memberName: string;
    }) =>
      apiRequest(`/farms/${farmId}/members/${membershipId}/status`, {
        method: 'PATCH',
        body: { status },
      }),
    onSuccess: (_res, variables) => {
      queryClient.invalidateQueries({ queryKey: ['farm-members', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-audit', farmId] });

      if (variables.status === 'REMOVED') {
        setRemovingMember(null);
        setRemoveMemberError(null);
        setTeamFeedback({
          tone: 'success',
          msg: tFmt(t.settings.memberRemovedSuccess, { name: variables.memberName }),
        });
      } else if (variables.status === 'SUSPENDED') {
        setTeamFeedback({
          tone: 'success',
          msg: tFmt(t.settings.memberSuspendedSuccess, { name: variables.memberName }),
        });
      } else {
        setTeamFeedback({
          tone: 'success',
          msg: tFmt(t.settings.memberReactivatedSuccess, { name: variables.memberName }),
        });
      }
    },
    onError: (err, variables) => {
      const msg = err instanceof ApiClientError ? err.message : t.settings.memberStatusError;
      if (variables.status === 'REMOVED') {
        setRemoveMemberError(msg);
      } else {
        setTeamFeedback({ tone: 'error', msg });
      }
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (invitationId: string) =>
      apiRequest(`/farms/${farmId}/members/invitations/${invitationId}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['farm-invitations', farmId] });
    },
  });

  async function handleCopyInviteCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  const tabs: { key: TabKey; label: string; visible: boolean }[] = [
    { key: 'farm', label: t.settings.farmTab, visible: canManageFarm },
    { key: 'team', label: t.settings.teamTab, visible: canManageUsers },
    { key: 'audit', label: t.settings.auditTab, visible: canViewAudit },
    { key: 'account', label: t.settings.accountTab, visible: true },
  ];

  const activeRoleLabel = activeMembership
    ? activeMembership.role.code === 'FARM_OWNER'
      ? t.roles.FARM_OWNER
      : t.roles.FARM_ASSISTANT
    : '';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900">{t.settings.title}</h1>
        <p className="text-sm text-slate-600">
          {activeMembership?.farm.name} • {activeRoleLabel}
        </p>
      </div>

      {/* Horizontal Scrollable Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs
          .filter((tab) => tab.visible)
          .map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => selectTab(tab.key)}
              className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
                activeTab === tab.key
                  ? 'bg-[#1b6b3a] text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
      </div>

      {/* TAB 1: FARM PROFILE */}
      {activeTab === 'farm' && canManageFarm && (
        <div className="space-y-4">
          <Card>
            <h2 className="text-lg font-bold text-slate-900">{t.settings.farmDetailsTitle}</h2>
            <p className="text-sm text-slate-500 mt-0.5">{t.settings.timezoneCurrency}</p>

            {farmFeedback && (
              <div className="mt-4">
                <AlertBanner tone={farmFeedback.tone} message={farmFeedback.msg} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setFarmFeedback(null);
                updateFarmMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label={t.settings.farmNameLabel}
                value={farmName}
                onChange={(e) => setFarmName(e.target.value)}
                required
              />

              <Input
                label={t.settings.locationLabel}
                value={farmLocation}
                onChange={(e) => setFarmLocation(e.target.value)}
                placeholder={t.settings.locationPlaceholder}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.settings.dropThresholdLabel}
                  type="number"
                  min={5}
                  max={80}
                  value={dropThreshold}
                  onChange={(e) => setDropThreshold(e.target.value)}
                  hint={t.settings.dropThresholdHint}
                />
                <Input
                  label={t.settings.baselineDaysLabel}
                  type="number"
                  min={3}
                  max={30}
                  value={baselineDays}
                  onChange={(e) => setBaselineDays(e.target.value)}
                  hint={t.settings.baselineDaysHint}
                />
              </div>

              <Button type="submit" loading={updateFarmMutation.isPending}>
                {t.settings.saveFarmBtn}
              </Button>
            </form>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900">{t.settings.multiFarmTitle}</h3>
                <p className="text-sm text-slate-600">{t.settings.multiFarmDesc}</p>
              </div>
              <Link
                to="/create-farm"
                className="inline-flex items-center gap-2 rounded-xl bg-[#e6f2ea] px-4 py-2.5 text-sm font-bold text-[#14532d]"
              >
                <Plus className="h-4 w-4" />
                {t.settings.addAnotherFarm}
              </Link>
            </div>
          </Card>

          <Card className="border-red-200 bg-red-50/30">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="flex items-center gap-2 font-bold text-red-900">
                  <Archive className="h-4 w-4 text-red-600 shrink-0" />
                  {t.settings.archiveFarmTitle}
                </h3>
                <p className="text-sm text-red-800/80 mt-0.5">{t.settings.archiveFarmDesc}</p>
              </div>
              <Button
                type="button"
                size="md"
                variant="danger"
                onClick={() => {
                  setArchiveConfirmName('');
                  setArchiveFarmError(null);
                  setArchiveFarmModalOpen(true);
                }}
              >
                <Archive className="h-4 w-4" />
                {t.settings.archiveFarmBtn}
              </Button>
            </div>
          </Card>

          {/* Vet & AI Contact Directory */}
          <Card className="space-y-4">
            <div className="flex items-center gap-2">
              <Stethoscope className="h-5 w-5 text-[#1b6b3a]" />
              <div>
                <h2 className="text-lg font-bold text-slate-900">{t.extras.contactsTitle}</h2>
                <p className="text-xs text-slate-600">{t.extras.contactsSubtitle}</p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveContactMutation.mutate();
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              <Input
                label={t.extras.contactNameLabel}
                placeholder="Dr. Kamau"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                required
              />
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-1">
                  {t.extras.contactRoleLabel}
                </label>
                <select
                  value={contactRole}
                  onChange={(e) => setContactRole(e.target.value as FarmContactRole)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900"
                >
                  <option value="VET">Veterinarian</option>
                  <option value="AI_TECHNICIAN">AI Technician</option>
                  <option value="AGROVET">Agrovet</option>
                  <option value="TRANSPORTER">Transporter</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <Input
                label={t.customers.phoneLabel}
                type="tel"
                placeholder="0712 345 678"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                required
              />
              <Input
                label={t.extras.contactOrgLabel}
                placeholder="Kiambu Vet Clinic"
                value={contactOrg}
                onChange={(e) => setContactOrg(e.target.value)}
              />
              <div className="sm:col-span-2">
                <Button type="submit" loading={saveContactMutation.isPending}>
                  <Plus className="h-4 w-4" />
                  {t.extras.addContactBtn}
                </Button>
              </div>
            </form>

            {(contactsQuery.data?.contacts?.length ?? 0) === 0 ? (
              <p className="text-sm text-slate-500">{t.extras.noContacts}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {contactsQuery.data?.contacts.map((ct) => (
                  <div
                    key={ct.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">{ct.name}</span>
                        <Badge tone="blue">{ct.role}</Badge>
                      </div>
                      <p className="text-xs text-slate-600">
                        <a
                          href={`tel:${ct.phone}`}
                          className="inline-flex items-center gap-1 font-semibold text-[#1b6b3a] hover:underline"
                        >
                          <Phone className="h-3 w-3" />
                          {ct.phone}
                        </a>
                        {ct.organization ? ` • ${ct.organization}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeContactMutation.mutate(ct.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Full Farm Data Backup & Restore */}
          <Card className="space-y-3">
            <h2 className="text-lg font-bold text-slate-900">{t.extras.backupTitle}</h2>
            <p className="text-sm text-slate-600">{t.extras.backupSubtitle}</p>

            {backupFeedback && (
              <AlertBanner tone={backupFeedback.tone} message={backupFeedback.msg} />
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                loading={isDownloadingBackup}
                onClick={() => void handleDownloadBackup()}
              >
                <Download className="h-4 w-4" />
                {t.extras.downloadBackupBtn}
              </Button>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border-2 border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50">
                <Upload className="h-4 w-4 text-[#1b6b3a]" />
                {t.extras.restoreBackupBtn}
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={handleRestoreFileSelected}
                />
              </label>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: TEAM & ASSISTANTS */}
      {activeTab === 'team' && canManageUsers && (
        <div className="space-y-5">
          {/* Invite Assistant Card */}
          <Card>
            <div className="flex items-center gap-2 mb-1">
              <UserPlus className="h-5 w-5 text-[#1b6b3a]" />
              <h2 className="text-lg font-bold text-slate-900">{t.settings.inviteTitle}</h2>
            </div>
            <p className="text-sm text-slate-600">
              {t.settings.inviteDescPrefix}
              <strong>{t.settings.inviteDescPhone}</strong>
              {t.settings.inviteDescSuffix}
            </p>

            {inviteError && (
              <div className="mt-4">
                <AlertBanner tone="error" message={inviteError} />
              </div>
            )}

            {createdInvite && (
              <div className="mt-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 space-y-2">
                <p className="text-sm font-bold text-emerald-900">
                  {tFmt(t.settings.inviteReady, {
                    name: createdInvite.inviteeName || createdInvite.phone,
                  })}
                </p>
                <p className="text-xs text-emerald-800">
                  {tFmt(t.settings.inviteShareHint, { phone: createdInvite.phone })}
                </p>
                <div className="flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 border border-emerald-200">
                  <span className="font-mono text-2xl font-extrabold tracking-widest text-[#1b6b3a]">
                    {createdInvite.inviteCode}
                  </span>
                  <Button
                    type="button"
                    size="md"
                    variant="secondary"
                    onClick={() => handleCopyInviteCode(createdInvite.inviteCode)}
                  >
                    {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copiedCode ? t.settings.copied : t.settings.copy}
                  </Button>
                </div>
                <p className="text-xs text-emerald-700">
                  {tFmt(t.settings.expiresAt, {
                    date: formatNairobiDateTime(createdInvite.expiresAt, locale),
                  })}
                </p>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setInviteError(null);
                createInviteMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.settings.assistantPhoneLabel}
                  type="tel"
                  placeholder="0712 345 678"
                  value={invitePhone}
                  onChange={(e) => setInvitePhone(e.target.value)}
                  required
                />
                <Input
                  label={t.settings.assistantNameLabel}
                  placeholder={t.settings.assistantNamePlaceholder}
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                />
              </div>

              {configurablePermissions.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-slate-800">
                    {t.settings.extraPermsLabel}
                  </p>
                  <div className="space-y-2">
                    {configurablePermissions.map((perm) => {
                      const checked = invitePerms.includes(perm.key);
                      return (
                        <label
                          key={perm.key}
                          className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 cursor-pointer hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setInvitePerms((prev) =>
                                checked ? prev.filter((k) => k !== perm.key) : [...prev, perm.key],
                              )
                            }
                            className="mt-1 h-4 w-4 accent-[#1b6b3a]"
                          />
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{perm.key}</p>
                            <p className="text-xs text-slate-600">{perm.description}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <Button type="submit" loading={createInviteMutation.isPending}>
                {t.settings.generateInviteBtn}
              </Button>
            </form>
          </Card>

          {/* Active Members List */}
          <Card>
            <h2 className="text-lg font-bold text-slate-900 mb-3">{t.settings.farmTeamTitle}</h2>
            {teamFeedback && (
              <div className="mb-3">
                <AlertBanner tone={teamFeedback.tone} message={teamFeedback.msg} />
              </div>
            )}
            {membersQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.settings.loadingTeam}</p>
            ) : (
              <div className="space-y-4">
                {membersQuery.data?.members.map((member) => {
                  const isAssistant = member.role.code === 'FARM_ASSISTANT';
                  return (
                    <div
                      key={member.membershipId}
                      className="rounded-xl border border-slate-200 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <InitialsAvatar
                            name={member.user.fullName}
                            tone={isAssistant ? 'amber' : 'green'}
                          />
                          <div>
                            <p className="font-bold text-slate-900">{member.user.fullName}</p>
                            <p className="text-xs text-slate-600">{member.user.phone}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Badge tone={isAssistant ? 'amber' : 'green'}>
                            {isAssistant ? t.roles.FARM_ASSISTANT : t.roles.FARM_OWNER}
                          </Badge>
                          <Badge tone={member.status === 'ACTIVE' ? 'green' : 'red'}>
                            {t.statuses.member[member.status]}
                          </Badge>
                        </div>
                      </div>

                      {isAssistant && (
                        <div className="pt-3 border-t border-slate-100 space-y-3">
                          <div className="space-y-2">
                            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              {t.settings.configurablePermsLabel}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {configurablePermissions.map((perm) => {
                                const enabled = Boolean(member.configurablePermissions[perm.key]);
                                return (
                                  <button
                                    key={perm.key}
                                    type="button"
                                    disabled={togglePermMutation.isPending}
                                    onClick={() =>
                                      togglePermMutation.mutate({
                                        membershipId: member.membershipId,
                                        key: perm.key,
                                        value: !enabled,
                                      })
                                    }
                                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                      enabled
                                        ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                                        : 'border-slate-200 bg-white text-slate-600'
                                    }`}
                                  >
                                    {enabled ? t.settings.allowedPrefix : t.settings.offPrefix}
                                    {perm.key}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {member.status === 'ACTIVE' ? (
                              <Button
                                type="button"
                                size="md"
                                variant="outline"
                                loading={
                                  updateStatusMutation.isPending &&
                                  updateStatusMutation.variables?.membershipId ===
                                    member.membershipId &&
                                  updateStatusMutation.variables?.status === 'SUSPENDED'
                                }
                                onClick={() => {
                                  setTeamFeedback(null);
                                  updateStatusMutation.mutate({
                                    membershipId: member.membershipId,
                                    status: 'SUSPENDED',
                                    memberName: member.user.fullName,
                                  });
                                }}
                              >
                                {t.settings.suspendAccess}
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="md"
                                variant="secondary"
                                loading={
                                  updateStatusMutation.isPending &&
                                  updateStatusMutation.variables?.membershipId ===
                                    member.membershipId &&
                                  updateStatusMutation.variables?.status === 'ACTIVE'
                                }
                                onClick={() => {
                                  setTeamFeedback(null);
                                  updateStatusMutation.mutate({
                                    membershipId: member.membershipId,
                                    status: 'ACTIVE',
                                    memberName: member.user.fullName,
                                  });
                                }}
                              >
                                {t.settings.reactivateAccess}
                              </Button>
                            )}

                            <Button
                              type="button"
                              size="md"
                              variant="outline"
                              className="border-red-200 text-red-700 hover:bg-red-50"
                              onClick={() => {
                                setTeamFeedback(null);
                                setRemoveMemberError(null);
                                setRemovingMember(member);
                              }}
                            >
                              <UserMinus className="h-4 w-4" />
                              {t.settings.removeAssistantBtn}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Pending Invitations */}
          <Card>
            <h2 className="text-lg font-bold text-slate-900 mb-3">
              {t.settings.invitationsTitle}
            </h2>
            {invitationsQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.settings.loadingInvitations}</p>
            ) : invitationsQuery.data?.invitations.length === 0 ? (
              <p className="text-sm text-slate-500">{t.settings.noInvitations}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {invitationsQuery.data?.invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {inv.inviteeName || inv.phone}{' '}
                        <span className="text-xs font-normal text-slate-500">({inv.phone})</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {tFmt(t.settings.expiresAt, {
                          date: formatNairobiDateTime(inv.expiresAt, locale),
                        })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          inv.status === 'ACCEPTED'
                            ? 'green'
                            : inv.status === 'PENDING'
                              ? 'amber'
                              : 'slate'
                        }
                      >
                        {t.statuses.invitation[inv.status]}
                      </Badge>
                      {inv.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => revokeInviteMutation.mutate(inv.id)}
                          className="rounded-lg p-2 text-red-600 hover:bg-red-50"
                          title={t.settings.revokeInviteTitle}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: AUDIT LOG */}
      {activeTab === 'audit' && canViewAudit && (
        <Card>
          <h2 className="text-lg font-bold text-slate-900 mb-3">
            {t.settings.auditHistoryTitle}
          </h2>
          {auditQuery.isLoading ? (
            <p className="text-sm text-slate-500">{t.settings.loadingAudit}</p>
          ) : auditQuery.data?.auditLogs.length === 0 ? (
            <p className="text-sm text-slate-500">{t.settings.noActivity}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {auditQuery.data?.auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {formatActionLabel(log.action, locale)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {log.actor
                        ? `${log.actor.fullName} (${log.actor.phone})`
                        : t.common.system}{' '}
                      • {log.entityType}
                    </p>
                  </div>
                  <Badge tone="slate">{formatNairobiDateTime(log.createdAt, locale)}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* TAB 4: MY ACCOUNT */}
      {activeTab === 'account' && user && (
        <div className="space-y-4">
          <Card>
            <div className="flex items-center gap-4">
              <InitialsAvatar name={user.fullName} size="lg" />
              <div>
                <h2 className="text-lg font-bold text-slate-900">{user.fullName}</h2>
                <p className="text-sm text-slate-600">{user.phone}</p>
                {user.email && <p className="text-xs text-slate-500">{user.email}</p>}
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">{t.settings.profileSectionTitle}</h3>

              {profileFeedback && (
                <AlertBanner tone={profileFeedback.tone} message={profileFeedback.msg} />
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = profileFullName.trim();
                  if (trimmed.length < 2) {
                    setProfileFeedback({ tone: 'error', msg: t.settings.profileNameMinError });
                    return;
                  }
                  setProfileFeedback(null);
                  updateProfileMutation.mutate(trimmed);
                }}
                className="space-y-3"
              >
                <Input
                  id="account-full-name"
                  label={t.settings.profileFullNameLabel}
                  placeholder={t.settings.profileFullNamePlaceholder}
                  value={profileFullName}
                  onChange={(e) => setProfileFullName(e.target.value)}
                  minLength={2}
                  maxLength={120}
                  required
                />
                <Button
                  type="submit"
                  size="md"
                  loading={updateProfileMutation.isPending}
                  disabled={
                    profileFullName.trim().length < 2 ||
                    profileFullName.trim() === user.fullName.trim()
                  }
                >
                  {t.settings.saveProfileBtn}
                </Button>
              </form>
            </div>
          </Card>

          <Card>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Shield className="h-5 w-5 text-[#1b6b3a]" />
              {tFmt(t.settings.myPermissionsTitle, {
                farm: activeMembership?.farm.name ?? '',
              })}
            </h3>
            <p className="mt-1 text-xs text-slate-500">{t.settings.myPermissionsSubtitle}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {activeMembership?.permissions.map((perm) => (
                <Badge key={perm} tone="slate">
                  {perm}
                </Badge>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* Archive Farm Confirmation Modal */}
      {archiveFarmModalOpen && activeMembership && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="archive-farm-modal-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="archive-farm-modal-title"
                className="flex items-center gap-2 text-lg font-extrabold text-red-900"
              >
                <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
                {tFmt(t.settings.archiveFarmModalTitle, { name: activeMembership.farm.name })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setArchiveFarmModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <AlertBanner
                tone="warning"
                message={tFmt(t.settings.archiveFarmModalWarning, {
                  name: activeMembership.farm.name,
                })}
              />

              {archiveFarmError && <AlertBanner tone="error" message={archiveFarmError} />}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (
                    archiveConfirmName.trim().toLowerCase() !==
                    activeMembership.farm.name.trim().toLowerCase()
                  ) {
                    return;
                  }
                  setArchiveFarmError(null);
                  archiveFarmMutation.mutate();
                }}
                className="space-y-4"
              >
                <Input
                  id="archive-farm-confirm-input"
                  label={tFmt(t.settings.archiveFarmConfirmLabel, {
                    name: activeMembership.farm.name,
                  })}
                  placeholder={activeMembership.farm.name}
                  value={archiveConfirmName}
                  onChange={(e) => setArchiveConfirmName(e.target.value)}
                  autoComplete="off"
                  required
                />

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={() => setArchiveFarmModalOpen(false)}
                  >
                    {t.common.cancel}
                  </Button>
                  <Button
                    type="submit"
                    variant="danger"
                    className="flex-1"
                    loading={archiveFarmMutation.isPending}
                    disabled={
                      archiveConfirmName.trim().toLowerCase() !==
                      activeMembership.farm.name.trim().toLowerCase()
                    }
                  >
                    {t.settings.archiveFarmConfirmBtn}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Permanently Remove Assistant Confirmation Modal */}
      {removingMember && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-assistant-modal-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="remove-assistant-modal-title"
                className="flex items-center gap-2 text-lg font-extrabold text-red-900"
              >
                <UserMinus className="h-5 w-5 text-red-600 shrink-0" />
                {tFmt(t.settings.removeAssistantModalTitle, {
                  name: removingMember.user.fullName,
                })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setRemovingMember(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <AlertBanner
                tone="warning"
                message={tFmt(t.settings.removeAssistantModalWarning, {
                  name: removingMember.user.fullName,
                  phone: removingMember.user.phone,
                  farm: activeMembership?.farm.name ?? '',
                })}
              />

              {removeMemberError && <AlertBanner tone="error" message={removeMemberError} />}

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setRemovingMember(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  className="flex-1"
                  loading={
                    updateStatusMutation.isPending &&
                    updateStatusMutation.variables?.status === 'REMOVED'
                  }
                  onClick={() => {
                    setRemoveMemberError(null);
                    updateStatusMutation.mutate({
                      membershipId: removingMember.membershipId,
                      status: 'REMOVED',
                      memberName: removingMember.user.fullName,
                    });
                  }}
                >
                  {t.settings.removeAssistantConfirmBtn}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
