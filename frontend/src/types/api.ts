export type AccountType = 'OWNER' | 'ASSISTANT';
export type RoleCode = 'FARM_OWNER' | 'FARM_ASSISTANT';
export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'REMOVED';
export type LocaleCode = 'en' | 'sw';

export type AnimalOrigin = 'PURCHASED' | 'BORN_ON_FARM';
export type AnimalStatus = 'MILKING' | 'DRY' | 'PREGNANT' | 'SOLD' | 'DECEASED' | 'OTHER';
export type MilkingSession = 'MORNING' | 'EVENING';
export type CustomerStatus = 'ACTIVE' | 'PAUSED' | 'INACTIVE';
export type DeliveryStatus = 'DELIVERED' | 'PENDING' | 'CANCELLED';
export type PaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
export type PaymentMethod = 'CASH' | 'MPESA' | 'BANK' | 'OTHER';
export type CowMood = 'HAPPY' | 'CALM' | 'RESTLESS' | 'LETHARGIC' | 'DISTRESSED';
export type AppetiteLevel = 'NORMAL' | 'REDUCED' | 'NONE';
export type WaterIntakeLevel = 'NORMAL' | 'LOW' | 'HIGH';
export type HealthTreatmentStatus = 'ONGOING' | 'RECOVERED' | 'FOLLOW_UP';
export type VaccinationDueStatus = 'OVERDUE' | 'DUE_SOON' | 'UPCOMING' | 'NONE';
export type ExpenseCategory =
  | 'FEED'
  | 'VETERINARY'
  | 'LABOR'
  | 'EQUIPMENT'
  | 'UTILITIES'
  | 'TRANSPORT'
  | 'BREEDING'
  | 'OTHER';
export type OtherIncomeCategory =
  | 'LIVESTOCK_SALE'
  | 'MANURE_SALE'
  | 'BREEDING_SERVICE'
  | 'SUBSIDY_GRANT'
  | 'OTHER';
export type FeedCategory =
  | 'CONCENTRATE'
  | 'HAY'
  | 'SILAGE'
  | 'FODDER'
  | 'MINERAL'
  | 'SUPPLEMENT'
  | 'OTHER';
export type FeedUnit = 'KG' | 'BALES' | 'BAGS' | 'LITRES';
export type FeedStockMovementType = 'RESTOCK' | 'FEEDING' | 'ADJUSTMENT';
export type FeedStockLevel = 'OUT_OF_STOCK' | 'LOW_STOCK' | 'IN_STOCK';

export interface UserProfile {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  accountType: AccountType;
  preferredLocale: string;
}

export interface FarmSummary {
  id: string;
  name: string;
  location: string | null;
  timezone: string;
  currency: string;
  milkDropAlertThresholdPct: number;
  milkDropBaselineDays: number;
  activeMembersCount?: number;
}

export interface FarmMembership {
  membershipId: string;
  farmId: string;
  farm: FarmSummary;
  role: {
    code: RoleCode;
    name: string;
  };
  permissions: string[];
  joinedAt: string;
}

export interface ConfigurablePermission {
  key: string;
  module: string;
  description: string;
}

export interface AuthSessionPayload {
  accessToken: string;
  user: UserProfile;
  memberships: FarmMembership[];
  configurablePermissions: ConfigurablePermission[];
}

export interface ProductionDropAlert {
  animalId: string;
  animalName: string;
  tagNumber: string;
  baselineAvgLitres: number;
  recentAvgLitres: number;
  dropPercent: number;
  thresholdPercent: number;
  baselineDaysUsed: number;
  message: string;
}

export interface DashboardActivityItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string;
  actorPhone: string | null;
  createdAt: string;
}

