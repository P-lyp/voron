import React from 'react';
import { RotateCw, Eye, EyeOff, Menu, Bell, SquarePen } from 'lucide-react';

export type HeaderMode = 'chat' | 'dashboard' | 'explore';

interface HeaderProps {
  companyName: string;
  isOnline: boolean;
  mode?: HeaderMode;
  onRefresh: () => void;
  isRefreshing: boolean;
  isPrivacyMode: boolean;
  onTogglePrivacy: () => void;
  onNewChat?: () => void;
  canResetChat?: boolean;
  title?: string;
  onOpenProfile?: () => void;
  onOpenNotifications?: () => void;
  unreadNotificationsCount?: number;
  userInitials?: string;
  activeBranchLabel?: string | null;
  isBranchHighlighted?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  companyName,
  isOnline: _isOnline,
  mode = 'chat',
  onRefresh,
  isRefreshing,
  isPrivacyMode,
  onTogglePrivacy,
  onNewChat,
  canResetChat = false,
  title = 'Voron AI',
  onOpenProfile,
  onOpenNotifications,
  unreadNotificationsCount = 0,
  userInitials: _userInitials = 'U',
  activeBranchLabel,
  isBranchHighlighted = false,
}) => {
  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(6);
    }
  };

  return (
    <header
      data-ui
      style={{
        viewTransitionName: 'site-header',
        paddingTop: 'env(safe-area-inset-top, 0px)',
      }}
      /* taste-skill-ignore: Apple HIG / M3 frosted-glass persistent header */
      className="relative w-full z-40 bg-white/85 backdrop-blur-xl border-b border-slate-200/70 pt-safe shrink-0"
    >
      <div className="max-w-md mx-auto h-16 px-4 flex items-center justify-between gap-2">
        {/* Identidade limpa da tela ativa */}
        <div className="flex flex-col justify-center min-w-0 flex-1">
          <div className="text-[11px] font-semibold leading-tight flex items-center gap-1 min-w-0">
            <span className="text-stone-500 truncate">{companyName}</span>
            {activeBranchLabel && (
              <>
                <span className="text-stone-300 shrink-0">·</span>
                <span
                  className={`truncate transition-colors ${
                    isBranchHighlighted ? 'text-emerald-800' : 'text-stone-500'
                  }`}
                >
                  {activeBranchLabel}
                </span>
              </>
            )}
          </div>
          <span className="text-[18px] font-bold text-[#0f291e] tracking-tight leading-tight truncate">
            {title}
          </span>
        </div>

        {/* Ações contextuais com área útil mínima de 44x44px (Apple HIG & M3) */}
        <div className="flex items-center gap-1">
          {/* Nova conversa (apenas na aba Voron AI) */}
          {mode === 'chat' && onNewChat && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onNewChat();
              }}
              disabled={!canResetChat}
              aria-label="Nova conversa"
              title="Nova conversa"
              className="w-11 h-11 flex items-center justify-center rounded-xl text-[#0f3928] hover:bg-stone-200/70 active:scale-95 transition-[transform,background-color,color,opacity] disabled:opacity-30 cursor-pointer"
            >
              <SquarePen className="w-[18px] h-[18px] stroke-[2.1]" />
            </button>
          )}

          {/* Ocultar/exibir valores (Voron AI e Painel) */}
          {(mode === 'chat' || mode === 'dashboard') && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onTogglePrivacy();
              }}
              aria-label={isPrivacyMode ? 'Mostrar valores' : 'Ocultar valores'}
              title={isPrivacyMode ? 'Mostrar valores' : 'Ocultar valores confidenciais'}
              className={`w-11 h-11 flex items-center justify-center rounded-xl active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer ${
                isPrivacyMode
                  ? 'bg-emerald-100/80 text-[#0f3928]'
                  : 'text-stone-700 hover:bg-stone-200/70'
              }`}
            >
              {isPrivacyMode ? (
                <EyeOff className="w-[18px] h-[18px] stroke-[2.1]" />
              ) : (
                <Eye className="w-[18px] h-[18px] stroke-[2.1]" />
              )}
            </button>
          )}

          {/* Atualizar dados (apenas no Painel) */}
          {mode === 'dashboard' && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onRefresh();
              }}
              disabled={isRefreshing}
              aria-label="Atualizar dados do painel"
              title="Atualizar dados do painel"
              className="w-11 h-11 flex items-center justify-center rounded-xl text-stone-700 hover:bg-stone-200/70 active:scale-95 transition-[transform,background-color,color,opacity] disabled:opacity-50 cursor-pointer"
            >
              <RotateCw
                className={`w-[18px] h-[18px] stroke-[2.1] ${
                  isRefreshing ? 'animate-spin text-[#0f3928]' : ''
                }`}
              />
            </button>
          )}

          {/* Notificações */}
          {onOpenNotifications && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenNotifications();
              }}
              aria-label="Abrir notificações"
              title="Notificações"
              className="relative w-11 h-11 flex items-center justify-center rounded-xl text-stone-700 hover:bg-stone-200/70 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer"
            >
              <Bell className="w-[18px] h-[18px] stroke-[2.1]" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold tabular-nums flex items-center justify-center">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>
          )}

          {/* Menu / Conta */}
          {onOpenProfile && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenProfile();
              }}
              aria-label="Abrir menu e conta"
              title="Menu e conta"
              className="w-11 h-11 flex items-center justify-center rounded-xl text-[#0f291e] hover:bg-stone-200/70 active:scale-95 transition-[transform,background-color,color,opacity] cursor-pointer"
            >
              <Menu className="w-5 h-5 stroke-[2.2]" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
