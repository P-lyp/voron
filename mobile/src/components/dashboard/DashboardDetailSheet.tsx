import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import {
  X,
  Search,
  FileText,
  DollarSign,
  TrendingUp,
  Clock,
  CheckCircle2,
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Filter,
  Calendar,
} from 'lucide-react';
import {
  BranchOptionDTO,
  DashboardDetailType,
  DashboardPeriod,
  DashboardDetailsResponseDTO,
  DashboardOrderItemDTO,
  DashboardFinancialItemDTO,
} from '@ai-db/shared';
import { fetchDashboardDetails } from '../../services/api.js';
import { formatCurrency, formatDate } from '../../utils/formatters.js';
import { useSwipeDownToClose } from '../../utils/useSwipeDownToClose.js';
import { getBranchColor } from '../../utils/branchColors.js';

interface DashboardDetailSheetProps {
  isOpen: boolean;
  onClose: () => void;
  initialType: DashboardDetailType;
  period: DashboardPeriod;
  customStartDate?: string;
  customEndDate?: string;
  periodLabel: string;
  isPrivacyMode: boolean;
  companyId?: string;
  codFilial?: number | null;
  activeBranchLabel?: string | null;
  availableFiliais?: BranchOptionDTO[];
  canViewAllFiliais?: boolean;
  branchColorMap?: Map<number, string>;
}