export interface FarmDashboardData {
  farm: FarmSummary & { activeMembersCount: number };
  viewer: {
    roleCode: RoleCode;
    roleName: string;
    permissions: string[];
  };
  clock: {
    nairobiDate: string;
    nairobiLabel: string;
    timezone: string;
    currency: string;
  };
  herd: {
    totalActiveCows: number;
    milkingCowsCount: number;
    primaryCow: {
      id: string;
      name: string;
      tagNumber: string;
      breed: string;
      status: AnimalStatus;
      todayLitres: number;
    } | null;
  };
  milkToday: {
    morningLitres: number;
    eveningLitres: number;
    totalLitres: number;
    homeUseLitres: number;
    soldLitres: number;
    spoiledLitres: number;
    withheldLitres: number;
    availableForSaleLitres: number;
  };
  productionAlerts: ProductionDropAlert[];
  activeWithdrawals?: ActiveMilkWithdrawalAlert[];
  upcomingVaccinations?: VaccinationItem[];
  lowStockFeedAlerts?: LowStockFeedAlert[];
  deliveriesToday: {
    completedCount: number;
    pendingCount: number;
    deliveredLitres: number;
    expectedDemandLitres: number;
    unfulfilledDemandLitres: number;
    supplyShortageLitres: number;
    isSupplyShortage: boolean;
  };
  outstandingBalances: {
    totalOutstandingKes: number;
    customersWithBalanceCount: number;
  } | null;
  team: {
    activeMembersCount: number;
    pendingInvitationsCount: number | null;
  };
  recentActivity: DashboardActivityItem[] | null;
}

export interface AnimalItem {
  id: string;
  farmId: string;
  name: string;
  tagNumber: string;
  breed: string;
  dateOfBirth: string | null;
  photoUrl: string | null;
  origin: AnimalOrigin;
  acquiredDate: string | null;
  purchasePriceKes: number | null;
  status: AnimalStatus;
  notes: string | null;
  archivedAt: string | null;
  todayLitres?: number;
  version: number;
  _pendingSync?: boolean;
}

export interface AnimalRecentMilkItem {
  id: string;
  recordDate: string;
  session: MilkingSession;
  quantityLitres: number;
  homeUseLitres: number;
  soldLitres: number;
  spoiledLitres: number;
  notes: string | null;
  recordedByName: string;
}

export interface AnimalDetailItem extends AnimalItem {
  createdAt?: string;
  updatedAt?: string;
  recentMilk: AnimalRecentMilkItem[];
}

export interface MilkRecordItem {
  id: string;
  farmId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  recordDate: string;
  session: MilkingSession;
  quantityLitres: number;
  homeUseLitres: number;
  soldLitres: number;
  spoiledLitres: number;
  availableForSaleLitres: number;
  isWithheld: boolean;
  notes: string | null;
  correctionReason: string | null;
  recordedBy: {
    id: string;
    fullName: string;
    phone: string;
  };
  version: number;
  createdAt: string;
  _pendingSync?: boolean;
}

export interface MilkSummaryData {
  nairobiDate: string;
  today: {
    morningLitres: number;
    eveningLitres: number;
    totalLitres: number;
    homeUseLitres: number;
    soldLitres: number;
    spoiledLitres: number;
    withheldLitres: number;
    availableForSaleLitres: number;
  };
  weeklyTotalLitres: number;
  monthly: {
    totalLitres: number;
    homeUseLitres: number;
    soldLitres: number;
    spoiledLitres: number;
    averageDailyLitres: number;
    recordedDays: number;
  };
  dailyTrend: {
    date: string;
    morningLitres: number;
    eveningLitres: number;
    totalLitres: number;
  }[];
  productionAlerts: ProductionDropAlert[];
  activeWithdrawals?: ActiveMilkWithdrawalAlert[];
  upcomingVaccinations?: VaccinationItem[];
  lowStockFeedAlerts?: LowStockFeedAlert[];
}

export interface SupplyBalanceData {
  date: string;
  totalProducedLitres: number;
  homeUseLitres: number;
  spoiledLitres: number;
  withheldLitres: number;
  availableForSaleLitres: number;
  totalCustomerDemandLitres: number;
  deliveredLitres: number;
  pendingDeliveryLitres: number;
  unfulfilledDemandLitres: number;
  supplyShortageLitres: number;
  isSupplyShortage: boolean;
}

