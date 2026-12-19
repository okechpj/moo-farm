import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Edit3,
  Lock,
  Plus,
  RotateCcw,
  User,
  X,
} from 'lucide-react';
import { AlertBanner, Badge, Button, Card, Input } from '../components/ui';
import { useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { formatNairobiDate, getNairobiTodayDate } from '../lib/formatters';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  FarmTaskCategory,
  FarmTaskItem,
  FarmTaskPriority,
  FarmTaskStatus,
  TasksSummaryData,
} from '../types/api';

export function TasksPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const currentUserId = useAuthStore((s) => s.user?.id ?? '');
  const queryClient = useQueryClient();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canView = perms.has('tasks.view');
  const canComplete = perms.has('tasks.complete');
  const canManage = perms.has('tasks.manage');

  const [statusTab, setStatusTab] = useState<'active' | 'completed' | 'all'>('active');
  const [mineOnly, setMineOnly] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; msg: string } | null>(
    null,
  );

  const summaryQuery = useQuery({
    queryKey: ['tasks-summary', farmId],
    queryFn: () => apiRequest<TasksSummaryData>(`/farms/${farmId}/tasks/summary`),
    enabled: Boolean(farmId) && canView,
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks-list', farmId],
    queryFn: () => apiRequest<{ tasks: FarmTaskItem[] }>(`/farms/${farmId}/tasks?limit=80`),
    enabled: Boolean(farmId) && canView,
  });

  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId) && canView,
  });

  const activeAnimals = (animalsQuery.data?.animals ?? []).filter((a) => !a.archivedAt);
  const assignees = summaryQuery.data?.assignees ?? [];

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<FarmTaskItem | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<FarmTaskCategory>('OTHER');
  const [priority, setPriority] = useState<FarmTaskPriority>('MEDIUM');
  const [status, setStatus] = useState<FarmTaskStatus>('PENDING');
  const [dueDate, setDueDate] = useState(getNairobiTodayDate());
  const [assignedToId, setAssignedToId] = useState('');
  const [animalId, setAnimalId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  function openNewModal() {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setCategory('OTHER');
    setPriority('MEDIUM');
    setStatus('PENDING');
    setDueDate(getNairobiTodayDate());
    setAssignedToId('');
    setAnimalId('');
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(task: FarmTaskItem) {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description ?? '');
    setCategory(task.category);
    setPriority(task.priority);
    setStatus(task.status);
    setDueDate(task.dueDate ?? '');
    setAssignedToId(task.assignedToId ?? '');
    setAnimalId(task.animalId ?? '');
    setFormError(null);
    setModalOpen(true);
  }

  const saveTaskMutation = useMutation({
    mutationFn: () => {
      const payload = {
        title: title.trim(),
        description: description.trim() || null,
        category,
        priority,
        ...(editingTask ? { status } : {}),
        dueDate: dueDate || null,
        assignedToId: assignedToId || null,
        animalId: animalId || null,
      };

      const cow = activeAnimals.find((a) => a.id === animalId);
      const assignee = assignees.find((m) => m.userId === assignedToId);
      const todayStr = getNairobiTodayDate();
      const dueStatus =
        !dueDate || status === 'COMPLETED' || status === 'CANCELLED'
          ? 'NONE'
          : dueDate < todayStr
            ? 'OVERDUE'
            : dueDate === todayStr
              ? 'DUE_TODAY'
              : 'UPCOMING';

      if (editingTask) {
        return executeOfflineAwareMutation({
          farmId,
          entityType: 'FarmTask',
          operation: 'UPDATE',
          entityId: editingTask.id,
          baseVersion: editingTask.version,
          payload,
          label: `Update task: ${payload.title}`,
          onlineRequest: () =>
            apiRequest(`/farms/${farmId}/tasks/${editingTask.id}`, {
              method: 'PATCH',
              body: payload,
            }),
          onOptimisticQueue: async () => {
            const updated: FarmTaskItem = {
              ...editingTask,
              title: payload.title,
              description: payload.description,
              category: payload.category,
              priority: payload.priority,
              status,
              dueDate: payload.dueDate,
              dueStatus,
              animalId: payload.animalId,
              animal: cow ? { id: cow.id, name: cow.name, tagNumber: cow.tagNumber } : null,
              assignedToId: payload.assignedToId,
              assignedTo: assignee ? { id: assignee.userId, fullName: assignee.fullName } : null,
              version: editingTask.version + 1,
            };
            await patchCachedEndpoint<{ tasks: FarmTaskItem[] }>(
              farmId,
              `/farms/${farmId}/tasks?limit=80`,
              (cur) => ({
                tasks: (cur?.tasks ?? []).map((tk) => (tk.id === editingTask.id ? updated : tk)),
              }),
            );
            queryClient.setQueryData<{ tasks: FarmTaskItem[] }>(['tasks-list', farmId], (cur) => ({
              tasks: (cur?.tasks ?? []).map((tk) => (tk.id === editingTask.id ? updated : tk)),
            }));
          },
        });
      }

      return executeOfflineAwareMutation({
        farmId,
        entityType: 'FarmTask',
        operation: 'CREATE',
        payload,
        label: `New task: ${payload.title}`,
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/tasks`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const user = useAuthStore.getState().user;
          const optimistic: FarmTaskItem = {
            id: entityId,
            farmId,
            title: payload.title,
            description: payload.description,
            category: payload.category,
            priority: payload.priority,
            status: 'PENDING',
            dueDate: payload.dueDate,
            dueStatus: !dueDate
              ? 'NONE'
              : dueDate < todayStr
                ? 'OVERDUE'
                : dueDate === todayStr
                  ? 'DUE_TODAY'
                  : 'UPCOMING',
            reminderAt: null,
            animalId: payload.animalId,
            animal: cow ? { id: cow.id, name: cow.name, tagNumber: cow.tagNumber } : null,
            assignedToId: payload.assignedToId,
            assignedTo: assignee ? { id: assignee.userId, fullName: assignee.fullName } : null,
            createdBy: { id: user?.id ?? 'local', fullName: user?.fullName ?? 'You' },
            completedBy: null,
            completedAt: null,
            version: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ tasks: FarmTaskItem[] }>(
            farmId,
            `/farms/${farmId}/tasks?limit=80`,
            (cur) => ({ tasks: [optimistic, ...(cur?.tasks ?? [])] }),
          );
          queryClient.setQueryData<{ tasks: FarmTaskItem[] }>(['tasks-list', farmId], (cur) => ({
            tasks: [optimistic, ...(cur?.tasks ?? [])],
          }));
        },
      });
    },
    onSuccess: () => {
      setModalOpen(false);
      setFeedback({
        tone: 'success',
        msg: editingTask ? t.tasks.updatedMsg : t.tasks.savedMsg,
      });
      queryClient.invalidateQueries({ queryKey: ['tasks-list', farmId] });
      queryClient.invalidateQueries({ queryKey: ['tasks-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t.tasks.saveError);
    },
  });

  const toggleCompleteMutation = useMutation({
    mutationFn: ({ task, completed }: { task: FarmTaskItem; completed: boolean }) =>
      executeOfflineAwareMutation({
        farmId,
        entityType: 'FarmTask',
        operation: 'ARCHIVE',
        entityId: task.id,
        baseVersion: task.version,
        payload: { completed },
        label: `${completed ? 'Complete' : 'Reopen'} task: ${task.title}`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/tasks/${task.id}/complete`, {
            method: 'POST',
            body: { completed },
          }),
        onOptimisticQueue: async () => {
          const user = useAuthStore.getState().user;
          const nextStatus: FarmTaskStatus = completed ? 'COMPLETED' : 'PENDING';
          const updated: FarmTaskItem = {
            ...task,
            status: nextStatus,
            completedBy: completed
              ? { id: user?.id ?? 'local', fullName: user?.fullName ?? 'You' }
              : null,
            completedAt: completed ? new Date().toISOString() : null,
            version: task.version + 1,
          };
          await patchCachedEndpoint<{ tasks: FarmTaskItem[] }>(
            farmId,
            `/farms/${farmId}/tasks?limit=80`,
            (cur) => ({
              tasks: (cur?.tasks ?? []).map((tk) => (tk.id === task.id ? updated : tk)),
            }),
          );
          queryClient.setQueryData<{ tasks: FarmTaskItem[] }>(['tasks-list', farmId], (cur) => ({
            tasks: (cur?.tasks ?? []).map((tk) => (tk.id === task.id ? updated : tk)),
          }));
        },
      }),
    onSuccess: (_res, vars) => {
      setFeedback({
        tone: 'success',
        msg: vars.completed ? t.tasks.completedMsg : t.tasks.reopenedMsg,
      });
      queryClient.invalidateQueries({ queryKey: ['tasks-list', farmId] });
      queryClient.invalidateQueries({ queryKey: ['tasks-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.tasks.saveError,
      });
    },
  });

  if (!canView) {
    return (
      <Card className="py-10 text-center space-y-3">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-extrabold text-slate-900">{t.tasks.noAccessTitle}</h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">{t.tasks.noAccessBody}</p>
      </Card>
    );
  }

  const summary = summaryQuery.data;
  const allTasks = tasksQuery.data?.tasks ?? [];
  const filteredTasks = allTasks.filter((tk) => {
    if (statusTab === 'active' && (tk.status === 'COMPLETED' || tk.status === 'CANCELLED')) {
      return false;
    }
    if (statusTab === 'completed' && tk.status !== 'COMPLETED') {
      return false;
    }
    if (mineOnly && tk.assignedToId !== currentUserId) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.tasks.title}</h1>
          <p className="text-sm text-slate-600">{t.tasks.subtitle}</p>
        </div>

        {canManage && (
          <Button type="button" size="md" onClick={openNewModal}>
            <Plus className="h-4 w-4" />
            {t.tasks.newTaskBtn}
          </Button>
        )}
      </div>

      {feedback && <AlertBanner tone={feedback.tone} message={feedback.msg} />}

      {/* Summary KPIs */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.tasks.pendingCount}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">{summary.pendingCount}</p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.tasks.overdueCount}</p>
            <p className="mt-1 text-2xl font-extrabold text-red-700">{summary.overdueCount}</p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.tasks.dueTodayCount}</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-700">{summary.dueTodayCount}</p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.tasks.assignedToMeCount}</p>
            <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
              {summary.assignedToMeCount}
            </p>
          </Card>
        </div>
      )}

      {/* Reminders & Notifications */}
      {summary && summary.reminders.length > 0 && (
        <Card className="space-y-3 border-amber-200 bg-amber-50/40">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-amber-700" />
            <h2 className="text-base font-bold text-slate-900">{t.tasks.remindersTitle}</h2>
          </div>
          <div className="divide-y divide-amber-200/60">
            {summary.reminders.map((rem) => (
              <div key={rem.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-900">{rem.title}</p>
                  <p className="text-xs text-slate-600">
                    {rem.dueDate ? formatNairobiDate(rem.dueDate, locale) : ''}
                    {rem.assignedTo ? ` • ${rem.assignedTo.fullName}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={rem.dueStatus === 'OVERDUE' ? 'red' : 'amber'}>
                    {rem.dueStatus === 'OVERDUE' ? t.tasks.overdueBadge : t.tasks.dueTodayBadge}
                  </Badge>
                  {canComplete && (
                    <Button
                      type="button"
                      size="md"
                      variant="outline"
                      onClick={() => toggleCompleteMutation.mutate({ task: rem, completed: true })}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {t.tasks.markDoneBtn}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Task List & Filters */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex gap-2">
            {(['active', 'completed', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusTab(tab)}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                  statusTab === tab
                    ? 'bg-[#e6f2ea] text-[#14532d]'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab === 'active'
                  ? t.tasks.tabActive
                  : tab === 'completed'
                    ? t.tasks.tabCompleted
                    : t.tasks.tabAll}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={mineOnly}
              onChange={(e) => setMineOnly(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#1b6b3a] focus:ring-[#1b6b3a]"
            />
            {t.tasks.mineOnlyLabel}
          </label>
        </div>

        {tasksQuery.isLoading ? (
          <div className="space-y-3">
            <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <CheckSquare className="mx-auto h-10 w-10 text-slate-300" />
            <p className="text-sm font-semibold text-slate-600">{t.tasks.emptyTasks}</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredTasks.map((task) => {
              const isCompleted = task.status === 'COMPLETED';
              const priorityTone =
                task.priority === 'URGENT'
                  ? 'red'
                  : task.priority === 'HIGH'
                    ? 'amber'
                    : task.priority === 'MEDIUM'
                      ? 'blue'
                      : 'slate';

              return (
                <div
                  key={task.id}
                  className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p
                        className={`text-sm font-extrabold ${
                          isCompleted ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {task.title}
                      </p>
                      <Badge tone={priorityTone}>{t.tasks.priorities[task.priority]}</Badge>
                      <Badge tone="slate">{t.tasks.categories[task.category]}</Badge>
                      {task.dueStatus === 'OVERDUE' && (
                        <Badge tone="red">{t.tasks.overdueBadge}</Badge>
                      )}
                      {task.dueStatus === 'DUE_TODAY' && (
                        <Badge tone="amber">{t.tasks.dueTodayBadge}</Badge>
                      )}
                    </div>

                    {task.description && (
                      <p className="text-xs text-slate-600">{task.description}</p>
                    )}

                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                      {task.dueDate && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          {formatNairobiDate(task.dueDate, locale)}
                        </span>
                      )}
                      {task.assignedTo && (
                        <span className="inline-flex items-center gap-1">
                          <User className="h-3.5 w-3.5" />
                          {task.assignedTo.fullName}
                        </span>
                      )}
                      {task.animal && (
                        <span>
                          {task.animal.name} ({task.animal.tagNumber})
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {canComplete && (
                      <Button
                        type="button"
                        size="md"
                        variant={isCompleted ? 'outline' : 'primary'}
                        onClick={() =>
                          toggleCompleteMutation.mutate({ task, completed: !isCompleted })
                        }
                      >
                        {isCompleted ? (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            {t.tasks.reopenBtn}
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t.tasks.markDoneBtn}
                          </>
                        )}
                      </Button>
                    )}

                    {canManage && (
                      <Button
                        type="button"
                        size="md"
                        variant="outline"
                        onClick={() => openEditModal(task)}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {t.common.edit}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Create / Edit Task Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[90vh] overflow-y-auto safe-bottom space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="task-modal-title" className="text-lg font-extrabold text-slate-900">
                {editingTask ? t.tasks.editTaskTitle : t.tasks.newTaskTitle}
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
                saveTaskMutation.mutate();
              }}
              className="space-y-4"
            >
              <Input
                label={t.tasks.titleLabel}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                minLength={2}
                maxLength={140}
                required
              />

              <Input
                label={t.tasks.descriptionLabel}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={500}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                    {t.tasks.categoryLabel}
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as FarmTaskCategory)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {(Object.keys(t.tasks.categories) as FarmTaskCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {t.tasks.categories[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                    {t.tasks.priorityLabel}
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as FarmTaskPriority)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {(Object.keys(t.tasks.priorities) as FarmTaskPriority[]).map((p) => (
                      <option key={p} value={p}>
                        {t.tasks.priorities[p]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.tasks.dueDateLabel}
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />

                {editingTask && (
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                      {t.tasks.statusLabel}
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as FarmTaskStatus)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                    >
                      {(Object.keys(t.tasks.statuses) as FarmTaskStatus[]).map((st) => (
                        <option key={st} value={st}>
                          {t.tasks.statuses[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                    {t.tasks.assigneeLabel}
                  </label>
                  <select
                    value={assignedToId}
                    onChange={(e) => setAssignedToId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    <option value="">{t.tasks.unassigned}</option>
                    {assignees.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.fullName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                    {t.tasks.cowLabel}
                  </label>
                  <select
                    value={animalId}
                    onChange={(e) => setAnimalId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    <option value="">{t.tasks.noCow}</option>
                    {activeAnimals.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.tagNumber})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveTaskMutation.isPending}>
                  {editingTask ? t.tasks.updateBtn : t.tasks.saveBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
