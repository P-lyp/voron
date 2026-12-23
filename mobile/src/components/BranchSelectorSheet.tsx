import React, { useEffect } from 'react';
import { Building2, Check, Layers, X } from 'lucide-react';
import { BranchOptionDTO } from '@ai-db/shared';
import { useSwipeDownToClose } from '../utils/useSwipeDownToClose.js';
import { triggerHaptic } from '../utils/haptics.js';

interface BranchSelectorSheetProps {
  isOpen: boolean;
  onClose: () => void;
  branches: BranchOptionDTO[];
  selectedFilial: number | null;
  canViewAll: boolean;
  onSelectFilial: (codfilial: number | null) => void;
}

export const BranchSelectorSheet: React.FC<BranchSelectorSheetProps> = ({
  isOpen,
  onClose,
  branches,
  selectedFilial,
  canViewAll,
  onSelectFilial,
}) => {
  const { sheetRef, backdropRef, closeWithAnimation, dragHandleProps, sheetStyle } =
    useSwipeDownToClose({ onClose });

  useEffect(() => {
    if (!isOpen) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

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

  const handleChoose = (codfilial: number | null) => {
    triggerHaptic(8);
    onSelectFilial(codfilial);
    closeWithAnimation();
  };

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-stone-900/60 backdrop-blur-xs animate-drawer-backdrop"
      onClick={closeWithAnimation}
      role="dialog"
      aria-modal="true"
      aria-labelledby="branch-sheet-title"
    >
      <div
        ref={sheetRef}
        style={sheetStyle}
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-stone-200/80 shadow-2xl flex flex-col max-h-[82vh] animate-drawer-bottom overflow-hidden touch-pan-y pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle mobile */}
        <div
          {...dragHandleProps}
          className="pt-3 pb-2 min-h-[44px] flex items-center justify-center sm:hidden shrink-0 select-none cursor-grab active:cursor-grabbing touch-none"
          title="Arraste para baixo para fechar"
        >
          <div className="w-12 h-1.5 rounded-full bg-stone-300/90 pointer-events-none" />
        </div>

        {/* Header translúcido */}
        <div
          {...dragHandleProps}
          className="px-5 pt-1.5 pb-3.5 flex items-center justify-between border-b border-stone-100 bg-white/95 backdrop-blur-md shrink-0 cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <div className="flex items-center gap-2.5 min-w-0 pr-2 pointer-events-none">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-[#0f3928] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 stroke-[2]" />
            </div>
            <div className="min-w-0">
              <h2
                id="branch-sheet-title"
                className="text-[17px] font-bold text-stone-900 leading-tight"
              >
                Selecionar Filial
              </h2>
              <p className="text-[11px] text-stone-500 font-medium mt-0.5">
                Escolha o recorte para o Painel e Produtos
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic(6);
              closeWithAnimation();
            }}
            className="w-11 h-11 rounded-full flex items-center justify-center text-stone-400 hover:text-stone-700 hover:bg-stone-100 active:scale-95 transition-all cursor-pointer shrink-0 z-10 pointer-events-auto"
            aria-label="Fechar seletor de filiais"
          >
            <X className="w-5 h-5 stroke-[2]" />
          </button>
        </div>

        {/* Lista de opções */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5 no-scrollbar pb-5">
          {canViewAll && (
            <button
              type="button"
              onClick={() => handleChoose(null)}
              className={`w-full min-h-[56px] px-3.5 py-3 rounded-2xl flex items-center justify-between text-left transition-all active:scale-[0.98] cursor-pointer ${
                selectedFilial === null
                  ? 'bg-emerald-50/80 text-[#0f3928]'
                  : 'bg-transparent hover:bg-stone-50 text-stone-800'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 pr-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    selectedFilial === null
                      ? 'bg-[#0f3928] text-white'
                      : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  <Layers className="w-4 h-4 stroke-[2.2]" />
                </div>
                <div className="min-w-0">
                  <span className="text-[14px] font-bold block leading-tight">
                    Todas as filiais
                  </span>
                  <span className="text-[12px] text-stone-500 block mt-0.5 leading-tight">
                    Visão consolidada de {branches.length} unidades
                  </span>
                </div>
              </div>

              {selectedFilial === null && (
                <div className="w-6 h-6 rounded-full bg-[#0f3928] text-white flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                </div>
              )}
            </button>
          )}

          {canViewAll && <div className="h-px bg-stone-100 mx-2 my-1" />}

          {branches.map((branch) => {
            const isSelected = selectedFilial === branch.codfilial;
            const showErpHint =
              branch.nomeErp &&
              branch.nomeErp.trim().toLowerCase() !== branch.label.trim().toLowerCase();

            return (
              <button
                key={branch.codfilial}
                type="button"
                onClick={() => handleChoose(branch.codfilial)}
                className={`w-full min-h-[56px] px-3.5 py-3 rounded-2xl flex items-center justify-between text-left transition-all active:scale-[0.98] cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-50/80 text-[#0f3928]'
                    : 'bg-transparent hover:bg-stone-50 text-stone-800'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 pr-3">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center text-[12px] font-bold tabular-nums shrink-0 ${
                      isSelected
                        ? 'bg-[#0f3928] text-white'
                        : 'bg-stone-100 text-stone-600'
                    }`}
                  >
                    {branch.codfilial}
                  </div>
                  <div className="min-w-0">
                    <span className="text-[14px] font-bold block leading-tight break-words">
                      {branch.label}
                    </span>
                    <span className="text-[12px] text-stone-500 block mt-0.5 leading-tight">
                      Filial #{branch.codfilial}
                      {branch.cidade ? ` · ${branch.cidade}` : ''}
                      {showErpHint ? ` · ${branch.nomeErp}` : ''}
                    </span>
                  </div>
                </div>

                {isSelected && (
                  <div className="w-6 h-6 rounded-full bg-[#0f3928] text-white flex items-center justify-center shrink-0">
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