export interface CustomerBalanceSummary {
  totalBilledKes: number;
  totalPaidKes: number;
  outstandingBalanceKes: number;
  creditBalanceKes: number;
}

export type CustomerDeliveryFrequency = 'DAILY' | 'WEEKLY';
export type CustomerMessageTargetType = 'STATEMENT' | 'RECEIPT' | 'PAYMENT_REMINDER';

export interface CustomerItem {
  id: string;
  farmId: string;
  name: string;
  phone: string;
  location: string | null;
  agreedPricePerLitre: number;
  expectedDailyLitres: number;
  deliveryFrequency?: CustomerDeliveryFrequency;
  expectedWeeklyLitres?: number;
  agreementNotes: string | null;
  status: CustomerStatus;
  balance: CustomerBalanceSummary | null;
  version: number;
  _pendingSync?: boolean;
}

export interface CustomerMessageHistoryItem {
  id: string;
  channel: MessagingChannel;
  targetType: CustomerMessageTargetType;
  customerId: string | null;
  customerName: string | null;
  recipientPhone: string;
  provider: string;
  mode: 'GATEWAY_SENT' | 'PREVIEW_ONLY' | string;
  messagePreview: string;
  isAutomatic: boolean;
  sentBy: string;
  createdAt: string;
}

export interface CustomerMessagingStatusData {
  capabilities: {
    smsConfigured: boolean;
    whatsappConfigured: boolean;
    smsProvider: string;
    whatsappProvider: string;
  };
  recentMessages: CustomerMessageHistoryItem[];
}

export interface SendCustomerMessageResult {
  delivered: boolean;
  mode: 'GATEWAY_SENT' | 'PREVIEW_ONLY';
  provider: string;
  channel: MessagingChannel;
  recipientPhone: string;
  customerId: string;
  customerName: string;
  targetType: CustomerMessageTargetType;
  message: string;
  externalMessageId: string | null;
  whatsappUrl: string;
  smsUrl: string;
  sentAt: string;
}

export interface CustomerRecentDeliveryItem {
  id: string;
  deliveryDate: string;
  quantityLitres: number;
  unitPriceKes: number;
  totalAmountKes: number;
  paidAmountKes: number;
  deliveryStatus: DeliveryStatus;
  paymentStatus: PaymentStatus;
  notes: string | null;
}

export interface CustomerDetailItem extends CustomerItem {
  createdAt?: string;
  updatedAt?: string;
  recentDeliveries: CustomerRecentDeliveryItem[];
}

export interface MilkDeliveryItem {
  id: string;
  farmId: string;
  customerId: string;
  customer: {
    id: string;
    name: string;
    phone: string;
    location: string | null;
  };
  deliveryDate: string;
  quantityLitres: number;
  unitPriceKes: number;
  totalAmountKes: number;
  paidAmountKes: number;
  deliveryStatus: DeliveryStatus;
  paymentStatus: PaymentStatus;
  notes: string | null;
  recordedBy: {
    id: string;
    fullName: string;
  };
  version: number;
  createdAt: string;
  _pendingSync?: boolean;
}

export interface DailyChecklistItem {
  customerId: string;
  name: string;
  phone: string;
  location: string | null;
  agreedPricePerLitre: number;
  expectedDailyLitres: number;
  deliveredTodayLitres: number;
  pendingTodayLitres: number;
  remainingLitres: number;
  isFulfilled: boolean;
  deliveries: MilkDeliveryItem[];
}

export interface DailyChecklistResponse {
  date: string;
  supplyBalance: SupplyBalanceData;
  checklist: DailyChecklistItem[];
}

