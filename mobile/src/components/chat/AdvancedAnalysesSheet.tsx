import React, { useMemo, useState, useEffect } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import {
  ADVANCED_ANALYSIS_CATEGORIES,
  ADVANCED_ANALYSIS_PRESETS,
  AdvancedAnalysisCategoryId,
  AdvancedAnalysisPreset,
  RolePermissions,
  UserRole,
} from '@ai-db/shared';
import { triggerHaptic } from '../../utils/haptics.js';
import { useSwipeDownToClose } from '../../utils/useSwipeDownToClose.js';

export interface PresetFilterContext {
  userRole: UserRole;
  rolePermissions?: RolePermissions;
  canSeeCaixa?: boolean;
}

export function getAuthorizedAnalysisPresets({
  userRole,
  rolePermissions,
  canSeeCaixa = true,
}: PresetFilterContext): {
  presets: AdvancedAnalysisPreset[];
  categories: Array<{ id: AdvancedAnalysisCategoryId; label: string }>;
  allowCost: boolean;
} {
  const isVendedor = userRole === 'vendedor' || rolePermissions?.copilot_escopo === 'individual';
  if (isVendedor) {
    return { presets: [], categories: [], allowCost: false };
  }

  const isAdminOrDiretor = userRole === 'admin' || userRole === 'diretor';
  const allowCost = isAdminOrDiretor;
  const canSeeReceber = rolePermissions?.ver_financeiro_receber !== false;
  const canSeePagar = rolePermissions?.ver_financeiro_pagar !== false;
  const allowPurchases = isAdminOrDiretor || canSeePagar;
  const allowCaixa = rolePermissions?.ver_caixa !== false && canSeeCaixa !== false;

  const presets = ADVANCED_ANALYSIS_PRESETS.filter((preset) => {
    if (preset.requiresCost && !allowCost) return false;
    if (preset.requiresPurchases && !allowPurchases) return false;
    if (preset.requiresReceber && !canSeeReceber) return false;
    if (preset.requiresPagar && !canSeePagar) return false;
    if (preset.requiresCaixa && !allowCaixa) return false;
    return true;
  });

  const activeCategoryIds = new Set(presets.map((p) => p.category));
  const categories = ADVANCED_ANALYSIS_CATEGORIES.filter((c) => activeCategoryIds.has(c.id));

  return { presets, categories, allowCost };
}

export function resolvePresetPrompt(preset: AdvancedAnalysisPreset, allowCost: boolean): string {
  if (!allowCost && preset.promptManager) {
    return preset.promptManager;
  }
  return preset.prompt;
}

interface AdvancedAnalysesCatalogProps {
  presets: AdvancedAnalysisPreset[];
  categories: Array<{ id: AdvancedAnalysisCategoryId; label: string }>;
  allowCost: boolean;
  onSelectPreset: (prompt: string) => void;
}

/**
 * Catálogo inline limpo (Apple HIG grouped inset list + segment rail) para o Empty State do Modo Avançada.
 */
export const AdvancedAnalysesCatalog: React.FC<AdvancedAnalysesCatalogProps> = React.memo(
  ({ presets, categories, allowCost, onSelectPreset }) => {
    const [activeCategory, setActiveCategory] = useState<AdvancedAnalysisCategoryId>(
      () => categories[0]?.id || 'estoque'
    );

    useEffect(() => {
      if (categories.length > 0 && !categories.some((c) => c.id === activeCategory)) {
        setActiveCategory(categories[0].id);
      }
    }, [categories, activeCategory]);

    const visiblePresets = useMemo(
      () => presets.filter((p) => p.category === activeCategory),
      [presets, activeCategory]
    );

    if (categories.length === 0 || presets.length === 0) return null;

    return (
      <div className="space-y-3 pb-1">
        {/* Trilho limpo de categorias (sem fadiga de bordas) */}
        <div
          role="tablist"
          aria-label="Categorias de análises executivas"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1"
        >
          {categories.map((cat) => {
            const isSelected = cat.id === activeCategory;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  triggerHaptic(6);
                  setActiveCategory(cat.id);
                }}
                className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-[12px] font-semibold transition-[transform,background-color,color] active:scale-95 cursor-pointer ${
                  isSelected
                    ? 'bg-[#0f3928] text-white'
                    : 'bg-white/90 text-stone-600 hover:bg-emerald-50/70 hover:text-[#0f291e]'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        {/* Lista limpa por espaço e passo de tom (sem linhas finas / divisores decorativos) */}
        <div className="space-y-1.5">
          {visiblePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                triggerHaptic(8);
                onSelectPreset(resolvePresetPrompt(preset, allowCost));
              }}
              className="w-full min-h-[56px] px-4 py-3 rounded-2xl bg-white text-left flex items-center justify-between gap-3 hover:bg-emerald-50/55 active:scale-[0.99] transition-[transform,background-color] cursor-pointer"
            >
              <div className="min-w-0 space-y-0.5">
                <span className="block text-[13px] font-bold text-[#0f291e] leading-snug break-words">
                  {preset.title}
                </span>
                <span className="block text-[12px] text-stone-500 leading-snug break-words">
                  {preset.subtitle}
                </span>
              </div>
              <ArrowUpRight className="w-4 h-4 text-stone-400 shrink-0" />
            </button>
          ))}
        </div>
      </div>
    );
  }
);
AdvancedAnalysesCatalog.displayName = 'AdvancedAnalysesCatalog';

