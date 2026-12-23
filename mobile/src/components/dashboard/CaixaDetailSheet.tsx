import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import {
  X,
  Search,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRightLeft,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import {
  BranchOptionDTO,
  DashboardPeriod,
  DashboardDetailsResponseDTO,
} from '@ai-db/shared';
import { fetchDashboardDetails } from '../../services/api.js';
import { formatCurrency, formatDate } from '../../utils/formatters.js';
import { useSwipeDownToClose } from '../../utils/useSwipeDownToClose.js';
import { getBranchColor } from '../../utils/branchColors.js';

type CaixaFlowFilter = 'TODOS' | 'ENTRADAS' | 'SAIDAS';

interface CaixaDetailSheetProps {
  isOpen: boolean;
  onClose: () => void;
  initialCodForma?: string;
  codCaixa?: string;
  nomeCaixa?: string;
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

const extractTime = (dateTimeStr?: string): string | undefined => {
  if (!dateTimeStr) return undefined;
  if (dateTimeStr.includes('T')) return dateTimeStr.split('T')[1]?.slice(0, 5);
  if (dateTimeStr.includes(' ')) return dateTimeStr.split(' ')[1]?.slice(0, 5);
  return undefined;
};

export const CaixaDetailSheet: React.FC<CaixaDetailSheetProps> = ({
  isOpen,
  onClose,
  initialCodForma,
  codCaixa: propCodCaixa,
  nomeCaixa: propNomeCaixa,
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
  const [flowFilter, setFlowFilter] = useState<CaixaFlowFilter>('TODOS');
  const [selectedCodForma, setSelectedCodForma] = useState<string>(initialCodForma || 'TODAS');
  const [drawerFilial, setDrawerFilial] = useState<number | null>(codFilial);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DashboardDetailsResponseDTO | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(6);
    }
  };

  const { sheetRef, backdropRef, closeWithAnimation, dragHandleProps, sheetStyle } = useSwipeDownToClose({ onClose });

  useEffect(() => {
    if (isOpen) {
      setFlowFilter('TODOS');
      setSelectedCodForma(initialCodForma || 'TODAS');
      setDrawerFilial(codFilial);
      setSearchTerm('');
      setError(null);
    }
  }, [isOpen, initialCodForma, codFilial]);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setIsLoading(true);
    setError(null);

    const loadDetails = async () => {
      try {
        const res = await fetchDashboardDetails(
          companyId,
          'recebimentos_formas',
          period,
          customStartDate,
          customEndDate,
          undefined,
          undefined,
          undefined,
          drawerFilial
        );
        if (isMounted) {
          setData(res);
          setIsLoading(false);
        }
      } catch (err: any) {
        if (isMounted) {
          console.error('Erro ao carregar movimentações do caixa:', err);
          setError(err.message || 'Falha ao buscar movimentações do caixa.');
          setIsLoading(false);
        }
      }
    };

    loadDetails();

    return () => {
      isMounted = false;
    };
  }, [isOpen, period, customStartDate, customEndDate, companyId, drawerFilial]);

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

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        closeWithAnimation();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeWithAnimation]);

  const allMovements = data?.settled || [];

  // Formas de pagamento disponíveis nas movimentações carregadas
  const availableFormas = useMemo(() => {
    const map = new Map<string, { cod: string; nome: string; count: number }>();
    for (const item of allMovements) {
      const cod = item.codForma || 'OUTRAS';
      const nome = item.nomeForma || 'Sem Forma';
      const existing = map.get(cod) || { cod, nome, count: 0 };
      existing.count++;
      map.set(cod, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [allMovements]);

  // Filtro base por forma de pagamento e busca textual (usado para contagens e KPIs)
  const baseFiltered = useMemo(() => {
    let list = allMovements;

    if (selectedCodForma && selectedCodForma !== 'TODAS') {
      list = list.filter((item) => (item.codForma || 'OUTRAS') === selectedCodForma);
    }

    if (deferredSearchTerm.trim()) {
      const q = deferredSearchTerm.toLowerCase().trim();
      list = list.filter((item) => {
        const mDesc = item.nomeCliente.toLowerCase().includes(q);
        const mForma = item.nomeForma ? item.nomeForma.toLowerCase().includes(q) : false;
        const mId = String(item.idLan).includes(q);
        return mDesc || mForma || mId;
      });
    }

    return list;
  }, [allMovements, selectedCodForma, deferredSearchTerm]);

  // Contagens e totais do extrato filtrado
  const summary = useMemo(() => {
    let entradas = 0;
    let qtdEntradas = 0;
    let saidas = 0;
    let qtdSaidas = 0;

    for (const item of baseFiltered) {
      const isEntrada = item.statusLan === 'D' && item.valorBaixado >= 0;
      if (isEntrada) {
        entradas += item.valorBaixado;
        qtdEntradas++;
      } else {
        saidas += Math.abs(item.valorBaixado);
        qtdSaidas++;
      }
    }

    return {
      entradas,
      qtdEntradas,
      saidas,
      qtdSaidas,
      saldo: entradas - saidas,
      totalCount: baseFiltered.length,
    };
  }, [baseFiltered]);

  // Lista final aplicada ao filtro de fluxo (Todos / Entradas / Saídas)
  const visibleItems = useMemo(() => {
    if (flowFilter === 'ENTRADAS') {
      return baseFiltered.filter((item) => item.statusLan === 'D' && item.valorBaixado >= 0);
    }
    if (flowFilter === 'SAIDAS') {
      return baseFiltered.filter((item) => item.statusLan !== 'D' || item.valorBaixado < 0);
    }
    return baseFiltered;
  }, [baseFiltered, flowFilter]);

  if (!isOpen) return null;

  const displayCodCaixa = data?.codCaixa || propCodCaixa;
  const displayNomeCaixa = data?.nomeCaixa || propNomeCaixa;
  const showBranchChips = availableFiliais.length > 1 && canViewAllFiliais;
  const resolvedDrawerBranchLabel =
    drawerFilial !== null
      ? availableFiliais.find((b) => b.codfilial === drawerFilial)?.label ||
        activeBranchLabel ||
        `Filial ${drawerFilial}`
      : showBranchChips || activeBranchLabel
      ? 'Todas as filiais'
      : null;
  const showInlineBranchName = Boolean(resolvedDrawerBranchLabel && drawerFilial === null);

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-stone-900/60 backdrop-blur-xs animate-drawer-backdrop"
      onClick={closeWithAnimation}
      role="dialog"
      aria-modal="true"
      aria-labelledby="caixa-sheet-title"
    >
      <div
        ref={sheetRef}
        style={sheetStyle}
        className="w-full sm:max-w-xl md:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-stone-200/90 shadow-2xl flex flex-col max-h-[90vh] sm:max-h-[85vh] min-h-[55vh] animate-drawer-bottom overflow-hidden touch-pan-y pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Drag Indicator */}
        <div
          {...dragHandleProps}
          className="pt-3 pb-2 min-h-[44px] flex items-center justify-center sm:hidden shrink-0 select-none cursor-grab active:cursor-grabbing touch-none"
          title="Arraste para baixo para fechar"
        >
          <div className="w-12 h-1.5 rounded-full bg-stone-300/90 active:bg-stone-400 transition-colors pointer-events-none" />
        </div>

        {/* 1. Header do Drawer de Caixa (Frosted Glass) */}
        <div
          {...dragHandleProps}
          className="px-5 pt-1.5 pb-3.5 flex items-center justify-between border-b border-stone-100 shrink-0 bg-white/95 backdrop-blur-md cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <div className="flex items-center gap-2.5 min-w-0 pr-2 pointer-events-none">
            <div className="w-10 h-10 rounded-2xl flex items-center justify-center border shrink-0 bg-emerald-50 border-emerald-600/20 text-emerald-800">
              <Wallet className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div className="min-w-0">
              <h2 id="caixa-sheet-title" className="text-[16px] sm:text-[17px] font-bold text-[#09291b] leading-tight">
                Conferência de Caixa
              </h2>
              <p className="text-[12px] text-stone-500 font-medium leading-tight mt-0.5 flex items-center gap-1.5 flex-wrap">
                {displayCodCaixa ? (
                  <>
                    <span className="font-semibold text-emerald-900 tabular-nums">Caixa {displayCodCaixa}</span>
                    {displayNomeCaixa && <span>· {displayNomeCaixa}</span>}
                  </>
                ) : (
                  <span>Todos os Caixas</span>
                )}
                <span className="text-stone-300">·</span>
                <span>{periodLabel}</span>
                {resolvedDrawerBranchLabel && (
                  <>
                    <span className="text-stone-300">·</span>
                    <span className="font-semibold text-emerald-800">{resolvedDrawerBranchLabel}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic();
              closeWithAnimation();
            }}
            className="w-11 h-11 rounded-full bg-stone-100/90 hover:bg-stone-200/80 text-stone-600 flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0 pointer-events-auto"
            aria-label="Fechar conferência de caixa"
          >
            <X className="w-5 h-5 stroke-[2.2]" />
          </button>
        </div>

        {/* 2. Segmented Control no Topo: Tudo / Entradas / Saídas */}
        <div className="px-5 pt-3 pb-2.5 bg-white shrink-0 border-b border-stone-100">
          <div className="grid grid-cols-3 p-1 rounded-2xl bg-stone-100/90 border border-stone-200/60">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setFlowFilter('TODOS');
              }}
              className={`min-h-[44px] rounded-xl text-xs font-bold transition-all active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1.5 ${
                flowFilter === 'TODOS'
                  ? 'bg-white text-[#09291b] shadow-xs'
                  : 'text-stone-500 hover:text-stone-700'
              }`}
            >
              <span>Tudo</span>
              <span className="text-[11px] font-medium tabular-nums opacity-65">{summary.totalCount}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setFlowFilter('ENTRADAS');
              }}
              className={`min-h-[44px] rounded-xl text-xs font-bold transition-all active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1.5 ${
                flowFilter === 'ENTRADAS'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-stone-500 hover:text-stone-700'
              }`}
            >
              <span>Entradas</span>
              <span className="text-[11px] font-medium tabular-nums opacity-65">{summary.qtdEntradas}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setFlowFilter('SAIDAS');
              }}
              className={`min-h-[44px] rounded-xl text-xs font-bold transition-all active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1.5 ${
                flowFilter === 'SAIDAS'
                  ? 'bg-white text-rose-700 shadow-xs'
                  : 'text-stone-500 hover:text-stone-700'
              }`}
            >
              <span>Saídas</span>
              <span className="text-[11px] font-medium tabular-nums opacity-65">{summary.qtdSaidas}</span>
            </button>
          </div>
        </div>

        {/* 2b. Filtro rápido por filial (até 3 filiais) */}
        {showBranchChips && (
          <div className="px-5 pt-2.5 pb-1.5 bg-white shrink-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-stone-100">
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

        {/* 3. Faixa de Resumo Financeiro do Caixa (Entradas / Saídas / Saldo) */}
        <div className="px-5 py-3.5 bg-stone-50/75 border-b border-stone-100 shrink-0 grid grid-cols-3 gap-2">
          <div>
            <span className="text-[11px] font-medium text-stone-500 block">
              Entradas
            </span>
            <span className="text-[15px] font-bold tracking-tight tabular-nums text-emerald-800 leading-tight block mt-0.5">
              {formatCurrency(summary.entradas, isPrivacyMode)}
            </span>
          </div>

          <div>
            <span className="text-[11px] font-medium text-stone-500 block">
              Saídas
            </span>
            <span className="text-[15px] font-bold tracking-tight tabular-nums text-rose-700 leading-tight block mt-0.5">
              {summary.saidas > 0 ? `-${formatCurrency(summary.saidas, isPrivacyMode)}` : formatCurrency(0, isPrivacyMode)}
            </span>
          </div>

          <div className="text-right">
            <span className="text-[11px] font-medium text-stone-500 block">
              Saldo do período
            </span>
            <span
              className={`text-[15px] font-bold tracking-tight tabular-nums leading-tight block mt-0.5 ${
                summary.saldo < 0 ? 'text-rose-700' : 'text-[#09291b]'
              }`}
            >
              {summary.saldo < 0
                ? `-${formatCurrency(Math.abs(summary.saldo), isPrivacyMode)}`
                : formatCurrency(summary.saldo, isPrivacyMode)}
            </span>
          </div>
        </div>

        {/* 4. Filtro Rápido por Forma de Pagamento (Alvos >= 44px Apple HIG) */}
        {availableFormas.length > 1 && (
          <div className="px-5 pt-2.5 pb-1 bg-white shrink-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setSelectedCodForma('TODAS');
              }}
              className={`shrink-0 px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 ${
                selectedCodForma === 'TODAS'
                  ? 'bg-emerald-800 text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200/80'
              }`}
            >
              <span>Todas as formas</span>
            </button>

            {availableFormas.map((f) => {
              const active = selectedCodForma === f.cod;
              return (
                <button
                  key={f.cod}
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setSelectedCodForma(f.cod);
                  }}
                  className={`shrink-0 px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'bg-emerald-800 text-white'
                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200/80'
                  }`}
                >
                  <span>{f.nome}</span>
                  <span className={`text-[11px] tabular-nums ${active ? 'text-emerald-200' : 'text-stone-400'}`}>
                    {f.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* 5. Campo de Busca Instantânea (padding direito >= 44px para o botão limpar) */}
        <div className="px-5 py-2.5 bg-white border-b border-stone-100 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por histórico, forma ou #ID..."
              className="w-full min-h-[44px] pl-10 pr-11 py-2 text-xs font-medium text-stone-800 bg-stone-100/80 border border-stone-200/70 rounded-xl focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none transition-all placeholder:text-stone-400"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setSearchTerm('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-stone-400 hover:text-stone-700 transition-colors cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* 6. Lista de Movimentações da FEXTRATO */}
        <div className="flex-1 overflow-y-auto px-5 divide-y divide-stone-100 bg-white">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center text-stone-400 gap-2.5">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-700" />
              <span className="text-xs font-medium">Consultando extrato do caixa no ERP...</span>
            </div>
          ) : error ? (
            <div className="py-12 px-4 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
                <AlertCircle className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-semibold text-stone-800 mb-1">
                Não foi possível carregar o extrato
              </h3>
              <p className="text-xs text-stone-500 max-w-xs leading-relaxed">{error}</p>
            </div>
          ) : visibleItems.length > 0 ? (
            visibleItems.map((item) => {
              const isEntrada = item.statusLan === 'D' && item.valorBaixado >= 0;
              const isTransferencia = item.statusLan === 'T';
              const horaLabel = extractTime(item.dataDigitacao);

              return (
                <div key={item.idLan} className="list-item-virtual py-3.5 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    {/* Ícone direcional tonal */}
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        isEntrada
                          ? 'bg-emerald-50 text-emerald-700'
                          : isTransferencia
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {isEntrada ? (
                        <ArrowDownLeft className="w-4 h-4 stroke-[2.2]" />
                      ) : isTransferencia ? (
                        <ArrowRightLeft className="w-3.5 h-3.5 stroke-[2.2]" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4 stroke-[2.2]" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      {/* Histórico / Descrição principal */}
                      <h4 className="text-[13px] sm:text-[14px] font-semibold text-[#12261b] leading-snug line-clamp-2">
                        {item.nomeCliente}
                      </h4>

                      {/* Metadados limpos por hierarquia tipográfica */}
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[11px] text-stone-500">
                        <span className="font-semibold text-stone-700">
                          {item.nomeForma || 'Sem Forma'}
                        </span>
                        <span className="text-stone-300">·</span>
                        <span className="tabular-nums">
                          {formatDate(item.dataBaixa)}
                          {horaLabel ? ` às ${horaLabel}` : ''}
                        </span>
                        <span className="text-stone-300">·</span>
                        <span className="tabular-nums text-stone-400 whitespace-nowrap">#{item.idLan}</span>
                        {showInlineBranchName && item.nomeFilial && (
                          <span className="inline-flex items-center gap-1 font-semibold text-stone-700 whitespace-nowrap">
                            ·
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: getBranchColor(item.codFilial, branchColorMap) }}
                            />
                            {item.nomeFilial}
                          </span>
                        )}

                        {isTransferencia && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800">
                            Transferência
                          </span>
                        )}
                        {item.compensado === false && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-stone-100 text-stone-600">
                            Não compensado
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Valor com sinal claro */}
                  <div className="text-right shrink-0 pt-0.5">
                    <span
                      className={`text-[15px] font-bold tracking-tight tabular-nums leading-tight block ${
                        isEntrada ? 'text-emerald-800' : 'text-rose-700'
                      }`}
                    >
                      {isEntrada ? '+' : '-'}{formatCurrency(Math.abs(item.valorBaixado), isPrivacyMode)}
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
                Nenhuma movimentação encontrada
              </h3>
              <p className="text-xs text-stone-500 max-w-xs leading-relaxed">
                {searchTerm
                  ? `Nenhum lançamento corresponde à busca "${searchTerm}".`
                  : flowFilter === 'ENTRADAS'
                    ? `Não há entradas registradas neste caixa para ${periodLabel.toLowerCase()}.`
                    : flowFilter === 'SAIDAS'
                      ? `Não há saídas registradas neste caixa para ${periodLabel.toLowerCase()}.`
                      : `Não há lançamentos registrados neste caixa para ${periodLabel.toLowerCase()}.`}
              </p>
            </div>
          )}
        </div>

        {/* 7. Footer Tonal Harmonizado */}
        <div className="px-5 py-3 border-t border-stone-100 bg-white shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              closeWithAnimation();
            }}
            className="w-full min-h-[48px] rounded-xl bg-stone-100 hover:bg-stone-200/80 text-stone-800 text-xs font-semibold active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center"
          >
            Fechar conferência
          </button>
        </div>
      </div>
    </div>
  );
};