export interface PaymentItem {
  id: string;
  farmId: string;
  customerId: string;
  customer: {
    id: string;
    name: string;
    phone: string;
  };
  paymentDate: string;
  amountKes: number;
  method: PaymentMethod;
  referenceCode: string | null;
  notes: string | null;
  isVoided: boolean;
  voidReason: string | null;
  voidedAt: string | null;
  recordedBy: {
    id: string;
    fullName: string;
  };
  createdAt: string;
  _pendingSync?: boolean;
}

export interface CustomerStatementData {
  customer: {
    id: string;
    name: string;
    phone: string;
    location: string | null;
    agreedPricePerLitre: number;
    expectedDailyLitres: number;
  };
  summary: CustomerBalanceSummary;
  lines: {
    id: string;
    date: string;
    type: 'DELIVERY' | 'PAYMENT';
    description: string;
    debitKes: number;
    creditKes: number;
    reference: string | null;
    runningBalanceKes: number;
  }[];
}

export interface FarmMemberItem {
  membershipId: string;
  status: MembershipStatus;
  joinedAt: string;
  user: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
    accountType: AccountType;
    lastLoginAt: string | null;
  };
  role: {
    code: RoleCode;
    name: string;
  };
  effectivePermissions: string[];
  configurablePermissions: Record<string, boolean>;
}

export interface FarmInvitationItem {
  id: string;
  phone: string;
  inviteeName: string | null;
  grantedPermissions: string[];
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  invitedByName: string;
  createdAt: string;
}

export interface CreatedInvitationResponse {
  id: string;
  phone: string;
  inviteeName: string | null;
  grantedPermissions: string[];
  inviteCode: string;
  expiresAt: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeData: unknown;
  afterData: unknown;
  actor: {
    id: string;
    fullName: string;
    phone: string;
  } | null;
  createdAt: string;
}

export type SyncEntityType =
  | 'Animal'
  | 'MilkProduction'
  | 'Customer'
  | 'MilkDelivery'
  | 'Payment'
  | 'HealthCheckIn'
  | 'Vaccination'
  | 'HealthTreatment'
  | 'FarmExpense'
  | 'OtherIncome'
  | 'FeedItem'
  | 'FeedRestock'
  | 'FeedAdjustment'
  | 'FeedingLog'
  | 'Farm'
  | 'BreedingRecord'
  | 'FarmTask';

export type SyncOperationType = 'CREATE' | 'UPDATE' | 'ARCHIVE';
export type ServerSyncStatus = 'APPLIED' | 'CONFLICT' | 'REJECTED';

export interface SyncMutationPushItem {
  clientMutationId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  baseVersion?: number;
  payload: Record<string, unknown>;
  clientCreatedAt?: string;
}

export interface SyncMutationPushResult {
  clientMutationId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  status: ServerSyncStatus;
  alreadyProcessed: boolean;
  serverVersion?: number;
  entity?: unknown;
  conflictDetails?: Record<string, unknown> | null;
}

export interface SyncPushResponse {
  serverTime: string;
  summary: {
    total: number;
    applied: number;
    conflicts: number;
    rejected: number;
  };
  results: SyncMutationPushResult[];
}

export interface SyncPullResponse {
  serverTime: string;
  isDelta: boolean;
  since: string | null;
  changes: {
    animals: AnimalItem[];
    milkRecords: MilkRecordItem[];
    customers: CustomerItem[];
    deliveries: MilkDeliveryItem[];
    payments: PaymentItem[];
    healthCheckIns?: HealthCheckInItem[];
    vaccinations?: VaccinationItem[];
    treatments?: HealthTreatmentItem[];
    expenses?: FarmExpenseItem[];
    otherIncomes?: OtherIncomeItem[];
    feedItems?: FeedItem[];
    feedingLogs?: FeedingLogItem[];
    breedingRecords?: BreedingRecordItem[];
    tasks?: FarmTaskItem[];
  };
}

export interface SyncHistoryItem {
  id: string;
  deviceId: string;
  clientMutationId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  status: ServerSyncStatus;
  conflictDetails?: Record<string, unknown> | null;
  processedAt: string;
  user?: {
    id: string;
    fullName: string;
    phone: string;
  };
}

