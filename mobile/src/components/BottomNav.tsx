import React from 'react';
import { ViewTransition } from '../utils/view-transitions.js';
import { LayoutDashboard, Compass, Sparkles } from 'lucide-react';
import { triggerHaptic } from '../utils/haptics.js';

export type TabType = 'copilot' | 'dados' | 'explorar';

interface BottomNavProps {
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
  pendingApprovalsCount?: number;
}

const NAV_TABS: ReadonlyArray<{
  id: TabType;
  label: string;
  icon: typeof Sparkles;
}> = [
  { id: 'copilot', label: 'Voron AI', icon: Sparkles },
  { id: 'dados', label: 'Painel', icon: LayoutDashboard },
  { id: 'explorar', label: 'Explorar', icon: Compass },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onChangeTab,
  pendingApprovalsCount = 0,
}) => {
  const handleTabClick = (tabId: TabType) => {
    if (tabId === activeTab) return;
    triggerHaptic(8);
    onChangeTab(tabId);
  };

  return (
    <nav
      data-ui
      aria-label="Navegação principal"
      style={{
        viewTransitionName: 'site-bottom-nav',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
      /* taste-skill-ignore: Apple HIG / M3 frosted-glass persistent tab bar */
      className="relative w-full z-40 shrink-0 bg-white/85 backdrop-blur-xl border-t border-slate-200/70 pb-safe"
    >
      <div className="max-w-md mx-auto px-4 h-16 flex items-center justify-around">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const badge = tab.id === 'explorar' && pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabClick(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center py-1 px-4 min-w-[88px] min-h-[48px] rounded-2xl transition-[transform,color] active:scale-95 cursor-pointer ${
                isActive ? 'text-[#0f3928]' : 'text-stone-400 hover:text-stone-700'
              }`}
            >
              <div className="relative px-4 py-1 flex items-center justify-center">
                {isActive && (
                  <ViewTransition name="bottom-nav-active-indicator" share="tab-underline" default="none">
                    <span className="absolute inset-0 rounded-full bg-emerald-100/80 pointer-events-none" />
                  </ViewTransition>
                )}
                <Icon
                  className={`relative z-10 w-[18px] h-[18px] transition-colors ${
                    isActive ? 'stroke-[2.4] text-[#0f3928]' : 'stroke-[1.9] text-stone-400'
                  }`}
                />
                {badge !== undefined && (
                  <span className="absolute -top-0.5 right-0.5 z-20 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white font-bold text-[10px] tabular-nums flex items-center justify-center">
                    {badge}
                  </span>
                )}
              </div>
              <span
                className={`text-[11px] mt-0.5 tracking-tight transition-colors ${
                  isActive ? 'font-bold text-[#0f3928]' : 'font-medium text-stone-500'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
