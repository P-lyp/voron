import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  CreditCard,
  QrCode,
  Banknote,
  Receipt,
  Coins,
  FileText,
  Wallet,
} from 'lucide-react';
import { DashboardPeriod, DashboardPaymentBreakdownDTO } from '@ai-db/shared';
import { formatCurrency } from '../../utils/formatters.js';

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
}) => {
  const totalFlow = receivables + payables;
  const receivablePercent = totalFlow > 0 ? Math.round((receivables / totalFlow) * 100) : 0;
  const payablePercent = totalFlow > 0 ? 100 - receivablePercent : 0;

  const getPaymentIcon = (nome: string, cod: string) => {
    const n = (nome + ' ' + cod).toUpperCase();
    if (n.includes('PIX')) return QrCode;
    if (n.includes('DINHEIRO') || n.includes('ESPECIE')) return Banknote;
    if (n.includes('CARTAO') || n.includes('CREDITO') || n.includes('DEBITO') || n.includes('VISA') || n.includes('MASTER') || n.includes('ELO')) return CreditCard;
    if (n.includes('CHEQUE')) return FileText;
    if (n.includes('BOLETO') || n.includes('DUPLICATA')) return Receipt;
    return Coins;
  };

  const PALETTE_BAR = [
    '#059669', // emerald
    '#0d9488', // teal
    '#2563eb', // blue
    '#7c3aed', // violet
    '#d97706', // amber
    '#e11d48', // rose
    '#64748b', // slate
  ];

  const getPeriodDueLabel = (isReceivable: boolean) => {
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
  };

  return (
    <section className="w-full bg-white border border-emerald-900/10 rounded-2xl p-5 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-3.5 bg-emerald-700 rounded-full" />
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

      {/* 2 Pods Lado a Lado (Stitch Design) */}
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
          className={`flex flex-col text-left p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-800/10 transition-all ${
            onOpenReceber
              ? 'cursor-pointer hover:bg-emerald-50 hover:border-emerald-800/25 active:scale-[0.98] group'
              : ''
          }`}
          aria-label={onOpenReceber ? 'Ver títulos a receber' : undefined}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded-md bg-emerald-100/70 text-emerald-800 flex items-center justify-center shrink-0">
                <ArrowDownLeft className="w-3.5 h-3.5 stroke-[2.5]" />
              </div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900/80">
                A Receber
              </span>
            </div>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100/70 text-emerald-800">
              {receivablePercent}%
            </span>
          </div>
          <span className="text-[16px] text-[#09291b] font-bold tracking-tight leading-snug font-mono">
            {formatCurrency(receivables, isPrivacyMode)}
          </span>
          <div className="flex items-center justify-between mt-1">
            <span className="text-[11px] font-medium text-emerald-800/80">
              {getPeriodDueLabel(true)}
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
          className={`flex flex-col text-left p-3.5 rounded-xl bg-amber-50/50 border border-amber-800/10 transition-all ${
            onOpenPagar
              ? 'cursor-pointer hover:bg-amber-50 hover:border-amber-800/25 active:scale-[0.98] group'
              : ''
          }`}
          aria-label={onOpenPagar ? 'Ver contas a pagar' : undefined}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded-md bg-amber-100/70 text-amber-950/80 flex items-center justify-center shrink-0">
                <ArrowUpRight className="w-3.5 h-3.5 stroke-[2.5]" />
              </div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-950/80">
                A Pagar
              </span>
            </div>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100/70 text-amber-950/80">
              {payablePercent}%
            </span>
          </div>
          <span className="text-[16px] text-[#2b1f09] font-bold tracking-tight leading-snug font-mono">
            {formatCurrency(payables, isPrivacyMode)}
          </span>
          <div className="flex items-center justify-between mt-1">
            <span className="text-[11px] font-medium text-amber-950/80">
              {getPeriodDueLabel(false)}
            </span>
            {onOpenPagar && (
              <ChevronRight className="w-3.5 h-3.5 text-amber-800/60 group-hover:text-amber-950 group-hover:translate-x-0.5 transition-all shrink-0" />
            )}
          </div>
        </button>
      </div>

      {/* Subseção: Entradas por Forma de Pagamento (Conferência de Caixa) */}
      {paymentBreakdown && (
        <div className={`mt-4 pt-4 border-t border-emerald-950/5 transition-opacity duration-150 ${isPeriodLoading ? 'opacity-40' : 'opacity-100'}`}>
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5">
            <div className="w-5 h-5 rounded-md bg-emerald-100/70 text-emerald-800 flex items-center justify-center shrink-0">
              <Wallet className="w-3 h-3 stroke-[2.2]" />
            </div>
            <span className="text-[11px] uppercase font-bold tracking-wider text-[#40584c]">
              Entradas Realizadas
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[12px] font-bold font-mono text-[#09291b]">
              {formatCurrency(paymentBreakdown?.totalRecebido || 0, isPrivacyMode)}
            </span>
            {onOpenRecebimentosForma && (
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                    navigator.vibrate?.(6);
                  }
                  onOpenRecebimentosForma();
                }}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 px-2 py-1 -mr-1 rounded-lg hover:bg-emerald-50 transition-all min-h-[44px] cursor-pointer active:scale-95"
                aria-label="Abrir conferência de caixa"
              >
                <span>Conferir</span>
                <ChevronRight className="w-3.5 h-3.5 stroke-[2.5]" />
              </button>
            )}
          </div>
        </div>

        {/* Barra Proporcional Segmentada das Formas de Pagamento */}
        {paymentBreakdown && paymentBreakdown.items.length > 0 && paymentBreakdown.totalRecebido > 0 ? (
          <>
            <div className="w-full h-1.5 rounded-full bg-stone-100 overflow-hidden flex mb-3">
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
                    title={`${item.nomeForma}: ${item.percentual}%`}
                  />
                );
              })}
            </div>

            {/* Grade Enxuta de Formas de Pagamento (Apple HIG / M3) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {paymentBreakdown.items.map((item, idx) => {
                const IconComponent = getPaymentIcon(item.nomeForma, item.codforma);
                const dotColor = PALETTE_BAR[idx % PALETTE_BAR.length];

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
                    className={`flex items-center justify-between p-2.5 rounded-xl border border-emerald-950/5 bg-stone-50/50 hover:bg-emerald-50/40 transition-all text-left min-h-[44px] ${
                      onOpenRecebimentosForma ? 'cursor-pointer active:scale-[0.98]' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <div
                        className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border border-emerald-950/5"
                        style={{ backgroundColor: `${dotColor}18`, color: dotColor }}
                      >
                        <IconComponent className="w-3.5 h-3.5 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-[12px] font-semibold text-stone-800 truncate block">
                          {item.nomeForma}
                        </span>
                        <span className="text-[10px] text-stone-500 font-medium block">
                          {item.quantidade} {item.quantidade === 1 ? 'baixa' : 'baixas'} • {item.percentual}%
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[13px] font-bold font-mono text-[#09291b] block">
                        {formatCurrency(item.totalRecebido, isPrivacyMode)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="p-3 rounded-xl bg-stone-50/60 border border-stone-100 text-center">
            <span className="text-[11px] text-stone-500 font-medium">
              Nenhum recebimento baixado registrado neste período.
            </span>
          </div>
        )}
      </div>
      )}
    </section>
  );
};