export interface ActiveMilkWithdrawalAlert {
  treatmentId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  conditionName: string;
  medicationName: string | null;
  treatmentDate: string;
  withdrawalEndDate: string;
  safeToSellDate: string;
  daysRemaining: number;
}

export interface HealthCheckInItem {
  id: string;
  farmId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  checkInDate: string;
  mood: CowMood;
  appetite: AppetiteLevel;
  waterIntake: WaterIntakeLevel;
  temperatureC: number | null;
  needsAttention: boolean;
  notes: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
}

export type VaccinationScheduleType = 'DISEASE_DRIVEN' | 'AGE_DRIVEN' | 'ROUTINE';

export interface VaccinationItem {
  id: string;
  farmId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  animalBreed?: string | null;
  animalAgeLabel?: string | null;
  vaccineName: string;
  administeredDate: string;
  nextDueDate: string | null;
  dueStatus: VaccinationDueStatus;
  daysUntilDue: number | null;
  dose: string | null;
  administeredBy: string | null;
  batchNumber: string | null;
  scheduleType?: VaccinationScheduleType;
  targetDisease?: string | null;
  targetAgeLabel?: string | null;
  reason?: string | null;
  notes: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
}

export interface HealthTreatmentItem {
  id: string;
  farmId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  conditionName: string;
  symptoms: string | null;
  medicationName: string | null;
  dosage: string | null;
  vetName: string | null;
  treatmentDate: string;
  withdrawalEndDate: string | null;
  safeToSellDate: string | null;
  isWithdrawalActive: boolean;
  withdrawalDaysRemaining: number;
  status: HealthTreatmentStatus;
  costKes: number | null;
  notes: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
}

export interface HealthSummaryData {
  nairobiDate: string;
  totalActiveCows: number;
  checkedInTodayCount: number;
  cowsNeedingAttentionCount: number;
  ongoingTreatmentsCount: number;
  activeWithdrawalsCount: number;
  overdueVaccinationsCount: number;
  dueSoonVaccinationsCount: number;
  activeWithdrawals: ActiveMilkWithdrawalAlert[];
  vaccinationAlerts: VaccinationItem[];
  cowsNeedingAttention: HealthCheckInItem[];
}

export type MessagingChannel = 'SMS' | 'WHATSAPP';
export type HealthReminderTargetType = 'VACCINATION' | 'TREATMENT' | 'DIGEST';

export interface HealthReminderRecipient {
  userId: string;
  fullName: string;
  phone: string;
  roleCode: RoleCode;
  roleName: string;
}

export interface HealthReminderHistoryItem {
  id: string;
  channel: MessagingChannel;
  targetType: HealthReminderTargetType;
  recipientPhone: string;
  recipientName: string | null;
  provider: string;
  mode: 'GATEWAY_SENT' | 'PREVIEW_ONLY' | string;
  messagePreview: string;
  isAutomatic?: boolean;
  milestone?: string | null;
  sentBy: string;
  createdAt: string;
}

export interface HealthReminderStatusData {
  capabilities: {
    smsConfigured: boolean;
    whatsappConfigured: boolean;
    smsProvider: string;
    whatsappProvider: string;
  };
  recipients: HealthReminderRecipient[];
  recentReminders: HealthReminderHistoryItem[];
}

export interface SendHealthReminderResult {
  delivered: boolean;
  mode: 'GATEWAY_SENT' | 'PREVIEW_ONLY';
  provider: string;
  channel: MessagingChannel;
  recipientPhone: string;
  recipientName: string | null;
  targetType: HealthReminderTargetType;
  message: string;
  externalMessageId: string | null;
  whatsappUrl: string;
  smsUrl: string;
  sentAt: string;
}

export interface FarmExpenseItem {
  id: string;
  farmId: string;
  expenseDate: string;
  category: ExpenseCategory;
  description: string;
  amountKes: number;
  paymentMethod: PaymentMethod;
  vendorName: string | null;
  referenceCode: string | null;
  notes: string | null;
  isVoided: boolean;
  voidReason: string | null;
  voidedAt: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
}

