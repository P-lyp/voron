import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { ViewTransition, startTransition, addTransitionType } from './utils/view-transitions.js';
import { Header, HeaderMode } from './components/Header.js';
import { BottomNav, TabType } from './components/BottomNav.js';
import { DashboardScreen } from './screens/DashboardScreen.js';
import { ExploreScreen } from './screens/ExploreScreen.js';
import { CopilotScreen } from './screens/CopilotScreen.js';
import {
  fetchDashboardOverview,
  fetchCustomerRegistrations,
  fetchNotifications,
  fetchUnreadNotificationCount,
  fetchServerStatus,
} from './services/api.js';
import { DashboardOverviewDTO, DashboardPeriod } from '@ai-db/shared';
import { useAuth } from './context/useAuth.js';
import { VoronLogo } from './components/VoronLogo.js';
import { supabase } from './services/supabase.js';

// Lazy-loaded heavy and route-conditional screens
const CustomerRegistrationScreen = lazy(() =>
  import('./screens/CustomerRegistrationScreen.js').then((m) => ({
    default: m.CustomerRegistrationScreen,
  }))
);
const AdminDashboard = lazy(() =>
  import('./screens/admin/AdminDashboard.js').then((m) => ({ default: m.AdminDashboard }))
);
const AdminLoginScreen = lazy(() =>
  import('./screens/admin/AdminLoginScreen.js').then((m) => ({ default: m.AdminLoginScreen }))
);
const AuthScreen = lazy(() =>
  import('./screens/AuthScreen.js').then((m) => ({ default: m.AuthScreen }))
);
const ClaimCompanyScreen = lazy(() =>
  import('./screens/ClaimCompanyScreen.js').then((m) => ({ default: m.ClaimCompanyScreen }))
);
const ProfileDrawer = lazy(() =>
  import('./components/ProfileDrawer.js').then((m) => ({ default: m.ProfileDrawer }))
);
const NotificationsDrawer = lazy(() =>
  import('./components/NotificationsDrawer.js').then((m) => ({ default: m.NotificationsDrawer }))
);
const CompanySuspendedScreen = lazy(() =>
  import('./screens/CompanySuspendedScreen.js').then((m) => ({
    default: m.CompanySuspendedScreen,
  }))
);

const TAB_ORDER: TabType[] = ['copilot', 'dados', 'explorar'];

