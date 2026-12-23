import React from 'react';
import { Building2, ChevronDown } from 'lucide-react';
import { getBranchColor } from '../utils/branchColors.js';
import { triggerHaptic } from '../utils/haptics.js';

export interface BranchSelectorTriggerProps {
  activeBranchLabel: string;
  selectedFilial: number | null;
  branchCount: number;
  branchColorMap?: Map<number, string>;
  onClick: () => void;
}

export const BranchSelectorTrigger: React.FC<BranchSelectorTriggerProps> = ({
  activeBranchLabel,
  selectedFilial,
  branchCount,
  branchColorMap,
  onClick,
}) => {
  const isFiltered = selectedFilial !== null;
  const dotColor = isFiltered ? getBranchColor(selectedFilial, branchColorMap) : undefined;

  return (
    <button
      type="button"
      onClick={() => {
        triggerHaptic(6);
        onClick();
      }}
      aria-label={`Trocar filial. Selecionada: ${activeBranchLabel}`}
      className="w-full min-h-[44px] flex items-center justify-between gap-2 px-0.5 py-0.5 rounded-xl text-left active:scale-[0.98] transition-transform cursor-pointer group"
    >
      <div className="flex items-center gap-2 min-w-0">
        {isFiltered ? (
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: dotColor }}
          />
        ) : (
          <Building2 className="w-[18px] h-[18px] text-[#0f3928]/75 shrink-0 stroke-[2]" />
        )}
        <span className="text-[19px] sm:text-[20px] font-bold tracking-tight text-[#0f291e] leading-tight truncate">
          {activeBranchLabel}
        </span>
        <span
          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
            isFiltered
              ? 'bg-emerald-100/90 text-emerald-900'
              : 'bg-stone-200/75 group-hover:bg-stone-200 text-[#0f291e]'
          }`}
        >
          <ChevronDown className="w-3.5 h-3.5 stroke-[2.4]" />
        </span>
      </div>

      <div className="shrink-0">
        {isFiltered ? (
          <span className="text-[11px] font-semibold text-emerald-800/85">
            Filtrada
          </span>
        ) : (
          <span className="text-[11px] font-medium text-stone-400 tabular-nums">
            {branchCount} filiais
          </span>
        )}
      </div>
    </button>
  );
};
