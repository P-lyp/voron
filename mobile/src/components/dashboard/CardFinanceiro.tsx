import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Wallet,
  ChevronRight,
  ChevronDown,
  CreditCard,
  QrCode,
  Banknote,
  Receipt,
  Coins,
  FileText,
} from 'lucide-react';
import {
  DashboardPeriod,
  DashboardPaymentBreakdownDTO,
  DashboardFinanceBranchItemDTO,
} from '@ai-db/shared';
import { formatCurrency } from '../../utils/formatters.js';
import { getBranchColor } from '../../utils/branchColors.js';

const PALETTE_BAR = [
  '#059669', // emerald
  '#0d9488', // teal
  '#2563eb', // blue
  '#7c3aed', // violet
  '#d97706', // amber
  '#e11d48', // rose
  '#64748b', // slate
] as const;

function getPaymentIcon(nome: string, cod: string) {
  const n = (nome + ' ' + cod).toUpperCase();
  if (n.includes('PIX')) return QrCode;
  if (n.includes('DINHEIRO') || n.includes('ESPECIE')) return Banknote;
  if (
    n.includes('CARTAO') ||
    n.includes('CREDITO') ||
    n.includes('DEBITO') ||
    n.includes('VISA') ||
    n.includes('MASTER') ||
    n.includes('ELO')
  ) {
    return CreditCard;
  }
  if (n.includes('CHEQUE')) return FileText;
  if (n.includes('BOLETO') || n.includes('DUPLICATA')) return Receipt;
  return Coins;
}

function getPeriodDueLabel(period: DashboardPeriod): string {
  switch (period) {
    case 'dia':
      return 'Vencendo hoje';
    case 'ontem':
      return 'Venceram ontem';
    case 'este_mes':
    case 'mes':
      return 'Vencem no mês';
    case 'semana':
      return 'Vencem na semana';
    case 'semana_passada':
      return 'Venceram na semana ant.';
    case 'mes_anterior':
      return 'Venceram no mês ant.';
    case '30d':
      return 'Vencendo em 30 dias';
    case 'ano':
      return 'Vencem no ano';
    case 'custom':
      return 'Vencem no período';
    default:
      return 'Títulos em aberto';
  }
}

export interface CardFinanceiroProps {
  receivables: number;
  payables: number;
  period: DashboardPeriod;
  isPrivacyMode: boolean;
  isPeriodLoading?: boolean;
  onOpenReceber?: () => void;
  onOpenPagar?: () => void;
  paymentBreakdown?: DashboardPaymentBreakdownDTO;
  onOpenRecebimentosForma?: (codForma?: string) => void;
  financeBranchBreakdown?: DashboardFinanceBranchItemDTO[];
  branchColorMap?: Map<number, string>;
}

