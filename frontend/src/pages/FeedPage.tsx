import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Edit3,
  Moon,
  PackagePlus,
  Plus,
  SlidersHorizontal,
  Sun,
  Wheat,
  X,
} from 'lucide-react';
import { AlertBanner, Badge, Button, Card, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import {
  formatKes,
  formatNairobiDate,
  getDefaultMilkingSession,
  getNairobiTodayDate,
} from '../lib/formatters';
import { useAuthStore } from '../stores/authStore';
import {
  AnimalItem,
  FeedCategory,
  FeedingLogItem,
  FeedItem,
  FeedStockMovementItem,
  FeedSummaryData,
  FeedUnit,
  MilkingSession,
} from '../types/api';

type TabKey = 'logs' | 'inventory' | 'movements';

const FEED_CATEGORIES: FeedCategory[] = [
  'CONCENTRATE',
  'HAY',
  'SILAGE',
  'FODDER',
  'MINERAL',
  'SUPPLEMENT',
  'OTHER',
];

const FEED_UNITS: FeedUnit[] = ['KG', 'BALES', 'BAGS', 'LITRES'];

function formatQty(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/0$/, '');
}

export function FeedPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canRecordFeeding = perms.has('feed.create');
  const canManageFeed = perms.has('feed.manage');
  const canViewExpenses = perms.has('expenses.view');

  const reqTab = searchParams.get('tab') as TabKey | null;
  const activeTab: TabKey =
    reqTab === 'inventory' || reqTab === 'movements' ? reqTab : 'logs';

  // Queries
  const summaryQuery = useQuery({
    queryKey: ['feed-summary', farmId],
    queryFn: () => apiRequest<FeedSummaryData>(`/farms/${farmId}/feed/summary`),
    enabled: Boolean(farmId),
  });

  const itemsQuery = useQuery({
    queryKey: ['feed-items', farmId],
    queryFn: () => apiRequest<{ items: FeedItem[] }>(`/farms/${farmId}/feed/items`),
    enabled: Boolean(farmId),
  });

  const animalsQuery = useQuery({
    queryKey: ['animals', farmId],
    queryFn: () => apiRequest<{ animals: AnimalItem[] }>(`/farms/${farmId}/animals`),
    enabled: Boolean(farmId),
  });

  const logsQuery = useQuery({
    queryKey: ['feed-logs', farmId],
    queryFn: () => apiRequest<{ logs: FeedingLogItem[] }>(`/farms/${farmId}/feed/logs?limit=50`),
    enabled: Boolean(farmId) && activeTab === 'logs',
  });

  const movementsQuery = useQuery({
    queryKey: ['feed-movements', farmId],
    queryFn: () =>
      apiRequest<{ movements: FeedStockMovementItem[] }>(
        `/farms/${farmId}/feed/movements?limit=50`,
      ),
    enabled: Boolean(farmId) && activeTab === 'movements',
  });

  const items = itemsQuery.data?.items ?? [];
  const activeAnimals = (animalsQuery.data?.animals ?? []).filter(
    (a) => a.status !== 'SOLD' && a.status !== 'DECEASED',
  );

  // Daily Feeding Log Form State
  const [logFeedId, setLogFeedId] = useState('');
  const [logAnimalId, setLogAnimalId] = useState('');
  const [logSession, setLogSession] = useState<MilkingSession>(getDefaultMilkingSession());
  const [logQty, setLogQty] = useState('');
  const [logDate, setLogDate] = useState(getNairobiTodayDate());
  const [logNotes, setLogNotes] = useState('');
  const [pageFeedback, setPageFeedback] = useState<{
    tone: 'success' | 'error';
    msg: string;
  } | null>(null);

  useEffect(() => {
    if (!logFeedId && items.length > 0) {
      setLogFeedId(items[0].id);
    }
  }, [logFeedId, items]);

  const selectedFeedItem = items.find((i) => i.id === logFeedId);

  const recordFeedingMutation = useMutation({
    mutationFn: () => {
      const payload = {
        feedItemId: logFeedId,
        animalId: logAnimalId || null,
        feedingDate: logDate,
        session: logSession,
        quantityUsed: Number(logQty),
        notes: logNotes.trim() || null,
      };
      const feedItem = items.find((i) => i.id === logFeedId);
      const animal = activeAnimals.find((a) => a.id === logAnimalId);
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'FeedingLog',
        operation: 'CREATE',
        payload,
        label: `Feeding: ${feedItem?.name ?? 'Feed'} (${payload.quantityUsed})`,
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/feed/logs`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const optimisticLog: FeedingLogItem = {
            id: entityId,
            farmId,
            feedItemId: logFeedId,
            feedName: feedItem?.name ?? '',
            feedUnit: feedItem?.unit ?? 'KG',
            feedCategory: feedItem?.category ?? 'CONCENTRATE',
            animalId: logAnimalId || null,
            animalName: animal?.name ?? null,
            animalTag: animal?.tagNumber ?? null,
            feedingDate: logDate,
            session: logSession,
            quantityUsed: payload.quantityUsed,
            notes: payload.notes,
            recordedBy: {
              id: useAuthStore.getState().user?.id ?? 'local',
              fullName: useAuthStore.getState().user?.fullName ?? 'You',
            },
            version: 1,
            createdAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ logs: FeedingLogItem[] }>(
            farmId,
            `/farms/${farmId}/feed/logs?limit=50`,
            (cur) => ({ logs: [optimisticLog, ...(cur?.logs ?? [])] }),
          );
          queryClient.setQueryData<{ logs: FeedingLogItem[] }>(['feed-logs', farmId], (cur) => ({
            logs: [optimisticLog, ...(cur?.logs ?? [])],
          }));
          if (feedItem) {
            const nextStock = Math.max(0, Number((feedItem.currentStock - payload.quantityUsed).toFixed(2)));
            const stockLevel =
              nextStock <= 0
                ? 'OUT_OF_STOCK'
                : nextStock <= feedItem.lowStockThreshold
                  ? 'LOW_STOCK'
                  : 'IN_STOCK';
            await patchCachedEndpoint<{ items: FeedItem[] }>(
              farmId,
              `/farms/${farmId}/feed/items`,
              (cur) => ({
                items: (cur?.items ?? []).map((it) =>
                  it.id === feedItem.id
                    ? { ...it, currentStock: nextStock, stockLevel, version: it.version + 1 }
                    : it,
                ),
              }),
            );
            queryClient.setQueryData<{ items: FeedItem[] }>(['feed-items', farmId], (cur) => ({
              items: (cur?.items ?? []).map((it) =>
                it.id === feedItem.id
                  ? { ...it, currentStock: nextStock, stockLevel, version: it.version + 1 }
                  : it,
              ),
            }));
          }
        },
      });
    },
    onSuccess: () => {
      setLogQty('');
      setLogNotes('');
      setPageFeedback({ tone: 'success', msg: t.feed.feedingSaved });
      queryClient.invalidateQueries({ queryKey: ['feed-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-items', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-logs', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-movements', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setPageFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.feed.feedingError,
      });
    },
  });

  // Add / Edit Feed Item Modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FeedItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState<FeedCategory>('CONCENTRATE');
  const [itemUnit, setItemUnit] = useState<FeedUnit>('KG');
  const [itemOpeningStock, setItemOpeningStock] = useState('0');
  const [itemThreshold, setItemThreshold] = useState('10');
  const [itemUnitCost, setItemUnitCost] = useState('');
  const [itemSupplier, setItemSupplier] = useState('');
  const [itemNotes, setItemNotes] = useState('');
  const [itemError, setItemError] = useState<string | null>(null);

  function openAddItem() {
    setEditingItem(null);
    setItemName('');
    setItemCategory('CONCENTRATE');
    setItemUnit('KG');
    setItemOpeningStock('0');
    setItemThreshold('10');
    setItemUnitCost('');
    setItemSupplier('');
    setItemNotes('');
    setItemError(null);
    setItemModalOpen(true);
  }

  function openEditItem(it: FeedItem) {
    setEditingItem(it);
    setItemName(it.name);
    setItemCategory(it.category);
    setItemUnit(it.unit);
    setItemOpeningStock(String(it.currentStock));
    setItemThreshold(String(it.lowStockThreshold));
    setItemUnitCost(it.unitCostKes !== null ? String(it.unitCostKes) : '');
    setItemSupplier(it.supplierName ?? '');
    setItemNotes(it.notes ?? '');
    setItemError(null);
    setItemModalOpen(true);
  }

  const saveItemMutation = useMutation({
    mutationFn: () => {
      if (editingItem) {
        const payload = {
          name: itemName.trim(),
          category: itemCategory,
          unit: itemUnit,
          lowStockThreshold: Number(itemThreshold || 0),
          ...(canViewExpenses
            ? { unitCostKes: itemUnitCost !== '' ? Number(itemUnitCost) : null }
            : {}),
          supplierName: itemSupplier.trim() || null,
          notes: itemNotes.trim() || null,
        };
        return executeOfflineAwareMutation({
          farmId,
          entityType: 'FeedItem',
          operation: 'UPDATE',
          entityId: editingItem.id,
          baseVersion: editingItem.version,
          payload,
          label: `Update feed: ${payload.name}`,
          onlineRequest: () =>
            apiRequest(`/farms/${farmId}/feed/items/${editingItem.id}`, {
              method: 'PATCH',
              body: payload,
            }),
          onOptimisticQueue: async () => {
            const stockLevel =
              editingItem.currentStock <= 0
                ? 'OUT_OF_STOCK'
                : editingItem.currentStock <= payload.lowStockThreshold
                  ? 'LOW_STOCK'
                  : 'IN_STOCK';
            const updated: FeedItem = {
              ...editingItem,
              name: payload.name,
              category: payload.category,
              unit: payload.unit,
              lowStockThreshold: payload.lowStockThreshold,
              stockLevel,
              unitCostKes:
                canViewExpenses && itemUnitCost !== ''
                  ? Number(itemUnitCost)
                  : editingItem.unitCostKes,
              supplierName: payload.supplierName,
              notes: payload.notes,
              version: editingItem.version + 1,
            };
            await patchCachedEndpoint<{ items: FeedItem[] }>(
              farmId,
              `/farms/${farmId}/feed/items`,
              (cur) => ({
                items: (cur?.items ?? []).map((it) =>
                  it.id === editingItem.id ? updated : it,
                ),
              }),
            );
            queryClient.setQueryData<{ items: FeedItem[] }>(['feed-items', farmId], (cur) => ({
              items: (cur?.items ?? []).map((it) =>
                it.id === editingItem.id ? updated : it,
              ),
            }));
          },
        });
      }
      const payload = {
        name: itemName.trim(),
        category: itemCategory,
        unit: itemUnit,
        currentStock: Number(itemOpeningStock || 0),
        lowStockThreshold: Number(itemThreshold || 0),
        ...(canViewExpenses
          ? { unitCostKes: itemUnitCost !== '' ? Number(itemUnitCost) : null }
          : {}),
        supplierName: itemSupplier.trim() || null,
        notes: itemNotes.trim() || null,
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'FeedItem',
        operation: 'CREATE',
        payload,
        label: `New feed: ${payload.name}`,
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/feed/items`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const stockLevel =
            payload.currentStock <= 0
              ? 'OUT_OF_STOCK'
              : payload.currentStock <= payload.lowStockThreshold
                ? 'LOW_STOCK'
                : 'IN_STOCK';
          const optimistic: FeedItem = {
            id: entityId,
            farmId,
            name: payload.name,
            category: payload.category,
            unit: payload.unit,
            currentStock: payload.currentStock,
            lowStockThreshold: payload.lowStockThreshold,
            stockLevel,
            isLowStock: stockLevel !== 'IN_STOCK',
            avgDailyUsage: 0,
            estimatedDaysRemaining: null,
            unitCostKes: canViewExpenses && itemUnitCost !== '' ? Number(itemUnitCost) : null,
            supplierName: payload.supplierName,
            notes: payload.notes,
            version: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          await patchCachedEndpoint<{ items: FeedItem[] }>(
            farmId,
            `/farms/${farmId}/feed/items`,
            (cur) => ({ items: [...(cur?.items ?? []), optimistic] }),
          );
          queryClient.setQueryData<{ items: FeedItem[] }>(['feed-items', farmId], (cur) => ({
            items: [...(cur?.items ?? []), optimistic],
          }));
        },
      });
    },
    onSuccess: () => {
      setItemModalOpen(false);
      setPageFeedback({
        tone: 'success',
        msg: editingItem ? t.feed.feedItemUpdated : t.feed.feedItemSaved,
      });
      queryClient.invalidateQueries({ queryKey: ['feed-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-items', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-movements', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setItemError(err instanceof ApiClientError ? err.message : t.feed.feedItemError);
    },
  });

  // Restock Modal
  const [restockItem, setRestockItem] = useState<FeedItem | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockCost, setRestockCost] = useState('');
  const [restockSupplier, setRestockSupplier] = useState('');
  const [restockDate, setRestockDate] = useState(getNairobiTodayDate());
  const [restockNotes, setRestockNotes] = useState('');
  const [restockError, setRestockError] = useState<string | null>(null);

  function openRestock(it: FeedItem) {
    setRestockItem(it);
    setRestockQty('');
    setRestockCost('');
    setRestockSupplier(it.supplierName ?? '');
    setRestockDate(getNairobiTodayDate());
    setRestockNotes('');
    setRestockError(null);
  }

  const restockMutation = useMutation({
    mutationFn: () => {
      const target = restockItem!;
      const payload = {
        feedItemId: target.id,
        quantityAdded: Number(restockQty),
        ...(canViewExpenses
          ? { totalCostKes: restockCost !== '' ? Number(restockCost) : null }
          : {}),
        supplierName: restockSupplier.trim() || null,
        movementDate: restockDate,
        notes: restockNotes.trim() || null,
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'FeedRestock',
        operation: 'CREATE',
        entityId: target.id,
        payload,
        label: `Restock ${target.name} (+${payload.quantityAdded})`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/feed/items/${target.id}/restock`, {
            method: 'POST',
            body: {
              quantityAdded: payload.quantityAdded,
              ...(canViewExpenses ? { totalCostKes: payload.totalCostKes } : {}),
              supplierName: payload.supplierName,
              movementDate: payload.movementDate,
              notes: payload.notes,
            },
          }),
        onOptimisticQueue: async () => {
          const nextStock = Number((target.currentStock + payload.quantityAdded).toFixed(2));
          const stockLevel =
            nextStock <= 0
              ? 'OUT_OF_STOCK'
              : nextStock <= target.lowStockThreshold
                ? 'LOW_STOCK'
                : 'IN_STOCK';
          await patchCachedEndpoint<{ items: FeedItem[] }>(
            farmId,
            `/farms/${farmId}/feed/items`,
            (cur) => ({
              items: (cur?.items ?? []).map((it) =>
                it.id === target.id
                  ? { ...it, currentStock: nextStock, stockLevel, version: it.version + 1 }
                  : it,
              ),
            }),
          );
          queryClient.setQueryData<{ items: FeedItem[] }>(['feed-items', farmId], (cur) => ({
            items: (cur?.items ?? []).map((it) =>
              it.id === target.id
                ? { ...it, currentStock: nextStock, stockLevel, version: it.version + 1 }
                : it,
            ),
          }));
        },
      });
    },
    onSuccess: () => {
      setRestockItem(null);
      setPageFeedback({ tone: 'success', msg: t.feed.restockSaved });
      queryClient.invalidateQueries({ queryKey: ['feed-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-items', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-movements', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setRestockError(err instanceof ApiClientError ? err.message : t.feed.restockError);
    },
  });

  // Adjust Stock Modal
  const [adjustItem, setAdjustItem] = useState<FeedItem | null>(null);
  const [adjustNewStock, setAdjustNewStock] = useState('');
  const [adjustNotes, setAdjustNotes] = useState('');
  const [adjustError, setAdjustError] = useState<string | null>(null);

  function openAdjust(it: FeedItem) {
    setAdjustItem(it);
    setAdjustNewStock(String(it.currentStock));
    setAdjustNotes('');
    setAdjustError(null);
  }

  const adjustMutation = useMutation({
    mutationFn: () => {
      const target = adjustItem!;
      const payload = {
        feedItemId: target.id,
        newStock: Number(adjustNewStock),
        notes: adjustNotes.trim(),
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'FeedAdjustment',
        operation: 'CREATE',
        entityId: target.id,
        payload,
        label: `Adjust ${target.name} to ${payload.newStock}`,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/feed/items/${target.id}/adjust`, {
            method: 'POST',
            body: {
              newStock: payload.newStock,
              notes: payload.notes,
            },
          }),
        onOptimisticQueue: async () => {
          const stockLevel =
            payload.newStock <= 0
              ? 'OUT_OF_STOCK'
              : payload.newStock <= target.lowStockThreshold
                ? 'LOW_STOCK'
                : 'IN_STOCK';
          await patchCachedEndpoint<{ items: FeedItem[] }>(
            farmId,
            `/farms/${farmId}/feed/items`,
            (cur) => ({
              items: (cur?.items ?? []).map((it) =>
                it.id === target.id
                  ? { ...it, currentStock: payload.newStock, stockLevel, version: it.version + 1 }
                  : it,
              ),
            }),
          );
          queryClient.setQueryData<{ items: FeedItem[] }>(['feed-items', farmId], (cur) => ({
            items: (cur?.items ?? []).map((it) =>
              it.id === target.id
                ? { ...it, currentStock: payload.newStock, stockLevel, version: it.version + 1 }
                : it,
            ),
          }));
        },
      });
    },
    onSuccess: () => {
      setAdjustItem(null);
      setPageFeedback({ tone: 'success', msg: t.feed.adjustSaved });
      queryClient.invalidateQueries({ queryKey: ['feed-summary', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-items', farmId] });
      queryClient.invalidateQueries({ queryKey: ['feed-movements', farmId] });
      queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
    },
    onError: (err) => {
      setAdjustError(err instanceof ApiClientError ? err.message : t.feed.adjustError);
    },
  });

  const summary = summaryQuery.data;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.feed.title}</h1>
          <p className="text-sm text-slate-600">{t.feed.subtitle}</p>
        </div>

        {canManageFeed && (
          <Button type="button" size="md" onClick={openAddItem}>
            <Plus className="h-4 w-4" />
            {t.feed.addFeedTypeBtn}
          </Button>
        )}
      </div>

      {pageFeedback && <AlertBanner tone={pageFeedback.tone} message={pageFeedback.msg} />}

      {/* Low-Stock / Out-of-Stock Alerts */}
      {summary && summary.lowStockAlerts.length > 0 && (
        <div className="space-y-2">
          {summary.lowStockAlerts.map((alert) => {
            const unitLabel = t.statuses.feedUnit[alert.unit];
            const isOut = alert.stockLevel === 'OUT_OF_STOCK';
            return (
              <AlertBanner
                key={alert.feedItemId}
                tone={isOut ? 'error' : 'warning'}
                title={tFmt(
                  isOut ? t.feed.outOfStockBannerTitle : t.feed.lowStockBannerTitle,
                  { name: alert.name },
                )}
                message={tFmt(t.feed.lowStockBannerMsg, {
                  stock: formatQty(alert.currentStock),
                  unit: unitLabel,
                  threshold: formatQty(alert.lowStockThreshold),
                  days:
                    alert.estimatedDaysRemaining !== null
                      ? tFmt(t.feed.estDaysRemaining, { days: alert.estimatedDaysRemaining })
                      : '',
                })}
              />
            );
          })}
        </div>
      )}

      {/* KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.feed.kpiTotalFeeds}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">{summary.totalFeedTypes}</p>
          </Card>
          <Card className={summary.lowStockCount > 0 ? 'border-amber-300 bg-amber-50/40' : ''}>
            <p className="text-xs font-semibold text-slate-500">{t.feed.kpiLowStock}</p>
            <p
              className={`mt-1 text-2xl font-extrabold ${
                summary.lowStockCount > 0 ? 'text-amber-700' : 'text-[#1b6b3a]'
              }`}
            >
              {summary.lowStockCount}
            </p>
          </Card>
          <Card className={summary.outOfStockCount > 0 ? 'border-red-300 bg-red-50/40' : ''}>
            <p className="text-xs font-semibold text-slate-500">{t.feed.kpiOutOfStock}</p>
            <p
              className={`mt-1 text-2xl font-extrabold ${
                summary.outOfStockCount > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {summary.outOfStockCount}
            </p>
          </Card>
          <Card>
            <p className="text-xs font-semibold text-slate-500">{t.feed.kpiTodayFeedings}</p>
            <p className="mt-1 text-2xl font-extrabold text-[#1b6b3a]">
              {summary.todayFeedingsCount}
            </p>
          </Card>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'logs' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'logs'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {t.feed.tabLogs}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'inventory' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'inventory'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {tFmt(t.feed.tabInventory, { count: items.length })}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'movements' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'movements'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {t.feed.tabMovements}
        </button>
      </div>

      {/* TAB 1: DAILY FEEDING LOGS */}
      {activeTab === 'logs' && (
        <div className="space-y-5">
          {canRecordFeeding && (
            <Card className="border-2 border-[#1b6b3a]/20">
              <div className="flex items-center gap-2">
                <Wheat className="h-5 w-5 text-[#1b6b3a]" />
                <h2 className="text-lg font-extrabold text-slate-900">
                  {t.feed.recordFeedingTitle}
                </h2>
              </div>

              {items.length === 0 ? (
                <div className="mt-3 space-y-3">
                  <p className="text-sm text-slate-600">{t.feed.addFeedFirst}</p>
                  {canManageFeed && (
                    <Button type="button" size="md" onClick={openAddItem}>
                      <Plus className="h-4 w-4" />
                      {t.feed.addFirstFeedBtn}
                    </Button>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPageFeedback(null);
                    recordFeedingMutation.mutate();
                  }}
                  className="mt-4 space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="feed-log-item"
                        className="block text-sm font-semibold text-slate-800"
                      >
                        {t.feed.feedItemLabel}
                      </label>
                      <select
                        id="feed-log-item"
                        value={logFeedId}
                        onChange={(e) => setLogFeedId(e.target.value)}
                        required
                        className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-semibold text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                      >
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} ({formatQty(it.currentStock)} {t.statuses.feedUnit[it.unit]})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="feed-log-cow"
                        className="block text-sm font-semibold text-slate-800"
                      >
                        {t.feed.cowTargetLabel}
                      </label>
                      <select
                        id="feed-log-cow"
                        value={logAnimalId}
                        onChange={(e) => setLogAnimalId(e.target.value)}
                        className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                      >
                        <option value="">{t.feed.wholeHerdOption}</option>
                        {activeAnimals.map((cow) => (
                          <option key={cow.id} value={cow.id}>
                            {cow.name} ({cow.tagNumber})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Morning / Evening Session Pills */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setLogSession('MORNING')}
                      className={`flex items-center justify-center gap-2 min-h-[48px] rounded-xl border-2 text-sm font-bold ${
                        logSession === 'MORNING'
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <Sun className="h-4 w-4" />
                      {t.statuses.session.MORNING}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLogSession('EVENING')}
                      className={`flex items-center justify-center gap-2 min-h-[48px] rounded-xl border-2 text-sm font-bold ${
                        logSession === 'EVENING'
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <Moon className="h-4 w-4" />
                      {t.statuses.session.EVENING}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      label={tFmt(t.feed.qtyUsedLabel, {
                        unit: selectedFeedItem
                          ? t.statuses.feedUnit[selectedFeedItem.unit]
                          : 'kg',
                      })}
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="0.1"
                      placeholder={t.feed.qtyUsedPlaceholder}
                      value={logQty}
                      onChange={(e) => setLogQty(e.target.value)}
                      required
                    />
                    <Input
                      label={t.feed.dateLabel}
                      type="date"
                      value={logDate}
                      onChange={(e) => setLogDate(e.target.value)}
                      required
                    />
                  </div>

                  <Input
                    label={t.feed.notesLabel}
                    placeholder={t.feed.feedingNotesPlaceholder}
                    value={logNotes}
                    onChange={(e) => setLogNotes(e.target.value)}
                  />

                  <Button
                    type="submit"
                    loading={recordFeedingMutation.isPending}
                    className="w-full"
                  >
                    {t.feed.saveFeedingBtn}
                  </Button>
                </form>
              )}
            </Card>
          )}

          {/* Recent Feeding Logs */}
          <Card>
            <h2 className="text-base font-bold text-slate-900 mb-3">
              {t.feed.recentFeedingsTitle}
            </h2>
            {logsQuery.isLoading ? (
              <p className="text-sm text-slate-500">{t.feed.loadingFeed}</p>
            ) : logsQuery.data?.logs.length === 0 ? (
              <p className="text-sm text-slate-500">{t.feed.noFeedingLogs}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {logsQuery.data?.logs.map((log) => (
                  <div
                    key={log.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-extrabold text-[#1b6b3a]">
                          {formatQty(log.quantityUsed)} {t.statuses.feedUnit[log.feedUnit]}
                        </span>
                        <span className="text-sm font-bold text-slate-900">{log.feedName}</span>
                        <Badge tone={log.session === 'MORNING' ? 'amber' : 'blue'}>
                          {t.statuses.session[log.session]}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {log.animalId && log.animalName ? (
                          <Link
                            to={`/cows/${log.animalId}`}
                            className="font-semibold text-[#1b6b3a] hover:underline"
                          >
                            {log.animalName}
                          </Link>
                        ) : (
                          <span className="font-semibold text-slate-700">
                            {t.feed.wholeHerdLabel}
                          </span>
                        )}{' '}
                        • {formatNairobiDate(log.feedingDate, locale)} •{' '}
                        {tFmt(t.feed.recordedBy, { name: log.recordedBy.fullName })}
                      </p>
                      {log.notes && <p className="mt-0.5 text-xs text-slate-600">{log.notes}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: FEED STOCK INVENTORY */}
      {activeTab === 'inventory' && (
        <div className="space-y-3">
          {itemsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-2xl bg-white border border-slate-200" />
          ) : items.length === 0 ? (
            <Card className="text-center py-8 space-y-3">
              <p className="font-bold text-slate-900">{t.feed.noFeedItems}</p>
              {canManageFeed && (
                <div>
                  <Button type="button" onClick={openAddItem}>
                    <Plus className="h-4 w-4" />
                    {t.feed.addFirstFeedBtn}
                  </Button>
                </div>
              )}
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {items.map((it) => {
                const unitLabel = t.statuses.feedUnit[it.unit];
                return (
                  <Card
                    key={it.id}
                    className={`space-y-3 ${
                      it.stockLevel === 'OUT_OF_STOCK'
                        ? 'border-red-300 bg-red-50/20'
                        : it.stockLevel === 'LOW_STOCK'
                          ? 'border-amber-300 bg-amber-50/20'
                          : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-extrabold text-slate-900">{it.name}</h3>
                          <Badge
                            tone={
                              it.stockLevel === 'OUT_OF_STOCK'
                                ? 'red'
                                : it.stockLevel === 'LOW_STOCK'
                                  ? 'amber'
                                  : 'green'
                            }
                          >
                            {t.statuses.feedStockLevel[it.stockLevel]}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {t.statuses.feedCategory[it.category]}
                          {it.supplierName ? ` • ${it.supplierName}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#f6f9f4] p-3 text-xs">
                      <div>
                        <p className="text-slate-500">{t.feed.currentStockLabel}</p>
                        <p className="text-base font-extrabold text-[#1b6b3a]">
                          {formatQty(it.currentStock)} {unitLabel}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t.feed.reorderThresholdLabel}</p>
                        <p className="text-sm font-bold text-slate-900">
                          {formatQty(it.lowStockThreshold)} {unitLabel}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t.feed.avgDailyUsageLabel}</p>
                        <p className="text-sm font-bold text-slate-900">
                          {formatQty(it.avgDailyUsage)} {unitLabel}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t.feed.daysLeftLabel}</p>
                        <p className="text-sm font-bold text-slate-900">
                          {it.estimatedDaysRemaining !== null
                            ? tFmt(t.feed.daysLeftValue, { days: it.estimatedDaysRemaining })
                            : '—'}
                        </p>
                      </div>
                      {it.unitCostKes !== null && (
                        <div>
                          <p className="text-slate-500">{t.feed.unitCostLabel}</p>
                          <p className="text-sm font-bold text-slate-900">
                            {formatKes(it.unitCostKes)}/{unitLabel}
                          </p>
                        </div>
                      )}
                    </div>

                    {it.notes && <p className="text-xs text-slate-600">{it.notes}</p>}

                    {canManageFeed && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button type="button" size="md" onClick={() => openRestock(it)}>
                          <PackagePlus className="h-4 w-4" />
                          {t.feed.restockBtn}
                        </Button>
                        <Button
                          type="button"
                          size="md"
                          variant="outline"
                          onClick={() => openAdjust(it)}
                        >
                          <SlidersHorizontal className="h-4 w-4" />
                          {t.feed.adjustBtn}
                        </Button>
                        <Button
                          type="button"
                          size="md"
                          variant="ghost"
                          onClick={() => openEditItem(it)}
                        >
                          <Edit3 className="h-4 w-4" />
                          {t.common.edit}
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: STOCK MOVEMENT HISTORY */}
      {activeTab === 'movements' && (
        <Card>
          <h2 className="text-base font-bold text-slate-900 mb-3">{t.feed.movementsTitle}</h2>
          {movementsQuery.isLoading ? (
            <p className="text-sm text-slate-500">{t.feed.loadingFeed}</p>
          ) : movementsQuery.data?.movements.length === 0 ? (
            <p className="text-sm text-slate-500">{t.feed.noMovements}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {movementsQuery.data?.movements.map((m) => {
                const unitLabel = t.statuses.feedUnit[m.feedUnit];
                const isPositive = m.quantityDelta >= 0;
                return (
                  <div
                    key={m.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-extrabold ${
                            isPositive ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {isPositive ? '+' : ''}
                          {formatQty(m.quantityDelta)} {unitLabel}
                        </span>
                        <span className="text-sm font-bold text-slate-900">{m.feedName}</span>
                        <Badge
                          tone={
                            m.movementType === 'RESTOCK'
                              ? 'green'
                              : m.movementType === 'FEEDING'
                                ? 'blue'
                                : 'amber'
                          }
                        >
                          {t.statuses.feedMovementType[m.movementType]}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {formatNairobiDate(m.movementDate, locale)} •{' '}
                        {tFmt(t.feed.recordedBy, { name: m.recordedBy.fullName })}
                        {m.totalCostKes !== null ? ` • ${formatKes(m.totalCostKes)}` : ''}
                        {m.notes ? ` • ${m.notes}` : ''}
                      </p>
                    </div>
                    <Badge tone="slate">
                      {tFmt(t.feed.balanceAfterLabel, {
                        bal: formatQty(m.balanceAfter),
                        unit: unitLabel,
                      })}
                    </Badge>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* Add / Edit Feed Item Modal */}
      {itemModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="feed-item-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="feed-item-modal-title" className="text-lg font-extrabold text-slate-900">
                {editingItem
                  ? tFmt(t.feed.feedModalEditTitle, { name: editingItem.name })
                  : t.feed.feedModalAddTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setItemModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {itemError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={itemError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setItemError(null);
                saveItemMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label={t.feed.feedNameLabel}
                placeholder={t.feed.feedNamePlaceholder}
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                required
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="feed-category"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.feed.categoryLabel}
                  </label>
                  <select
                    id="feed-category"
                    value={itemCategory}
                    onChange={(e) => setItemCategory(e.target.value as FeedCategory)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {FEED_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {t.statuses.feedCategory[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="feed-unit"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.feed.unitLabel}
                  </label>
                  <select
                    id="feed-unit"
                    value={itemUnit}
                    onChange={(e) => setItemUnit(e.target.value as FeedUnit)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    {FEED_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {t.statuses.feedUnit[u]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {!editingItem && (
                  <Input
                    label={t.feed.openingStockLabel}
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0"
                    value={itemOpeningStock}
                    onChange={(e) => setItemOpeningStock(e.target.value)}
                    required
                  />
                )}
                <Input
                  label={t.feed.thresholdInputLabel}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0"
                  value={itemThreshold}
                  onChange={(e) => setItemThreshold(e.target.value)}
                  hint={t.feed.thresholdHint}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {canViewExpenses && (
                  <Input
                    label={t.feed.unitCostOptionalLabel}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    placeholder={t.feed.unitCostPlaceholder}
                    value={itemUnitCost}
                    onChange={(e) => setItemUnitCost(e.target.value)}
                  />
                )}
                <Input
                  label={t.feed.supplierOptionalLabel}
                  placeholder={t.feed.supplierPlaceholder}
                  value={itemSupplier}
                  onChange={(e) => setItemSupplier(e.target.value)}
                />
              </div>

              <Input
                label={t.feed.notesLabel}
                placeholder={t.feed.feedNotesPlaceholder}
                value={itemNotes}
                onChange={(e) => setItemNotes(e.target.value)}
              />

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setItemModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveItemMutation.isPending} className="flex-1">
                  {editingItem ? t.common.saveChanges : t.feed.saveFeedBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Restock Modal */}
      {restockItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="restock-modal-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="restock-modal-title" className="text-lg font-extrabold text-slate-900">
                {tFmt(t.feed.restockModalTitle, { name: restockItem.name })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setRestockItem(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {restockError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={restockError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setRestockError(null);
                restockMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label={tFmt(t.feed.qtyAddedLabel, {
                  unit: t.statuses.feedUnit[restockItem.unit],
                })}
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                value={restockQty}
                onChange={(e) => setRestockQty(e.target.value)}
                required
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {canViewExpenses && (
                  <Input
                    label={t.feed.totalCostOptionalLabel}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={restockCost}
                    onChange={(e) => setRestockCost(e.target.value)}
                  />
                )}
                <Input
                  label={t.feed.dateLabel}
                  type="date"
                  value={restockDate}
                  onChange={(e) => setRestockDate(e.target.value)}
                  required
                />
              </div>

              <Input
                label={t.feed.supplierOptionalLabel}
                value={restockSupplier}
                onChange={(e) => setRestockSupplier(e.target.value)}
              />
              <Input
                label={t.feed.notesLabel}
                placeholder={t.feed.restockNotesPlaceholder}
                value={restockNotes}
                onChange={(e) => setRestockNotes(e.target.value)}
              />

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setRestockItem(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={restockMutation.isPending} className="flex-1">
                  {t.feed.saveRestockBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Adjust Stock Modal */}
      {adjustItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="adjust-modal-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 id="adjust-modal-title" className="text-lg font-extrabold text-slate-900">
                {tFmt(t.feed.adjustModalTitle, { name: adjustItem.name })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setAdjustItem(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {adjustError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={adjustError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAdjustError(null);
                adjustMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label={tFmt(t.feed.newStockLabel, {
                  unit: t.statuses.feedUnit[adjustItem.unit],
                })}
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={adjustNewStock}
                onChange={(e) => setAdjustNewStock(e.target.value)}
                required
              />
              <Input
                label={t.feed.adjustReasonLabel}
                placeholder={t.feed.adjustReasonPlaceholder}
                value={adjustNotes}
                onChange={(e) => setAdjustNotes(e.target.value)}
                required
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setAdjustItem(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={adjustMutation.isPending} className="flex-1">
                  {t.feed.saveAdjustBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
