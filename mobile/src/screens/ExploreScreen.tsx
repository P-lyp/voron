import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { ViewTransition, startTransition } from '../utils/view-transitions.js';
import { PackageSearch, Users } from 'lucide-react';
import { BranchOptionDTO } from '@ai-db/shared';
import { ItemsScreen } from './ItemsScreen.js';
import { BranchSelectorTrigger } from '../components/BranchSelectorTrigger.js';
import { buildBranchColorMap } from '../utils/branchColors.js';
import { triggerHaptic } from '../utils/haptics.js';

const CustomersScreen = lazy(() =>
  import('./CustomersScreen.js').then((m) => ({ default: m.CustomersScreen }))
);

export type ExploreSegment = 'itens' | 'clientes';

interface ExploreScreenProps {
  companyId: string;
  companyName: string;
  pendingApprovalsCount?: number;
  initialSegment?: ExploreSegment;
  selectedFilial?: number | null;
  activeBranchLabel?: string | null;
  isMultiBranch?: boolean;
  availableFiliais?: BranchOptionDTO[];
  canSwitchBranch?: boolean;
  onOpenBranchSelector?: () => void;
}

export const ExploreScreen: React.FC<ExploreScreenProps> = ({
  companyId,
  companyName,
  pendingApprovalsCount = 0,
  initialSegment = 'itens',
  selectedFilial = null,
  activeBranchLabel = null,
  isMultiBranch = false,
  availableFiliais,
  canSwitchBranch = false,
  onOpenBranchSelector,
}) => {
  const [segment, setSegment] = useState<ExploreSegment>(initialSegment);
  const branchColorMap = useMemo(
    () => buildBranchColorMap(availableFiliais || []),
    [availableFiliais]
  );

  useEffect(() => {
    setSegment(initialSegment);
  }, [initialSegment]);

  const handleSegmentChange = (next: ExploreSegment) => {
    if (next === segment) return;
    triggerHaptic(6);
    startTransition(() => {
      setSegment(next);
    });
  };

  return (
    <div className="flex flex-col w-full space-y-3.5">
      {/* Segmented Control nativo (Apple HIG / M3 - área útil mínima de 44px) */}
      <div
        role="tablist"
        aria-label="Tipo de consulta no sistema"
        className="grid grid-cols-2 p-1 rounded-2xl bg-stone-200/60"
      >
        <button
          type="button"
          role="tab"
          aria-selected={segment === 'itens'}
          onClick={() => handleSegmentChange('itens')}
          className={`relative min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-[transform,color] active:scale-[0.98] cursor-pointer ${
            segment === 'itens' ? 'text-[#0f3928]' : 'text-stone-600 hover:text-stone-900'
          }`}
        >
          {segment === 'itens' && (
            <ViewTransition name="explore-segment-pill" share="tab-underline" default="none">
              <span className="absolute inset-0 rounded-xl bg-white pointer-events-none" />
            </ViewTransition>
          )}
          <PackageSearch className="relative z-10 w-4 h-4 stroke-[2.1]" />
          <span className="relative z-10">Produtos</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={segment === 'clientes'}
          onClick={() => handleSegmentChange('clientes')}
          className={`relative min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-[transform,color] active:scale-[0.98] cursor-pointer ${
            segment === 'clientes' ? 'text-[#0f3928]' : 'text-stone-600 hover:text-stone-900'
          }`}
        >
          {segment === 'clientes' && (
            <ViewTransition name="explore-segment-pill" share="tab-underline" default="none">
              <span className="absolute inset-0 rounded-xl bg-white pointer-events-none" />
            </ViewTransition>
          )}
          <Users className="relative z-10 w-4 h-4 stroke-[2.1]" />
          <span className="relative z-10">Clientes</span>
          {pendingApprovalsCount > 0 && (
            <span className="relative z-10 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
              {pendingApprovalsCount}
            </span>
          )}
        </button>
      </div>

      {/* Conteúdo do segmento selecionado com transição lateral suave */}
      <ViewTransition key={segment} enter="fade-in" exit="fade-out" default="none">
        <div>
          {segment === 'itens' ? (
            <div className="space-y-2.5">
              {canSwitchBranch && onOpenBranchSelector && (
                <BranchSelectorTrigger
                  activeBranchLabel={activeBranchLabel || 'Todas as filiais'}
                  selectedFilial={selectedFilial}
                  branchCount={(availableFiliais || []).length}
                  branchColorMap={branchColorMap}
                  onClick={onOpenBranchSelector}
                />
              )}
              <ItemsScreen
                companyId={companyId}
                selectedFilial={selectedFilial}
                activeBranchLabel={isMultiBranch ? activeBranchLabel : null}
              />
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-12 text-stone-400">
                  <div className="w-5 h-5 border-2 border-[#0f3928]/25 border-t-[#0f3928] rounded-full animate-spin" />
                </div>
              }
            >
              <CustomersScreen companySlug={companyId} companyName={companyName} />
            </Suspense>
          )}
        </div>
      </ViewTransition>
    </div>
  );
};