export const CardFinanceiro: React.FC<CardFinanceiroProps> = ({
  receivables,
  payables,
  period,
  isPrivacyMode,
  isPeriodLoading = false,
  onOpenReceber,
  onOpenPagar,
  paymentBreakdown,
  onOpenRecebimentosForma,
  financeBranchBreakdown,
  branchColorMap,
}) => {
  const [isCaixaMethodsExpanded, setIsCaixaMethodsExpanded] = useState(false);

  const totalFlow = receivables + payables;
  const hasBranchBreakdown = Boolean(financeBranchBreakdown && financeBranchBreakdown.length > 1);
  const hasCaixaBranchBreakdown = Boolean(
    hasBranchBreakdown && financeBranchBreakdown?.some((b) => b.caixaSaldo !== undefined)
  );
  const receivablePercent = totalFlow > 0 ? Math.round((receivables / totalFlow) * 100) : 0;
  const payablePercent = totalFlow > 0 ? 100 - receivablePercent : 0;
  const periodDueLabel = getPeriodDueLabel(period);

  return (
    <>
      <section className="w-full bg-white border border-stone-200/90 rounded-2xl p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-1.5">
            <ArrowLeftRight className="w-3.5 h-3.5 text-slate-600 stroke-[2.2] shrink-0" />
            <span className="text-[11px] uppercase font-bold tracking-wider text-[#40584c]">
              Ciclo Financeiro
            </span>
          </div>
          <div
            className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold tracking-tight transition-all duration-150 ${
              isPeriodLoading ? 'opacity-40' : 'opacity-100'
            } ${
              totalFlow === 0
                ? 'bg-stone-50 border-stone-200 text-stone-600'
                : receivables >= payables
                ? 'bg-emerald-50 border-emerald-600/10 text-emerald-800'
                : 'bg-amber-50 border-amber-600/20 text-amber-900'
            }`}
          >
            <span>
              {totalFlow === 0
                ? 'Sem movimentações'
                : receivables >= payables
                ? 'Saldo líquido favorável'
                : 'Compromissos superam entradas'}
            </span>
          </div>
        </div>

        {/* Régua de Proporção Fluida */}
        <div className="w-full mb-3.5">
          <div className="w-full h-1.5 rounded-full bg-stone-100 overflow-hidden flex">
            {receivablePercent > 0 && (
              <div
                className="h-full bg-emerald-600 rounded-full transition-all duration-500"
                style={{ width: `${receivablePercent}%` }}
              />
            )}
            {payablePercent > 0 && (
              <div
                className={`h-full bg-amber-600 rounded-full transition-all duration-500 ${
                  receivablePercent > 0 ? 'ml-0.5' : ''
                }`}
                style={{ width: `${payablePercent}%` }}
              />
            )}
            {totalFlow === 0 && (
              <div className="h-full bg-stone-200 rounded-full w-full" />
            )}
          </div>
        </div>

        {hasBranchBreakdown && financeBranchBreakdown ? (
          /* Modo Horizontal Empilhado (Todas as filiais — anti box-in-a-box) */
          <div
            className={`divide-y divide-stone-200/80 transition-opacity duration-150 ${
              isPeriodLoading ? 'opacity-40' : 'opacity-100'
            }`}
          >
            {/* Faixa A Receber */}
            <button
              type="button"
              onClick={() => {
                if (onOpenReceber) {
                  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                    navigator.vibrate?.(6);
                  }
                  onOpenReceber();
                }
              }}
              className={`w-full text-left pt-0.5 pb-4 rounded-xl transition-all ${
                onOpenReceber ? 'active:scale-[0.99] cursor-pointer group' : ''
              }`}
              aria-label={onOpenReceber ? 'Ver títulos a receber' : undefined}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ArrowDownLeft className="w-3.5 h-3.5 stroke-[2.4] text-emerald-700 shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900/80 whitespace-nowrap">
                    A Receber
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700 tabular-nums shrink-0">
                    · {receivablePercent}%
                  </span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <span className="text-[11px] font-medium text-emerald-800/75 whitespace-nowrap">
                    {periodDueLabel}
                  </span>
                  {onOpenReceber && (
                    <ChevronRight className="w-3.5 h-3.5 text-emerald-700/60 group-hover:text-emerald-900 group-hover:translate-x-0.5 transition-all shrink-0" />
                  )}
                </div>
              </div>

              {isPrivacyMode ? (
                <span className="text-[22px] sm:text-[24px] font-bold tracking-tight text-[#09291b] leading-tight font-mono tabular-nums block">
                  R$ ••••••••
                </span>
              ) : (
                <div className="flex items-baseline gap-1">
                  <span className="text-[14px] sm:text-[15px] font-semibold text-emerald-800/80 select-none">
                    R$
                  </span>
                  <span className="text-[22px] sm:text-[24px] font-bold tracking-tight text-[#09291b] leading-tight font-mono tabular-nums">
                    {receivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}

              <div className="mt-2.5 grid grid-cols-2 gap-y-2">
                {financeBranchBreakdown.map((item, idx) => {
                  const dotColor = getBranchColor(item.codfilial, branchColorMap);
                  const isZero = item.receivables === 0;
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
                      <span
                        className={`text-[12px] sm:text-[13px] font-mono tabular-nums leading-tight truncate ${
                          isZero ? 'font-medium text-stone-400' : 'font-semibold text-[#3a5247]'
                        }`}
                      >
                        {formatCurrency(item.receivables, isPrivacyMode)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </button>

            {/* Faixa A Pagar */}
            <button
              type="button"
              onClick={() => {
                if (onOpenPagar) {
                  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                    navigator.vibrate?.(6);
                  }
                  onOpenPagar();
                }
              }}
              className={`w-full text-left pt-4 pb-0.5 rounded-xl transition-all ${
                onOpenPagar ? 'active:scale-[0.99] cursor-pointer group' : ''
              }`}
              aria-label={onOpenPagar ? 'Ver contas a pagar' : undefined}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ArrowUpRight className="w-3.5 h-3.5 stroke-[2.4] text-amber-800 shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-950/80 whitespace-nowrap">
                    A Pagar
                  </span>
                  <span className="text-[11px] font-semibold text-amber-800 tabular-nums shrink-0">
                    · {payablePercent}%
                  </span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <span className="text-[11px] font-medium text-amber-950/70 whitespace-nowrap">
                    {periodDueLabel}
                  </span>
                  {onOpenPagar && (
                    <ChevronRight className="w-3.5 h-3.5 text-amber-800/60 group-hover:text-amber-950 group-hover:translate-x-0.5 transition-all shrink-0" />
                  )}
                </div>
              </div>

              {isPrivacyMode ? (
                <span className="text-[22px] sm:text-[24px] font-bold tracking-tight text-[#2b1f09] leading-tight font-mono tabular-nums block">
                  R$ ••••••••
                </span>
              ) : (
                <div className="flex items-baseline gap-1">
                  <span className="text-[14px] sm:text-[15px] font-semibold text-amber-800/80 select-none">
                    R$
                  </span>
                  <span className="text-[22px] sm:text-[24px] font-bold tracking-tight text-[#2b1f09] leading-tight font-mono tabular-nums">
                    {payables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}

              <div className="mt-2.5 grid grid-cols-2 gap-y-2">
                {financeBranchBreakdown.map((item, idx) => {
                  const dotColor = getBranchColor(item.codfilial, branchColorMap);
                  const isZero = item.payables === 0;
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
                      <span
                        className={`text-[12px] sm:text-[13px] font-mono tabular-nums leading-tight truncate ${
                          isZero ? 'font-medium text-stone-400' : 'font-semibold text-[#6b5844]'
                        }`}
                      >
                        {formatCurrency(item.payables, isPrivacyMode)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </button>
          </div>
        ) : (
          /* Modo Padrão: 2 Pods Lado a Lado (filial única / multi-filial desativado) */
          <div className={`grid grid-cols-2 gap-3 transition-opacity duration-150 ${isPeriodLoading ? 'opacity-40' : 'opacity-100'}`}>
            {/* A Receber */}
            <button
              type="button"
              onClick={() => {
                if (onOpenReceber) {
                  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                    navigator.vibrate?.(6);
                  }
                  onOpenReceber();
                }
              }}
              className={`h-full flex flex-col text-left p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-800/10 transition-all ${
                onOpenReceber
                  ? 'cursor-pointer hover:bg-emerald-50 hover:border-emerald-800/25 active:scale-[0.98] group'
                  : ''
              }`}
              aria-label={onOpenReceber ? 'Ver títulos a receber' : undefined}
            >
              <div className="flex items-center justify-between gap-1 mb-2 w-full">
                <div className="flex items-center gap-1 min-w-0">
                  <ArrowDownLeft className="w-3.5 h-3.5 stroke-[2.4] text-emerald-700 shrink-0" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-900/80 whitespace-nowrap">
                    A Receber
                  </span>
                </div>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100/80 text-emerald-800 tabular-nums shrink-0">
                  {receivablePercent}%
                </span>
              </div>
              <span className="text-[16px] text-[#09291b] font-bold tracking-tight leading-snug font-mono">
                {formatCurrency(receivables, isPrivacyMode)}
              </span>
              <div className="flex items-center justify-between mt-auto pt-2 w-full">
                <span className="text-[11px] font-medium text-emerald-800/80">
                  {periodDueLabel}
                </span>
                {onOpenReceber && (
                  <ChevronRight className="w-3.5 h-3.5 text-emerald-700/60 group-hover:text-emerald-900 group-hover:translate-x-0.5 transition-all shrink-0" />
                )}
              </div>
            </button>

            {/* A Pagar */}
            <button
              type="button"
              onClick={() => {
                if (onOpenPagar) {
                  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                    navigator.vibrate?.(6);
                  }
                  onOpenPagar();
                }
              }}
              className={`h-full flex flex-col text-left p-3.5 rounded-xl bg-amber-50/50 border border-amber-800/10 transition-all ${
                onOpenPagar
                  ? 'cursor-pointer hover:bg-amber-50 hover:border-amber-800/25 active:scale-[0.98] group'
                  : ''
              }`}
              aria-label={onOpenPagar ? 'Ver contas a pagar' : undefined}
            >
              <div className="flex items-center justify-between gap-1 mb-2 w-full">
                <div className="flex items-center gap-1 min-w-0">
                  <ArrowUpRight className="w-3.5 h-3.5 stroke-[2.4] text-amber-800 shrink-0" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-950/80 whitespace-nowrap">
                    A Pagar
                  </span>
                </div>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100/80 text-amber-950/80 tabular-nums shrink-0">
                  {payablePercent}%
                </span>
              </div>
              <span className="text-[16px] text-[#2b1f09] font-bold tracking-tight leading-snug font-mono">
                {formatCurrency(payables, isPrivacyMode)}
              </span>
              <div className="flex items-center justify-between mt-auto pt-2 w-full">
                <span className="text-[11px] font-medium text-amber-950/80">
                  {periodDueLabel}
                </span>
                {onOpenPagar && (
                  <ChevronRight className="w-3.5 h-3.5 text-amber-800/60 group-hover:text-amber-950 group-hover:translate-x-0.5 transition-all shrink-0" />
                )}
              </div>
            </button>
          </div>
        )}
      </section>

      {/* Card 2: Movimentação do Caixa por Forma de Pagamento (FEXTRATO) */}
      {paymentBreakdown && (() => {
        const saldo =
          paymentBreakdown.saldoLiquido !== undefined
            ? paymentBreakdown.saldoLiquido
            : paymentBreakdown.totalRecebido || 0;
        const totalSaidas = paymentBreakdown.totalSaidas ?? 0;
        const hasMovements = paymentBreakdown.items.length > 0 || totalSaidas > 0;

        return (
          <section className="w-full bg-gradient-to-b from-[#f4f8fd] to-[#ffffff] border border-sky-900/15 rounded-2xl p-5 shadow-sm relative overflow-hidden">
            <div className="absolute -right-8 -top-8 w-28 h-28 bg-sky-500/5 rounded-full blur-2xl pointer-events-none" />
            {/* Cabeçalho no padrão dos demais cards do painel */}
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Wallet className="w-3.5 h-3.5 text-sky-700 stroke-[2.2] shrink-0" />
                <span className="text-[11px] uppercase font-bold tracking-wider text-sky-950/80 truncate">
                  {paymentBreakdown.nomeCaixa || 'Movimentação do Caixa'}
                </span>
                {paymentBreakdown.codCaixa && (
                  <span className="text-[11px] font-medium text-stone-400 tabular-nums shrink-0">
                    #{paymentBreakdown.codCaixa}
                  </span>
                )}
              </div>

              {onOpenRecebimentosForma && (
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                      navigator.vibrate?.(6);
                    }
                    onOpenRecebimentosForma();
                  }}
                  className="inline-flex items-center gap-0.5 text-[12px] font-semibold text-sky-800 hover:text-sky-950 px-2.5 -my-2 -mr-2 rounded-xl hover:bg-sky-50/80 transition-all min-h-[44px] shrink-0 cursor-pointer active:scale-95"
                  aria-label="Abrir conferência de caixa"
                >
                  <span>Conferir</span>
                  <ChevronRight className="w-4 h-4 stroke-[2.2]" />
                </button>
              )}
            </div>

            <div className={`transition-opacity duration-150 ${isPeriodLoading ? 'opacity-40' : 'opacity-100'}`}>
              {/* Saldo líquido em destaque + linha silenciosa de entradas/saídas */}
              <div className="flex flex-col gap-1">
                {isPrivacyMode ? (
                  <span
                    className={`text-[26px] sm:text-[28px] font-bold tracking-tight font-mono tabular-nums leading-tight ${
                      saldo < 0 ? 'text-rose-700' : 'text-[#072418]'
                    }`}
                  >
                    R$ ••••••••
                  </span>
                ) : (
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className={`text-[18px] font-semibold select-none ${
                        saldo < 0 ? 'text-rose-700/80' : 'text-sky-800/80'
                      }`}
                    >
                      {saldo < 0 ? '-R$' : 'R$'}
                    </span>
                    <span
                      className={`text-[26px] sm:text-[28px] font-bold tracking-tight font-mono tabular-nums leading-tight ${
                        saldo < 0 ? 'text-rose-700' : 'text-[#072418]'
                      }`}
                    >
                      {Math.abs(saldo).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                {totalSaidas > 0 && (
                  <span className="text-[11px] text-stone-500 tabular-nums">
                    Entradas{' '}
                    <strong className="font-semibold text-emerald-800">
                      {formatCurrency(paymentBreakdown.totalRecebido || 0, isPrivacyMode)}
                    </strong>
                    <span className="mx-1.5 text-stone-300">·</span>
                    Saídas{' '}
                    <strong className="font-semibold text-rose-700">
                      -{formatCurrency(totalSaidas, isPrivacyMode)}
                    </strong>
                  </span>
                )}
              </div>

              {/* Sub-leitura editorial informativa por filial no Caixa (não clicável, contraste secundário) */}
              {hasCaixaBranchBreakdown && financeBranchBreakdown && (
                <div className="mt-3 pt-2.5 border-t border-stone-100 grid grid-cols-2 gap-y-2">
                  {financeBranchBreakdown.map((item, idx) => {
                    const dotColor = getBranchColor(item.codfilial, branchColorMap);
                    const branchSaldo = item.caixaSaldo ?? 0;
                    const isZero = branchSaldo === 0;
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
                        <span
                          className={`text-[12px] sm:text-[13px] font-mono tabular-nums leading-tight truncate ${
                            isZero
                              ? 'font-medium text-stone-400'
                              : branchSaldo < 0
                              ? 'font-semibold text-rose-700/80'
                              : 'font-semibold text-[#3a5247]'
                          }`}
                        >
                          {branchSaldo < 0
                            ? `-${formatCurrency(Math.abs(branchSaldo), isPrivacyMode)}`
                            : formatCurrency(branchSaldo, isPrivacyMode)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Formas de pagamento + barra proporcional (bloco separado das filiais) */}
              {hasMovements ? (
                <div className={`mt-3 pt-2 border-t border-stone-100 ${!isCaixaMethodsExpanded ? '-mb-1' : ''}`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                        navigator.vibrate?.(6);
                      }
                      setIsCaixaMethodsExpanded((prev) => !prev);
                    }}
                    className="w-full min-h-[44px] -mx-1.5 px-1.5 flex items-center justify-between rounded-xl text-[12px] font-semibold text-stone-600 hover:bg-stone-50 active:scale-[0.99] transition-all cursor-pointer"
                    aria-expanded={isCaixaMethodsExpanded}
                  >
                    <span>
                      {isCaixaMethodsExpanded
                        ? 'Ocultar formas de pagamento'
                        : `Por forma de pagamento (${paymentBreakdown.items.length})`}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-stone-400 transition-transform duration-200 ${
                        isCaixaMethodsExpanded ? 'rotate-180 text-emerald-800' : ''
                      }`}
                    />
                  </button>

                  {paymentBreakdown.items.some((i) => i.percentual > 0) && (
                    <div className={`w-full h-1.5 rounded-full bg-stone-100 overflow-hidden flex ${isCaixaMethodsExpanded ? 'mt-1 mb-1.5' : 'mt-0.5 mb-1'}`}>
                      {paymentBreakdown.items.map((item, idx) => {
                        const color = PALETTE_BAR[idx % PALETTE_BAR.length];
                        if (item.percentual <= 0) return null;
                        return (
                          <div
                            key={item.codforma}
                            className="h-full first:rounded-l-full last:rounded-r-full transition-all duration-500"
                            style={{
                              width: `${item.percentual}%`,
                              backgroundColor: color,
                              marginLeft: idx > 0 ? '1px' : '0',
                            }}
                            title={`${item.nomeForma}: ${item.percentual.toLocaleString('pt-BR')}%`}
                          />
                        );
                      })}
                    </div>
                  )}

                  {isCaixaMethodsExpanded && (
                    <div className="divide-y divide-stone-100 -mx-1.5 pt-1">
                      {paymentBreakdown.items.map((item, idx) => {
                        const IconComponent = getPaymentIcon(item.nomeForma, item.codforma);
                        const dotColor = PALETTE_BAR[idx % PALETTE_BAR.length];
                        const itemSaldo =
                          item.saldoLiquido !== undefined ? item.saldoLiquido : item.totalRecebido;
                        const itemSaidas = item.totalSaidas ?? 0;

                        return (
                          <button
                            key={item.codforma}
                            type="button"
                            onClick={() => {
                              if (onOpenRecebimentosForma) {
                                if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                                  navigator.vibrate?.(6);
                                }
                                onOpenRecebimentosForma(item.codforma);
                              }
                            }}
                            className={`w-full flex items-center justify-between px-1.5 py-2.5 rounded-xl hover:bg-stone-50/90 transition-colors text-left min-h-[52px] ${
                              onOpenRecebimentosForma ? 'cursor-pointer active:scale-[0.99]' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 pr-3">
                              <div
                                className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                                style={{ backgroundColor: `${dotColor}15`, color: dotColor }}
                              >
                                <IconComponent className="w-4 h-4 stroke-[2]" />
                              </div>
                              <div className="min-w-0">
                                <span className="text-[13px] font-semibold text-stone-800 truncate block leading-snug">
                                  {item.nomeForma}
                                </span>
                                <span className="text-[11px] text-stone-500 tabular-nums block mt-0.5">
                                  {item.quantidade} {item.quantidade === 1 ? 'lançamento' : 'lançamentos'}
                                  {item.percentual > 0
                                    ? ` · ${item.percentual.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
                                    : ''}
                                </span>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span
                                className={`text-[14px] font-bold tracking-tight tabular-nums block leading-snug ${
                                  itemSaldo < 0 ? 'text-rose-700' : 'text-[#09291b]'
                                }`}
                              >
                                {itemSaldo < 0
                                  ? `-${formatCurrency(Math.abs(itemSaldo), isPrivacyMode)}`
                                  : formatCurrency(itemSaldo, isPrivacyMode)}
                              </span>
                              {itemSaidas > 0 && item.totalRecebido > 0 && (
                                <span className="text-[10px] font-medium text-rose-600/90 tabular-nums block mt-0.5">
                                  -{formatCurrency(itemSaidas, isPrivacyMode)} em saídas
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-[12px] text-stone-500">
                  Nenhuma movimentação registrada neste período.
                </p>
              )}
            </div>
          </section>
        );
      })()}
    </>
  );
};
