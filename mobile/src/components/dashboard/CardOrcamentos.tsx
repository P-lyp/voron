import React from 'react';
import { FileText, CheckCircle2, Clock, ChevronRight } from 'lucide-react';
import { DashboardPeriod, DashboardQuotesBranchItemDTO } from '@ai-db/shared';
import { formatCurrency } from '../../utils/formatters.js';
import { getBranchColor } from '../../utils/branchColors.js';

export interface CardOrcamentosProps {
  quotesCount: number;
  quotesConvertedCount: number;
  quotesConvertedTotal: number;
  quotesPartialCount: number;
  quotesTotal: number;
  period: DashboardPeriod;
  periodLabel: string;
  isPrivacyMode: boolean;
  isPeriodLoading?: boolean;
  quotesBranchBreakdown?: DashboardQuotesBranchItemDTO[];
  branchColorMap?: Map<number, string>;
  onClick?: () => void;
}

export const CardOrcamentos: React.FC<CardOrcamentosProps> = ({
  quotesCount,
  quotesConvertedCount,
  quotesConvertedTotal,
  quotesPartialCount,
  quotesTotal,
  period,
  periodLabel,
  isPrivacyMode,
  isPeriodLoading = false,
  quotesBranchBreakdown,
  branchColorMap,
  onClick,
}) => {
  const handleClick = () => {
    if (onClick) {
      if (typeof window !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate?.(6);
      }
      onClick();
    }
  };

  const hasQuotes = quotesCount > 0 || quotesConvertedCount > 0 || quotesPartialCount > 0;

  return (
    <section
      onClick={handleClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleClick();
              }
            }
          : undefined
      }
      className={`w-full bg-gradient-to-b from-[#fffdf6] to-[#ffffff] border border-amber-900/15 rounded-2xl p-5 shadow-sm relative overflow-hidden transition-all group ${
        onClick
          ? 'cursor-pointer hover:border-amber-900/25 active:scale-[0.99] select-none'
          : ''
      }`}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? 'Ver lista detalhada de orçamentos e cotações' : undefined}
    >
      <div className="absolute -right-8 -top-8 w-28 h-28 bg-amber-500/5 rounded-full blur-2xl pointer-events-none" />

      <div className="flex items-center justify-between mb-3 gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileText className="w-3.5 h-3.5 text-amber-700 stroke-[2.2] shrink-0" />
          <span className="text-[11px] uppercase font-bold tracking-wider text-amber-900/80 truncate">
            Orçamentos & Cotações
          </span>
        </div>
        <div className={`transition-opacity duration-150 shrink-0 ${isPeriodLoading ? 'opacity-40' : 'opacity-100'}`}>
          {quotesCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-amber-900 bg-amber-50 border border-amber-600/20 px-2.5 py-0.5 rounded-full text-[12px] font-semibold tracking-tight shrink-0">
              <FileText className="w-3.5 h-3.5 text-amber-700" />
              {quotesCount} {quotesCount === 1 ? 'proposta ativa' : 'propostas ativas'}
            </span>
          ) : quotesConvertedCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-emerald-800 bg-emerald-50 border border-emerald-600/20 px-2.5 py-0.5 rounded-full text-[12px] font-semibold tracking-tight shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              100% faturado
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-stone-600 bg-stone-100 border border-stone-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-medium tracking-tight shrink-0">
              Sem propostas
            </span>
          )}
        </div>
      </div>

      <div className={`py-1 transition-opacity duration-150 ${isPeriodLoading ? 'opacity-40' : 'opacity-100'}`}>
        {isPrivacyMode ? (
          <div className="text-[28px] font-bold tracking-tight text-[#2d2113] leading-tight font-mono">
            R$ ••••••••
          </div>
        ) : (
          <div className="flex items-baseline gap-1.5">
            <span className="text-[18px] font-semibold text-amber-800/80 select-none">
              R$
            </span>
            <h2 className="text-[28px] font-bold tracking-tight text-[#2d2113] leading-tight font-mono">
              {quotesTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h2>
          </div>
        )}
      </div>

      {/* Sub-leitura editorial informativa por filial (não clicável, contraste secundário) */}
      {quotesBranchBreakdown && quotesBranchBreakdown.length > 1 && (
        <div
          className={`mt-2.5 pt-2.5 mb-1 border-t border-amber-900/10 transition-opacity duration-150 ${
            isPeriodLoading ? 'opacity-40' : 'opacity-100'
          }`}
        >
          <div className="grid grid-cols-2 gap-y-2">
            {quotesBranchBreakdown.map((item, idx) => {
              const dotColor = getBranchColor(item.codfilial, branchColorMap);
              const isZero = item.quotesTotal === 0 && item.quotesCount === 0;
              const isSecondCol = idx % 2 === 1;
              return (
                <div
                  key={item.codfilial}
                  className={`min-w-0 flex flex-col gap-0.5 ${
                    isSecondCol ? 'border-l border-stone-200/70 pl-3' : 'pr-3'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${isZero ? 'opacity-40' : ''}`}
                      style={{ backgroundColor: dotColor }}
                    />
                    <span
                      className={`text-[10px] font-medium truncate leading-tight ${
                        isZero ? 'text-stone-400' : 'text-stone-500'
                      }`}
                    >
                      {item.nomeFilial}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <span
                      className={`text-[12px] sm:text-[13px] font-mono tabular-nums leading-tight truncate ${
                        isZero ? 'font-medium text-stone-400' : 'font-semibold text-[#6b5844]'
                      }`}
                    >
                      {formatCurrency(item.quotesTotal, isPrivacyMode)}
                    </span>
                    <span className="text-[10px] font-normal text-stone-400 tabular-nums shrink-0 whitespace-nowrap">
                      {item.quotesCount} prop.
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className={`transition-opacity duration-150 ${isPeriodLoading ? 'opacity-40' : 'opacity-100'}`}>
        {quotesConvertedCount > 0 ? (
          <div className="pt-3 mt-1 flex items-center justify-between gap-2 border-t border-amber-900/5 text-stone-600">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 stroke-[2] shrink-0" />
              <p className="text-[12px] font-medium text-[#2d4237] leading-tight truncate">
                <span>{quotesConvertedCount} {quotesConvertedCount === 1 ? 'faturado' : 'faturados'}</span>
                <span className="text-stone-300 mx-1">·</span>
                <strong className="font-bold text-emerald-950 font-mono whitespace-nowrap">
                  {formatCurrency(quotesConvertedTotal, isPrivacyMode)}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 whitespace-nowrap">
                Convertido
              </span>
              {onClick && (
                <ChevronRight className="w-3.5 h-3.5 text-stone-400 group-hover:text-amber-900 group-hover:translate-x-0.5 transition-all" />
              )}
            </div>
          </div>
        ) : quotesPartialCount > 0 ? (
          <div className="pt-3 mt-1 flex items-center justify-between gap-2 border-t border-amber-900/5 text-stone-600">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <Clock className="w-4 h-4 text-sky-700 stroke-[2] shrink-0" />
              <p className="text-[12px] font-medium text-sky-950 leading-tight truncate">
                {quotesPartialCount} {quotesPartialCount === 1 ? 'proposta parcial' : 'propostas parciais'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 whitespace-nowrap">
                Parcial
              </span>
              {onClick && (
                <ChevronRight className="w-3.5 h-3.5 text-stone-400 group-hover:text-amber-900 group-hover:translate-x-0.5 transition-all" />
              )}
            </div>
          </div>
        ) : (
          <div className="pt-3 mt-1 flex items-center justify-between gap-2 border-t border-amber-900/5 text-stone-600">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <Clock className={`w-4 h-4 stroke-[2] shrink-0 ${quotesCount > 0 ? 'text-amber-700' : 'text-stone-400'}`} />
              <p className="text-[12px] font-medium text-[#443527] leading-tight truncate">
                {quotesCount > 0
                  ? quotesCount === 1
                    ? '1 cotação em negociação'
                    : `${quotesCount.toLocaleString('pt-BR')} cotações em negociação`
                  : 'Nenhum orçamento emitido'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md whitespace-nowrap ${quotesCount > 0 ? 'bg-amber-100/70 text-amber-900' : 'bg-stone-100 text-stone-500'}`}>
                {quotesCount > 0 ? 'Pipeline Aberto' : 'Sem propostas'}
              </span>
              {onClick && hasQuotes && (
                <ChevronRight className="w-3.5 h-3.5 text-stone-400 group-hover:text-amber-900 group-hover:translate-x-0.5 transition-all" />
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
