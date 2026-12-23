import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { ViewTransition, startTransition } from './utils/view-transitions.js';
import { Header, HeaderMode } from './components/Header.js';
import { BottomNav, TabType } from './components/BottomNav.js';
import { CopilotScreen } from './screens/CopilotScreen.js';
import type { ExploreSegment } from './screens/ExploreScreen.js';
import { DashboardSkeleton } from './components/dashboard/DashboardSkeleton.js';
import {
  fetchCompanyBranches,
  fetchDashboardOverview,
  fetchCustomerRegistrations,
  fetchUnreadNotificationCount,
  fetchServerStatus,
  setCachedCompanyId,
} from './services/api.js';
import { BranchOptionDTO, DashboardOverviewDTO, DashboardPeriod } from '@ai-db/shared';
import { useAuth } from './context/useAuth.js';
import { VoronLogo } from './components/VoronLogo.js';
import { supabase } from './services/supabase.js';
import { isDemoMode } from './demo/demoMode.js';

// Lazy-loaded heavy and route-conditional screens (bundle-dynamic-imports)
const DashboardScreen = lazy(() =>
  import('./screens/DashboardScreen.js').then((m) => ({ default: m.DashboardScreen }))
);
const ExploreScreen = lazy(() =>
  import('./screens/ExploreScreen.js').then((m) => ({ default: m.ExploreScreen }))
);
const ResetPasswordScreen = lazy(() =>
  import('./screens/ResetPasswordScreen.js').then((m) => ({ default: m.ResetPasswordScreen }))
);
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
const BranchSelectorSheet = lazy(() =>
  import('./components/BranchSelectorSheet.js').then((m) => ({
    default: m.BranchSelectorSheet,
  }))
);

function resolveTabFromUrl(urlOrSearch: string): {
  tab: TabType;
  exploreSegment: ExploreSegment;
  openAdmin: boolean;
} {
  try {
    const query = urlOrSearch.includes('?') ? urlOrSearch.slice(urlOrSearch.indexOf('?')) : urlOrSearch;
    const params = new URLSearchParams(query);
    const rawTab = (params.get('tab') || '').toLowerCase();
    if (rawTab === 'admin') {
      return { tab: 'copilot', exploreSegment: 'itens', openAdmin: true };
    }
    if (rawTab === 'dados' || rawTab === 'dashboard') {
      return { tab: 'dados', exploreSegment: 'itens', openAdmin: false };
    }
    if (rawTab === 'clientes') {
      return { tab: 'explorar', exploreSegment: 'clientes', openAdmin: false };
    }
    if (rawTab === 'itens' || rawTab === 'explorar') {
      return { tab: 'explorar', exploreSegment: 'itens', openAdmin: false };
    }
  } catch {
    // fallback silencioso
  }
  return { tab: 'copilot', exploreSegment: 'itens', openAdmin: false };
}