export interface OtherIncomeItem {
  id: string;
  farmId: string;
  incomeDate: string;
  category: OtherIncomeCategory;
  description: string;
  amountKes: number;
  paymentMethod: PaymentMethod;
  payerName: string | null;
  referenceCode: string | null;
  notes: string | null;
  isVoided: boolean;
  voidReason: string | null;
  voidedAt: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
}

export interface FinanceSummaryData {
  period: {
    from: string;
    to: string;
    days: number;
    grouping: 'day' | 'month';
  };
  kpis: {
    milkRevenueCollectedKes: number;
    milkBilledKes: number;
    otherIncomeKes: number;
    totalCashInKes: number;
    totalExpensesKes: number;
    netCashFlowKes: number;
    totalLitresProduced: number;
    totalLitresDelivered: number;
    costPerLitreKes: number | null;
    revenuePerLitreKes: number | null;
    billedPerLitreKes: number | null;
    netMarginPerLitreKes: number | null;
  };
  expenseBreakdown: {
    category: ExpenseCategory;
    amountKes: number;
    sharePct: number;
  }[];
  cashFlowSeries: {
    period: string;
    cashInKes: number;
    expensesKes: number;
    netKes: number;
  }[];
  perAnimalProfit?: AnimalProfitSummaryItem[];
}

export interface AnimalProfitSummaryItem {
  animalId: string;
  animalName: string;
  tagNumber: string;
  status: string;
  milkLitres: number;
  sellableLitres: number;
  milkRevenueKes: number;
  feedCostKes: number;
  healthCostKes: number;
  breedingCostKes: number;
  totalDirectCostKes: number;
  netDirectProfitKes: number;
  profitPerLitreKes: number | null;
}

export interface LowStockFeedAlert {
  feedItemId: string;
  name: string;
  category: FeedCategory;
  unit: FeedUnit;
  currentStock: number;
  lowStockThreshold: number;
  stockLevel: FeedStockLevel;
  estimatedDaysRemaining: number | null;
}

export interface FeedItem {
  id: string;
  farmId: string;
  name: string;
  category: FeedCategory;
  unit: FeedUnit;
  currentStock: number;
  lowStockThreshold: number;
  stockLevel: FeedStockLevel;
  isLowStock: boolean;
  avgDailyUsage: number;
  estimatedDaysRemaining: number | null;
  unitCostKes: number | null;
  supplierName: string | null;
  notes: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface FeedingLogItem {
  id: string;
  farmId: string;
  feedItemId: string;
  feedName: string;
  feedUnit: FeedUnit;
  feedCategory: FeedCategory;
  animalId: string | null;
  animalName: string | null;
  animalTag: string | null;
  feedingDate: string;
  session: MilkingSession;
  quantityUsed: number;
  notes: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
}

export interface FeedStockMovementItem {
  id: string;
  farmId: string;
  feedItemId: string;
  feedName: string;
  feedUnit: FeedUnit;
  movementType: FeedStockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  totalCostKes: number | null;
  supplierName: string | null;
  movementDate: string;
  notes: string | null;
  recordedBy: { id: string; fullName: string };
  createdAt: string;
}

export interface FeedSummaryData {
  nairobiDate: string;
  totalFeedTypes: number;
  lowStockCount: number;
  outOfStockCount: number;
  todayFeedingsCount: number;
  lowStockAlerts: LowStockFeedAlert[];
}

export type ReportType = 'milk' | 'customers' | 'finances' | 'health-feed';
export type ReportExportFormat = 'pdf' | 'xlsx';

export interface MilkReportData {
  type: 'milk';
  period: { from: string; to: string; days: number };
  summary: {
    totalLitres: number;
    morningLitres: number;
    eveningLitres: number;
    homeUseLitres: number;
    soldLitres: number;
    spoiledLitres: number;
    withheldLitres: number;
    availableForSaleLitres: number;
    recordedDays: number;
    averageDailyLitres: number;
  };
  byCow: {
    animalId: string;
    animalName: string;
    tagNumber: string;
    breed: string;
    sessions: number;
    totalLitres: number;
    morningLitres: number;
    eveningLitres: number;
    withheldLitres: number;
  }[];
  daily: {
    date: string;
    morningLitres: number;
    eveningLitres: number;
    totalLitres: number;
    homeUseLitres: number;
    spoiledLitres: number;
    withheldLitres: number;
    availableForSaleLitres: number;
  }[];
}

export interface CustomersReportData {
  type: 'customers';
  period: { from: string; to: string; days: number };
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    periodLitresDelivered: number;
    periodBilledKes: number;
    periodCollectedKes: number;
    totalOutstandingKes: number;
    totalCreditKes: number;
  };
  customers: {
    customerId: string;
    name: string;
    phone: string;
    status: CustomerStatus;
    agreedPricePerLitre: number;
    deliveriesCount: number;
    periodLitres: number;
    periodBilledKes: number;
    periodPaidKes: number;
    outstandingBalanceKes: number;
    creditBalanceKes: number;
  }[];
}