export const App: React.FC = () => {
  const { user, profile, company, isLoading: authLoading, isAdmin, hasCompany, refreshProfile } =
    useAuth();

  const [isAdminMode, setIsAdminMode] = useState(() => {
    return typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');
  });

  const [isCustomerRegPath, setIsCustomerRegPath] = useState(() => {
    return typeof window !== 'undefined' && window.location.pathname.startsWith('/cadastro');
  });

  const [isProfileDrawerOpen, setIsProfileDrawerOpen] = useState(false);
  const [isNotificationsDrawerOpen, setIsNotificationsDrawerOpen] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);

  // Estados de Suspensão / Bloqueio de Acesso
  const [isSuspended, setIsSuspended] = useState(false);
  const [suspensionReason, setSuspensionReason] = useState<string | null>(null);
  const [suspendedActiveUntil, setSuspendedActiveUntil] = useState<string | null>(null);

  const customerRegSlug =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/cadastro')
      ? window.location.pathname
          .replace(/^\/cadastro\/?/, '')
          .replace(/\/+$/, '')
          .split('?')[0]
          .split('#')[0]
          .trim() || 'empresa-piloto-001'
      : 'empresa-piloto-001';

  // AI-First: o aplicativo abre diretamente na Voron AI
  const [activeTab, setActiveTab] = useState<TabType>('copilot');
  const mainScrollRef = useRef<HTMLElement>(null);
  const [dashboardData, setDashboardData] = useState<DashboardOverviewDTO | null>(null);
  const [agentOnlineStatus, setAgentOnlineStatus] = useState<boolean>(false);

  // Controle de reset de conversa única pelo botão "Nova conversa" do Header
  const [chatResetSignal, setChatResetSignal] = useState(0);
  const [hasChatMessages, setHasChatMessages] = useState(false);

  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('companyId');
      if (fromUrl) return fromUrl;
      const fromStorage = localStorage.getItem('ai_db_selected_company');
      if (fromStorage) return fromStorage;
    }
    return 'empresa-piloto-001';
  });

  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isPeriodLoading, setIsPeriodLoading] = useState(false);
  const [isPrivacyMode, setIsPrivacyMode] = useState(false);
  const [period, setPeriod] = useState<DashboardPeriod>('dia');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  const effectiveCompanyId =
    !isAdmin && company?.slug ? company.slug : company?.slug || selectedCompanyId;

  useEffect(() => {
    if (company?.slug) {
      setSelectedCompanyId(company.slug);
      localStorage.setItem('ai_db_selected_company', company.slug);
    }
  }, [company]);

  // Verificação leve de status do agente (para ProfileDrawer) sem sobrecarregar o banco com queries do dashboard
  useEffect(() => {
    if (!user || (!hasCompany && !isAdmin) || !effectiveCompanyId) return;
    let active = true;
    const checkStatus = async () => {
      try {
        const res = await fetchServerStatus(effectiveCompanyId);
        if (active && typeof res?.serverLocalOnline === 'boolean') {
          setAgentOnlineStatus(res.serverLocalOnline);
        }
      } catch {
        // silencioso
      }
    };
    checkStatus();
    const timer = setInterval(checkStatus, 45000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user, hasCompany, isAdmin, effectiveCompanyId]);

  useEffect(() => {
    if (user && (hasCompany || isAdmin)) {
      fetchNotifications(effectiveCompanyId)
        .then((items) => {
          const unread = items.filter((n) => !n.lida).length;
          setUnreadNotificationsCount(unread);
        })
        .catch(() => {});
    }
  }, [user, hasCompany, isAdmin, effectiveCompanyId]);

  const loadDashboardData = useCallback(
    async (
      isManualRefresh: boolean = false,
      targetPeriod: DashboardPeriod = period,
      targetStart: string = customStartDate,
      targetEnd: string = customEndDate,
      isPeriodSwitch: boolean = false
    ) => {
      if (isManualRefresh) setIsRefreshing(true);
      else if (isPeriodSwitch) setIsPeriodLoading(true);
      else if (!dashboardData) setIsLoadingDashboard(true);

      try {
        const data = await fetchDashboardOverview(
          effectiveCompanyId,
          targetPeriod,
          targetPeriod === 'custom' ? targetStart : undefined,
          targetPeriod === 'custom' ? targetEnd : undefined
        );
        setDashboardData(data);
        setAgentOnlineStatus(Boolean(data.isOnline));
        setIsSuspended(false);
        setSuspensionReason(null);
      } catch (err: any) {
        if (err.code === 'COMPANY_SUSPENDED') {
          setIsSuspended(true);
          setSuspensionReason(err.message || 'Acesso suspenso. Entre em contato com o suporte.');
          if (err.company?.activeUntil) {
            setSuspendedActiveUntil(err.company.activeUntil);
          }
        } else {
          console.error('Erro ao buscar dados do painel:', err);
        }
      } finally {
        setIsLoadingDashboard(false);
        if (isManualRefresh) setIsRefreshing(false);
        if (isPeriodSwitch) setIsPeriodLoading(false);
      }
    },
    [period, customStartDate, customEndDate, effectiveCompanyId, dashboardData]
  );

  // Carrega o Painel sob demanda apenas quando o usuário abre a aba 'dados'
  useEffect(() => {
    if (!user || (!hasCompany && !isAdmin)) return;
    if (activeTab !== 'dados') return;

    loadDashboardData(false, period, customStartDate, customEndDate);
    const interval = setInterval(() => {
      loadDashboardData(false, period, customStartDate, customEndDate);
    }, 60000);

    return () => clearInterval(interval);
  }, [activeTab, user, hasCompany, isAdmin, period, customStartDate, customEndDate, effectiveCompanyId]);

  const handlePeriodChange = (
    newPeriod: DashboardPeriod,
    customStart?: string,
    customEnd?: string
  ) => {
    setPeriod(newPeriod);
    const start = customStart ?? customStartDate;
    const end = customEnd ?? customEndDate;
    if (customStart !== undefined) setCustomStartDate(customStart);
    if (customEnd !== undefined) setCustomEndDate(customEnd);
    loadDashboardData(false, newPeriod, start, end, true);
  };

  const handleTabChange = (newTab: TabType) => {
    if (newTab === activeTab) return;
    const oldIndex = TAB_ORDER.indexOf(activeTab);
    const newIndex = TAB_ORDER.indexOf(newTab);
    startTransition(() => {
      if (newIndex > oldIndex) {
        addTransitionType('nav-forward');
      } else {
        addTransitionType('nav-back');
      }
      setActiveTab(newTab);
    });
  };

  // Garante que toda troca de aba sempre comece estritamente no topo (scrollTop = 0)
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [activeTab]);

  // Monitora fila de cadastros pendentes para badge na aba Explorar
  useEffect(() => {
    if (user && (hasCompany || isAdmin)) {
      const checkPending = async () => {
        try {
          const list = await fetchCustomerRegistrations(effectiveCompanyId, 'pendente');
          setPendingApprovalsCount(list.length);
        } catch {}
      };
      checkPending();
      const interval = setInterval(checkPending, 30000);
      return () => clearInterval(interval);
    }
  }, [user, hasCompany, isAdmin, effectiveCompanyId]);

  // Monitora contagem de notificações não lidas em tempo real
  useEffect(() => {
    if (!user || (!hasCompany && !isAdmin) || !effectiveCompanyId) return;

    fetchUnreadNotificationCount(effectiveCompanyId)
      .then(setUnreadNotificationsCount)
      .catch((err) => console.warn('[App] Falha ao buscar notificações não lidas:', err));

    const channel = supabase
      .channel(`realtime-badge-${effectiveCompanyId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_notifications',
          filter: `company_id=eq.${effectiveCompanyId}`,
        },
        () => {
          fetchUnreadNotificationCount(effectiveCompanyId)
            .then(setUnreadNotificationsCount)
            .catch(console.warn);
        }
      )
      .subscribe();

    const handlePushMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PUSH_NOTIFICATION_RECEIVED') {
        fetchUnreadNotificationCount(effectiveCompanyId)
          .then(setUnreadNotificationsCount)
          .catch(console.warn);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handlePushMessage);
    }

    return () => {
      supabase.removeChannel(channel);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handlePushMessage);
      }
    };
  }, [user, hasCompany, isAdmin, effectiveCompanyId]);

  useEffect(() => {
    const handlePopState = () => {
      setIsAdminMode(window.location.pathname.startsWith('/admin'));
      setIsCustomerRegPath(window.location.pathname.startsWith('/cadastro'));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  if (isCustomerRegPath) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f7f7f5] flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-[#0f3928]/30 border-t-[#0f3928] rounded-full animate-spin" />
          </div>
        }
      >
        <CustomerRegistrationScreen companySlug={customerRegSlug} />
      </Suspense>
    );
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#f7f7f5] flex items-center justify-center">
        <div className="flex flex-col items-center space-y-4">
          <VoronLogo size="lg" />
          <div className="w-5 h-5 border-2 border-[#0f3928]/30 border-t-[#0f3928] rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (isAdminMode) {
    if (!user || !isAdmin) {
      return (
        <Suspense fallback={null}>
          <AdminLoginScreen
            onBackToApp={() => {
              window.history.pushState({}, '', '/');
              setIsAdminMode(false);
            }}
            onSuccess={() => {
              setIsAdminMode(true);
            }}
          />
        </Suspense>
      );
    }

    return (
      <Suspense fallback={null}>
        <AdminDashboard
          onBackToApp={() => {
            window.history.pushState({}, '', '/');
            setIsAdminMode(false);
          }}
        />
      </Suspense>
    );
  }

  if (!user) {
    return (
      <Suspense fallback={null}>
        <AuthScreen
          onOpenAdminLogin={() => {
            window.history.pushState({}, '', '/admin');
            setIsAdminMode(true);
          }}
        />
      </Suspense>
    );
  }

  if (!hasCompany && !isAdmin) {
    return (
      <Suspense fallback={null}>
        <ClaimCompanyScreen />
      </Suspense>
    );
  }

  const isCompanyDirectlySuspended = Boolean(
    company &&
      (!company.isActive ||
        (company.activeUntil && new Date(company.activeUntil).getTime() < Date.now()))
  );

  if ((isSuspended || isCompanyDirectlySuspended) && !isAdmin) {
    return (
      <Suspense fallback={null}>
        <CompanySuspendedScreen
          companyName={dashboardData?.companyName || company?.name}
          reason={suspensionReason || company?.blockedReason || undefined}
          activeUntil={suspendedActiveUntil || company?.activeUntil || null}
          onRetry={async () => {
            await refreshProfile();
            await loadDashboardData(true);
          }}
          isRetrying={isRefreshing}
          onOpenAdmin={() => {
            window.history.pushState({}, '', '/admin');
            setIsAdminMode(true);
          }}
        />
      </Suspense>
    );
  }

  const isOnline = dashboardData ? dashboardData.isOnline : agentOnlineStatus;
  const resolvedCompanyName = dashboardData?.companyName || company?.name || 'Empresa Piloto';
  const headerMode: HeaderMode =
    activeTab === 'copilot' ? 'chat' : activeTab === 'dados' ? 'dashboard' : 'explore';
  const headerTitle =
    activeTab === 'copilot' ? 'Voron AI' : activeTab === 'dados' ? 'Painel' : 'Explorar';
  const isChatTab = activeTab === 'copilot';

  return (
    <div className="fixed inset-0 h-[100dvh] bg-stone-200/50 flex justify-center font-sans overflow-hidden">
      <div className="w-full max-w-md h-full bg-[#f7f7f5] flex flex-col shadow-2xl relative overflow-hidden">
        <Header
          companyName={resolvedCompanyName}
          isOnline={isOnline}
          mode={headerMode}
          onRefresh={() => loadDashboardData(true, period)}
          isRefreshing={isRefreshing}
          isPrivacyMode={isPrivacyMode}
          onTogglePrivacy={() => setIsPrivacyMode((prev) => !prev)}
          onNewChat={() => setChatResetSignal((n) => n + 1)}
          canResetChat={hasChatMessages}
          title={headerTitle}
          onOpenProfile={() => setIsProfileDrawerOpen(true)}
          onOpenNotifications={() => setIsNotificationsDrawerOpen(true)}
          unreadNotificationsCount={unreadNotificationsCount}
          userInitials={
            profile?.fullName
              ? profile.fullName.slice(0, 2).toUpperCase()
              : user.email?.slice(0, 2).toUpperCase() || 'U'
          }
        />

        <main
          ref={mainScrollRef}
          className={
            isChatTab
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'flex-1 min-h-0 px-4 pt-3 pb-6 overflow-y-auto overscroll-contain'
          }
        >
          <ViewTransition
            key={activeTab}
            enter={{
              'nav-forward': 'slide-from-right',
              'nav-back': 'slide-from-left',
              default: 'fade-in',
            }}
            exit={{
              'nav-forward': 'slide-to-left',
              'nav-back': 'slide-to-right',
              default: 'fade-out',
            }}
            default="none"
          >
            <div className={isChatTab ? 'flex-1 min-h-0 h-full flex flex-col' : undefined}>
              {activeTab === 'copilot' && (
                <CopilotScreen
                  companyId={effectiveCompanyId}
                  companyName={resolvedCompanyName}
                  userName={profile?.fullName}
                  userRole={profile?.role || 'diretor'}
                  isPrivacyMode={isPrivacyMode}
                  hasAutoCadastro={Boolean(company?.businessRules?.cadastro_clientes?.habilitado)}
                  resetSignal={chatResetSignal}
                  onHasMessagesChange={setHasChatMessages}
                />
              )}

              {activeTab === 'dados' && (
                <DashboardScreen
                  data={dashboardData}
                  isLoading={isLoadingDashboard || !dashboardData}
                  isPeriodLoading={isPeriodLoading}
                  isPrivacyMode={isPrivacyMode}
                  period={period}
                  customStartDate={customStartDate}
                  customEndDate={customEndDate}
                  onPeriodChange={handlePeriodChange}
                  userRole={profile?.role || 'diretor'}
                  companyId={effectiveCompanyId}
                />
              )}

              {activeTab === 'explorar' && (
                <ExploreScreen
                  companyId={effectiveCompanyId}
                  companyName={resolvedCompanyName}
                  pendingApprovalsCount={pendingApprovalsCount}
                />
              )}
            </div>
          </ViewTransition>
        </main>

        <BottomNav
          activeTab={activeTab}
          onChangeTab={handleTabChange}
          pendingApprovalsCount={pendingApprovalsCount}
        />

        {isProfileDrawerOpen && (
          <Suspense fallback={null}>
            <ProfileDrawer
              isOpen={isProfileDrawerOpen}
              onClose={() => setIsProfileDrawerOpen(false)}
              isOnline={isOnline}
              companyName={resolvedCompanyName}
              onOpenAdmin={() => {
                window.history.pushState({}, '', '/admin');
                setIsAdminMode(true);
              }}
            />
          </Suspense>
        )}

        {isNotificationsDrawerOpen && (
          <Suspense fallback={null}>
            <NotificationsDrawer
              isOpen={isNotificationsDrawerOpen}
              onClose={() => setIsNotificationsDrawerOpen(false)}
              onUnreadCountChange={(count) => setUnreadNotificationsCount(count)}
              companyId={effectiveCompanyId}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
};

export default App;