export const DashboardDetailSheet: React.FC<DashboardDetailSheetProps> = ({
  isOpen,
  onClose,
  initialType,
  period,
  customStartDate,
  customEndDate,
  periodLabel,
  isPrivacyMode,
  companyId = 'empresa-piloto-001',
  codFilial = null,
  activeBranchLabel = null,
  availableFiliais = [],
  canViewAllFiliais = false,
  branchColorMap,
}) => {
  const [activeType, setActiveType] = useState<DashboardDetailType>(initialType);
  const [drawerFilial, setDrawerFilial] = useState<number | null>(codFilial);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [statusFilter, setStatusFilter] = useState<string>('TODOS');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DashboardDetailsResponseDTO | null>(null);

  // Input ref para foco ergonômico
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Disparo de haptic feedback suave
  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(6);
    }
  };

  const { sheetRef, backdropRef, closeWithAnimation, dragHandleProps, sheetStyle } = useSwipeDownToClose({ onClose });

  // Sincroniza tipo inicial e filial ao abrir o sheet
  useEffect(() => {
    if (isOpen) {
      setActiveType(initialType);
      setDrawerFilial(codFilial);
      setSearchTerm('');
      setStatusFilter('TODOS');
      setError(null);
    }
  }, [isOpen, initialType, codFilial]);

  // Carrega os detalhes via API sob demanda
  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setIsLoading(true);
    setError(null);

    const loadDetails = async () => {
      try {
        const res = await fetchDashboardDetails(
          companyId,
          activeType,
          period,
          customStartDate,
          customEndDate,
          undefined,
          activeType === 'orcamentos' ? statusFilter : undefined,
          undefined,
          drawerFilial
        );
        if (isMounted) {
          setData(res);
          setIsLoading(false);
        }
      } catch (err: any) {
        if (isMounted) {
          console.error('Erro ao carregar detalhes do card:', err);
          setError(err.message || 'Falha ao buscar os detalhes.');
          setIsLoading(false);
        }
      }
    };

    loadDetails();

    return () => {
      isMounted = false;
    };
  }, [isOpen, activeType, period, customStartDate, customEndDate, statusFilter, companyId, drawerFilial]);

  // Bloqueio de rolagem do body quando o sheet estiver aberto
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

  // Fecha o sheet com a tecla Escape suavemente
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

  // Itens filtrados pela busca local com useDeferredValue (mantém teclado responsivo)
  const filteredOrders = useMemo(() => {
    if (!data?.orders) return [];
    if (!deferredSearchTerm.trim()) return data.orders;

    const term = deferredSearchTerm.toLowerCase().trim();
    return data.orders.filter((order) => {
      const matchClient = order.nomeCliente.toLowerCase().includes(term);
      const matchNumero = order.numeroMov.toLowerCase().includes(term);
      const matchVendedor = order.vendedor ? order.vendedor.toLowerCase().includes(term) : false;
      return matchClient || matchNumero || matchVendedor;
    });
  }, [data?.orders, deferredSearchTerm]);

  const filteredFinancial = useMemo(() => {
    if (!data?.financial) return [];
    if (!deferredSearchTerm.trim()) return data.financial;

    const term = deferredSearchTerm.toLowerCase().trim();
    return data.financial.filter((item) => {
      const matchClient = item.nomeCfo.toLowerCase().includes(term);
      const matchId = String(item.idLan).includes(term);
      return matchClient || matchId;
    });
  }, [data?.financial, deferredSearchTerm]);

  // Cálculo dinâmico do total dos itens filtrados
  const filteredTotalValue = useMemo(() => {
    if (activeType === 'faturamento' || activeType === 'orcamentos') {
      return filteredOrders.reduce((acc, curr) => acc + curr.valorLiquido, 0);
    }
    return filteredFinancial.reduce((acc, curr) => acc + curr.valorAberto, 0);
  }, [activeType, filteredOrders, filteredFinancial]);

  if (!isOpen) return null;

  // Informações de tema por tipo
  const isFinancial = activeType === 'receber' || activeType === 'pagar';
  const showBranchChips = availableFiliais.length > 1 && canViewAllFiliais;
  const resolvedDrawerBranchLabel =
    drawerFilial !== null
      ? availableFiliais.find((b) => b.codfilial === drawerFilial)?.label ||
        activeBranchLabel ||
        `Filial ${drawerFilial}`
      : showBranchChips || activeBranchLabel
      ? 'Todas as filiais'
      : null;
  const headerSubtitle = resolvedDrawerBranchLabel
    ? `${periodLabel} · ${resolvedDrawerBranchLabel}`
    : periodLabel;
  const showInlineBranchName = Boolean(resolvedDrawerBranchLabel && drawerFilial === null);

  const getHeaderInfo = () => {
    switch (activeType) {
      case 'faturamento':
        return {
          title: 'Pedidos Faturados',
          subtitle: headerSubtitle,
          icon: TrendingUp,
          iconBg: 'bg-emerald-50 border-emerald-600/20 text-emerald-800',
        };
      case 'orcamentos':
        return {
          title: 'Orçamentos & Cotações',
          subtitle: headerSubtitle,
          icon: FileText,
          iconBg: 'bg-amber-50 border-amber-600/20 text-amber-800',
        };
      case 'receber':
        return {
          title: 'Contas a Receber',
          subtitle: headerSubtitle,
          icon: ArrowDownLeft,
          iconBg: 'bg-emerald-50 border-emerald-600/20 text-emerald-800',
        };
      case 'pagar':
      default:
        return {
          title: 'Contas a Pagar',
          subtitle: headerSubtitle,
          icon: ArrowUpRight,
          iconBg: 'bg-amber-50 border-amber-600/20 text-amber-900',
        };
    }
  };

  const headerInfo = getHeaderInfo();
  const HeaderIcon = headerInfo.icon;

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-stone-900/60 backdrop-blur-xs animate-drawer-backdrop"
      onClick={closeWithAnimation}
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-sheet-title"
    >
      <div
        ref={sheetRef}
        style={sheetStyle}
        className="w-full sm:max-w-xl md:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-stone-200/90 shadow-2xl flex flex-col h-[90vh] sm:h-[85vh] animate-drawer-bottom overflow-hidden touch-pan-y pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Drag Indicator (com suporte a arraste) */}
        <div
          {...dragHandleProps}
          className="pt-3 pb-2 min-h-[44px] flex items-center justify-center sm:hidden shrink-0 select-none cursor-grab active:cursor-grabbing touch-none"
          title="Arraste para baixo para fechar"
        >
          <div className="w-12 h-1.5 rounded-full bg-stone-300/90 active:bg-stone-400 transition-colors pointer-events-none" />
        </div>

        {/* 1. Header do Sheet (Frosted Surface com suporte a arraste para fechar) */}
        <div
          {...dragHandleProps}
          className="px-5 pt-1.5 pb-3.5 flex items-center justify-between border-b border-stone-100 shrink-0 bg-white/95 backdrop-blur-md cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <div className="flex items-center gap-2.5 min-w-0 pr-2 pointer-events-none">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border shrink-0 ${headerInfo.iconBg}`}>
              <HeaderIcon className="w-5 h-5 stroke-[2]" />
            </div>
            <div className="min-w-0">
              <h2 id="detail-sheet-title" className="text-[17px] font-bold text-stone-900 leading-tight truncate">
                {headerInfo.title}
              </h2>
              <p className="text-[11px] text-stone-500 font-medium truncate mt-0.5">
                {headerInfo.subtitle}
              </p>
            </div>
          </div>

          {/* Botão Fechar com touch target de 44x44px rigoroso */}
          <button
            type="button"
            onClick={closeWithAnimation}
            className="w-11 h-11 rounded-full flex items-center justify-center text-stone-400 hover:text-stone-700 hover:bg-stone-100 active:scale-95 transition-all cursor-pointer shrink-0 z-10"
            aria-label="Fechar detalhes"
          >
            <X className="w-5 h-5 stroke-[2]" />
          </button>
        </div>

        {/* 2. Barra de Segmentos (Tabs) para Financeiro */}
        {isFinancial && (
          <div className="px-5 pt-3 pb-1 shrink-0 bg-stone-50/50 border-b border-stone-100">
            <div className="flex p-1 bg-stone-200/60 rounded-xl gap-1">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setActiveType('receber');
                }}
                className={`flex-1 min-h-[44px] rounded-lg text-xs font-bold transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 ${
                  activeType === 'receber'
                    ? 'bg-white text-emerald-950 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4 text-emerald-700 stroke-[2.2]" />
                <span className="truncate">A Receber</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setActiveType('pagar');
                }}
                className={`flex-1 min-h-[44px] rounded-lg text-xs font-bold transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 ${
                  activeType === 'pagar'
                    ? 'bg-white text-amber-950 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <ArrowUpRight className="w-4 h-4 text-amber-700 stroke-[2.2]" />
                <span className="truncate">A Pagar</span>
              </button>
            </div>
          </div>
        )}

        {/* 2b. Filtro rápido por filial (até 3 filiais, padrão Apple HIG / M3) */}
        {showBranchChips && (
          <div className="px-5 pt-2.5 pb-1.5 shrink-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-stone-100 bg-white">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setDrawerFilial(null);
              }}
              className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all active:scale-95 cursor-pointer flex items-center justify-center ${
                drawerFilial === null
                  ? 'bg-[#0f3928] text-white font-bold shadow-xs'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200/80'
              }`}
            >
              Todas
            </button>
            {availableFiliais.map((branch) => {
              const isSelected = drawerFilial === branch.codfilial;
              const dotColor = getBranchColor(branch.codfilial, branchColorMap);
              return (
                <button
                  key={branch.codfilial}
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setDrawerFilial(branch.codfilial);
                  }}
                  className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 ${
                    isSelected
                      ? 'bg-[#0f3928] text-white font-bold shadow-xs'
                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200/80'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: isSelected ? '#6ee7b7' : dotColor }}
                  />
                  <span>{branch.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 3. Filtros Rápidos de Status para Orçamentos */}
        {activeType === 'orcamentos' && (
          <div className="px-5 pt-2.5 pb-2 shrink-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-stone-100 bg-stone-50/40">
            {[
              { id: 'TODOS', label: 'Todos' },
              { id: 'ABERTOS', label: 'Em Aberto' },
              { id: 'FATURADOS', label: 'Convertidos' },
              { id: 'PARCIAIS', label: 'Parciais' },
            ].map((f) => {
              const isSelected = statusFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setStatusFilter(f.id);
                  }}
                  className={`min-h-[44px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all active:scale-95 cursor-pointer flex items-center justify-center ${
                    isSelected
                      ? 'bg-[#0f3928] text-white shadow-xs font-bold'
                      : 'bg-white text-stone-600 border border-stone-200/80 hover:bg-stone-50'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        )}

        {/* 4. Barra de Busca Instantânea com padding proporcional anti-colisão (pr-11) */}
        <div className="px-5 py-3 border-b border-stone-100 shrink-0 bg-white">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                isFinancial
                  ? 'Buscar por fornecedor, cliente ou código...'
                  : 'Buscar por cliente, nº do pedido ou vendedor...'
              }
              className="w-full min-h-[44px] pl-10 pr-11 py-2 text-xs sm:text-sm bg-stone-100/80 hover:bg-stone-100 focus:bg-white border border-stone-200/80 focus:border-emerald-700/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700/10 transition-all text-stone-800 placeholder-stone-400"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-1 w-11 h-11 rounded-full flex items-center justify-center text-stone-400 hover:text-stone-700 active:scale-95 transition-all cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="w-4 h-4 stroke-[2]" />
              </button>
            )}
          </div>
        </div>

        {/* 5. Barra Informativa de Totais & Contagem */}
        <div className="px-5 py-2.5 bg-stone-50/70 border-b border-stone-100 flex items-center justify-between text-xs shrink-0 select-none">
          <span className="text-stone-500 font-medium">
            {isLoading ? (
              <span className="inline-block w-24 h-3.5 bg-stone-200 rounded-sm animate-pulse" />
            ) : (
              `${
                activeType === 'faturamento' || activeType === 'orcamentos'
                  ? filteredOrders.length
                  : filteredFinancial.length
              } ${
                activeType === 'faturamento'
                  ? filteredOrders.length === 1 ? 'pedido listado' : 'pedidos listados'
                  : activeType === 'orcamentos'
                  ? filteredOrders.length === 1 ? 'cotação listada' : 'cotações listadas'
                  : filteredFinancial.length === 1 ? 'título listado' : 'títulos listados'
              }`
            )}
          </span>

          <div className="flex items-center gap-1.5 font-medium">
            <span className="text-stone-400">Total:</span>
            {isLoading ? (
              <span className="inline-block w-20 h-4 bg-stone-200 rounded-sm animate-pulse" />
            ) : (
              <strong className="font-bold text-stone-900 font-mono text-[13px]">
                {formatCurrency(filteredTotalValue, isPrivacyMode)}
              </strong>
            )}
          </div>
        </div>

        {/* 6. Conteúdo com Rolagem Fluida & Skeletons */}
        <div className="flex-1 overflow-y-auto px-5 py-3 divide-y divide-stone-100 no-scrollbar">
          {isLoading ? (
            /* Skeleton Refinado Pulsante (Apple HIG & M3) */
            <div className="space-y-4 py-2">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="flex items-center justify-between py-2.5 animate-pulse">
                  <div className="space-y-2 flex-1 pr-4">
                    <div className="flex items-center gap-2">
                      <div className="w-16 h-3 bg-stone-200 rounded-md" />
                      <div className="w-20 h-3 bg-stone-100 rounded-md" />
                    </div>
                    <div className="w-48 h-4 bg-stone-200/80 rounded-md" />
                    <div className="w-32 h-3 bg-stone-100 rounded-md" />
                  </div>
                  <div className="space-y-1.5 text-right shrink-0">
                    <div className="w-24 h-5 bg-stone-200 rounded-md ml-auto" />
                    <div className="w-16 h-3 bg-stone-100 rounded-md ml-auto" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            /* Estado de Erro */
            <div className="py-12 px-4 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
                <AlertCircle className="w-6 h-6 stroke-[2]" />
              </div>
              <h3 className="text-sm font-bold text-stone-900 mb-1">
                Não foi possível carregar os detalhes
              </h3>
              <p className="text-xs text-stone-500 max-w-xs leading-relaxed mb-4">
                {error}
              </p>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setIsLoading(true);
                  setError(null);
                  fetchDashboardDetails(
                    companyId,
                    activeType,
                    period,
                    customStartDate,
                    customEndDate,
                    undefined,
                    activeType === 'orcamentos' ? statusFilter : undefined,
                    undefined,
                    drawerFilial
                  )
                    .then((res) => {
                      setData(res);
                      setIsLoading(false);
                    })
                    .catch((err) => {
                      setError(err.message || 'Falha ao buscar os detalhes.');
                      setIsLoading(false);
                    });
                }}
                className="min-h-[44px] px-5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold active:scale-95 transition-all cursor-pointer flex items-center justify-center"
              >
                Tentar novamente
              </button>
            </div>
          ) : (activeType === 'faturamento' || activeType === 'orcamentos') ? (
            /* Lista de Pedidos / Orçamentos */
            filteredOrders.length > 0 ? (
              filteredOrders.map((order) => {
                const isConverted = order.statusPedido === 'A';
                const isPartial = order.statusPedido === 'P';

                return (
                  <div key={order.idMov} className="list-item-virtual py-3.5 space-y-1">
                    {/* Linha 1: Número, status, data (esquerda) e Valor (direita) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="text-[12px] font-mono font-bold text-stone-700 bg-stone-100 px-2 py-0.5 rounded-md whitespace-nowrap">
                          #{order.numeroMov || order.idMov}
                        </span>

                        {activeType === 'orcamentos' && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${
                              isConverted
                                ? 'bg-emerald-50 text-emerald-800'
                                : isPartial
                                ? 'bg-sky-50 text-sky-800'
                                : 'bg-amber-50 text-amber-900'
                            }`}
                          >
                            {order.descricaoStatusPedido || (isConverted ? 'Convertido' : 'Em Aberto')}
                          </span>
                        )}

                        {order.dataEmissao && (
                          <span className="text-[11px] text-stone-400 font-medium whitespace-nowrap">
                            {formatDate(order.dataEmissao)}
                          </span>
                        )}
                      </div>

                      <span className="text-[14px] sm:text-[15px] font-bold font-mono text-[#09291b] leading-tight shrink-0 tabular-nums">
                        {formatCurrency(order.valorLiquido, isPrivacyMode)}
                      </span>
                    </div>

                    {/* Linha 2: Nome do Cliente ocupando 100% da largura */}
                    <h4 className="text-[13px] sm:text-[14px] font-bold text-[#102419] leading-snug truncate">
                      {order.nomeCliente}
                    </h4>

                    {/* Linha 3: Metadados em 100% da largura, sem ponto órfão */}
                    {(order.nomeFilial && showInlineBranchName) || order.vendedor || order.tipoMovimento ? (
                      <div className="flex items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500 flex-wrap">
                        {showInlineBranchName && order.nomeFilial && (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-stone-700 whitespace-nowrap">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: getBranchColor(order.codFilial, branchColorMap) }}
                            />
                            {order.nomeFilial}
                          </span>
                        )}
                        {order.vendedor && (
                          <span className="whitespace-nowrap">
                            {showInlineBranchName && order.nomeFilial ? '· ' : ''}Vend. {order.vendedor}
                          </span>
                        )}
                        {order.tipoMovimento && (
                          <span className="whitespace-nowrap">
                            {(showInlineBranchName && order.nomeFilial) || order.vendedor ? '· ' : ''}
                            {order.tipoMovimento}
                          </span>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <div className="py-12 px-4 flex flex-col items-center justify-center text-center">
                <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mb-3">
                  <Search className="w-6 h-6 stroke-[1.8]" />
                </div>
                <h3 className="text-sm font-semibold text-stone-800 mb-1">
                  Nenhum registro encontrado
                </h3>
                <p className="text-xs text-stone-500 max-w-xs leading-relaxed">
                  {searchTerm
                    ? `Nenhum pedido corresponde à busca "${searchTerm}".`
                    : `Não há movimentações para o período de ${periodLabel.toLowerCase()}.`}
                </p>
              </div>
            )
          ) : (
            /* Lista do Ciclo Financeiro (A Receber / A Pagar) */
            filteredFinancial.length > 0 ? (
              filteredFinancial.map((item) => {
                const isReceivable = item.tipo === 'R';

                return (
                  <div key={item.idLan} className="list-item-virtual py-3.5 space-y-1">
                    {/* Linha 1: Tag e #ID (esquerda) e Valor aberto (direita) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${
                            isReceivable
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-900'
                          }`}
                        >
                          {isReceivable ? 'A Receber' : 'A Pagar'}
                        </span>

                        <span className="text-[11px] font-mono text-stone-400 whitespace-nowrap">
                          #{item.idLan}
                        </span>
                      </div>

                      <span
                        className={`text-[14px] sm:text-[15px] font-bold font-mono leading-tight shrink-0 tabular-nums ${
                          isReceivable ? 'text-emerald-950' : 'text-amber-950'
                        }`}
                      >
                        {formatCurrency(item.valorAberto, isPrivacyMode)}
                      </span>
                    </div>

                    {/* Linha 2: Nome do Fornecedor / Cliente em 100% da largura */}
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-[13px] sm:text-[14px] font-bold text-[#12261b] leading-snug truncate">
                        {item.nomeCfo}
                      </h4>
                      {item.valorOriginal !== item.valorAberto && (
                        <span className="text-[10px] text-stone-400 font-mono shrink-0 whitespace-nowrap">
                          Orig: {formatCurrency(item.valorOriginal, isPrivacyMode)}
                        </span>
                      )}
                    </div>

                    {/* Linha 3: Filial (consolidado) + Vencimento sem ponto órfão */}
                    <div className="flex items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500 flex-wrap">
                      {showInlineBranchName && item.nomeFilial && (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-stone-700 whitespace-nowrap">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: getBranchColor(item.codFilial, branchColorMap) }}
                          />
                          {item.nomeFilial}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap">
                        {showInlineBranchName && item.nomeFilial ? '· ' : ''}
                        <Clock className="w-3 h-3 text-stone-400 shrink-0" />
                        <span>Vence em {formatDate(item.dataVencimento)}</span>
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="py-12 px-4 flex flex-col items-center justify-center text-center">
                <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mb-3">
                  <Search className="w-6 h-6 stroke-[1.8]" />
                </div>
                <h3 className="text-sm font-semibold text-stone-800 mb-1">
                  Nenhum título encontrado
                </h3>
                <p className="text-xs text-stone-500 max-w-xs leading-relaxed">
                  {searchTerm
                    ? `Nenhum título corresponde à busca "${searchTerm}".`
                    : `Não constam títulos pendentes para o período de ${periodLabel.toLowerCase()}.`}
                </p>
              </div>
            )
          )}
        </div>

        {/* 7. Footer com Botão de Fechar Contextual */}
        <div className="px-5 py-3 border-t border-stone-100 bg-stone-50/70 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              closeWithAnimation();
            }}
            className="w-full min-h-[48px] rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold shadow-xs active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center"
          >
            Fechar Detalhes
          </button>
        </div>
      </div>
    </div>
  );
};
