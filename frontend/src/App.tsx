import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from './components/AppShell';
import { useT } from './i18n/translations';
import { tryRefreshSession } from './lib/apiClient';
import { flushPendingLocaleSync } from './lib/localeSync';
import { syncFarmNow } from './lib/syncEngine';
import { CowDetailPage } from './pages/CowDetailPage';
import { CowsPage } from './pages/CowsPage';
import { CreateFarmPage } from './pages/CreateFarmPage';
import { CustomerDetailPage } from './pages/CustomerDetailPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { JoinFarmPage } from './pages/JoinFarmPage';
import { LoginPage } from './pages/LoginPage';
import { MilkPage } from './pages/MilkPage';
import { RegisterPage } from './pages/RegisterPage';
import { SettingsPage } from './pages/SettingsPage';
import { UpcomingModulePage } from './pages/UpcomingModulePage';
import { useAuthStore } from './stores/authStore';
import { useSyncStore } from './stores/syncStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      networkMode: 'always',
    },
    mutations: {
      networkMode: 'always',
    },
  },
});

function RequireAuth({ children }: { children: React.ReactNode }) {
  const t = useT();
  const accessToken = useAuthStore((s) => s.accessToken);
  const isOfflineSession = useAuthStore((s) => s.isOfflineSession);
  const isBootstrapping = useAuthStore((s) => s.isBootstrapping);

  if (isBootstrapping) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f6f9f4]">
        <div className="text-center space-y-2">
          <img src="/icon.svg" alt="Moo Farm" className="mx-auto h-12 w-12 rounded-2xl" />
          <p className="text-sm font-semibold text-slate-600">{t.auth.loadingApp}</p>
        </div>
      </div>
    );
  }

  if (!accessToken && !isOfflineSession) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

function RequireFarm({ children }: { children: React.ReactNode }) {
  const t = useT();
  const memberships = useAuthStore((s) => s.memberships);
  const user = useAuthStore((s) => s.user);

  if (memberships.length === 0) {
    if (user?.accountType === 'OWNER') {
      return <Navigate to="/create-farm" replace />;
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f6f9f4] p-4">
        <div className="max-w-md rounded-2xl bg-white p-6 border border-slate-200 text-center space-y-2">
          <h1 className="text-lg font-bold text-slate-900">{t.auth.noActiveFarmAccessTitle}</h1>
          <p className="text-sm text-slate-600">{t.auth.noActiveFarmAccessBody}</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export function App() {
  const t = useT();
  const setOnline = useAuthStore((s) => s.setOnline);
  const setBootstrapping = useAuthStore((s) => s.setBootstrapping);
  const activeFarmId = useAuthStore((s) => s.activeFarmId);
  const isOnline = useAuthStore((s) => s.isOnline);
  const accessToken = useAuthStore((s) => s.accessToken);
  const isOfflineSession = useAuthStore((s) => s.isOfflineSession);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      const { activeFarmId: farmId, accessToken: token, isOfflineSession: offlineSess } =
        useAuthStore.getState();
      if (farmId && (token || offlineSess)) {
        void syncFarmNow(farmId, queryClient);
      }
      void flushPendingLocaleSync();
    };
    const handleOffline = () => setOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    tryRefreshSession().finally(() => {
      setBootstrapping(false);
    });

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [setOnline, setBootstrapping]);

  // Keep outbox loaded for active farm and auto-sync when online
  useEffect(() => {
    void useSyncStore.getState().refreshOutbox(activeFarmId);
    if (activeFarmId && isOnline && (accessToken || isOfflineSession)) {
      void syncFarmNow(activeFarmId, queryClient);
    }
    if (isOnline && accessToken) {
      void flushPendingLocaleSync();
    }
  }, [activeFarmId, isOnline, accessToken, isOfflineSession]);

  // Periodic background retry for pending outbox mutations while online
  useEffect(() => {
    if (!activeFarmId || !isOnline || (!accessToken && !isOfflineSession)) return;
    const interval = window.setInterval(() => {
      const hasPending = useSyncStore
        .getState()
        .items.some((i) => i.status === 'PENDING_SYNC');
      if (hasPending) {
        void syncFarmNow(activeFarmId, queryClient);
      }
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [activeFarmId, isOnline, accessToken, isOfflineSession]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/join" element={<JoinFarmPage />} />

          <Route
            path="/create-farm"
            element={
              <RequireAuth>
                <CreateFarmPage />
              </RequireAuth>
            }
          />

          <Route
            element={
              <RequireAuth>
                <RequireFarm>
                  <AppShell />
                </RequireFarm>
              </RequireAuth>
            }
          >
            <Route path="/" element={<DashboardPage />} />
            <Route path="/cows" element={<CowsPage />} />
            <Route path="/cows/:animalId" element={<CowDetailPage />} />
            <Route path="/milk" element={<MilkPage />} />
            <Route path="/customers" element={<CustomersPage />} />
            <Route path="/customers/:customerId" element={<CustomerDetailPage />} />
            <Route
              path="/health"
              element={
                <UpcomingModulePage
                  title={t.upcoming.healthTitle}
                  phase={t.upcoming.healthPhase}
                  description={t.upcoming.healthDesc}
                  requiredPermission="health.view"
                />
              }
            />
            <Route
              path="/expenses"
              element={
                <UpcomingModulePage
                  title={t.upcoming.expensesTitle}
                  phase={t.upcoming.expensesPhase}
                  description={t.upcoming.expensesDesc}
                  requiredPermission="expenses.view"
                />
              }
            />
            <Route
              path="/feed"
              element={
                <UpcomingModulePage
                  title={t.upcoming.feedTitle}
                  phase={t.upcoming.feedPhase}
                  description={t.upcoming.feedDesc}
                  requiredPermission="feed.view"
                />
              }
            />
            <Route
              path="/reports"
              element={
                <UpcomingModulePage
                  title={t.upcoming.reportsTitle}
                  phase={t.upcoming.reportsPhase}
                  description={t.upcoming.reportsDesc}
                  requiredPermission="reports.view"
                />
              }
            />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
