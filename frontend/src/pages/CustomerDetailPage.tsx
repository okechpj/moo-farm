import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  Banknote,
  Bell,
  Edit3,
  ExternalLink,
  FileText,
  MapPin,
  MessageSquare,
  Phone,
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
  CustomerDetailItem,
  CustomerItem,
  CustomerMessageTargetType,
  CustomerMessagingStatusData,
  CustomerRecentDeliveryItem,
  CustomerStatementData,
  CustomerStatus,
  DeliveryStatus,
  MessagingChannel,
  PaymentMethod,
  SendCustomerMessageResult,
} from '../types/api';

type DetailTab = 'deliveries' | 'statement';

export function CustomerDetailPage() {
  const t = useT();
  const { customerId = '' } = useParams<{ customerId: string }>();
  const locale = useAuthStore((s) => s.locale);
  const queryClient = useQueryClient();
  const activeMembership = useAuthStore((s) => s.getActiveMembership());
  const farmId = activeMembership?.farmId ?? '';
  const perms = new Set(activeMembership?.permissions ?? []);

  const canManageCustomers = perms.has('customers.manage');
  const canCreateDelivery = perms.has('deliveries.create');
  const canUpdateDelivery = perms.has('deliveries.update');
  const canViewPayments = perms.has('payments.view');
  const canCreatePayments = perms.has('payments.create');

  const [activeTab, setActiveTab] = useState<DetailTab>('deliveries');
  const [pageFeedback, setPageFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    msg: string;
  } | null>(null);

  const detailQuery = useQuery({
    queryKey: ['customer-detail', farmId, customerId],
    queryFn: () =>
      apiRequest<{ customer: CustomerDetailItem }>(`/farms/${farmId}/customers/${customerId}`),
    enabled: Boolean(farmId) && Boolean(customerId),
  });

  const statementQuery = useQuery({
    queryKey: ['customer-statement', farmId, customerId],
    queryFn: () =>
      apiRequest<CustomerStatementData>(`/farms/${farmId}/customers/${customerId}/statement`),
    enabled: Boolean(farmId) && Boolean(customerId) && canViewPayments && activeTab === 'statement',
  });

  const customer = detailQuery.data?.customer;

  // Edit Customer Modal
  const [editCustomerOpen, setEditCustomerOpen] = useState(false);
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

  function openEditCustomer(current: CustomerDetailItem) {
    setCustName(current.name);
    setCustPhone(current.phone);
    setCustLocation(current.location ?? '');
    setCustPrice(String(current.agreedPricePerLitre));
    setCustDeliveryFrequency(current.deliveryFrequency ?? 'DAILY');
    setCustExpected(String(current.expectedDailyLitres));
    setCustExpectedWeekly(
      String(current.expectedWeeklyLitres ?? Number((current.expectedDailyLitres * 7).toFixed(2))),
    );
    setCustNotes(current.agreementNotes ?? '');
    setCustStatus(current.status);
    setCustError(null);
    setEditCustomerOpen(true);
  }

  const updateCustomerMutation = useMutation({
    mutationFn: () => {
      if (!customer) throw new Error('Customer not loaded');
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
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'Customer',
        operation: 'UPDATE',
        entityId: customer.id,
        baseVersion: customer.version,
        payload: body,
        label: tFmt(t.customers.syncLabelUpdateCustomer, { name: body.name }),
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/customers/${customer.id}`, {
            method: 'PATCH',
            body,
          }),
        onOptimisticQueue: async () => {
          const patchDetail = (prev: { customer: CustomerDetailItem } | null | undefined) => {
            if (!prev?.customer) return prev ?? null;
            return {
              customer: {
                ...prev.customer,
                ...body,
                _pendingSync: true,
              },
            };
          };
          const patchList = (prev: { customers: CustomerItem[] } | null | undefined) => {
            if (!prev?.customers) return prev ?? null;
            return {
              customers: prev.customers.map((c) =>
                c.id === customer.id ? { ...c, ...body, _pendingSync: true } : c,
              ),
            };
          };

          queryClient.setQueryData<{ customer: CustomerDetailItem }>(
            ['customer-detail', farmId, customerId],
            (prev) => patchDetail(prev) ?? prev,
          );
          queryClient.setQueryData<{ customers: CustomerItem[] }>(['customers', farmId], (prev) =>
            patchList(prev) ?? prev,
          );
          await Promise.all([
            patchCachedEndpoint<{ customer: CustomerDetailItem }>(
              farmId,
              `/farms/${farmId}/customers/${customerId}`,
              (prev) => patchDetail(prev),
            ),
            patchCachedEndpoint<{ customers: CustomerItem[] }>(
              farmId,
              `/farms/${farmId}/customers`,
              (prev) => patchList(prev),
            ),
          ]);
        },
      });
    },
    onSuccess: (outcome) => {
      setEditCustomerOpen(false);
      if (outcome.queued) {
        setPageFeedback({ tone: 'info', msg: t.customers.customerSavedOffline });
      } else {
        setPageFeedback({ tone: 'success', msg: t.customers.customerUpdated });
        queryClient.invalidateQueries({ queryKey: ['customer-detail', farmId, customerId] });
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

  // Customer SMS / WhatsApp Modal
  const [msgModalOpen, setMsgModalOpen] = useState(false);
  const [msgTargetType, setMsgTargetType] =
    useState<CustomerMessageTargetType>('STATEMENT');
  const [msgPaymentId, setMsgPaymentId] = useState<string | undefined>(undefined);
  const [msgChannel, setMsgChannel] = useState<MessagingChannel>('WHATSAPP');
  const [msgLocale, setMsgLocale] = useState<'en' | 'sw'>(locale);
  const [msgCustomText, setMsgCustomText] = useState('');
  const [msgError, setMsgError] = useState<string | null>(null);
  const [msgResult, setMsgResult] = useState<SendCustomerMessageResult | null>(null);

  const msgStatusQuery = useQuery({
    queryKey: ['customer-messaging-status', farmId, customerId],
    queryFn: () =>
      apiRequest<CustomerMessagingStatusData>(
        `/farms/${farmId}/customers/reminders/status?customerId=${customerId}`,
      ),
    enabled: Boolean(farmId) && Boolean(customerId) && msgModalOpen,
  });

  function openCustomerMessageModal(
    targetType: CustomerMessageTargetType,
    paymentId?: string,
  ) {
    setMsgTargetType(targetType);
    setMsgPaymentId(paymentId);
    setMsgLocale(locale);
    setMsgCustomText('');
    setMsgError(null);
    setMsgResult(null);
    setMsgModalOpen(true);
  }

  const sendCustomerMessageMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ messageResult: SendCustomerMessageResult }>(
        `/farms/${farmId}/customers/${customerId}/send-message`,
        {
          method: 'POST',
          body: {
            channel: msgChannel,
            targetType: msgTargetType,
            ...(msgPaymentId ? { paymentId: msgPaymentId } : {}),
            locale: msgLocale,
            ...(msgCustomText.trim() ? { customMessage: msgCustomText.trim() } : {}),
          },
        },
      ),
    onSuccess: (res) => {
      setMsgError(null);
      setMsgResult(res.messageResult);
      queryClient.invalidateQueries({
        queryKey: ['customer-messaging-status', farmId, customerId],
      });
    },
    onError: (err) => {
      setMsgError(
        err instanceof ApiClientError ? err.message : t.customers.customerMessageError,
      );
    },
  });

  // Log Delivery Modal
  const [deliveryModalOpen, setDeliveryModalOpen] = useState(false);
  const [deliveryQty, setDeliveryQty] = useState('');
  const [deliveryDate, setDeliveryDate] = useState(getNairobiTodayDate());
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryError, setDeliveryError] = useState<string | null>(null);

  function openLogDelivery(current: CustomerDetailItem) {
    setDeliveryQty(String(current.expectedDailyLitres || 1));
    setDeliveryDate(getNairobiTodayDate());
    setDeliveryNotes('');
    setDeliveryError(null);
    setDeliveryModalOpen(true);
  }

  const createDeliveryMutation = useMutation({
    mutationFn: () => {
      if (!customer) throw new Error('Customer not loaded');
      const qtyNum = Number(deliveryQty);
      const body = {
        customerId: customer.id,
        quantityLitres: qtyNum,
        deliveryDate,
        deliveryStatus: 'DELIVERED' as const,
        notes: deliveryNotes.trim() || undefined,
      };
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'MilkDelivery',
        operation: 'CREATE',
        payload: body,
        label: tFmt(t.customers.syncLabelDeliver, { qty: qtyNum, name: customer.name }),
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/deliveries`, {
            method: 'POST',
            body: { ...body, id: entityId },
          }),
        onOptimisticQueue: async (entityId) => {
          const totalAmount = Number((qtyNum * customer.agreedPricePerLitre).toFixed(2));
          const optimisticDelivery: CustomerRecentDeliveryItem = {
            id: entityId,
            deliveryDate,
            quantityLitres: qtyNum,
            unitPriceKes: customer.agreedPricePerLitre,
            totalAmountKes: totalAmount,
            paidAmountKes: 0,
            deliveryStatus: 'DELIVERED',
            paymentStatus: 'UNPAID',
            notes: deliveryNotes.trim() || null,
          };
          const patchDetail = (prev: { customer: CustomerDetailItem } | null | undefined) => {
            if (!prev?.customer) return prev ?? null;
            return {
              customer: {
                ...prev.customer,
                recentDeliveries: [optimisticDelivery, ...prev.customer.recentDeliveries],
              },
            };
          };
          queryClient.setQueryData<{ customer: CustomerDetailItem }>(
            ['customer-detail', farmId, customerId],
            (prev) => patchDetail(prev) ?? prev,
          );
          await patchCachedEndpoint<{ customer: CustomerDetailItem }>(
            farmId,
            `/farms/${farmId}/customers/${customerId}`,
            (prev) => patchDetail(prev),
          );
        },
      });
    },
    onSuccess: (outcome) => {
      setDeliveryModalOpen(false);
      if (outcome.queued) {
        setPageFeedback({ tone: 'info', msg: t.customers.deliverySavedOffline });
      } else {
        setPageFeedback({ tone: 'success', msg: t.customers.deliverySaved });
        queryClient.invalidateQueries({ queryKey: ['customer-detail', farmId, customerId] });
        queryClient.invalidateQueries({ queryKey: ['customer-statement', farmId, customerId] });
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setDeliveryError(err instanceof ApiClientError ? err.message : t.customers.deliveryError);
    },
  });

  // Record Payment Modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('MPESA');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(getNairobiTodayDate());
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);

  function openRecordPayment(current: CustomerDetailItem) {
    setPayAmount(
      current.balance && current.balance.outstandingBalanceKes > 0
        ? String(current.balance.outstandingBalanceKes)
        : '',
    );
    setPayMethod('MPESA');
    setPayRef('');
    setPayDate(getNairobiTodayDate());
    setPayNotes('');
    setPayError(null);
    setPaymentModalOpen(true);
  }

  const recordPaymentMutation = useMutation({
    mutationFn: () => {
      if (!customer) throw new Error('Customer not loaded');
      const amountNum = Number(payAmount);
      const payload = {
        customerId: customer.id,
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
        label: tFmt(t.customers.syncLabelPayment, { amount: amountNum, name: customer.name }),
        onlineRequest: (entityId) =>
          apiRequest(`/farms/${farmId}/payments`, {
            method: 'POST',
            body: { ...payload, id: entityId },
          }),
      });
    },
    onSuccess: (outcome) => {
      setPaymentModalOpen(false);
      if (outcome.queued) {
        setPageFeedback({ tone: 'info', msg: t.customers.paymentSavedOffline });
      } else {
        setPageFeedback({ tone: 'success', msg: t.customers.paymentSaved });
        queryClient.invalidateQueries({ queryKey: ['customer-detail', farmId, customerId] });
        queryClient.invalidateQueries({ queryKey: ['customer-statement', farmId, customerId] });
        queryClient.invalidateQueries({ queryKey: ['payments', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
      }
    },
    onError: (err) => {
      setPayError(err instanceof ApiClientError ? err.message : t.customers.paymentError);
    },
  });

  // Edit / Cancel Delivery modals
  const [editingDelivery, setEditingDelivery] = useState<CustomerRecentDeliveryItem | null>(null);
  const [editDeliveryQty, setEditDeliveryQty] = useState('');
  const [editDeliveryStatus, setEditDeliveryStatus] = useState<'DELIVERED' | 'PENDING'>(
    'DELIVERED',
  );
  const [editDeliveryNotes, setEditDeliveryNotes] = useState('');
  const [editDeliveryError, setEditDeliveryError] = useState<string | null>(null);

  const [cancellingDelivery, setCancellingDelivery] = useState<CustomerRecentDeliveryItem | null>(
    null,
  );
  const [cancelDeliveryError, setCancelDeliveryError] = useState<string | null>(null);

  function openEditDelivery(d: CustomerRecentDeliveryItem) {
    setEditingDelivery(d);
    setEditDeliveryQty(String(d.quantityLitres));
    setEditDeliveryStatus(d.deliveryStatus === 'PENDING' ? 'PENDING' : 'DELIVERED');
    setEditDeliveryNotes(d.notes ?? '');
    setEditDeliveryError(null);
  }

  function openCancelDelivery(d: CustomerRecentDeliveryItem) {
    setCancellingDelivery(d);
    setCancelDeliveryError(null);
  }

  const updateDeliveryMutation = useMutation({
    mutationFn: (params: {
      delivery: CustomerRecentDeliveryItem;
      mode: 'edit' | 'cancel';
      body: {
        quantityLitres?: number;
        deliveryStatus?: DeliveryStatus;
        notes?: string | null;
      };
    }) => {
      const { delivery, mode, body } = params;
      const customerName = customer?.name ?? t.common.customer;
      const nextQty = body.quantityLitres ?? delivery.quantityLitres;
      return executeOfflineAwareMutation({
        farmId,
        entityType: 'MilkDelivery',
        operation: 'UPDATE',
        entityId: delivery.id,
        payload: body,
        label:
          mode === 'cancel'
            ? tFmt(t.customers.syncLabelCancelDelivery, { name: customerName })
            : tFmt(t.customers.syncLabelUpdateDelivery, { qty: nextQty, name: customerName }),
        onlineRequest: () =>
          apiRequest(`/farms/${farmId}/deliveries/${delivery.id}`, {
            method: 'PATCH',
            body,
          }),
        onOptimisticQueue: async () => {
          const patchDetail = (prev: { customer: CustomerDetailItem } | null | undefined) => {
            if (!prev?.customer) return prev ?? null;
            return {
              customer: {
                ...prev.customer,
                recentDeliveries: prev.customer.recentDeliveries.map((d) => {
                  if (d.id !== delivery.id) return d;
                  const updatedQty =
                    body.quantityLitres !== undefined
                      ? Number(body.quantityLitres.toFixed(2))
                      : d.quantityLitres;
                  return {
                    ...d,
                    quantityLitres: updatedQty,
                    totalAmountKes: Number((updatedQty * d.unitPriceKes).toFixed(2)),
                    deliveryStatus: body.deliveryStatus ?? d.deliveryStatus,
                    notes: body.notes !== undefined ? body.notes : d.notes,
                  };
                }),
              },
            };
          };
          queryClient.setQueryData<{ customer: CustomerDetailItem }>(
            ['customer-detail', farmId, customerId],
            (prev) => patchDetail(prev) ?? prev,
          );
          await patchCachedEndpoint<{ customer: CustomerDetailItem }>(
            farmId,
            `/farms/${farmId}/customers/${customerId}`,
            (prev) => patchDetail(prev),
          );
        },
      });
    },
    onSuccess: (outcome, variables) => {
      if (variables.mode === 'cancel') {
        setCancellingDelivery(null);
        setCancelDeliveryError(null);
        setPageFeedback({
          tone: outcome.queued ? 'info' : 'success',
          msg: outcome.queued ? t.customers.deliveryCancelledOffline : t.customers.deliveryCancelled,
        });
      } else {
        setEditingDelivery(null);
        setEditDeliveryError(null);
        setPageFeedback({
          tone: outcome.queued ? 'info' : 'success',
          msg: outcome.queued ? t.customers.deliveryUpdatedOffline : t.customers.deliveryUpdated,
        });
      }
      if (!outcome.queued) {
        queryClient.invalidateQueries({ queryKey: ['customer-detail', farmId, customerId] });
        queryClient.invalidateQueries({ queryKey: ['customer-statement', farmId, customerId] });
        queryClient.invalidateQueries({ queryKey: ['deliveries-checklist', farmId] });
        queryClient.invalidateQueries({ queryKey: ['customers', farmId] });
        queryClient.invalidateQueries({ queryKey: ['milk-supply-balance', farmId] });
        queryClient.invalidateQueries({ queryKey: ['farm-dashboard', farmId] });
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

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-6 w-36 animate-pulse rounded-lg bg-slate-200" />
        <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
        <div className="h-52 animate-pulse rounded-2xl bg-white border border-slate-200" />
      </div>
    );
  }

  if (detailQuery.error || !customer) {
    return (
      <div className="space-y-4">
        <Link
          to="/customers?tab=customers"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1b6b3a] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {t.customers.backToCustomers}
        </Link>
        <AlertBanner
          tone="error"
          message={
            detailQuery.error instanceof Error
              ? detailQuery.error.message
              : t.customers.detailLoadError
          }
        />
      </div>
    );
  }

  const recentDeliveries = customer.recentDeliveries ?? [];

  return (
    <div className="space-y-5">
      <Link
        to="/customers?tab=customers"
        className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1b6b3a] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {t.customers.backToCustomers}
      </Link>

      {pageFeedback && <AlertBanner tone={pageFeedback.tone} message={pageFeedback.msg} />}

      {/* Customer Profile Hero Card */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <InitialsAvatar name={customer.name} size="lg" tone="green" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-extrabold text-slate-900 truncate">{customer.name}</h1>
                <Badge tone={customer.status === 'ACTIVE' ? 'green' : 'slate'}>
                  {t.statuses.customer[customer.status]}
                </Badge>
                {customer._pendingSync && <Badge tone="amber">{t.common.pendingSync}</Badge>}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <a
                  href={`tel:${customer.phone}`}
                  className="inline-flex items-center gap-1 font-semibold text-[#1b6b3a] hover:underline"
                >
                  <Phone className="h-3.5 w-3.5" />
                  {customer.phone}
                </a>
                {customer.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    {customer.location}
                  </span>
                )}
              </div>
            </div>
          </div>

          {customer.balance && (
            <div className="rounded-xl bg-[#f6f9f4] px-4 py-2.5 text-right">
              <p className="text-xs font-semibold text-slate-500">
                {t.customers.outstandingBalance}
              </p>
              <p
                className={`text-2xl font-extrabold ${
                  customer.balance.outstandingBalanceKes > 0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`}
              >
                {formatKes(customer.balance.outstandingBalanceKes)}
              </p>
              {customer.balance.creditBalanceKes > 0 && (
                <p className="text-xs font-semibold text-emerald-700">
                  {t.customers.creditBalance}: {formatKes(customer.balance.creditBalanceKes)}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Action Row */}
        <div className="flex flex-wrap gap-2 pt-1">
          {canCreateDelivery && (
            <Button type="button" size="md" onClick={() => openLogDelivery(customer)}>
              <Truck className="h-4 w-4" />
              {t.customers.logDeliveryBtn}
            </Button>
          )}

          {canCreatePayments && (
            <Button
              type="button"
              size="md"
              variant="secondary"
              onClick={() => openRecordPayment(customer)}
            >
              <Banknote className="h-4 w-4" />
              {t.customers.recordPaymentBtn}
            </Button>
          )}

          {canManageCustomers && (
            <Button
              type="button"
              size="md"
              variant="outline"
              onClick={() => openEditCustomer(customer)}
            >
              <Edit3 className="h-4 w-4" />
              {t.common.edit}
            </Button>
          )}

          {canViewPayments && (
            <>
              <Button
                type="button"
                size="md"
                variant="outline"
                onClick={() => openCustomerMessageModal('STATEMENT')}
              >
                <FileText className="h-4 w-4" />
                {t.customers.sendStatementBtn}
              </Button>
              {customer.balance && customer.balance.outstandingBalanceKes > 0 && (
                <Button
                  type="button"
                  size="md"
                  variant="outline"
                  onClick={() => openCustomerMessageModal('PAYMENT_REMINDER')}
                >
                  <Bell className="h-4 w-4" />
                  {t.customers.sendPaymentReminderBtn}
                </Button>
              )}
            </>
          )}
        </div>
      </Card>

      {/* Supply Agreement & Financial Summary Card */}
      <Card className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">{t.customers.supplyAgreementTitle}</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-[#f6f9f4] p-4 text-xs">
          <div>
            <p className="text-slate-500">{t.customers.agreedPrice}</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900">
              {formatKes(customer.agreedPricePerLitre)}/L
            </p>
          </div>
          <div>
            <p className="text-slate-500">
              {customer.deliveryFrequency === 'WEEKLY'
                ? t.customers.weeklyOrder
                : t.customers.dailyOrder}
            </p>
            <p className="mt-0.5 text-sm font-bold text-slate-900">
              {customer.deliveryFrequency === 'WEEKLY'
                ? formatLitres(customer.expectedWeeklyLitres ?? customer.expectedDailyLitres * 7)
                : formatLitres(customer.expectedDailyLitres)}
            </p>
          </div>
          {customer.balance && (
            <>
              <div>
                <p className="text-slate-500">{t.customers.totalBilled}</p>
                <p className="mt-0.5 text-sm font-bold text-slate-900">
                  {formatKes(customer.balance.totalBilledKes)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">{t.customers.totalPaid}</p>
                <p className="mt-0.5 text-sm font-bold text-emerald-700">
                  {formatKes(customer.balance.totalPaidKes)}
                </p>
              </div>
            </>
          )}
        </div>

        {customer.agreementNotes && (
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <p className="text-xs font-semibold text-slate-500">
              {t.customers.agreementNotesHeading}
            </p>
            <p className="mt-0.5 text-sm text-slate-700">{customer.agreementNotes}</p>
          </div>
        )}
      </Card>

      {/* Tabs: Recent Deliveries | Account Statement (if payments.view) */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setActiveTab('deliveries')}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
            activeTab === 'deliveries'
              ? 'bg-[#1b6b3a] text-white'
              : 'bg-white border border-slate-200 text-slate-700'
          }`}
        >
          {tFmt(t.customers.recentDeliveriesTab, { count: recentDeliveries.length })}
        </button>

        {canViewPayments && (
          <button
            type="button"
            onClick={() => setActiveTab('statement')}
            className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${
              activeTab === 'statement'
                ? 'bg-[#1b6b3a] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {t.customers.statementTab}
          </button>
        )}
      </div>

      {/* TAB 1: RECENT DELIVERIES */}
      {activeTab === 'deliveries' && (
        <Card>
          <h2 className="text-base font-bold text-slate-900 mb-3">
            {t.customers.recentDeliveriesTitle}
          </h2>
          {recentDeliveries.length === 0 ? (
            <p className="text-sm text-slate-500">{t.customers.noRecentDeliveries}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentDeliveries.map((d) => (
                <div
                  key={d.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-extrabold text-[#1b6b3a]">
                        {formatLitres(d.quantityLitres)}
                      </span>
                      <span className="text-sm font-bold text-slate-900">
                        {formatKes(d.totalAmountKes)}
                      </span>
                      <span className="text-xs text-slate-500">
                        {tFmt(t.customers.unitRateLabel, { price: formatKes(d.unitPriceKes) })}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatNairobiDate(d.deliveryDate, locale)}
                      {d.paidAmountKes > 0
                        ? ` • ${tFmt(t.customers.paidOfTotal, {
                            paid: formatKes(d.paidAmountKes),
                            total: formatKes(d.totalAmountKes),
                          })}`
                        : ''}
                    </p>
                    {d.notes && <p className="mt-0.5 text-xs text-slate-600">{d.notes}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      tone={
                        d.deliveryStatus === 'DELIVERED'
                          ? 'green'
                          : d.deliveryStatus === 'PENDING'
                            ? 'amber'
                            : 'red'
                      }
                    >
                      {t.statuses.delivery[d.deliveryStatus]}
                    </Badge>
                    {d.deliveryStatus !== 'CANCELLED' && (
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
                    )}

                    {canUpdateDelivery && d.deliveryStatus !== 'CANCELLED' && (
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
      )}

      {/* TAB 2: ACCOUNT STATEMENT */}
      {activeTab === 'statement' && canViewPayments && (
        <Card>
          <h2 className="text-base font-bold text-slate-900 mb-3">
            {t.customers.statementModalTitle}
          </h2>
          {statementQuery.isLoading ? (
            <p className="text-sm text-slate-500">{t.customers.loadingStatement}</p>
          ) : statementQuery.error ? (
            <AlertBanner
              tone="error"
              message={
                statementQuery.error instanceof Error
                  ? statementQuery.error.message
                  : t.customers.detailLoadError
              }
            />
          ) : statementQuery.data && statementQuery.data.lines.length === 0 ? (
            <p className="text-sm text-slate-500">{t.customers.noStatementLines}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {statementQuery.data?.lines.map((line) => (
                <div key={line.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{line.description}</p>
                    <p className="text-xs text-slate-500">
                      {formatNairobiDate(line.date, locale)}
                      {line.reference ? ` • ${line.reference}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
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
                    {line.type === 'PAYMENT' && (
                      <Button
                        type="button"
                        size="md"
                        variant="outline"
                        onClick={() => openCustomerMessageModal('RECEIPT', line.id)}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        {t.customers.sendReceiptBtn}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Log Delivery Modal */}
      {deliveryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="detail-log-delivery-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="detail-log-delivery-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {tFmt(t.customers.customDeliveryModalTitle, { name: customer.name })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setDeliveryModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {deliveryError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={deliveryError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDeliveryError(null);
                createDeliveryMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={t.customers.qtyDeliveredLabel}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.1"
                  value={deliveryQty}
                  onChange={(e) => setDeliveryQty(e.target.value)}
                  required
                />
                <Input
                  label={t.customers.deliveryDateLabel}
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  required
                />
              </div>

              <Input
                label={t.customers.notesOptionalLabel}
                placeholder={t.customers.deliveryNotesPlaceholder}
                value={deliveryNotes}
                onChange={(e) => setDeliveryNotes(e.target.value)}
              />

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setDeliveryModalOpen(false)}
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

      {/* Record Payment Modal */}
      {paymentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="detail-record-payment-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="detail-record-payment-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {t.customers.recordPaymentTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setPaymentModalOpen(false)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-600">{t.customers.recordPaymentHint}</p>

            {payError && (
              <div className="mt-3">
                <AlertBanner tone="error" message={payError} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPayError(null);
                recordPaymentMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <MpesaPasteHelper
                onParsed={(parsed) => {
                  setPayAmount(String(parsed.amountKes));
                  if (parsed.referenceCode) setPayRef(parsed.referenceCode);
                  if (parsed.date) setPayDate(parsed.date);
                  setPayMethod('MPESA');
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setPaymentModalOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button type="submit" loading={recordPaymentMutation.isPending} className="flex-1">
                  {t.customers.savePaymentBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Customer Modal */}
      {editCustomerOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="detail-edit-customer-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="detail-edit-customer-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {tFmt(t.customers.editCustomerModalTitle, { name: customer.name })}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setEditCustomerOpen(false)}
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
                updateCustomerMutation.mutate();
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

              <div className="space-y-1.5">
                <label
                  htmlFor="detail-cust-status"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {t.customers.statusLabel}
                </label>
                <select
                  id="detail-cust-status"
                  value={custStatus}
                  onChange={(e) => setCustStatus(e.target.value as CustomerStatus)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-200 bg-white px-3.5 text-base font-medium"
                >
                  <option value="ACTIVE">{t.statuses.customer.ACTIVE}</option>
                  <option value="PAUSED">{t.statuses.customer.PAUSED}</option>
                  <option value="INACTIVE">{t.statuses.customer.INACTIVE}</option>
                </select>
              </div>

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
                  onClick={() => setEditCustomerOpen(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  type="submit"
                  loading={updateCustomerMutation.isPending}
                  className="flex-1"
                >
                  {t.common.saveChanges}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Delivery Modal */}
      {editingDelivery && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="detail-edit-delivery-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="detail-edit-delivery-title"
                className="text-lg font-extrabold text-slate-900"
              >
                {tFmt(t.customers.editDeliveryModalTitle, { name: customer.name })}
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
                id="detail-edit-delivery-qty"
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
                  htmlFor="detail-edit-delivery-status"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {t.customers.deliveryStatusLabel}
                </label>
                <select
                  id="detail-edit-delivery-status"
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
                id="detail-edit-delivery-notes"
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
            aria-labelledby="detail-cancel-delivery-title"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2
                id="detail-cancel-delivery-title"
                className="flex items-center gap-2 text-lg font-extrabold text-red-900"
              >
                <Ban className="h-5 w-5 text-red-600 shrink-0" />
                {tFmt(t.customers.cancelDeliveryModalTitle, { name: customer.name })}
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

              {cancelDeliveryError && <AlertBanner tone="error" message={cancelDeliveryError} />}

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

      {/* Customer SMS / WhatsApp Modal */}
      {msgModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-msg-modal-title"
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 max-h-[92vh] overflow-y-auto safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h2 id="customer-msg-modal-title" className="text-lg font-extrabold text-slate-900">
                  {t.customers.customerMessageModalTitle}
                </h2>
                <p className="text-xs font-semibold text-slate-600">
                  {customer.name} ({customer.phone})
                </p>
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setMsgModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {msgError && <AlertBanner tone="error" message={msgError} />}

              {msgStatusQuery.data && (
                <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700 border border-slate-200">
                  {msgChannel === 'WHATSAPP'
                    ? msgStatusQuery.data.capabilities.whatsappConfigured
                      ? tFmt(t.health.reminderGatewayActive, {
                          provider: msgStatusQuery.data.capabilities.whatsappProvider,
                        })
                      : t.health.reminderGatewayPreview
                    : msgStatusQuery.data.capabilities.smsConfigured
                      ? tFmt(t.health.reminderGatewayActive, {
                          provider: msgStatusQuery.data.capabilities.smsProvider,
                        })
                      : t.health.reminderGatewayPreview}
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
                      onClick={() => setMsgChannel(ch)}
                      className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition-colors ${
                        msgChannel === ch
                          ? 'border-[#1b6b3a] bg-[#e6f2ea] text-[#14532d]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {ch === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}
                    </button>
                  ))}
                </div>
              </div>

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
                      onClick={() => setMsgLocale(lang.code)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                        msgLocale === lang.code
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
                  htmlFor="customer-msg-custom"
                  className="block text-sm font-semibold text-slate-700 mb-1"
                >
                  {t.health.reminderMessageLabel}
                </label>
                <textarea
                  id="customer-msg-custom"
                  rows={3}
                  placeholder={t.customers.customerMessageCustomPlaceholder}
                  value={msgCustomText}
                  onChange={(e) => setMsgCustomText(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              {msgResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-2.5">
                  <p className="text-xs font-bold text-emerald-900">
                    {msgResult.mode === 'GATEWAY_SENT'
                      ? tFmt(t.health.reminderSentSuccess, {
                          provider: msgResult.provider,
                          phone: msgResult.recipientPhone,
                        })
                      : tFmt(t.health.reminderPreviewReady, {
                          phone: msgResult.recipientPhone,
                        })}
                  </p>
                  <pre className="whitespace-pre-wrap rounded-lg bg-white p-2.5 text-xs text-slate-800 border border-emerald-100 font-sans">
                    {msgResult.message}
                  </pre>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={msgResult.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1b6b3a] px-3 py-2 text-xs font-bold text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t.health.reminderOpenWhatsApp}
                    </a>
                    <a
                      href={msgResult.smsUrl}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {t.health.reminderOpenSms}
                    </a>
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setMsgModalOpen(false)}
                >
                  {t.common.close}
                </Button>
                <Button
                  type="button"
                  loading={sendCustomerMessageMutation.isPending}
                  onClick={() => sendCustomerMessageMutation.mutate()}
                  className="flex-1"
                >
                  <Bell className="h-4 w-4" />
                  {t.health.reminderSendNowBtn}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
