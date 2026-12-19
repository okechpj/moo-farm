import { useContext, useEffect, useState } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useT } from '../i18n/translations';
import { apiRequest } from '../lib/apiClient';
import { formatNairobiDateTime } from '../lib/formatters';
import {
  dismissOutboxMutation,
  retryOutboxMutation,
  syncFarmNow,
} from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import { useSyncStore } from '../stores/syncStore';
import { SyncHistoryItem } from '../types/api';
import { AlertBanner, Badge, Button } from './ui';

export function SyncStatusModal() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useContext(QueryClientContext);
  const [activeTab, setActiveTab] = useState<'queue' | 'history'>('queue');

  const isOnline = useAuthStore((s) => s.isOnline);
  const activeFarmId = useAuthStore((s) => s.activeFarmId);
  const items = useSyncStore((s) => s.items);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const lastSyncError = useSyncStore((s) => s.lastSyncError);
  const drawerOpen = useSyncStore((s) => s.drawerOpen);
  const setDrawerOpen = useSyncStore((s) => s.setDrawerOpen);

  const [historyOps, setHistoryOps] = useState<SyncHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);

  useEffect(() => {
    if (!drawerOpen || !activeFarmId || activeTab !== 'history') return;
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(false);
    apiRequest<{ operations: SyncHistoryItem[] }>(`/farms/${activeFarmId}/sync/history?limit=25`)
      .then((res) => {
        if (!cancelled) setHistoryOps(res.operations ?? []);
      })
      .catch(() => {
        if (!cancelled) setHistoryError(true);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drawerOpen, activeFarmId, activeTab, lastSyncedAt]);

  if (!drawerOpen) return null;

  const pendingItems = items.filter((i) => i.status === 'PENDING_SYNC');
  const conflictItems = items.filter((i) => i.status === 'CONFLICT');
  const failedItems = items.filter((i) => i.status === 'SYNC_FAILED');

  async function handleSyncNow() {
    if (!activeFarmId) return;
    await syncFarmNow(activeFarmId, queryClient);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.sync.title}
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[88vh] overflow-y-auto safe-bottom space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t.sync.title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t.sync.lastSynced}:{' '}
              {lastSyncedAt ? formatNairobiDateTime(lastSyncedAt, locale) : t.sync.neverSynced}
            </p>
          </div>
          <button
            type="button"
            aria-label={t.sync.closeQueueAria}
            onClick={() => setDrawerOpen(false)}
            className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Connection + Manual Sync Action */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f6f9f4] p-3.5">
          <div className="flex items-center gap-2">
            <Badge tone={isOnline ? 'green' : 'amber'}>
              {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {isOnline ? t.online : t.offline}
            </Badge>
            <span className="text-xs font-semibold text-slate-600">
              {pendingItems.length} {t.sync.pending}
              {conflictItems.length > 0 ? ` • ${conflictItems.length} ${t.sync.conflicts}` : ''}
              {failedItems.length > 0 ? ` • ${failedItems.length} ${t.sync.failed}` : ''}
            </span>
          </div>

          <Button
            type="button"
            size="md"
            disabled={!isOnline || !activeFarmId || isSyncing}
            loading={isSyncing}
            onClick={handleSyncNow}
          >
            {!isSyncing && <RefreshCw className="h-4 w-4" />}
            {isSyncing ? t.sync.syncing : t.sync.syncNow}
          </Button>
        </div>

        {!isOnline && <AlertBanner tone="info" message={t.sync.offlineHint} />}

        {lastSyncError && <AlertBanner tone="error" message={lastSyncError} />}

        {/* Tab Switcher */}
        <div className="flex gap-2 border-b border-slate-100 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
              activeTab === 'queue'
                ? 'bg-[#e6f2ea] text-[#14532d]'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.sync.queueTab} ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
              activeTab === 'history'
                ? 'bg-[#e6f2ea] text-[#14532d]'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            {t.sync.historyTab}
          </button>
        </div>

        {/* Queue Items */}
        {activeTab === 'queue' ? (
          items.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
              <p className="text-sm font-semibold text-slate-700">{t.sync.empty}</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {items.map((item) => {
                const isConflict = item.status === 'CONFLICT';
                const isFailed = item.status === 'SYNC_FAILED';

                return (
                  <div key={item.clientMutationId} className="py-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">{item.label}</p>
                        <p className="text-xs text-slate-500">
                          {item.entityType} • {item.operation} •{' '}
                          {formatNairobiDateTime(item.createdAt, locale)}
                        </p>
                      </div>

                      <Badge tone={isConflict || isFailed ? 'red' : 'amber'}>
                        {isConflict ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {isConflict
                          ? t.sync.conflictBadge
                          : isFailed
                            ? t.sync.failedBadge
                            : t.sync.pendingSyncBadge}
                      </Badge>
                    </div>

                    {item.lastError && (
                      <p className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-800">
                        {item.lastError}
                      </p>
                    )}

                    {(isConflict || isFailed) && activeFarmId && (
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          type="button"
                          size="md"
                          variant="outline"
                          disabled={!isOnline || isSyncing}
                          onClick={() =>
                            void retryOutboxMutation(
                              item.clientMutationId,
                              activeFarmId,
                              queryClient,
                            )
                          }
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {t.sync.retry}
                        </Button>
                        <Button
                          type="button"
                          size="md"
                          variant="ghost"
                          onClick={() =>
                            void dismissOutboxMutation(
                              item.clientMutationId,
                              activeFarmId,
                              queryClient,
                            )
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t.sync.dismiss}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : historyLoading ? (
          <div className="py-8 text-center text-sm text-slate-500">{t.sync.historyLoading}</div>
        ) : historyError ? (
          <AlertBanner tone="error" message={t.sync.historyError} />
        ) : historyOps.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <History className="mx-auto h-10 w-10 text-slate-400" />
            <p className="text-sm font-semibold text-slate-700">{t.sync.historyEmpty}</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {historyOps.map((op) => {
              const conflictMsg =
                op.conflictDetails && typeof op.conflictDetails.message === 'string'
                  ? op.conflictDetails.message
                  : null;
              const badgeTone =
                op.status === 'APPLIED'
                  ? 'green'
                  : op.status === 'CONFLICT'
                    ? 'amber'
                    : 'red';
              const badgeLabel =
                op.status === 'APPLIED'
                  ? t.sync.appliedBadge
                  : op.status === 'CONFLICT'
                    ? t.sync.conflictBadge
                    : t.sync.rejectedBadge;

              return (
                <div key={op.id} className="py-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900">
                        {op.entityType} • {op.operation}
                      </p>
                      <p className="text-xs text-slate-500">
                        {op.user?.fullName ? `${op.user.fullName} • ` : ''}
                        {formatNairobiDateTime(op.processedAt, locale)}
                      </p>
                    </div>
                    <Badge tone={badgeTone}>{badgeLabel}</Badge>
                  </div>
                  {conflictMsg && (
                    <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
                      {conflictMsg}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