export const App: React.FC = () => {
  const { user, profile, company, isLoading: authLoading, isAdmin, hasCompany, refreshProfile } =
    useAuth();

  const initialRoute =
    typeof window !== 'undefined'
      ? resolveTabFromUrl(window.location.search)
      : { tab: 'copilot' as TabType, exploreSegment: 'itens' as ExploreSegment, openAdmin: false };

  const [isAdminMode, setIsAdminMode] = useState(() => {
    return (
      typeof window !== 'undefined' &&
      (window.location.pathname.startsWith('/admin') || initialRoute.openAdmin)
    );
  });

  const [isCustomerRegPath, setIsCustomerRegPath] = useState(() => {
    return typeof window !== 'undefined' && window.location.pathname.startsWith('/cadastro');
  });

  const [isResetPasswordPath, setIsResetPasswordPath] = useState(() => {
    return typeof window !== 'undefined' && window.location.pathname.startsWith('/reset-password');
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

  // AI-First: abre na Voron AI, respeitando deep links (?tab=dados|clientes|itens|copilot)
  const [activeTab, setActiveTab] = useState<TabType>(() => initialRoute.tab);
  const [exploreSegment, setExploreSegment] = useState<ExploreSegment>(() => initialRoute.exploreSegment);
  const mainScrollRef = useRef<HTMLElement>(null);
  const [isScrolledPastBranchTrigger, setIsScrolledPastBranchTrigger] = useState(false);

  useEffect(() => {
    setIsScrolledPastBranchTrigger(false);
  }, [activeTab]);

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
      try {
        const fromStorage = localStorage.getItem('ai_db_selected_company');
        if (fromStorage) return fromStorage;
      } catch {
        // ignora em modo privado
      }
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

  // Estado global de filiais (V1: Painel + Produtos)
  const [branches, setBranches] = useState<BranchOptionDTO[]>([]);
  const [canViewAllFiliais, setCanViewAllFiliais] = useState(false);
  const [multiBranchEnabled, setMultiBranchEnabled] = useState(false);
  const [selectedFilial, setSelectedFilial] = useState<number | null>(null);
  const [isBranchSheetOpen, setIsBranchSheetOpen] = useState(false);

  const hasDashboardDataRef = useRef(false);
  const pendingPeriodSwitchRef = useRef(false);
  const dashboardAbortRef = useRef<AbortController | null>(null);

  const isDemo = isDemoMode();

  const effectiveCompanyId =
    !isAdmin && company?.slug ? company.slug : company?.slug || selectedCompanyId;

  useEffect(() => {
    if (company?.slug) {
      setSelectedCompanyId(company.slug);
      setCachedCompanyId(company.slug);
      if (!isDemo) {
        try {
          localStorage.setItem('ai_db_selected_company', company.slug);
        } catch {
          // ignora em modo privado
        }
      }
    }
  }, [company?.slug, isDemo]);

  // Carrega filiais disponíveis e aplica preferência salva (validando permissões)
  useEffect(() => {
    if (!user || (!hasCompany && !isAdmin) || !effectiveCompanyId || isDemo) {
      setBranches([]);
      setCanViewAllFiliais(false);
      setMultiBranchEnabled(false);
      setSelectedFilial(null);
      return;
    }

    let active = true;
    const storageKey = `voron_selected_filial_${effectiveCompanyId}`;

    fetchCompanyBranches(effectiveCompanyId)
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res.branches) ? res.branches : [];
        setBranches(list);
        setCanViewAllFiliais(Boolean(res.canViewAll));
        setMultiBranchEnabled(Boolean(res.multiBranchEnabled));

        if (!res.canViewAll) {
          setSelectedFilial(res.defaultFilial ?? list[0]?.codfilial ?? null);
          return;
        }

        try {
          const savedRaw = localStorage.getItem(storageKey);
          const savedNum = savedRaw ? Number(savedRaw) : NaN;
          if (Number.isInteger(savedNum) && list.some((b) => b.codfilial === savedNum)) {
            setSelectedFilial(savedNum);
          } else {
            setSelectedFilial(null);
          }
        } catch {
          setSelectedFilial(null);
        }
      })
      .catch(() => {
        // Fallback silencioso caso o agente esteja offline
      });

    return () => {
      active = false;
    };
  }, [user, hasCompany, isAdmin, effectiveCompanyId, isDemo]);

  const handleSelectFilial = useCallback(
    (codfilial: number | null) => {
      if (codfilial === selectedFilial) return;
      pendingPeriodSwitchRef.current = true;
      setSelectedFilial(codfilial);
      if (!isDemo && effectiveCompanyId) {
        try {
          const storageKey = `voron_selected_filial_${effectiveCompanyId}`;
          if (codfilial === null) {
            localStorage.removeItem(storageKey);
          } else {
            localStorage.setItem(storageKey, String(codfilial));
          }
        } catch {
          // ignora em modo privado
        }
      }
    },
    [selectedFilial, effectiveCompanyId, isDemo]
  );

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

  const loadDashboardData = useCallback(
    async (
      isManualRefresh: boolean = false,
      targetPeriod: DashboardPeriod = period,
      targetStart: string = customStartDate,
      targetEnd: string = customEndDate,
      isPeriodSwitch: boolean = false,
      targetFilial: number | null = selectedFilial
    ) => {
      dashboardAbortRef.current?.abort();
      const controller = new AbortController();
      dashboardAbortRef.current = controller;

      if (isManualRefresh) setIsRefreshing(true);
      else if (isPeriodSwitch) setIsPeriodLoading(true);
      else if (!hasDashboardDataRef.current) setIsLoadingDashboard(true);

      try {
        const data = await fetchDashboardOverview(
          effectiveCompanyId,
          targetPeriod,
          targetPeriod === 'custom' ? targetStart : undefined,
          targetPeriod === 'custom' ? targetEnd : undefined,
          controller.signal,
          targetFilial
        );
        if (controller.signal.aborted) return;
        const wasInitialLoad = !hasDashboardDataRef.current;
        hasDashboardDataRef.current = true;
        if (wasInitialLoad) {
          startTransition(() => {
            setDashboardData(data);
          });
        } else {
          setDashboardData(data);
        }
        if (Array.isArray(data.availableFiliais)) {
          setBranches(data.availableFiliais);
          if (typeof data.canViewAllFiliais === 'boolean') {
            setCanViewAllFiliais(data.canViewAllFiliais);
          }
          if (data.availableFiliais.length > 1) {
            setMultiBranchEnabled(true);
          }
          if (data.activeFilial !== undefined && data.canViewAllFiliais === false) {
            setSelectedFilial(data.activeFilial);
          }
        }
        setAgentOnlineStatus(Boolean(data.isOnline));
        setIsSuspended(false);
        setSuspensionReason(null);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        if (err.code === 'COMPANY_SUSPENDED') {
          setIsSuspended(true);
          setSuspensionReason(err.message || 'Acesso suspenso. Entre em contato com o suporte.');
          if (err.company?.activeUntil) {
            setSuspendedActiveUntil(err.company.activeUntil);
          }
        } else if (err.code === 'FORBIDDEN_BRANCH_ACCESS') {
          setSelectedFilial(null);
        } else {
          console.error('Erro ao buscar dados do painel:', err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingDashboard(false);
          if (isManualRefresh) setIsRefreshing(false);
          if (isPeriodSwitch) setIsPeriodLoading(false);
        }
      }
    },
    [period, customStartDate, customEndDate, effectiveCompanyId, selectedFilial]
  );

  // Carrega o Painel sob demanda apenas quando o usuário abre a aba 'dados'
  useEffect(() => {
    if (!user || (!hasCompany && !isAdmin)) return;
    if (activeTab !== 'dados') return;

    const isSwitch = pendingPeriodSwitchRef.current;
    pendingPeriodSwitchRef.current = false;

    loadDashboardData(false, period, customStartDate, customEndDate, isSwitch, selectedFilial);
    const interval = setInterval(() => {
      loadDashboardData(false, period, customStartDate, customEndDate, false, selectedFilial);
    }, 60000);

    return () => {
      clearInterval(interval);
      dashboardAbortRef.current?.abort();
    };
  }, [activeTab, user, hasCompany, isAdmin, period, customStartDate, customEndDate, effectiveCompanyId, selectedFilial, loadDashboardData]);

  const handlePeriodChange = useCallback(
    (newPeriod: DashboardPeriod, customStart?: string, customEnd?: string) => {
      pendingPeriodSwitchRef.current = true;
      setPeriod(newPeriod);
      if (customStart !== undefined) setCustomStartDate(customStart);
      if (customEnd !== undefined) setCustomEndDate(customEnd);
    },
    []
  );

  const handleTabChange = useCallback((newTab: TabType) => {
    startTransition(() => {
      setActiveTab((prevTab) => (newTab === prevTab ? prevTab : newTab));
    });
  }, []);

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
    if (isDemo) {
      setPendingApprovalsCount(0);
      return;
    }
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
  }, [user, hasCompany, isAdmin, effectiveCompanyId, isDemo]);

  // Monitora contagem de notificações não lidas em tempo real
  useEffect(() => {
    if (!user || (!hasCompany && !isAdmin) || !effectiveCompanyId) return;

    fetchUnreadNotificationCount(effectiveCompanyId)
      .then(setUnreadNotificationsCount)
      .catch((err) => console.warn('[App] Falha ao buscar notificações não lidas:', err));

    if (isDemo) return;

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
      } else if (event.data?.type === 'NOTIFICATION_CLICKED' && typeof event.data?.url === 'string') {
        const target = resolveTabFromUrl(event.data.url);
        if (target.openAdmin) {
          setIsAdminMode(true);
        } else {
          setExploreSegment(target.exploreSegment);
          startTransition(() => {
            setActiveTab(target.tab);
          });
        }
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
  }, [user, hasCompany, isAdmin, effectiveCompanyId, isDemo]);

  useEffect(() => {
    const handlePopState = () => {
      setIsAdminMode(window.location.pathname.startsWith('/admin'));
      setIsCustomerRegPath(window.location.pathname.startsWith('/cadastro'));
      setIsResetPasswordPath(window.location.pathname.startsWith('/reset-password'));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Detecta evento PASSWORD_RECOVERY do Supabase Auth para exibir a tela de redefinição
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsResetPasswordPath(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  if (isResetPasswordPath) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f7f7f5] flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-[#0f3928]/30 border-t-[#0f3928] rounded-full animate-spin" />
          </div>
        }
      >
        <ResetPasswordScreen
          onComplete={() => {
            window.history.pushState({}, '', '/');
            setIsResetPasswordPath(false);
          }}
        />
      </Suspense>
    );
  }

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
  const showBranchContextInHeader = activeTab === 'dados' || activeTab === 'explorar';
  const canSwitchBranchInApp = multiBranchEnabled && canViewAllFiliais && branches.length > 1;
  const canSwitchBranchNow = showBranchContextInHeader && canSwitchBranchInApp;
  const activeBranchObj =
    selectedFilial !== null ? branches.find((b) => b.codfilial === selectedFilial) : undefined;
  const resolvedBranchLabel =
    selectedFilial !== null
      ? activeBranchObj?.label || `Filial ${selectedFilial}`
      : canSwitchBranchInApp
      ? 'Todas as filiais'
      : multiBranchEnabled && branches.length === 1
      ? branches[0].label
      : null;
  const activeBranchLabel = !showBranchContextInHeader ? null : resolvedBranchLabel;
  const showHeaderBranchLabel =
    activeTab === 'copilot'
      ? !canSwitchBranchInApp && multiBranchEnabled && branches.length === 1
        ? branches[0].label
        : null
      : !canSwitchBranchNow || isScrolledPastBranchTrigger
      ? activeBranchLabel
      : null;
  const isHeaderBranchHighlighted = Boolean(
    showHeaderBranchLabel &&
      selectedFilial !== null &&
      multiBranchEnabled &&
      branches.length > 1
  );

  return (
    <div className="fixed inset-0 h-[100dvh] bg-stone-200/50 flex justify-center font-sans overflow-hidden">
      <div className="w-full max-w-md h-full bg-[#f7f7f5] flex flex-col shadow-2xl relative overflow-hidden">
        <Header
          companyName={resolvedCompanyName}
          isOnline={isOnline}
          mode={headerMode}
          onRefresh={() => loadDashboardData(true, period, customStartDate, customEndDate, false, selectedFilial)}
          isRefreshing={isRefreshing}
          isPrivacyMode={isPrivacyMode}
          onTogglePrivacy={() => setIsPrivacyMode((prev) => !prev)}
          onNewChat={() => setChatResetSignal((n) => n + 1)}
          canResetChat={hasChatMessages}
          title={headerTitle}
          onOpenProfile={() => setIsProfileDrawerOpen(true)}
          onOpenNotifications={() => setIsNotificationsDrawerOpen(true)}
          unreadNotificationsCount={unreadNotificationsCount}
          activeBranchLabel={showHeaderBranchLabel}
          isBranchHighlighted={isHeaderBranchHighlighted}
          userInitials={
            profile?.fullName
              ? profile.fullName.slice(0, 2).toUpperCase()
              : user.email?.slice(0, 2).toUpperCase() || 'U'
          }
        />

        <main
          ref={mainScrollRef}
          onScroll={
            !isChatTab
              ? (e) => {
                  const next = e.currentTarget.scrollTop > 48;
                  setIsScrolledPastBranchTrigger((prev) => (prev === next ? prev : next));
                }
              : undefined
          }
          className={
            isChatTab
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'flex-1 min-h-0 px-4 pt-3 pb-6 overflow-y-auto overscroll-contain'
          }
        >
          <ViewTransition
            key={activeTab}
            enter="fade-in"
            exit="fade-out"
            default="none"
          >
            <div className={isChatTab ? 'flex-1 min-h-0 h-full flex flex-col' : undefined}>
              {activeTab === 'copilot' && (() => {
                const activeRole = profile?.role || (isAdmin ? 'admin' : 'diretor');
                const activeRolePerms =
                  activeRole === 'admin'
                    ? company?.businessRules?.roles_permissions?.diretor
                    : company?.businessRules?.roles_permissions?.[activeRole];
                return (
                  <CopilotScreen
                    companyId={effectiveCompanyId}
                    companyName={resolvedCompanyName}
                    userName={profile?.fullName}
                    userRole={activeRole}
                    rolePermissions={activeRolePerms}
                    canSeeCaixa={company?.businessRules?.financeiro?.exibirRecebimentos !== false}
                    canUseAdvancedMode={
                      activeRole !== 'vendedor' &&
                      company?.businessRules?.copilot?.permitirModoAvancado !== false
                    }
                    isPrivacyMode={isPrivacyMode}
                    hasAutoCadastro={Boolean(company?.businessRules?.cadastro_clientes?.habilitado)}
                    resetSignal={chatResetSignal}
                    onHasMessagesChange={setHasChatMessages}
                    selectedFilial={selectedFilial}
                    activeBranchLabel={resolvedBranchLabel}
                    availableFiliais={branches}
                    canSwitchBranch={canSwitchBranchInApp}
                    onOpenBranchSelector={() => setIsBranchSheetOpen(true)}
                  />
                );
              })()}

              {activeTab === 'dados' && (
                <Suspense fallback={<DashboardSkeleton />}>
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
                    selectedFilial={selectedFilial}
                    activeBranchLabel={activeBranchLabel}
                    availableFiliais={branches}
                    canViewAllFiliais={canViewAllFiliais}
                    isMultiBranch={multiBranchEnabled && branches.length > 1}
                    canSwitchBranch={canSwitchBranchNow}
                    onOpenBranchSelector={() => setIsBranchSheetOpen(true)}
                  />
                </Suspense>
              )}

              {activeTab === 'explorar' && (
                <Suspense
                  fallback={
                    <div className="flex items-center justify-center py-16">
                      <div className="w-5 h-5 border-2 border-[#0f3928]/25 border-t-[#0f3928] rounded-full animate-spin" />
                    </div>
                  }
                >
                  <ExploreScreen
                    companyId={effectiveCompanyId}
                    companyName={resolvedCompanyName}
                    pendingApprovalsCount={pendingApprovalsCount}
                    initialSegment={exploreSegment}
                    selectedFilial={selectedFilial}
                    activeBranchLabel={activeBranchLabel}
                    isMultiBranch={multiBranchEnabled && branches.length > 1}
                    availableFiliais={branches}
                    canSwitchBranch={canSwitchBranchNow}
                    onOpenBranchSelector={() => setIsBranchSheetOpen(true)}
                  />
                </Suspense>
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

        {isBranchSheetOpen && (
          <Suspense fallback={null}>
            <BranchSelectorSheet
              isOpen={isBranchSheetOpen}
              onClose={() => setIsBranchSheetOpen(false)}
              branches={branches}
              selectedFilial={selectedFilial}
              canViewAll={canViewAllFiliais}
              onSelectFilial={handleSelectFilial}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
};

export default App;