export interface FinancesReportData {
  type: 'finances';
  period: FinanceSummaryData['period'];
  kpis: FinanceSummaryData['kpis'];
  expenseBreakdown: FinanceSummaryData['expenseBreakdown'];
  expenses: FarmExpenseItem[];
  otherIncomes: OtherIncomeItem[];
}

export interface HealthFeedByAnimalItem {
  animalId: string;
  animalName: string;
  tagNumber: string;
  breed: string;
  status: string;
  checkInsCount: number;
  attentionFlagsCount: number;
  treatmentsCount: number;
  activeWithdrawalsCount: number;
  vaccinationsCount: number;
  overdueVaccinationsCount: number;
}

export interface HealthFeedReportData {
  type: 'health-feed';
  period: { from: string; to: string; days: number };
  selectedAnimal?: {
    id: string;
    name: string;
    tagNumber: string;
    breed: string;
    status: string;
  } | null;
  summary: {
    checkInsCount: number;
    attentionFlagsCount: number;
    treatmentsInPeriodCount: number;
    activeWithdrawalsCount: number;
    overdueVaccinationsCount: number;
    totalFeedTypes: number;
    lowStockFeedsCount: number;
    feedingLogsCount: number;
  };
  byAnimal?: HealthFeedByAnimalItem[];
  activeWithdrawals: ActiveMilkWithdrawalAlert[];
  checkIns?: HealthCheckInItem[];
  treatments: HealthTreatmentItem[];
  vaccinations: VaccinationItem[];
  feedItems: FeedItem[];
  feedingLogs: FeedingLogItem[];
}

export type AnyReportData =
  | MilkReportData
  | CustomersReportData
  | FinancesReportData
  | HealthFeedReportData;

export type BreedingEventType =
  | 'HEAT'
  | 'INSEMINATION'
  | 'PREGNANCY_CHECK'
  | 'CALVING'
  | 'ABORTION'
  | 'DRY_OFF';

export type InseminationMethod = 'AI' | 'NATURAL_BULL';
export type PregnancyCheckResult = 'POSITIVE' | 'NEGATIVE' | 'INCONCLUSIVE';
export type BreedingStatus =
  | 'OPEN'
  | 'HEAT_OBSERVED'
  | 'INSEMINATED'
  | 'PREGNANT'
  | 'CALVED'
  | 'FAILED';