interface AdvancedAnalysesSheetProps {
  isOpen: boolean;
  presets: AdvancedAnalysisPreset[];
  categories: Array<{ id: AdvancedAnalysisCategoryId; label: string }>;
  allowCost: boolean;
  onClose: () => void;
  onSelectPreset: (prompt: string) => void;
}

/**
 * Bottom Sheet nativo (Frosted Glass + Swipe-Down-to-Close) para disparar qualquer análise executiva no meio da conversa.
 */
export const AdvancedAnalysesSheet: React.FC<AdvancedAnalysesSheetProps> = ({
  isOpen,
  presets,
  categories,
  allowCost,
  onClose,
  onSelectPreset,
}) => {
  const { sheetRef, backdropRef, closeWithAnimation, dragHandleProps, sheetStyle } =
    useSwipeDownToClose({ onClose });

  const [activeCategory, setActiveCategory] = useState<AdvancedAnalysisCategoryId>(
    () => categories[0]?.id || 'estoque'
  );

  useEffect(() => {
    if (categories.length > 0 && !categories.some((c) => c.id === activeCategory)) {
      setActiveCategory(categories[0].id);
    }
  }, [categories, activeCategory]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeWithAnimation();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeWithAnimation]);

  const visiblePresets = useMemo(
    () => presets.filter((p) => p.category === activeCategory),
    [presets, activeCategory]
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      {/* Backdrop fosco limpo (sem múltiplas camadas de blur) */}
      <div
        ref={backdropRef}
        onClick={closeWithAnimation}
        className="fixed inset-0 bg-stone-950/35 animate-in fade-in duration-200"
      />

      {/* Sheet flutuante real (overlay modal — sombra permitida apenas em overlays reais) */}
      <div
        ref={sheetRef}
        style={sheetStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Análises executivas prontas"
        className="relative z-10 w-full max-w-md max-h-[82vh] bg-[#f7f7f5] rounded-t-[28px] shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-250" /* taste-skill-ignore */
      >
        {/* Alça de arrasto + Cabeçalho Frosted único */}
        <div
          {...dragHandleProps}
          className="px-5 pt-2.5 pb-3.5 bg-white/90 backdrop-blur-md cursor-grab active:cursor-grabbing select-none"
        >
          <div className="w-10 h-1 rounded-full bg-stone-300/90 mx-auto mb-3" />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[18px] font-extrabold text-[#0f291e] tracking-tight leading-snug">
                Análises executivas
              </h2>
              <p className="text-[12px] text-stone-500 mt-0.5 leading-snug">
                Escolha um cruzamento pronto com conferência dos critérios.
              </p>
            </div>

            <button
              type="button"
              onClick={closeWithAnimation}
              aria-label="Fechar análises executivas"
              className="w-11 h-11 rounded-full flex items-center justify-center text-stone-500 hover:bg-stone-100 hover:text-stone-800 active:scale-95 transition-[transform,background-color,color] shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-3.5 pb-6 space-y-3">
          {/* Categorias */}
          <div
            role="tablist"
            aria-label="Categorias de análises"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1"
          >
            {categories.map((cat) => {
              const isSelected = cat.id === activeCategory;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    triggerHaptic(6);
                    setActiveCategory(cat.id);
                  }}
                  className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-[12px] font-semibold transition-[transform,background-color,color] active:scale-95 cursor-pointer ${
                    isSelected
                      ? 'bg-[#0f3928] text-white'
                      : 'bg-white text-stone-600 hover:bg-emerald-50/70 hover:text-[#0f291e]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {/* Lista da categoria ativa (separada por espaço e passo de tom, sem divisores finos) */}
          <div className="space-y-1.5">
            {visiblePresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  onClose();
                  onSelectPreset(resolvePresetPrompt(preset, allowCost));
                }}
                className="w-full min-h-[58px] px-4 py-3.5 rounded-2xl bg-white text-left flex items-center justify-between gap-3 hover:bg-emerald-50/55 active:scale-[0.99] transition-[transform,background-color] cursor-pointer"
              >
                <div className="min-w-0 space-y-0.5">
                  <span className="block text-[13px] font-bold text-[#0f291e] leading-snug break-words">
                    {preset.title}
                  </span>
                  <span className="block text-[12px] text-stone-500 leading-snug break-words">
                    {preset.subtitle}
                  </span>
                </div>
                <ArrowUpRight className="w-4 h-4 text-stone-400 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
