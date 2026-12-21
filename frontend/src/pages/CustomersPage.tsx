import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  Banknote,
  Bell,
  Check,
  ChevronRight,
  Edit3,
  FileText,
  Plus,
  Truck,
  X,
} from 'lucide-react';
import { MpesaPasteHelper } from '../components/MpesaPasteHelper';
import { AlertBanner, Badge, Button, Card, InitialsAvatar, Input } from '../components/ui';
import { tFmt, useT } from '../i18n/translations';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import {
  formatKes,
  formatLitres,
  formatNairobiDate,
  getNairobiTodayDate,
} from '../lib/formatters';
import { executeOfflineAwareMutation, patchCachedEndpoint } from '../lib/syncEngine';
import { useAuthStore } from '../stores/authStore';
import {
  CustomerDeliveryFrequency,
  CustomerItem,
  CustomerStatementData,
  CustomerStatus,
  DailyChecklistResponse,
  DeliveryStatus,
  MilkDeliveryItem,
  PaymentItem,
  PaymentMethod,
} from '../types/api';

type TabKey = 'deliveries' | 'customers' | 'payments';

export function CustomersPage() {
  const t = useT();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canManageCustomers = perms.has('customers.manage');
  const canCreateDelivery = perms.has('deliveries.create');
  const canUpdateDelivery = perms.has('deliveries.update');
  const canViewPayments = perms.has('payments.view');
  const canCreatePayments = perms.has('payments.create');
  const canVoidPayments = perms.has('payments.manage');

  const reqTab = searchParams.get('tab') as TabKey | null;
  const activeTab: TabKey =
    reqTab === 'customers' || (reqTab === 'payments' && (canViewPayments || canCreatePayments))
      ? reqTab
      : 'deliveries';

  const [selectedDate, setSelectedDate] = useState(getNairobiTodayDate());
  const [deliveryFeedback, setDeliveryFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);
  const user = useAuthStore((s) => s.user);

  // Queries
  const checklistQuery = useQuery({
    queryKey: ['deliveries-checklist', farmId, selectedDate],
    queryFn: () =>
      apiRequest<DailyChecklistResponse>(
        `/farms/${farmId}/deliveries/daily-checklist?date=${selectedDate}`,
      ),
    enabled: Boolean(farmId) && activeTab === 'deliveries',
  });

  const customersQuery = useQuery({
    queryKey: ['customers', farmId],
    queryFn: () => apiRequest<{ customers: CustomerItem[] }>(`/farms/${farmId}/customers`),
    enabled: Boolean(farmId),
  });

  const paymentsQuery = useQuery({
    queryKey: ['payments', farmId],
    queryFn: () => apiRequest<{ payments: PaymentItem[] }>(`/farms/${farmId}/payments?limit=50`),
    enabled: Boolean(farmId) && canViewPayments && activeTab === 'payments',
  });

  // Custom delivery quick modal
  const [customDeliveryCust, setCustomDeliveryCust] = useState<{
    id: string;
    name: string;
    defaultLitres: number;
  } | null>(null);
  const [customQty, setCustomQty] = useState('');
  const [customNotes, setCustomNotes] = useState('');

  const createDeliveryMutation = useMutation({
    mutationFn: (payload: {
      customerId: string;
      quantityLitres: number;
      deliveryDate: string;
      notes?: string;
    }) => {
      const cust = customers.find((c) => c.id === payload.customerId);
      const body = { ...payload, deliveryStatus: 'DELIVERED' as const };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'MilkDelivery',
        operation: 'CREATE',
        payload: body,
        label: tFmt(t.customers.syncLabelDeliver, {
          qty: payload.quantityLitres,
          name: cust?.name ?? t.common.customer,
        }),
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/deliveries`, {
            method: 'POST',
            body: { ...body, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const updateChecklist = (prev: DailyChecklistResponse | null | undefined) => {
            if (!prev) return null;
            return {
              ...prev,
              supplyBalance: {
                ...prev.supplyBalance,
                deliveredLitres: Number(
                  (prev.supplyBalance.deliveredLitres + payload.quantityLitres).toFixed(2),
                ),
                unfulfilledDemandLitres: Math.max(
                  0,
                  Number(
                    (prev.supplyBalance.unfulfilledDemandLitres - payload.quantityLitres).toFixed(
                      2,
                    ),
                  ),
                ),
              },
              checklist: prev.checklist.map((item) => {
                if (item.customerId !== payload.customerId) return item;
                const unitPrice = item.agreedPricePerLitre;
                const totalAmount = Number((payload.quantityLitres * unitPrice).toFixed(2));
                const nextDelivered = Number(
                  (item.deliveredTodayLitres + payload.quantityLitres).toFixed(2),
                );
                const nextRemaining = Math.max(
                  0,
                  Number((item.expectedDailyLitres - nextDelivered).toFixed(2)),
                );
                return {
                  ...item,
                  deliveredTodayLitres: nextDelivered,
                  remainingLitres: nextRemaining,
                  isFulfilled:
                    item.expectedDailyLitres > 0
                      ? nextDelivered >= item.expectedDailyLitres
                      : nextDelivered > 0,
                  deliveries: [
                    ...item.deliveries,
                    {
                      id: entityId,
                      farmId,
                      customerId: item.customerId,
                      customer: {
                        id: item.customerId,
                        name: item.name,
                        phone: item.phone,
                        location: item.location,
                      },
                      deliveryDate: payload.deliveryDate,
                      quantityLitres: payload.quantityLitres,
                      unitPriceKes: unitPrice,
                      totalAmountKes: totalAmount,
                      paidAmountKes: 0,
                      deliveryStatus: 'DELIVERED' as const,
                      paymentStatus: 'UNPAID' as const,
                      notes: payload.notes ?? null,
                      recordedBy: {
                        id: user?.id ?? 'local',
                        fullName: user?.fullName ?? t.common.you,
                      },
                      version: 1,
                      createdAt: new Date().toISOString(),
                      _pendingSync: true,
                    },
                  ],
                };
              }),
            };
          };

          queryClient.setQueryData<DailyChecklistResponse>(
            ['deliveries-checklist', farmId, payload.deliveryDate],
            (prev) => updateChecklist(prev) ?? prev,
          );
          await patchCachedEndpoint<DailyChecklistResponse>(
            farmId,
            `/farms/${farmId}/deliveries/daily-checklist?date=${payload.deliveryDate}`,
            (prev) => updateChecklist(prev),
          );
        },
      });
    },
    onSuccess: (outcome) => {
      setCustomDeliveryCust(null);
      if (outcome.queued) {
        setDeliveryFeedback({
          tone: 'info',
          msg: t.customers.deliverySavedOffline,
        });
      } else {
        setDeliveryFeedback({ tone: 'success', msg: t.customers.deliverySaved });
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setDeliveryFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.customers.deliveryError,
      });
    },
  });

  // Edit / Cancel Delivery modals (PATCH /farms/:farmId/deliveries/:deliveryId)
  const [editingDelivery, setEditingDelivery] = useState<MilkDeliveryItem | null>(null);
  const [editDeliveryQty, setEditDeliveryQty] = useState('');
  const [editDeliveryStatus, setEditDeliveryStatus] = useState<'DELIVERED' | 'PENDING'>('DELIVERED');
  const [editDeliveryNotes, setEditDeliveryNotes] = useState('');
  const [editDeliveryError, setEditDeliveryError] = useState<string | null>(null);

  const [cancellingDelivery, setCancellingDelivery] = useState<MilkDeliveryItem | null>(null);
  const [cancelDeliveryError, setCancelDeliveryError] = useState<string | null>(null);

  function openEditDelivery(delivery: MilkDeliveryItem) {
    setEditingDelivery(delivery);
    setEditDeliveryQty(String(delivery.quantityLitres));
    setEditDeliveryStatus(delivery.deliveryStatus === 'PENDING' ? 'PENDING' : 'DELIVERED');
    setEditDeliveryNotes(delivery.notes ?? '');
    setEditDeliveryError(null);
  }

  function openCancelDelivery(delivery: MilkDeliveryItem) {
    setCancellingDelivery(delivery);
    setCancelDeliveryError(null);
  }

  const updateDeliveryMutation = useMutation({
    mutationFn: (params: {
      delivery: MilkDeliveryItem;
      mode: 'edit' | 'cancel';
      body: {
        quantityLitres?: number;
        deliveryStatus?: DeliveryStatus;
        notes?: string | null;
      };
    }) => {
      const { delivery, mode, body } = params;
      const customerName = delivery.customer?.name ?? t.common.customer;
      const nextQty = body.quantityLitres ?? delivery.quantityLitres;
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'MilkDelivery',
        operation: 'UPDATE',
        entityId: delivery.id,
        baseVersion: delivery.version,
        payload: body,
        label:
          mode === 'cancel'
            ? tFmt(t.customers.syncLabelCancelDelivery, { name: customerName })
            : tFmt(t.customers.syncLabelUpdateDelivery, {
                qty: nextQty,
                name: customerName,
              }),
        onlineRequest: () =>
          apiRequest<{ delivery: MilkDeliveryItem }>(
            `/farms/${farmId}/deliveries/${delivery.id}`,
            {
              method: 'PATCH',
              body,
            },
          ),
        onOptimisticQueue: async () => {
          const applyChecklistPatch = (prev: DailyChecklistResponse | null | undefined) => {
            if (!prev) return null;
            const nextChecklist = prev.checklist.map((item) => {
              if (item.customerId !== delivery.customerId) return item;
              const nextDeliveries =
                body.deliveryStatus === 'CANCELLED'
                  ? item.deliveries.filter((d) => d.id !== delivery.id)
                  : item.deliveries.map((d) => {
                      if (d.id !== delivery.id) return d;
                      const updatedQty =
                        body.quantityLitres !== undefined
                          ? Number(body.quantityLitres.toFixed(2))
                          : d.quantityLitres;
                      const updatedTotal = Number((updatedQty * d.unitPriceKes).toFixed(2));
                      return {
                        ...d,
                        quantityLitres: updatedQty,
                        totalAmountKes: updatedTotal,
                        deliveryStatus: body.deliveryStatus ?? d.deliveryStatus,
                        notes: body.notes !== undefined ? body.notes : d.notes,
                        _pendingSync: true,
                      };
                    });

              const deliveredTodayLitres = Number(
                nextDeliveries
                  .filter((d) => d.deliveryStatus === 'DELIVERED')
                  .reduce((sum, d) => sum + d.quantityLitres, 0)
                  .toFixed(2),
              );
              const pendingTodayLitres = Number(
                nextDeliveries
                  .filter((d) => d.deliveryStatus === 'PENDING')
                  .reduce((sum, d) => sum + d.quantityLitres, 0)
                  .toFixed(2),
              );
              const remainingLitres = Math.max(
                0,
                Number((item.expectedDailyLitres - deliveredTodayLitres).toFixed(2)),
              );

              return {
                ...item,
                deliveredTodayLitres,
                pendingTodayLitres,
                remainingLitres,
                isFulfilled:
                  item.expectedDailyLitres > 0
                    ? deliveredTodayLitres >= item.expectedDailyLitres
                    : deliveredTodayLitres > 0,
                deliveries: nextDeliveries,
              };
            });

            const totalDelivered = Number(
              nextChecklist.reduce((sum, item) => sum + item.deliveredTodayLitres, 0).toFixed(2),
            );
            const totalPending = Number(
              nextChecklist.reduce((sum, item) => sum + item.pendingTodayLitres, 0).toFixed(2),
            );

            return {
              ...prev,
              supplyBalance: {
                ...prev.supplyBalance,
                deliveredLitres: totalDelivered,
                pendingDeliveryLitres: totalPending,
                unfulfilledDemandLitres: Math.max(
                  0,
                  Number(
                    (prev.supplyBalance.totalCustomerDemandLitres - totalDelivered).toFixed(2),
                  ),
                ),
              },
              checklist: nextChecklist,
            };
          };

          queryClient.setQueryData<DailyChecklistResponse>(
            ['deliveries-checklist', farmId, delivery.deliveryDate],
            (prev) => applyChecklistPatch(prev) ?? prev,
          );
          await patchCachedEndpoint<DailyChecklistResponse>(
            farmId,
            `/farms/${farmId}/deliveries/daily-checklist?date=${delivery.deliveryDate}`,
            (prev) => applyChecklistPatch(prev),
          );
        },
      });
    },
    onSuccess: (outcome, variables) => {
      if (variables.mode === 'cancel') {
        setCancellingDelivery(null);
        setCancelDeliveryError(null);
        setDeliveryFeedback({
          tone: outcome.queued ? 'info' : 'success',
          msg: outcome.queued ? t.customers.deliveryCancelledOffline : t.customers.deliveryCancelled,
        });
      } else {
        setEditingDelivery(null);
        setEditDeliveryError(null);
        setDeliveryFeedback({
          tone: outcome.queued ? 'info' : 'success',
          msg: outcome.queued ? t.customers.deliveryUpdatedOffline : t.customers.deliveryUpdated,
        });
      }
      if (!outcome.queued) {
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customer-statement', farmId] });
      }
    },
    onError: (err, variables) => {
      const fallback =
        variables.mode === 'cancel'
          ? t.customers.deliveryCancelError
          : t.customers.deliveryUpdateError;
      const msg = err instanceof ApiClientError ? err.message : fallback;
      if (variables.mode === 'cancel') {
        setCancelDeliveryError(msg);
      } else {
        setEditDeliveryError(msg);
      }
    },
  });

  // Add/Edit Customer Modal
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerItem | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custLocation, setCustLocation] = useState('');
  const [custPrice, setCustPrice] = useState('60');
  const [custDeliveryFrequency, setCustDeliveryFrequency] =
    useState<CustomerDeliveryFrequency>('DAILY');
  const [custExpected, setCustExpected] = useState('2');
  const [custExpectedWeekly, setCustExpectedWeekly] = useState('14');
  const [custNotes, setCustNotes] = useState('');
  const [custStatus, setCustStatus] = useState<CustomerStatus>('ACTIVE');
  const [custError, setCustError] = useState<string | null>(null);
  const [paymentReminderFeedback, setPaymentReminderFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);

  const runPaymentRemindersMutation = useMutation({
    mutationFn: () =>
      apiRequest<{
        checkedCount: number;
        sentCount: number;
        skippedDuplicateCount: number;
      }>(`/farms/${farmId}/customers/reminders/run-auto`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setPaymentReminderFeedback({
        tone: res.sentCount > 0 ? 'success' : 'info',
        msg: tFmt(t.customers.paymentRemindersAutoResult, {
          checked: res.checkedCount,
          sent: res.sentCount,
          skipped: res.skippedDuplicateCount,
        }),
      });
    },
    onError: (err) => {
      setPaymentReminderFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.customers.customerMessageError,
      });
    },
  });

  function openAddCustomer() {
    setEditingCustomer(null);
    setCustName('');
    setCustPhone('');
    setCustLocation('');
    setCustPrice('60');
    setCustDeliveryFrequency('DAILY');
    setCustExpected('2');
    setCustExpectedWeekly('14');
    setCustNotes('');
    setCustStatus('ACTIVE');
    setCustError(null);
    setCustomerModalOpen(true);
  }

  function openEditCustomer(c: CustomerItem) {
    setEditingCustomer(c);
    setCustName(c.name);
    setCustPhone(c.phone);
    setCustLocation(c.location ?? '');
    setCustPrice(String(c.agreedPricePerLitre));
    setCustDeliveryFrequency(c.deliveryFrequency ?? 'DAILY');
    setCustExpected(String(c.expectedDailyLitres));
    setCustExpectedWeekly(
      String(c.expectedWeeklyLitres ?? Number((c.expectedDailyLitres * 7).toFixed(2))),
    );
    setCustNotes(c.agreementNotes ?? '');
    setCustStatus(c.status);
    setCustError(null);
    setCustomerModalOpen(true);
  }

  const saveCustomerMutation = useMutation({
    mutationFn: () => {
      const weeklyVal = Number(custExpectedWeekly || 0);
      const dailyVal =
        custDeliveryFrequency === 'WEEKLY'
          ? Number((weeklyVal / 7).toFixed(2))
          : Number(custExpected || 0);
      const body = {
        name: custName.trim(),
        phone: custPhone.trim(),
        location: custLocation.trim() || null,
        agreedPricePerLitre: Number(custPrice),
        deliveryFrequency: custDeliveryFrequency,
        expectedDailyLitres: dailyVal,
        expectedWeeklyLitres:
          custDeliveryFrequency === 'WEEKLY' ? weeklyVal : Number((dailyVal * 7).toFixed(2)),
        agreementNotes: custNotes.trim() || null,
        status: custStatus,
      };
      const isEdit = Boolean(editingCustomer);
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Customer',
        operation: isEdit ? 'UPDATE' : 'CREATE',
        entityId: editingCustomer?.id,
        baseVersion: editingCustomer?.version,
        payload: body,
        label: tFmt(
          isEdit ? t.customers.syncLabelUpdateCustomer : t.customers.syncLabelAddCustomer,
          { name: body.name },
        ),
        onlineRequest: (entityId) =>
          editingCustomer
            ? apiRequest(`/farms/${farmId}/customers/${editingCustomer.id}`, {
                method: 'PATCH',
                body,
              })
            : apiRequest(`/farms/${farmId}/customers`, {
                method: 'POST',
                body: { ...body, id: entityId },
              }),
        onOptimisticQueue: async (entityId) => {
          const updateCustomers = (prev: { customers: CustomerItem[] } | null | undefined) => {
            const list = prev?.customers ?? [];
            if (editingCustomer) {
              return {
                customers: list.map((c) =>
                  c.id === editingCustomer.id ? { ...c, ...body, _pendingSync: true } : c,
                ),
              };
            }
            const optimisticCust: CustomerItem = {
              id: entityId,
              farmId,
              name: body.name,
              phone: body.phone,
              location: body.location,
              agreedPricePerLitre: body.agreedPricePerLitre,
              expectedDailyLitres: body.expectedDailyLitres,
              agreementNotes: body.agreementNotes,
              status: body.status,
              balance: canViewPayments
                ? {
                    totalBilledKes: 0,
                    totalPaidKes: 0,
                    outstandingBalanceKes: 0,
                    creditBalanceKes: 0,
                  }
                : null,
              version: 1,
              _pendingSync: true,
            };
            return { customers: [...list, optimisticCust] };
          };

          queryClient.setQueryData<{ customers: CustomerItem[] }>(['customers', farmId], (prev) =>
            updateCustomers(prev),
          );
          await patchCachedEndpoint<{ customers: CustomerItem[] }>(
            farmId,
            `/farms/${farmId}/customers`,
            (prev) => updateCustomers(prev),
          );
        },
      });
    },
    onSuccess: (outcome) => {
      setCustomerModalOpen(false);
      if (outcome.queued) {
        setDeliveryFeedback({
          tone: 'info',
          msg: t.customers.customerSavedOffline,
        });
      } else {
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setCustError(err instanceof ApiClientError ? err.message : t.customers.customerSaveError);
    },
  });

  // Statement modal
  const [statementCustomerId, setStatementCustomerId] = useState<string | null>(null);
  const statementQuery = useQuery({
    queryKey: ['customer-statement', farmId, statementCustomerId],
    queryFn: () =>
      apiRequest<CustomerStatementData>(
        `/farms/${farmId}/customers/${statementCustomerId}/statement`,
      ),
    enabled: Boolean(farmId) && Boolean(statementCustomerId) && canViewPayments,
  });

  // Record Payment form
  const [payCustomerId, setPayCustomerId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('MPESA');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(getNairobiTodayDate());
  const [payNotes, setPayNotes] = useState('');
  const [payFeedback, setPayFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);

  const recordPaymentMutation = useMutation({
    mutationFn: () => {
      const amountNum = Number(payAmount);
      const cust = customers.find((c) => c.id === payCustomerId);
      const payload = {
        customerId: payCustomerId,
        amountKes: amountNum,
        method: payMethod,
        referenceCode: payRef.trim() || undefined,
        paymentDate: payDate,
        notes: payNotes.trim() || undefined,
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Payment',
        operation: 'CREATE',
        payload,
        label: tFmt(t.customers.syncLabelPayment, {
          amount: amountNum,
          name: cust?.name ?? t.common.customer,
        }),
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/payments`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const optimisticPayment: PaymentItem = {
            id: entityId,
            farmId,
            customerId: payCustomerId,
            customer: {
              id: payCustomerId,
              name: cust?.name ?? t.common.customer,
              phone: cust?.phone ?? '',
            },
            paymentDate: payDate,
            amountKes: amountNum,
            method: payMethod,
            referenceCode: payRef.trim() || null,
            notes: payNotes.trim() || null,
            isVoided: false,
            voidReason: null,
            voidedAt: null,
            recordedBy: {
              id: user?.id ?? 'local',
              fullName: user?.fullName ?? t.common.you,
            },
            createdAt: new Date().toISOString(),
            _pendingSync: true,
          };

          const prependPayment = (prev: { payments: PaymentItem[] } | null | undefined) => ({
            payments: [optimisticPayment, ...(prev?.payments ?? [])],
          });

          queryClient.setQueryData<{ payments: PaymentItem[] }>(['payments', farmId], (prev) =>
            prependPayment(prev),
          );
          await patchCachedEndpoint<{ payments: PaymentItem[] }>(
            farmId,
            `/farms/${farmId}/payments?limit=50`,
            (prev) => prependPayment(prev),
          );
        },
      });
    },
    onSuccess: (outcome) => {
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
      if (outcome.queued) {
        setPayFeedback({
          tone: 'info',
          msg: t.customers.paymentSavedOffline,
        });
      } else {
        setPayFeedback({ tone: 'success', msg: t.customers.paymentSaved });
        queryClient.invalidateQueries({ queryKey: ['payments', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setPayFeedback({
        tone: 'error',
        msg: err instanceof ApiClientError ? err.message : t.customers.paymentError,
      });
    },
  });

  const voidPaymentMutation = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) =>
      executeOfflineAwareMutation({
        farmId,
        entityType: 'Payment',
        operation: 'ARCHIVE',
        entityId: paymentId,
        payload: { reason },
        label: t.customers.syncLabelVoidPayment,
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/payments/${paymentId}/void`, {
            method: 'POST',
            body: { reason },
          }),
        onOptimisticQueue: async () => {
          const removePayment = (prev: { payments: PaymentItem[] } | null | undefined) => ({
            payments: (prev?.payments ?? []).filter((p) => p.id !== paymentId),
          });
          queryClient.setQueryData<{ payments: PaymentItem[] }>(['payments', farmId], (prev) =>
            removePayment(prev),
          );
          await patchCachedEndpoint<{ payments: PaymentItem[] }>(
            farmId,
            `/farms/${farmId}/payments?limit=50`,
            (prev) => removePayment(prev),
          );
        },
      }),
    onSuccess: (outcome) => {
      if (outcome.queued) {
        setPayFeedback({
          tone: 'info',
          msg: t.customers.paymentVoidOffline,
        });
      } else {
        queryClient.invalidateQueries({ queryKey: ['payments', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
  });

  const customers = customersQuery.data?.customers ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{t.customers.title}</h1>
          <p className="text-sm text-slate-600">{t.customers.subtitle}</p>
        </div>
        {canManageCustomers && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              loading={runPaymentRemindersMutation.isPending}
              onClick={() => runPaymentRemindersMutation.mutate()}
            >
              <Bell className="h-4 w-4" />
              {t.customers.runPaymentRemindersBtn}
            </Button>
            <Button type="button" onClick={openAddCustomer}>
              <Plus className="h-5 w-5" />
              {t.customers.addCustomer}
            </Button>
          </div>
        )}
      </div>

      {paymentReminderFeedback && (
        <AlertBanner tone={paymentReminderFeedback.tone} message={paymentReminderFeedback.msg} />
      )}

      {/* Section Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'deliveries' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'deliveries'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {t.customers.tabDeliveries}
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'customers' })}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'customers'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {tFmt(t.customers.tabCustomers, { count: customers.length })}
        </button>
        {(canViewPayments || canCreatePayments) && (
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'payments' })}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
              activeTab === 'payments'
                ? 'bg-[#1b6b3a] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {t.customers.tabPayments}
          </button>
        )}
      </div>

      {/* TAB 1: DAILY DELIVERIES */}
      {activeTab === 'deliveries' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-full sm:w-56">
              <Input
                label={t.customers.deliveryDateLabel}
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
              />
            </div>
          </div>

          {deliveryFeedback && (
            <AlertBanner tone={deliveryFeedback.tone} message={deliveryFeedback.msg} />
          )}

          {checklistQuery.data && checklistQuery.data.supplyBalance.isSupplyShortage && (
            <AlertBanner
              tone="warning"
              title={t.customers.shortageTitle}
              message={tFmt(t.customers.shortageMessage, {
                available: formatLitres(checklistQuery.data.supplyBalance.availableForSaleLitres),
                demand: formatLitres(checklistQuery.data.supplyBalance.totalCustomerDemandLitres),
                shortage: formatLitres(checklistQuery.data.supplyBalance.supplyShortageLitres),
              })}
            />
          )}

          {checklistQuery.isLoading ? (
            <div className="h-36 animate-pulse rounded-2xl bg-white border border-slate-200" />
          ) : checklistQuery.data?.checklist.length === 0 ? (
            <Card className="text-center py-8 space-y-2">
              <p className="font-bold text-slate-900">{t.customers.noActiveCustomers}</p>
              <p className="text-sm text-slate-600">
                {canManageCustomers
                  ? t.customers.noActiveCustomersOwner
                  : t.customers.noActiveCustomersAssistant}
              </p>
              {canManageCustomers && (
                <div className="pt-2">
                  <Button type="button" onClick={openAddCustomer}>
                    <Plus className="h-5 w-5" />
                    {t.customers.addFirstCustomer}
                  </Button>
                </div>
              )}
            </Card>
          ) : (
            <div className="space-y-3">
              {checklistQuery.data?.checklist.map((item) => (
                <Card key={item.customerId} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Link
                      to={`/customers/${item.customerId}`}
                      className="group flex items-center gap-3 min-w-0"
                    >
                      <InitialsAvatar
                        name={item.name}
                        size="md"
                        tone={item.isFulfilled ? 'green' : 'amber'}
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate group-hover:text-[#1b6b3a] transition-colors">
                          {item.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {item.phone}
                          {item.location ? ` • ${item.location}` : ''} •{' '}
                          {formatKes(item.agreedPricePerLitre)}/L
                        </p>
                      </div>
                    </Link>

                    <Badge tone={item.isFulfilled ? 'green' : 'amber'}>
                      {item.isFulfilled
                        ? tFmt(t.customers.deliveredBadge, {
                            litres: formatLitres(item.deliveredTodayLitres),
                          })
                        : tFmt(t.customers.expectedBadge, {
                            litres: formatLitres(item.expectedDailyLitres),
                          })}
                    </Badge>
                  </div>

                  {canCreateDelivery && (
                    <div className="flex flex-wrap gap-2">
                      {!item.isFulfilled && item.remainingLitres > 0 && (
                        <Button
                          type="button"
                          size="md"
                          loading={createDeliveryMutation.isPending}
                          onClick={() => {
                            setDeliveryFeedback(null);
                            createDeliveryMutation.mutate({
                              customerId: item.customerId,
                              quantityLitres: item.remainingLitres,
                              deliveryDate: selectedDate,
                            });
                          }}
                        >
                          <Check className="h-4 w-4" />
                          {tFmt(t.customers.deliverBtn, {
                            litres: formatLitres(item.remainingLitres),
                          })}
                        </Button>
                      )}

                      <Button
                        type="button"
                        size="md"
                        variant="outline"
                        onClick={() => {
                          setCustomDeliveryCust({
                            id: item.customerId,
                            name: item.name,
                            defaultLitres: item.remainingLitres || item.expectedDailyLitres || 1,
                          });
                          setCustomQty(
                            String(item.remainingLitres || item.expectedDailyLitres || 1),
                          );
                          setCustomNotes('');
                        }}
                      >
                        <Truck className="h-4 w-4" />
                        {t.customers.customQtyBtn}
                      </Button>
                    </div>
                  )}

                  {item.deliveries.length > 0 && (
                    <div className="rounded-xl bg-[#f6f9f4] px-3 py-2 text-xs text-slate-700 space-y-2">
                      {item.deliveries.map((d) => (
                        <div
                          key={d.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span>
                              {formatLitres(d.quantityLitres)} ({formatKes(d.totalAmountKes)}) •{' '}
                              {tFmt(t.customers.deliveredBy, { name: d.recordedBy.fullName })}
                            </span>
                            {d.notes && (
                              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                {d.notes}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {d._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
                            {d.deliveryStatus === 'PENDING' && (
                              <Badge tone="amber">{t.statuses.delivery.PENDING}</Badge>
                            )}
                            <Badge
                              tone={
                                d.paymentStatus === 'PAID'
                                  ? 'green'
                                  : d.paymentStatus === 'PARTIALLY_PAID'
                                    ? 'blue'
                                    : 'slate'
                              }
                            >
                              {t.statuses.payment[d.paymentStatus]}
                            </Badge>
                            {canUpdateDelivery && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditDelivery(d)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  {t.customers.editDeliveryBtn}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openCancelDelivery(d)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                >
                                  <Ban className="h-3 w-3" />
                                  {t.customers.cancelDeliveryBtn}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CUSTOMERS */}
      {activeTab === 'customers' && (
        <div className="space-y-3">
          {customersQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-2xl bg-white border border-slate-200" />
          ) : customers.length === 0 ? (
            <Card className="text-center py-8 space-y-2">
              <p className="font-bold text-slate-900">{t.customers.noCustomersRegistered}</p>
              <p className="text-sm text-slate-600">{t.customers.noCustomersHint}</p>
            </Card>
          ) : (
            customers.map((c) => (
              <Card key={c.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <Link
                    to={`/customers/${c.id}`}
                    className="group flex items-center gap-3 min-w-0"
                  >
                    <InitialsAvatar name={c.name} />
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-slate-900 group-hover:text-[#1b6b3a] transition-colors">
                          {c.name}
                        </p>
                        <Badge tone={c.status === 'ACTIVE' ? 'green' : 'slate'}>
                          {t.statuses.customer[c.status]}
                        </Badge>
                        {c._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
                      </div>
                      <p className="text-xs text-slate-600">
                        {c.phone}
                        {c.location ? ` • ${c.location}` : ''}
                      </p>
                    </div>
                  </Link>

                  {c.balance && (
                    <div className="text-right">
                      <p className="text-xs font-semibold text-slate-500">
                        {t.customers.outstandingBalance}
                      </p>
                      <p
                        className={`text-lg font-extrabold ${
                          c.balance.outstandingBalanceKes > 0
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatKes(c.balance.outstandingBalanceKes)}
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl bg-[#f6f9f4] p-3 text-xs">
                  <div>
                    <p className="text-slate-500">{t.customers.agreedPrice}</p>
                    <p className="font-bold text-slate-900">
                      {formatKes(c.agreedPricePerLitre)}/L
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">
                      {c.deliveryFrequency === 'WEEKLY'
                        ? t.customers.weeklyOrder
                        : t.customers.dailyOrder}
                    </p>
                    <p className="font-bold text-slate-900">
                      {c.deliveryFrequency === 'WEEKLY'
                        ? formatLitres(c.expectedWeeklyLitres ?? c.expectedDailyLitres * 7)
                        : formatLitres(c.expectedDailyLitres)}
                    </p>
                  </div>
                  {c.balance && (
                    <>
                      <div>
                        <p className="text-slate-500">{t.customers.totalBilled}</p>
                        <p className="font-bold text-slate-900">
                          {formatKes(c.balance.totalBilledKes)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t.customers.totalPaid}</p>
                        <p className="font-bold text-emerald-700">
                          {formatKes(c.balance.totalPaidKes)}
                        </p>
                      </div>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link
                    to={`/customers/${c.id}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#e6f2ea] px-4 py-2.5 text-sm font-bold text-[#14532d] hover:bg-[#d4eadb]"
                  >
                    {t.customers.viewDetails}
                    <ChevronRight className="h-4 w-4" />
                  </Link>

                  {canCreatePayments && (
                    <Button
                      type="button"
                      size="md"
                      variant="secondary"
                      onClick={() => {
                        setPayCustomerId(c.id);
                        if (c.balance && c.balance.outstandingBalanceKes > 0) {
                          setPayAmount(String(c.balance.outstandingBalanceKes));
                        }
                        setSearchParams({ tab: 'payments' });
                      }}
                    >
                      <Banknote className="h-4 w-4" />
                      {t.customers.recordPaymentBtn}
                    </Button>
                  )}

                  {canViewPayments && (
                    <Button
                      type="button"
                      size="md"
                      variant="outline"
                      onClick={() => setStatementCustomerId(c.id)}
                    >
                      <FileText className="h-4 w-4" />
                      {t.customers.statementBtn}
                    </Button>
                  )}

                  {canManageCustomers && (
                    <Button
                      type="button"
                      size="md"
                      variant="ghost"
                      onClick={() => openEditCustomer(c)}
                    >
                      <Edit3 className="h-4 w-4" />
                      {t.common.edit}
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 3: PAYMENTS */}
      {activeTab === 'payments' && (canViewPayments || canCreatePayments) && (
        <div className="space-y-5">
          {canCreatePayments && (
            <Card className="border-2 border-[#1b6b3a]/20">
              <h2 className="text-lg font-extrabold text-slate-900">
                {t.customers.recordPaymentTitle}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">{t.customers.recordPaymentHint}</p>

              {payFeedback && (
                <div className="mt-3">
                  <AlertBanner tone={payFeedback.tone} message={payFeedback.msg} />
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPayFeedback(null);
                  recordPaymentMutation.mutate();
                }}
                className="mt-4 space-y-4"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="pay-customer"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.customers.customerLabel}
                  </label>
                  <select
                    id="pay-customer"
                    value={payCustomerId}
                    onChange={(e) => setPayCustomerId(e.target.value)}
                    required
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-semibold text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                  >
                    <option value="">{t.customers.selectCustomerPlaceholder}</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.balance
                          ? ` ${tFmt(t.customers.owesAmount, { amount: formatKes(c.balance.outstandingBalanceKes) })}`
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <MpesaPasteHelper
                  onParsed={(parsed) => {
                    setPayAmount(String(parsed.amountKes));
                    if (parsed.referenceCode) setPayRef(parsed.referenceCode);
                    if (parsed.date) setPayDate(parsed.date);
                    setPayMethod('MPESA');
                  }}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label={t.customers.amountReceivedLabel}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="1"
                    placeholder={t.customers.amountPlaceholder}
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    required
                  />
                  <Input
                    label={t.customers.paymentDateLabel}
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-sm font-semibold text-slate-800">
                    {t.customers.paymentMethodLabel}
                  </span>
                  <div className="grid grid-cols-4 gap-2">
                    {(['MPESA', 'CASH', 'BANK', 'OTHER'] as PaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPayMethod(m)}
                        className={`min-h-[44px] rounded-xl border-2 text-xs sm:text-sm font-bold ${
                          payMethod === m
                            ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {t.statuses.paymentMethod[m]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label={t.customers.referenceLabel}
                    placeholder={t.customers.referencePlaceholder}
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value.toUpperCase())}
                  />
                  <Input
                    label={t.customers.notesOptionalLabel}
                    placeholder={t.customers.paymentNotesPlaceholder}
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                  />
                </div>

                <Button type="submit" loading={recordPaymentMutation.isPending} className="w-full">
                  {t.customers.savePaymentBtn}
                </Button>
              </form>
            </Card>
          )}

          {canViewPayments && (
            <Card>
              <h2 className="text-base font-bold text-slate-900 mb-3">
                {t.customers.paymentHistoryTitle}
              </h2>
              {paymentsQuery.isLoading ? (
                <p className="text-sm text-slate-500">{t.customers.loadingPayments}</p>
              ) : paymentsQuery.data?.payments.length === 0 ? (
                <p className="text-sm text-slate-500">{t.customers.noPayments}</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {paymentsQuery.data?.payments.map((p) => (
                    <div
                      key={p.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-emerald-700">
                            {formatKes(p.amountKes)}
                          </span>
                          <Badge tone="blue">{t.statuses.paymentMethod[p.method]}</Badge>
                          <span className="font-semibold text-slate-900">{p.customer.name}</span>
                          {p._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {formatNairobiDate(p.paymentDate, locale)} •{' '}
                          {tFmt(t.customers.recordedBy, { name: p.recordedBy.fullName })}
                          {p.referenceCode
                            ? ` • ${tFmt(t.customers.refPrefix, { ref: p.referenceCode })}`
                            : ''}
                        </p>
                      </div>

                      {canVoidPayments && !p.isVoided && (
                        <Button
                          type="button"
                          size="md"
                          variant="ghost"
                          onClick={() => {
                            const reason = window.prompt(
                              tFmt(t.customers.voidPrompt, {
                                amount: formatKes(p.amountKes),
                                name: p.customer.name,
                              }),
                            );
                            if (reason && reason.trim().length >= 3) {
                              voidPaymentMutation.mutate({ paymentId: p.id, reason: reason.trim() });
                            }
                          }}
                        >
                          {t.customers.voidBtn}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* Edit Delivery Modal */}
      {editingDelivery && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-delivery-modal-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="edit-delivery-modal-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {tFmt(t.customers.editDeliveryModalTitle, {
                  name: editingDelivery.customer?.name ?? t.common.customer,
                })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setEditingDelivery(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {editDeliveryError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={editDeliveryError} />
              </div>
            )}

            <div className="mt-3 rounded-xl bg-[#f6f9f4] px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
              <p className="font-semibold">
                {tFmt(t.customers.unitPriceSummary, {
                  price: formatKes(editingDelivery.unitPriceKes),
                  total: formatKes(
                    Math.max(0, Number(editDeliveryQty || 0)) * editingDelivery.unitPriceKes,
                  ),
                })}
              </p>
              {editingDelivery.paidAmountKes > 0 && (
                <p className="text-amber-800 font-medium">
                  {tFmt(t.customers.alreadyPaidHint, {
                    amount: formatKes(editingDelivery.paidAmountKes),
                  })}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setEditDeliveryError(null);
                updateDeliveryMutation.mutate({
                  delivery: editingDelivery,
                  mode: 'edit',
                  body: {
                    quantityLitres: Number(editDeliveryQty),
                    deliveryStatus: editDeliveryStatus,
                    notes: editDeliveryNotes.trim() || null,
                  },
                });
              }}
              className="mt-4 space-y-4"
            >
              <Input
                id="edit-delivery-qty"
                label={t.customers.qtyDeliveredLabel}
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                max="500"
                value={editDeliveryQty}
                onChange={(e) => setEditDeliveryQty(e.target.value)}
                required
              />

              <div className="space-y-1.5">
                <label
                  htmlFor="edit-delivery-status"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {t.customers.deliveryStatusLabel}
                </label>
                <select
                  id="edit-delivery-status"
                  value={editDeliveryStatus}
                  onChange={(e) =>
                    setEditDeliveryStatus(e.target.value as 'DELIVERED' | 'PENDING')
                  }
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium text-slate-900 focus:border-[#1b6b3a] focus:outline-none"
                >
                  <option value="DELIVERED">{t.statuses.delivery.DELIVERED}</option>
                  <option value="PENDING">{t.statuses.delivery.PENDING}</option>
                </select>
              </div>

              <Input
                id="edit-delivery-notes"
                label={t.customers.notesOptionalLabel}
                placeholder={t.customers.deliveryNotesPlaceholder}
                maxLength={500}
                value={editDeliveryNotes}
                onChange={(e) => setEditDeliveryNotes(e.target.value)}
              />

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setEditingDelivery(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  type="submit"
                  loading={
                    updateDeliveryMutation.isPending &&
                    updateDeliveryMutation.variables?.mode === 'edit'
                  }
                  className="flex-1"
                >
                  {t.common.saveChanges}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Delivery Confirmation Modal */}
      {cancellingDelivery && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-delivery-modal-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="cancel-delivery-modal-title"
                className="flex items-center gap-2 text-lg font-extrabold text-red-900"
              >
                <Ban className="h-5 w-5 text-red-600 shrink-0" />
                {tFmt(t.customers.cancelDeliveryModalTitle, {
                  name: cancellingDelivery.customer?.name ?? t.common.customer,
                })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setCancellingDelivery(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {cancellingDelivery.paidAmountKes > 0 ? (
                <AlertBanner
                  tone="error"
                  message={tFmt(t.customers.cancelDeliveryPaidBlocked, {
                    amount: formatKes(cancellingDelivery.paidAmountKes),
                  })}
                />
              ) : (
                <AlertBanner
                  tone="warning"
                  message={tFmt(t.customers.cancelDeliveryModalBody, {
                    qty: formatLitres(cancellingDelivery.quantityLitres),
                    total: formatKes(cancellingDelivery.totalAmountKes),
                    date: formatNairobiDate(cancellingDelivery.deliveryDate, locale),
                  })}
                />
              )}

              {cancelDeliveryError && (
                <AlertBanner tone="error" message={cancelDeliveryError} />
              )}

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setCancellingDelivery(null)}
                >
                  {t.customers.keepDeliveryBtn}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  className="flex-1"
                  disabled={cancellingDelivery.paidAmountKes > 0}
                  loading={
                    updateDeliveryMutation.isPending &&
                    updateDeliveryMutation.variables?.mode === 'cancel'
                  }
                  onClick={() => {
                    setCancelDeliveryError(null);
                    updateDeliveryMutation.mutate({
                      delivery: cancellingDelivery,
                      mode: 'cancel',
                      body: { deliveryStatus: 'CANCELLED' },
                    });
                  }}
                >
                  {t.customers.cancelDeliveryConfirmBtn}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Custom Delivery Quantity Modal */}
      {customDeliveryCust && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-lg font-extrabold text-slate-900">
                {tFmt(t.customers.customDeliveryModalTitle, { name: customDeliveryCust.name })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setCustomDeliveryCust(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createDeliveryMutation.mutate({
                  customerId: customDeliveryCust.id,
                  quantityLitres: Number(customQty),
                  deliveryDate: selectedDate,
                  notes: customNotes.trim() || undefined,
                });
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label={t.customers.qtyDeliveredLabel}
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                required
              />
              <Input
                label={t.customers.notesOptionalLabel}
                placeholder={t.customers.deliveryNotesPlaceholder}
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setCustomDeliveryCust(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  type="submit"
                  loading={createDeliveryMutation.isPending}
                  className="flex-1"
                >
                  {t.customers.saveDeliveryBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-lg font-extrabold text-slate-900">
                {editingCustomer
                  ? tFmt(t.customers.editCustomerModalTitle, { name: editingCustomer.name })
                  : t.customers.addCustomer}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setCustomerModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {custError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={custError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setCustError(null);
                saveCustomerMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label={t.customers.customerNameLabel}
                placeholder={t.customers.customerNamePlaceholder}
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                required
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.customers.phoneLabel}
                  type="tel"
                  placeholder="0712 345 678"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  required
                />
                <Input
                  label={t.customers.locationOptionalLabel}
                  placeholder={t.customers.locationPlaceholder}
                  value={custLocation}
                  onChange={(e) => setCustLocation(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-slate-800">
                  {t.customers.deliveryFrequencyLabel}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'DAILY', label: t.customers.freqDaily },
                      { key: 'WEEKLY', label: t.customers.freqWeekly },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setCustDeliveryFrequency(opt.key)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                        custDeliveryFrequency === opt.key
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t.customers.agreedPriceLabel}
                  type="number"
                  step="0.5"
                  min="1"
                  value={custPrice}
                  onChange={(e) => setCustPrice(e.target.value)}
                  required
                />
                {custDeliveryFrequency === 'WEEKLY' ? (
                  <Input
                    label={t.customers.expectedWeeklyLitresLabel}
                    type="number"
                    step="0.5"
                    min="0"
                    value={custExpectedWeekly}
                    onChange={(e) => setCustExpectedWeekly(e.target.value)}
                    hint={tFmt(t.customers.weeklyEquivalentHint, {
                      daily: formatLitres(Number(custExpectedWeekly || 0) / 7),
                    })}
                    required
                  />
                ) : (
                  <Input
                    label={t.customers.expectedDailyLabel}
                    type="number"
                    step="0.5"
                    min="0"
                    value={custExpected}
                    onChange={(e) => setCustExpected(e.target.value)}
                    required
                  />
                )}
              </div>

              {editingCustomer && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="cust-status"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {t.customers.statusLabel}
                  </label>
                  <select
                    id="cust-status"
                    value={custStatus}
                    onChange={(e) => setCustStatus(e.target.value as CustomerStatus)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium"
                  >
                    <option value="ACTIVE">{t.statuses.customer.ACTIVE}</option>
                    <option value="PAUSED">{t.statuses.customer.PAUSED}</option>
                    <option value="INACTIVE">{t.statuses.customer.INACTIVE}</option>
                  </select>
                </div>
              )}

              <Input
                label={t.customers.agreementNotesLabel}
                placeholder={t.customers.agreementNotesPlaceholder}
                value={custNotes}
                onChange={(e) => setCustNotes(e.target.value)}
              />

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setCustomerModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={saveCustomerMutation.isPending} className="flex-1">
                  {editingCustomer ? t.common.saveChanges : t.customers.addCustomer}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Statement Modal */}
      {statementCustomerId && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[90vh] overflow-y-auto safe-bottom">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-lg font-extrabold text-slate-900">
                {t.customers.statementModalTitle}
              </h2>
              <button
                type="button"
                aria-label={t.customers.closeStatementAria}
                onClick={() => setStatementCustomerId(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {statementQuery.isLoading ? (
              <p className="py-6 text-sm text-slate-500">{t.customers.loadingStatement}</p>
            ) : statementQuery.data ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl bg-[#f6f9f4] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900">{statementQuery.data.customer.name}</p>
                    <p className="text-xs text-slate-600">{statementQuery.data.customer.phone}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-500">{t.customers.currentBalanceOwed}</p>
                    <p className="text-xl font-extrabold text-[#1b6b3a]">
                      {formatKes(statementQuery.data.summary.outstandingBalanceKes)}
                    </p>
                  </div>
                </div>

                {statementQuery.data.lines.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.customers.noStatementLines}</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {statementQuery.data.lines.map((line) => (
                      <div
                        key={line.id}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            {line.description}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatNairobiDate(line.date, locale)}
                            {line.reference ? ` • ${line.reference}` : ''}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p
                            className={`text-sm font-bold ${
                              line.type === 'PAYMENT' ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {line.type === 'PAYMENT'
                              ? `- ${formatKes(line.creditKes)}`
                              : `+ ${formatKes(line.debitKes)}`}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {tFmt(t.customers.balPrefix, {
                              amount: formatKes(line.runningBalanceKes),
                            })}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <AlertTriangle className="h-5 w-5 text-red-500" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