export interface BreedingRecordItem {
  id: string;
  farmId: string;
  animalId: string;
  animalName: string;
  animalTag: string;
  animalStatus: AnimalStatus;
  eventType: BreedingEventType;
  eventDate: string;
  breedingStatus: BreedingStatus;
  inseminationMethod: InseminationMethod | null;
  sireName: string | null;
  sireBreed: string | null;
  aiBatchCode: string | null;
  technicianName: string | null;
  pregnancyResult: PregnancyCheckResult | null;
  expectedCalvingDate: string | null;
  actualCalvingDate: string | null;
  daysUntilCalving: number | null;
  calvingAlertLevel: 'OVERDUE' | 'DUE_SOON' | 'UPCOMING' | 'NONE';
  calfSex: string | null;
  calfTagNumber: string | null;
  calfName: string | null;
  costKes: number | null;
  notes: string | null;
  recordedBy: { id: string; fullName: string };
  version: number;
  createdAt: string;
  updatedAt: string;
  _pendingSync?: boolean;
}

export interface BreedingSummaryData {
  nairobiDate: string;
  pregnantCowsCount: number;
  dueWithin30DaysCount: number;
  overdueCalvingCount: number;
  recentEventsCount: number;
  calvingReminders: {
    recordId: string;
    animalId: string;
    animalName: string;
    animalTag: string;
    expectedCalvingDate: string;
    daysUntilCalving: number;
    calvingAlertLevel: 'OVERDUE' | 'DUE_SOON' | 'UPCOMING';
  }[];
  heatReminders: {
    recordId: string;
    animalId: string;
    animalName: string;
    animalTag: string;
    lastHeatDate: string;
    nextExpectedHeatDate: string;
    daysUntilHeat: number;
  }[];
}

export type FarmTaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type FarmTaskStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type FarmTaskCategory =
  | 'MILKING'
  | 'FEEDING'
  | 'HEALTH'
  | 'BREEDING'
  | 'DELIVERY'
  | 'MAINTENANCE'
  | 'OTHER';
export type TaskDueStatus = 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'NONE';

export interface FarmTaskItem {
  id: string;
  farmId: string;
  title: string;
  description: string | null;
  category: FarmTaskCategory;
  priority: FarmTaskPriority;
  status: FarmTaskStatus;
  dueDate: string | null;
  dueStatus: TaskDueStatus;
  reminderAt: string | null;
  animalId: string | null;
  animal: { id: string; name: string; tagNumber: string } | null;
  assignedToId: string | null;
  assignedTo: { id: string; fullName: string } | null;
  createdBy: { id: string; fullName: string };
  completedBy: { id: string; fullName: string } | null;
  completedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  _pendingSync?: boolean;
}

export interface TasksSummaryData {
  nairobiDate: string;
  pendingCount: number;
  overdueCount: number;
  dueTodayCount: number;
  assignedToMeCount: number;
  completedLast7DaysCount: number;
  reminders: FarmTaskItem[];
  assignees: {
    userId: string;
    fullName: string;
    roleCode: RoleCode;
  }[];
}

export type WeatherCondition = 'SUNNY' | 'CLOUDY' | 'RAINY' | 'STORMY' | 'DRY';
export type FarmContactRole = 'VET' | 'AI_TECHNICIAN' | 'AGROVET' | 'TRANSPORTER' | 'OTHER';
export type AttachmentCategory = 'PHOTO' | 'VOICE_NOTE';
export type AttachmentTargetType = 'ANIMAL' | 'HEALTH' | 'BREEDING' | 'FARM';

export interface WeatherLogItem {
  id: string;
  date: string;
  condition: WeatherCondition;
  rainfallMm: number | null;
  temperatureC: number | null;
  notes: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface FarmContactItem {
  id: string;
  name: string;
  role: FarmContactRole;
  phone: string;
  organization: string | null;
  location: string | null;
  notes: string | null;
  createdAt: string;
}

export interface FarmAttachmentItem {
  id: string;
  targetType: AttachmentTargetType;
  targetId: string | null;
  category: AttachmentCategory;
  title: string;
  mimeType: string;
  dataUrl: string;
  notes: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface FarmBackupPayload {
  backupVersion: number;
  exportedAt: string;
  counts: Record<string, number>;
  data: Record<string, unknown[]>;
}

export interface FarmRestoreResult {
  restored: Record<string, number>;
}
