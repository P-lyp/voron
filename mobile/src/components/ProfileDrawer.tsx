import React, { useEffect } from 'react';
import { useAuth } from '../context/useAuth.js';
import { useSwipeRightToClose } from '../utils/useSwipeDownToClose.js';
import { isDemoMode } from '../demo/demoMode.js';
import {
  X,
  Building2,
  Server,
  ShieldCheck,
  LogOut,
  Sliders,
  CheckCircle2,
  XCircle,
  Radio,
  Sparkles,
} from 'lucide-react';

interface ProfileDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  isOnline: boolean;
  companyName: string;
  onOpenAdmin?: () => void;
}

export const ProfileDrawer: React.FC<ProfileDrawerProps> = ({
  isOpen,
  onClose,
  isOnline,
  companyName,
  onOpenAdmin,
}) => {
  const { user, profile, isAdmin, signOut } = useAuth();
  const isDemo = isDemoMode();

  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(6);
    }
  };

  // Trava a rolagem da página de fundo quando o drawer estiver aberto
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  const { drawerRef, backdropRef, closeWithAnimation, dragProps, drawerStyle } = useSwipeRightToClose({ onClose });

  // Fecha o drawer com a tecla Escape suavemente
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeWithAnimation();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeWithAnimation]);

  if (!isOpen) return null;

  const initials = (profile?.fullName || user?.email?.split('@')[0] || 'U')
    .slice(0, 2)
    .toUpperCase();

  const handleLogout = async () => {
    triggerHaptic();
    closeWithAnimation();
    await signOut();
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-drawer-title"
    >
      {/* Backdrop Translúcido com Desfoque & Fechamento ao Clicar Fora (Apple HIG) */}
      <div
        ref={backdropRef}
        onClick={closeWithAnimation}
        className="fixed inset-0 bg-stone-900/40 backdrop-blur-xs animate-drawer-backdrop transition-opacity cursor-pointer"
        aria-hidden="true"
      />

      {/* Conteúdo do Drawer Lateral Direito com Animação Nativa Suave & Arraste */}
      <div
        ref={drawerRef}
        style={drawerStyle}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xs sm:max-w-sm h-full bg-[#fafaf7] shadow-2xl flex flex-col justify-between border-l border-stone-200/80 z-10 animate-drawer-right touch-pan-x pt-safe pb-safe"
      >
        {/* 1. Header do Drawer com Frosted Glass Surface e Arraste para a Direita */}
        <div
          {...dragProps}
          className="p-4 sm:p-5 border-b border-stone-200/80 bg-white/85 backdrop-blur-xl flex items-center justify-between shrink-0 cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <div className="flex items-center gap-3 min-w-0 pr-2 pointer-events-none">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#0f3928] to-[#1d553e] text-[#cbf4e0] flex items-center justify-center font-bold text-sm shadow-xs shrink-0 select-none">
              {initials}
            </div>
            <div className="min-w-0">
              <h2
                id="profile-drawer-title"
                className="text-[15px] font-bold text-[#0f291e] tracking-tight truncate leading-tight"
              >
                {profile?.fullName || 'Minha Conta'}
              </h2>
              <p className="text-[11px] text-stone-500 font-mono truncate mt-0.5">
                {user?.email}
              </p>
            </div>
          </div>

          {/* Botão Fechar Ergonômico de 44x44px */}
          <button
            type="button"
            onClick={closeWithAnimation}
            aria-label="Fechar menu de perfil"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-stone-400 hover:text-stone-700 hover:bg-stone-100 active:scale-95 transition-all cursor-pointer shrink-0 z-10"
          >
            <X className="w-5 h-5 stroke-[2.2]" />
          </button>
        </div>

        {/* 2. Corpo do Drawer com Informações Organizadas (Anti Box-in-a-Box) */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 no-scrollbar">
          {/* Seção Agrupada: Empresa & Diagnóstico do ERP */}
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block px-1 mb-2">
              Ambiente Operacional
            </span>
            <div className="bg-white rounded-2xl border border-stone-200/70 divide-y divide-stone-100 shadow-2xs overflow-hidden">
              {/* Item: Empresa Conectada */}
              <div className="p-3.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-800 flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4 stroke-[2]" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] text-stone-400 font-semibold uppercase tracking-wider block leading-none mb-1">
                      Empresa
                    </span>
                    <span className="text-xs font-bold text-stone-900 truncate block">
                      {companyName}
                    </span>
                  </div>
                </div>
                <span className="capitalize text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-600/15 shrink-0">
                  {profile?.role || 'vendedor'}
                </span>
              </div>

              {/* Item: Status da Conexão ERP Firebird */}
              <div className="p-3.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      isOnline
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-600'
                    }`}
                  >
                    <Server className="w-4 h-4 stroke-[2]" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] text-stone-400 font-semibold uppercase tracking-wider block leading-none mb-1">
                      Agente Local
                    </span>
                    <span className="text-xs font-semibold text-stone-800 truncate block">
                      Firebird 5.0 (TGA)
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 text-xs font-bold shrink-0">
                  {isOnline ? (
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Online</span>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[11px] font-bold">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                      <span>Offline</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Atalho Portal Admin (Exibido apenas para administradores autorizados) */}
          {isAdmin && onOpenAdmin && (
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block px-1 mb-2">
                Administração
              </span>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  onClose();
                  onOpenAdmin();
                }}
                className="w-full min-h-[52px] p-3 rounded-2xl bg-white hover:bg-stone-50 border border-stone-200/80 shadow-2xs flex items-center justify-between transition-all active:scale-[0.98] cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
                    <Sliders className="w-4 h-4" />
                  </div>
                  <div className="text-left min-w-0">
                    <span className="text-xs font-bold text-stone-900 block truncate">
                      Voron Painel Admin
                    </span>
                    <span className="text-[10px] text-stone-500 truncate block">
                      Empresas, tokens e liberação de acesso
                    </span>
                  </div>
                </div>
                <ShieldCheck className="w-4 h-4 text-purple-600 shrink-0 ml-2" />
              </button>
            </div>
          )}

          {/* Cartão de Integridade & Versão do PWA */}
          <div className="pt-2">
            <div className="p-3 rounded-2xl bg-stone-100/70 border border-stone-200/50 flex items-center justify-between text-stone-500 select-none">
              <div className="flex items-center gap-2">
                <Radio className="w-3.5 h-3.5 text-stone-400" />
                <span className="text-[11px] font-medium text-stone-600">
                  {isDemo ? 'Voron Demonstração' : 'Voron Mobile App'}
                </span>
              </div>
              <span className="text-[10px] font-mono font-bold bg-white px-2 py-0.5 rounded-md border border-stone-200/60 text-stone-600">
                v1.0.0
              </span>
            </div>
          </div>
        </div>

        {/* 3. Rodapé com Botão Sair Confortável (Área de toque de 48px) */}
        <div className="p-4 border-t border-stone-200/80 bg-white/95 backdrop-blur-md shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[48px] rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer border border-rose-200/60"
          >
            <LogOut className="w-4 h-4 stroke-[2]" />
            <span>{isDemo ? 'Sair da Demonstração' : 'Sair da Conta'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
