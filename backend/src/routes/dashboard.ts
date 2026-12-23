import { Router, Request, Response } from 'express';
import { AgentManager } from '../gateway/agentManager.js';
import { CompanyService } from '../services/companyService.js';
import { resolveUserBranchScope } from '../services/branchService.js';
import { authenticateToken, requireCompanyAccess } from '../middleware/authMiddleware.js';
import {
  DashboardOverviewDTO,
  DashboardTopProduct,
  DashboardBranchBreakdownItemDTO,
  DashboardQuotesBranchItemDTO,
  DashboardFinanceBranchItemDTO,
  DEFAULT_DASHBOARD_CARDS,
  DashboardDetailType,
  DashboardDetailsResponseDTO,
  DashboardOrderItemDTO,
  DashboardFinancialItemDTO,
  DashboardPaymentBreakdownDTO,
  DashboardPaymentMethodItemDTO,
  DashboardSettledItemDTO,
} from '@ai-db/shared';

export const dashboardRouter = Router();
const companyService = CompanyService.getInstance();

// Proteção Obrigatória: Exige autenticação e isolamento por empresa
dashboardRouter.use(authenticateToken);
dashboardRouter.use(requireCompanyAccess);


export function getPreviousPeriodDates(
  period: string,
  dataInicio?: string,
  dataFim?: string
): { prevDataInicio: string; prevDataFim: string } | null {
  const pad = (n: number) => String(n).padStart(2, '0');
  const toISODate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  // Se período customizado via datas explícitas
  if (dataInicio && dataFim) {
    const [y1, m1, d1] = dataInicio.split('-').map(Number);
    const [y2, m2, d2] = dataFim.split('-').map(Number);
    const start = new Date(y1, m1 - 1, d1);
    const end = new Date(y2, m2 - 1, d2);

    const diffDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1);

    const prevEnd = new Date(start);
    prevEnd.setDate(prevEnd.getDate() - 1);

    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevStart.getDate() - (diffDays - 1));

    return {
      prevDataInicio: toISODate(prevStart),
      prevDataFim: toISODate(prevEnd),
    };
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (period === 'dia' || !period || period === 'hoje' || period === 'today') {
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const yStr = toISODate(yesterday);
    return { prevDataInicio: yStr, prevDataFim: yStr };
  }

  if (period === 'ontem' || period === 'yesterday') {
    const dayBeforeYesterday = new Date(today);
    dayBeforeYesterday.setDate(dayBeforeYesterday.getDate() - 2);
    const anteontemStr = toISODate(dayBeforeYesterday);
    return { prevDataInicio: anteontemStr, prevDataFim: anteontemStr };
  }

  if (period === 'semana' || period === '7d' || period === 'ultimos_7_dias') {
    const prevEnd = new Date(today);
    prevEnd.setDate(prevEnd.getDate() - 8);
    const prevStart = new Date(today);
    prevStart.setDate(prevStart.getDate() - 15);
    return {
      prevDataInicio: toISODate(prevStart),
      prevDataFim: toISODate(prevEnd),
    };
  }

  if (period === 'semana_passada' || period === 'semana_anterior') {
    const weekday = today.getDay() === 0 ? 6 : today.getDay() - 1;
    const startOfThisWeek = new Date(today);
    startOfThisWeek.setDate(startOfThisWeek.getDate() - weekday);
    const endOfLastWeek = new Date(startOfThisWeek);
    endOfLastWeek.setDate(endOfLastWeek.getDate() - 1);
    const startOfLastWeek = new Date(endOfLastWeek);
    startOfLastWeek.setDate(startOfLastWeek.getDate() - 6);

    const prevEnd = new Date(startOfLastWeek);
    prevEnd.setDate(prevEnd.getDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevStart.getDate() - 6);
    return {
      prevDataInicio: toISODate(prevStart),
      prevDataFim: toISODate(prevEnd),
    };
  }

  if (period === 'mes' || period === 'este_mes' || period === 'mtd') {
    const prevMonthEnd = new Date(today.getFullYear(), today.getMonth() - 1, today.getDate());
    const prevMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    return {
      prevDataInicio: toISODate(prevMonthStart),
      prevDataFim: toISODate(prevMonthEnd),
    };
  }

  if (period === 'mes_anterior' || period === 'last_month') {
    const prevMonthEnd = new Date(today.getFullYear(), today.getMonth() - 1, 0);
    const prevMonthStart = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    return {
      prevDataInicio: toISODate(prevMonthStart),
      prevDataFim: toISODate(prevMonthEnd),
    };
  }

  if (period === '30d' || period === 'ultimos_30') {
    const prevEnd = new Date(today);
    prevEnd.setDate(prevEnd.getDate() - 31);
    const prevStart = new Date(today);
    prevStart.setDate(prevStart.getDate() - 61);
    return {
      prevDataInicio: toISODate(prevStart),
      prevDataFim: toISODate(prevEnd),
    };
  }

  if (period === 'ano' || period === 'este_ano' || period === 'ytd') {
    const prevYearStart = new Date(today.getFullYear() - 1, 0, 1);
    const prevYearEnd = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
    return {
      prevDataInicio: toISODate(prevYearStart),
      prevDataFim: toISODate(prevYearEnd),
    };
  }

  // Para 'total' / consolidado geral, não há comparativo anterior aplicável
  return null;
}

dashboardRouter.get('/branches', async (req: Request, res: Response) => {
  const companyId = (req.query.companyId as string) || process.env.DEFAULT_COMPANY_ID || 'empresa-piloto-001';
  try {
    const company = await companyService.getCompanyBySlug(companyId);
    const scope = await resolveUserBranchScope(req.user, company, undefined);
    return res.json({
      branches: scope.availableFiliais,
      canViewAll: scope.canViewAllFiliais,
      defaultFilial: scope.canViewAllFiliais ? null : (scope.permittedBranches[0]?.codfilial ?? null),
      multiBranchEnabled: scope.multiBranchEnabled,
    });
  } catch (err: any) {
    console.error('[Dashboard] Erro ao listar filiais:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

dashboardRouter.get('/overview', async (req: Request, res: Response) => {
  const companyId = (req.query.companyId as string) || process.env.DEFAULT_COMPANY_ID || 'empresa-piloto-001';
  const manager = AgentManager.getInstance();
  const company = await companyService.getCompanyBySlug(companyId);
  const statusCheck = companyService.isCompanySuspended(company);
  if (statusCheck.suspended) {
    return res.status(403).json({
      error: 'COMPANY_SUSPENDED',
      message: statusCheck.reason,
      company: {
        id: company.id,
        slug: company.slug,
        name: company.name,
        isActive: company.isActive,
        activeUntil: company.activeUntil,
        blockedReason: company.blockedReason,
      },
    });
  }

  const branchScope = await resolveUserBranchScope(req.user, company, req.query.codFilial);
  if (branchScope.forbidden) {
    return res.status(403).json({
      error: 'FORBIDDEN_BRANCH_ACCESS',
      message: branchScope.errorMessage || 'Acesso negado a esta filial.',
    });
  }

  const cardsConfig = company.businessRules?.visao_geral?.cards || DEFAULT_DASHBOARD_CARDS;
  const isOnline = manager.isAgentOnline(companyId);

  const metaConfig = company.businessRules?.notificacoes?.metas;
  // Evita exibir meta consolidada do grupo quando filtrado em uma única filial de empresa multi-filial
  const dailyGoalEnabled =
    metaConfig?.habilitado !== false &&
    !(branchScope.multiBranchEnabled && branchScope.activeFilial !== null);
  const dailyGoal = Number(metaConfig?.valorMetaDiaria) || 0;

  if (!isOnline) {
    return res.json({
      companyName: company.name,
      isOnline: false,
      revenueToday: 0,
      revenueYesterday: 0,
      growthVsYesterdayPercent: 0,
      salesCountToday: 0,
      averageTicketToday: 0,
      receivablesToday: 0,
      payablesToday: 0,
      topProducts: [],
      cardsConfig,
      dailyGoal,
      dailyGoalEnabled,
      activeFilial: branchScope.activeFilial,
      availableFiliais: branchScope.availableFiliais,
      canViewAllFiliais: branchScope.canViewAllFiliais,
      updatedAt: new Date().toISOString(),
    } as DashboardOverviewDTO);
  }

  try {
    const period = (req.query.period as string) || 'dia';
    const dataInicio = req.query.dataInicio as string | undefined;
    const dataFim = req.query.dataFim as string | undefined;
    const vendedorId = req.query.vendedorId as string | undefined;

    const codigosVenda = company.businessRules?.movimentos?.venda || ['2.2.03'];
    const codigosOrcamento = company.businessRules?.movimentos?.orcamento || ['2.2.01'];
    const tiposDocumento = company.businessRules?.financeiro?.tiposDocumento || ['DP', 'BO'];
    const excluirPrevisao = company.businessRules?.financeiro?.ignorarPrevisoes ?? true;
    const moduloFinanceiro = company.businessRules?.financeiro?.moduloAtivo || 'AMBOS';
    const exibirRecebimentos = company.businessRules?.financeiro?.exibirRecebimentos !== false;
    const codCaixaConfig = company.businessRules?.financeiro?.codCaixa?.trim() || undefined;
    const nomeCaixaConfig = company.businessRules?.financeiro?.nomeCaixa?.trim() || undefined;

    // Permissão por cargo para visualizar movimentação do caixa (admin sempre autorizado)
    const userRole = req.user?.role;
    const podeVerCaixa =
      !userRole || userRole === 'admin'
        ? true
        : userRole === 'diretor'
          ? (company.businessRules?.roles_permissions?.diretor?.ver_caixa ?? true)
          : userRole === 'gerente'
            ? (company.businessRules?.roles_permissions?.gerente?.ver_caixa ?? true)
            : (company.businessRules?.roles_permissions?.vendedor?.ver_caixa ?? false);

    // Checagem de quais cards estão habilitados para a empresa
    const isCardAtivo = (id: string) => {
      const c = cardsConfig.find((item) => item.id === id);
      return c ? c.ativo : true;
    };

    const faturamentoAtivo = isCardAtivo('faturamento');
    const orcamentosAtivo = isCardAtivo('orcamentos');
    const produtosAtivo = isCardAtivo('produtos');
    const financeiroAtivo = isCardAtivo('financeiro');

    // Período comparativo anterior real
    const prevPeriod = getPreviousPeriodDates(period, dataInicio, dataFim);

    // Consultas paralelas através do túnel reverso apenas para os módulos ativos (economia de chamadas ao Firebird)
    const queryFiliais = branchScope.queryFiliais;
    const shouldGroupByFilial =
      branchScope.multiBranchEnabled &&
      branchScope.activeFilial === null &&
      branchScope.permittedBranches.length > 1;
    const shouldFetchBranchBreakdown = faturamentoAtivo && shouldGroupByFilial;

    const [
      salesSummary,
      prevSalesSummary,
      quotesSummary,
      topProductsData,
      financeData,
      paymentMethodsData,
      branchBreakdownData,
    ] = await Promise.all([
      faturamentoAtivo
        ? manager.sendQuery(companyId, 'consultar_resumo_vendas', {
            period,
            dataInicio,
            dataFim,
            tipoOperacao: 'venda',
            codigosVenda,
            vendedorId,
            codFiliais: queryFiliais,
          }).catch(() => [{ TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 }])
        : Promise.resolve([{ TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 }]),

      faturamentoAtivo && prevPeriod
        ? manager.sendQuery(companyId, 'consultar_resumo_vendas', {
            dataInicio: prevPeriod.prevDataInicio,
            dataFim: prevPeriod.prevDataFim,
            tipoOperacao: 'venda',
            codigosVenda,
            vendedorId,
            codFiliais: queryFiliais,
          }).catch(() => [{ TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 }])
        : Promise.resolve([{ TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 }]),

      orcamentosAtivo
        ? manager.sendQuery(companyId, 'consultar_resumo_vendas', {
            period,
            dataInicio,
            dataFim,
            tipoOperacao: 'orcamento',
            codigosOrcamento,
            vendedorId,
            codFiliais: queryFiliais,
            agruparPorFilial: shouldGroupByFilial,
          }).catch(() => [{ TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 }])
        : Promise.resolve([{ TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 }]),

      produtosAtivo
        ? manager.sendQuery(companyId, 'consultar_ranking_produtos', {
            period,
            dataInicio,
            dataFim,
            limite: 3,
            codigosVenda,
            vendedorId,
            codFiliais: queryFiliais,
          }).catch(() => [])
        : Promise.resolve([]),

      financeiroAtivo
        ? manager.sendQuery(companyId, 'consultar_fluxo_financeiro', {
            period,
            dataInicio,
            dataFim,
            consolidado: true,
            apenasPendentes: true,
            excluirPrevisao,
            tiposDocumento,
            tipo: moduloFinanceiro,
            codFiliais: queryFiliais,
            agruparPorFilial: shouldGroupByFilial,
          }).catch(() => [])
        : Promise.resolve([]),

      financeiroAtivo && exibirRecebimentos && podeVerCaixa
        ? manager.sendQuery(companyId, 'consultar_extratos_formas_pagamento', {
            period,
            dataInicio,
            dataFim,
            consolidado: true,
            codCaixa: codCaixaConfig,
            codFiliais: queryFiliais,
            agruparPorFilial: shouldGroupByFilial,
          }).catch(() => [])
        : Promise.resolve(null),

      shouldFetchBranchBreakdown
        ? manager.sendQuery(companyId, 'consultar_resumo_vendas', {
            period,
            dataInicio,
            dataFim,
            tipoOperacao: 'venda',
            codigosVenda,
            vendedorId,
            codFiliais: queryFiliais,
            agruparPorFilial: true,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const salesItem = salesSummary?.[0] || { TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 };
    const revenue = Number(salesItem.FATURAMENTO_TOTAL || 0);
    const salesCount = Number(salesItem.TOTAL_VENDAS || 0);
    const averageTicket = Number(salesItem.TICKET_MEDIO || 0);

    const prevSalesItem = prevSalesSummary?.[0] || { TOTAL_VENDAS: 0, FATURAMENTO_TOTAL: 0, TICKET_MEDIO: 0 };
    const prevRevenue = Number(prevSalesItem.FATURAMENTO_TOTAL || 0);

    // Cálculo real do crescimento percentual vs período anterior
    let growthVsYesterdayPercent = 0;
    if (prevRevenue > 0) {
      growthVsYesterdayPercent = Number((((revenue - prevRevenue) / prevRevenue) * 100).toFixed(1));
    } else if (revenue > 0) {
      growthVsYesterdayPercent = 100;
    } else {
      growthVsYesterdayPercent = 0;
    }

    const quotesRows = Array.isArray(quotesSummary) ? quotesSummary : [];
    let quotesTotal = 0;
    let quotesCount = 0;
    let quotesConvertedCount = 0;
    let quotesConvertedTotal = 0;
    let quotesPartialCount = 0;
    let quotesTotalIssued = 0;
    const quotesByBranchMap = new Map<
      number,
      { quotesTotal: number; quotesCount: number; quotesConvertedCount: number; quotesConvertedTotal: number }
    >();
    const hasQuotesBranchRows =
      shouldGroupByFilial &&
      quotesRows.some((r: any) => r?.CODFILIAL !== undefined && r?.CODFILIAL !== null);

    for (const qRow of quotesRows) {
      const qTotal = Number(qRow?.FATURAMENTO_TOTAL || 0);
      const qCount = Number(qRow?.TOTAL_VENDAS || 0);
      const qConvCount = Number(qRow?.TOTAL_FATURADOS || 0);
      const qConvTotal = Number(qRow?.VALOR_FATURADOS || 0);
      const qPartCount = Number(qRow?.TOTAL_PARCIAIS || 0);
      const qIssued = Number(qRow?.VALOR_EMITIDO || 0);

      quotesTotal += qTotal;
      quotesCount += qCount;
      quotesConvertedCount += qConvCount;
      quotesConvertedTotal += qConvTotal;
      quotesPartialCount += qPartCount;
      quotesTotalIssued += qIssued;

      if (hasQuotesBranchRows) {
        const cod = Number(qRow?.CODFILIAL);
        if (Number.isInteger(cod) && cod > 0) {
          const prev = quotesByBranchMap.get(cod) || {
            quotesTotal: 0,
            quotesCount: 0,
            quotesConvertedCount: 0,
            quotesConvertedTotal: 0,
          };
          prev.quotesTotal += qTotal;
          prev.quotesCount += qCount;
          prev.quotesConvertedCount += qConvCount;
          prev.quotesConvertedTotal += qConvTotal;
          quotesByBranchMap.set(cod, prev);
        }
      }
    }

    let quotesBranchBreakdown: DashboardQuotesBranchItemDTO[] | undefined = undefined;
    if (hasQuotesBranchRows) {
      const items: DashboardQuotesBranchItemDTO[] = branchScope.permittedBranches.map((b) => {
        const st = quotesByBranchMap.get(b.codfilial) || {
          quotesTotal: 0,
          quotesCount: 0,
          quotesConvertedCount: 0,
          quotesConvertedTotal: 0,
        };
        return {
          codfilial: b.codfilial,
          nomeFilial: b.label,
          quotesTotal: st.quotesTotal,
          quotesCount: st.quotesCount,
          quotesConvertedCount: st.quotesConvertedCount,
          quotesConvertedTotal: st.quotesConvertedTotal,
          percent: quotesTotal > 0 ? Math.round((st.quotesTotal / quotesTotal) * 100) : 0,
        };
      });
      for (const [cod, st] of quotesByBranchMap.entries()) {
        if (!items.some((it) => it.codfilial === cod)) {
          items.push({
            codfilial: cod,
            nomeFilial: branchScope.branchNameMap.get(cod) || `Filial ${cod}`,
            quotesTotal: st.quotesTotal,
            quotesCount: st.quotesCount,
            quotesConvertedCount: st.quotesConvertedCount,
            quotesConvertedTotal: st.quotesConvertedTotal,
            percent: quotesTotal > 0 ? Math.round((st.quotesTotal / quotesTotal) * 100) : 0,
          });
        }
      }
      items.sort((a, b) => b.quotesTotal - a.quotesTotal || a.codfilial - b.codfilial);
      quotesBranchBreakdown = items;
    }

    // Processamento do financeiro dinâmico (tabela FLAN com STATUSLAN='A', TIPODOC/CODTDO<>'PRE', DATAVENCIMENTO)
    let totalReceivables = 0;
    let totalPayables = 0;
    const finByBranchMap = new Map<
      number,
      { receivables: number; payables: number; caixaEntradas: number; caixaSaidas: number }
    >();
    const hasFinanceBranchRows =
      shouldGroupByFilial &&
      Array.isArray(financeData) &&
      financeData.some((r: any) => r?.CODFILIAL !== undefined && r?.CODFILIAL !== null);
    const hasCaixaBranchRows =
      shouldGroupByFilial &&
      Array.isArray(paymentMethodsData) &&
      paymentMethodsData.some((r: any) => r?.CODFILIAL !== undefined && r?.CODFILIAL !== null);

    if (Array.isArray(financeData)) {
      for (const item of financeData) {
        const tipo = String(item.TIPO || item.PAGREC || '').toUpperCase();
        const valor = Number(
          item.VALORABERTO ??
          item.VALOR_ABERTO ??
          item.TOTAL_ABERTO ??
          item.VALORORIGINAL ??
          item.TOTAL_ORIGINAL ??
          0
        );
        if (tipo === 'R') {
          totalReceivables += valor;
        } else if (tipo === 'P') {
          totalPayables += valor;
        }

        if (hasFinanceBranchRows) {
          const cod = Number(item.CODFILIAL);
          if (Number.isInteger(cod) && cod > 0) {
            const st = finByBranchMap.get(cod) || {
              receivables: 0,
              payables: 0,
              caixaEntradas: 0,
              caixaSaidas: 0,
            };
            if (tipo === 'R') st.receivables += valor;
            else if (tipo === 'P') st.payables += valor;
            finByBranchMap.set(cod, st);
          }
        }
      }
    }

    // Processamento do Breakdown de Formas de Pagamento (Movimentação do Caixa - FEXTRATO)
    let paymentBreakdown: DashboardPaymentBreakdownDTO | undefined = undefined;
    if (financeiroAtivo && exibirRecebimentos && podeVerCaixa && Array.isArray(paymentMethodsData)) {
      const formasSelecionadas = company.businessRules?.financeiro?.formasPagamentoSelecionadas;
      const agruparOutras = company.businessRules?.financeiro?.agruparOutrasFormas !== false;

      let totalGeralRecebido = 0;
      let totalGeralTitulos = 0;
      let totalGeralSaidas = 0;
      let totalQtdSaidas = 0;
      const itemsMap = new Map<
        string,
        {
          codforma: string;
          nomeForma: string;
          totalEntradas: number;
          totalSaidas: number;
          qtdEntradas: number;
          qtdSaidas: number;
        }
      >();
      let outrasEntradas = 0;
      let outrasSaidas = 0;
      let outrasQtdEntradas = 0;
      let outrasQtdSaidas = 0;

      for (const row of paymentMethodsData) {
        const tipoRow = String(row.TIPO || 'D').trim().toUpperCase();
        const cod = String(row.CODFORMA || '').trim();
        const nome = String(row.NOME_FORMA || 'Outras Formas').trim();
        const valorRaw = Number(row.TOTAL_RECEBIDO || 0);
        const qtd = Number(row.QTD_RECEBIMENTOS || 0);
        const isSaida = tipoRow !== 'D' || valorRaw < 0;
        const absValor = Math.abs(valorRaw);

        if (isSaida) {
          totalGeralSaidas += absValor;
          totalQtdSaidas += qtd;
        } else {
          totalGeralRecebido += absValor;
          totalGeralTitulos += qtd;
        }

        if (hasCaixaBranchRows) {
          const codFilialRow = Number(row.CODFILIAL);
          if (Number.isInteger(codFilialRow) && codFilialRow > 0) {
            const st = finByBranchMap.get(codFilialRow) || {
              receivables: 0,
              payables: 0,
              caixaEntradas: 0,
              caixaSaidas: 0,
            };
            if (isSaida) st.caixaSaidas += absValor;
            else st.caixaEntradas += absValor;
            finByBranchMap.set(codFilialRow, st);
          }
        }

        const isSelected = !formasSelecionadas || formasSelecionadas.length === 0 || formasSelecionadas.includes(cod);

        if (isSelected) {
          const key = cod || 'SEM_FORMA';
          const existing = itemsMap.get(key) || {
            codforma: cod,
            nomeForma: nome,
            totalEntradas: 0,
            totalSaidas: 0,
            qtdEntradas: 0,
            qtdSaidas: 0,
          };
          if (isSaida) {
            existing.totalSaidas += absValor;
            existing.qtdSaidas += qtd;
          } else {
            existing.totalEntradas += absValor;
            existing.qtdEntradas += qtd;
          }
          itemsMap.set(key, existing);
        } else {
          if (isSaida) {
            outrasSaidas += absValor;
            outrasQtdSaidas += qtd;
          } else {
            outrasEntradas += absValor;
            outrasQtdEntradas += qtd;
          }
        }
      }

      const rawItems = Array.from(itemsMap.values()).map((it) => ({
        codforma: it.codforma,
        nomeForma: it.nomeForma,
        totalRecebido: it.totalEntradas,
        totalSaidas: it.totalSaidas,
        saldoLiquido: it.totalEntradas - it.totalSaidas,
        quantidade: it.qtdEntradas + it.qtdSaidas,
        qtdEntradas: it.qtdEntradas,
        qtdSaidas: it.qtdSaidas,
      }));

      if (agruparOutras && (outrasEntradas > 0 || outrasSaidas > 0)) {
        rawItems.push({
          codforma: 'OUTRAS',
          nomeForma: 'Outras Formas',
          totalRecebido: outrasEntradas,
          totalSaidas: outrasSaidas,
          saldoLiquido: outrasEntradas - outrasSaidas,
          quantidade: outrasQtdEntradas + outrasQtdSaidas,
          qtdEntradas: outrasQtdEntradas,
          qtdSaidas: outrasQtdSaidas,
        });
      }

      // Base de percentual: soma dos saldos positivos por forma (ou entradas caso saldo líquido seja <= 0)
      const totalPositiveSaldo = rawItems.reduce((acc, it) => acc + Math.max(0, it.saldoLiquido), 0);

      const breakdownItems: DashboardPaymentMethodItemDTO[] = rawItems.map((it) => ({
        ...it,
        percentual:
          totalPositiveSaldo > 0 && it.saldoLiquido > 0
            ? Number(((it.saldoLiquido / totalPositiveSaldo) * 100).toFixed(1))
            : 0,
      }));

      // Ordenar por maior saldo líquido (mantendo Outras Formas por último)
      breakdownItems.sort((a, b) => {
        if (a.codforma === 'OUTRAS') return 1;
        if (b.codforma === 'OUTRAS') return -1;
        return (b.saldoLiquido ?? b.totalRecebido) - (a.saldoLiquido ?? a.totalRecebido);
      });

      // Resolve código e nome do caixa exibido
      const distinctCaixas = Array.from(
        new Set(
          paymentMethodsData
            .map((r: any) => String(r.CODCAIXA || '').trim())
            .filter((c: string) => Boolean(c))
        )
      );
      const resolvedCodCaixa = codCaixaConfig || (distinctCaixas.length === 1 ? distinctCaixas[0] : undefined);
      const matchedCaixaRow = resolvedCodCaixa
        ? paymentMethodsData.find((r: any) => String(r.CODCAIXA || '').trim() === resolvedCodCaixa)
        : undefined;
      const resolvedNomeCaixa =
        nomeCaixaConfig || (matchedCaixaRow?.NOME_CAIXA ? String(matchedCaixaRow.NOME_CAIXA).trim() : undefined);

      paymentBreakdown = {
        codCaixa: resolvedCodCaixa,
        nomeCaixa: resolvedNomeCaixa,
        totalRecebido: totalGeralRecebido,
        totalTitulos: totalGeralTitulos,
        totalSaidas: totalGeralSaidas,
        qtdSaidas: totalQtdSaidas,
        saldoLiquido: totalGeralRecebido - totalGeralSaidas,
        items: breakdownItems,
      };
    }

    // Mapeamento dinâmico dos produtos da tabela TMOVITENS vinculada com TMOV via IDMOV
    const topProducts: DashboardTopProduct[] = (topProductsData || []).map((p: any) => {
      const itemTotal = Number(p.VALOR_TOTAL || 0);
      const percent = revenue > 0 ? Math.round((itemTotal / revenue) * 100) : 0;
      return {
        code: p.CODPRD,
        name: p.DESCRICAO,
        quantity: Number(p.QTD_TOTAL || 0),
        total: itemTotal,
        unit: p.UNIDADE || 'UN',
        percent: percent > 0 ? percent : undefined,
      };
    });

    // Breakdown de faturamento por filial (apenas no consolidado multi-filial, compatível com agentes antigos)
    let branchBreakdown: DashboardBranchBreakdownItemDTO[] | undefined = undefined;
    if (
      shouldFetchBranchBreakdown &&
      Array.isArray(branchBreakdownData) &&
      branchBreakdownData.some((r: any) => r?.CODFILIAL !== undefined && r?.CODFILIAL !== null)
    ) {
      const statsMap = new Map<number, { revenue: number; salesCount: number }>();
      for (const row of branchBreakdownData) {
        const cod = Number(row?.CODFILIAL);
        if (!Number.isInteger(cod) || cod <= 0) continue;
        statsMap.set(cod, {
          revenue: Number(row?.FATURAMENTO_TOTAL || 0),
          salesCount: Number(row?.TOTAL_VENDAS || 0),
        });
      }

      const items: DashboardBranchBreakdownItemDTO[] = branchScope.permittedBranches.map((b) => {
        const st = statsMap.get(b.codfilial) || { revenue: 0, salesCount: 0 };
        return {
          codfilial: b.codfilial,
          nomeFilial: b.label,
          revenue: st.revenue,
          salesCount: st.salesCount,
          percent: revenue > 0 ? Math.round((st.revenue / revenue) * 100) : 0,
        };
      });

      // Garante que filiais presentes no resultado mas fora do cache também apareçam (respeitando permissão)
      for (const [cod, st] of statsMap.entries()) {
        if (!items.some((it) => it.codfilial === cod)) {
          items.push({
            codfilial: cod,
            nomeFilial: branchScope.branchNameMap.get(cod) || `Filial ${cod}`,
            revenue: st.revenue,
            salesCount: st.salesCount,
            percent: revenue > 0 ? Math.round((st.revenue / revenue) * 100) : 0,
          });
        }
      }

      items.sort((a, b) => b.revenue - a.revenue || a.codfilial - b.codfilial);
      branchBreakdown = items;
    }

    // Breakdown do ciclo financeiro + caixa por filial (sob demanda no CardFinanceiro)
    let financeBranchBreakdown: DashboardFinanceBranchItemDTO[] | undefined = undefined;
    const includeCaixaInBranch = Boolean(financeiroAtivo && exibirRecebimentos && podeVerCaixa);
    if (shouldGroupByFilial && (hasFinanceBranchRows || hasCaixaBranchRows)) {
      const items: DashboardFinanceBranchItemDTO[] = branchScope.permittedBranches.map((b) => {
        const st = finByBranchMap.get(b.codfilial) || {
          receivables: 0,
          payables: 0,
          caixaEntradas: 0,
          caixaSaidas: 0,
        };
        return {
          codfilial: b.codfilial,
          nomeFilial: b.label,
          receivables: st.receivables,
          payables: st.payables,
          ...(includeCaixaInBranch
            ? {
                caixaEntradas: st.caixaEntradas,
                caixaSaidas: st.caixaSaidas,
                caixaSaldo: st.caixaEntradas - st.caixaSaidas,
              }
            : {}),
        };
      });
      for (const [cod, st] of finByBranchMap.entries()) {
        if (!items.some((it) => it.codfilial === cod)) {
          items.push({
            codfilial: cod,
            nomeFilial: branchScope.branchNameMap.get(cod) || `Filial ${cod}`,
            receivables: st.receivables,
            payables: st.payables,
            ...(includeCaixaInBranch
              ? {
                  caixaEntradas: st.caixaEntradas,
                  caixaSaidas: st.caixaSaidas,
                  caixaSaldo: st.caixaEntradas - st.caixaSaidas,
                }
              : {}),
          });
        }
      }
      items.sort((a, b) => {
        const scoreA = a.receivables + a.payables + Math.abs(a.caixaSaldo || 0);
        const scoreB = b.receivables + b.payables + Math.abs(b.caixaSaldo || 0);
        return scoreB - scoreA || a.codfilial - b.codfilial;
      });
      financeBranchBreakdown = items;
    }

    const response: DashboardOverviewDTO = {
      companyName: company.name,
      isOnline: true,
      revenueToday: revenue,
      revenueYesterday: prevRevenue,
      growthVsYesterdayPercent,
      salesCountToday: salesCount,
      averageTicketToday: averageTicket,
      quotesTotalToday: quotesTotal,
      quotesCountToday: quotesCount,
      quotesConvertedCountToday: quotesConvertedCount,
      quotesConvertedTotalToday: quotesConvertedTotal,
      quotesPartialCountToday: quotesPartialCount,
      quotesTotalIssuedToday: quotesTotalIssued,
      receivablesToday: totalReceivables,
      payablesToday: totalPayables,
      topProducts,
      cardsConfig,
      paymentBreakdown,
      activeFilial: branchScope.activeFilial,
      availableFiliais: branchScope.availableFiliais,
      canViewAllFiliais: branchScope.canViewAllFiliais,
      branchBreakdown,
      quotesBranchBreakdown,
      financeBranchBreakdown,
      dailyGoal,
      dailyGoalEnabled,
      updatedAt: new Date().toISOString(),
    };

    return res.json(response);
  } catch (err: any) {
    console.error('[Dashboard] Erro ao compilar dados do Dashboard:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// Endpoint de Detalhamento dos Cards da Visão Geral (Drill-Down)
dashboardRouter.get('/details', async (req: Request, res: Response) => {
  const companyId = (req.query.companyId as string) || process.env.DEFAULT_COMPANY_ID || 'empresa-piloto-001';
  const tipo = (req.query.tipo as DashboardDetailType) || 'faturamento';
  const period = (req.query.period as any) || 'dia';
  const dataInicio = req.query.dataInicio as string | undefined;
  const dataFim = req.query.dataFim as string | undefined;
  const busca = (req.query.busca as string | undefined)?.trim();
  const statusPedido = (req.query.statusPedido as string | undefined)?.trim();
  const vendedorId = req.query.vendedorId as string | undefined;

  const manager = AgentManager.getInstance();
  const company = await companyService.getCompanyBySlug(companyId);
  const statusCheck = companyService.isCompanySuspended(company);
  if (statusCheck.suspended) {
    return res.status(403).json({
      error: 'COMPANY_SUSPENDED',
      message: statusCheck.reason,
    });
  }

  const branchScope = await resolveUserBranchScope(req.user, company, req.query.codFilial);
  if (branchScope.forbidden) {
    return res.status(403).json({
      error: 'FORBIDDEN_BRANCH_ACCESS',
      message: branchScope.errorMessage || 'Acesso negado a esta filial.',
    });
  }

  const isOnline = manager.isAgentOnline(companyId);
  if (!isOnline) {
    return res.status(503).json({
      error: 'SERVER_OFFLINE',
      message: 'O servidor local da loja está desconectado.',
    });
  }

  try {
    const codigosVenda = company.businessRules?.movimentos?.venda || ['2.2.03'];
    const codigosOrcamento = company.businessRules?.movimentos?.orcamento || ['2.2.01'];
    const tiposDocumento = company.businessRules?.financeiro?.tiposDocumento || ['DP', 'BO'];
    const excluirPrevisao = company.businessRules?.financeiro?.ignorarPrevisoes ?? true;
    const queryFiliais = branchScope.queryFiliais;
    const resolveBranchName = (rawCod: any) => {
      const cod = Number(rawCod);
      if (!Number.isInteger(cod) || cod <= 0) return { codFilial: undefined, nomeFilial: undefined };
      return {
        codFilial: cod,
        nomeFilial: branchScope.branchNameMap.get(cod) || `Filial ${cod}`,
      };
    };

    if (tipo === 'faturamento') {
      const rows = await manager.sendQuery(companyId, 'consultar_pedidos_orcamentos', {
        period,
        dataInicio,
        dataFim,
        tipoOperacao: 'venda',
        codigosVenda,
        vendedorId,
        busca,
        codFiliais: queryFiliais,
        limite: 2000,
      });

      const orders: DashboardOrderItemDTO[] = (rows || []).map((r: any) => ({
        idMov: Number(r.IDMOV),
        numeroMov: String(r.NUMEROMOV || '').trim(),
        codTmv: String(r.CODTMV || '').trim(),
        tipoMovimento: r.TIPO_MOVIMENTO ? String(r.TIPO_MOVIMENTO).trim() : undefined,
        dataEmissao: r.DATAEMISSAO ? String(r.DATAEMISSAO).split('T')[0] : '',
        valorLiquido: Number(r.VALORLIQUIDO || 0),
        statusPedido: r.STATUSPEDIDO ? String(r.STATUSPEDIDO).trim() : undefined,
        descricaoStatusPedido: r.DESCRICAO_STATUS_PEDIDO ? String(r.DESCRICAO_STATUS_PEDIDO).trim() : 'Faturado',
        nomeCliente: String(r.NOME_CLIENTE || 'Cliente Não Identificado').trim(),
        codCfo: r.CODCFO ? String(r.CODCFO).trim() : undefined,
        vendedor: r.VENDEDOR ? String(r.VENDEDOR).trim() : undefined,
        ...resolveBranchName(r.CODFILIAL),
      }));

      const totalValor = orders.reduce((acc, curr) => acc + curr.valorLiquido, 0);

      const response: DashboardDetailsResponseDTO = {
        tipo: 'faturamento',
        period,
        count: orders.length,
        totalValor,
        orders,
      };
      return res.json(response);
    }

    if (tipo === 'orcamentos') {
      const rows = await manager.sendQuery(companyId, 'consultar_pedidos_orcamentos', {
        period,
        dataInicio,
        dataFim,
        tipoOperacao: 'orcamento',
        codigosOrcamento,
        vendedorId,
        statusPedido: statusPedido || 'TODOS',
        busca,
        codFiliais: queryFiliais,
        limite: 2000,
      });

      const orders: DashboardOrderItemDTO[] = (rows || []).map((r: any) => ({
        idMov: Number(r.IDMOV),
        numeroMov: String(r.NUMEROMOV || '').trim(),
        codTmv: String(r.CODTMV || '').trim(),
        tipoMovimento: r.TIPO_MOVIMENTO ? String(r.TIPO_MOVIMENTO).trim() : undefined,
        dataEmissao: r.DATAEMISSAO ? String(r.DATAEMISSAO).split('T')[0] : '',
        valorLiquido: Number(r.VALORLIQUIDO || 0),
        statusPedido: r.STATUSPEDIDO ? String(r.STATUSPEDIDO).trim() : undefined,
        descricaoStatusPedido: r.DESCRICAO_STATUS_PEDIDO ? String(r.DESCRICAO_STATUS_PEDIDO).trim() : 'Em Aberto',
        nomeCliente: String(r.NOME_CLIENTE || 'Cliente Não Identificado').trim(),
        codCfo: r.CODCFO ? String(r.CODCFO).trim() : undefined,
        vendedor: r.VENDEDOR ? String(r.VENDEDOR).trim() : undefined,
        ...resolveBranchName(r.CODFILIAL),
      }));

      const totalValor = orders.reduce((acc, curr) => acc + curr.valorLiquido, 0);

      const response: DashboardDetailsResponseDTO = {
        tipo: 'orcamentos',
        period,
        count: orders.length,
        totalValor,
        orders,
      };
      return res.json(response);
    }

    if (tipo === 'receber' || tipo === 'pagar') {
      const tipoFin = tipo === 'receber' ? 'R' : 'P';
      const rows = await manager.sendQuery(companyId, 'consultar_fluxo_financeiro', {
        period,
        dataInicio,
        dataFim,
        consolidado: false,
        apenasPendentes: true,
        excluirPrevisao,
        tiposDocumento,
        tipo: tipoFin,
        codFiliais: queryFiliais,
        limite: 2000,
      });

      let financial: DashboardFinancialItemDTO[] = (rows || []).map((r: any) => ({
        idLan: Number(r.IDLAN),
        tipo: tipoFin,
        nomeCfo: String(r.NOMECFO || 'Sem Identificação').trim(),
        dataVencimento: r.DATAVENCIMENTO ? String(r.DATAVENCIMENTO).split('T')[0] : '',
        valorOriginal: Number(r.VALORORIGINAL || 0),
        valorAberto: Number(r.VALORABERTO ?? r.TOTAL_ABERTO ?? r.VALORORIGINAL ?? 0),
        statusLan: String(r.STATUSLAN || 'A').trim(),
        ...resolveBranchName(r.CODFILIAL),
      }));

      // Filtro local por busca textual se houver
      if (busca) {
        const query = busca.toLowerCase();
        financial = financial.filter((item) =>
          item.nomeCfo.toLowerCase().includes(query) || String(item.idLan).includes(query)
        );
      }

      const totalValor = financial.reduce((acc, curr) => acc + curr.valorAberto, 0);

      const response: DashboardDetailsResponseDTO = {
        tipo,
        period,
        count: financial.length,
        totalValor,
        financial,
      };
      return res.json(response);
    }

    if (tipo === 'recebimentos_formas') {
      const exibirRecebimentos = company.businessRules?.financeiro?.exibirRecebimentos !== false;
      if (!exibirRecebimentos) {
        return res.status(403).json({
          error: 'FEATURE_DISABLED',
          message: 'A visualização de recebimentos por formas de pagamento está desabilitada para esta empresa.',
        });
      }

      const userRole = req.user?.role;
      const podeVerCaixa =
        !userRole || userRole === 'admin'
          ? true
          : userRole === 'diretor'
            ? (company.businessRules?.roles_permissions?.diretor?.ver_caixa ?? true)
            : userRole === 'gerente'
              ? (company.businessRules?.roles_permissions?.gerente?.ver_caixa ?? true)
              : (company.businessRules?.roles_permissions?.vendedor?.ver_caixa ?? false);

      if (!podeVerCaixa) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Seu perfil não possui permissão para visualizar a conferência de caixa.',
        });
      }

      const codForma = (req.query.codForma as string | undefined)?.trim();
      const formasSelecionadas = company.businessRules?.financeiro?.formasPagamentoSelecionadas;
      const codCaixaConfig = company.businessRules?.financeiro?.codCaixa?.trim() || undefined;
      const nomeCaixaConfig = company.businessRules?.financeiro?.nomeCaixa?.trim() || undefined;

      const rows = await manager.sendQuery(companyId, 'consultar_extratos_formas_pagamento', {
        period,
        dataInicio,
        dataFim,
        consolidado: false,
        codCaixa: codCaixaConfig,
        codForma: codForma || undefined,
        formasMarcadas: formasSelecionadas,
        codFiliais: queryFiliais,
        limite: 1000,
      });

      let settled: DashboardSettledItemDTO[] = (rows || []).map((r: any) => {
        const historicoRaw = r.HISTORICO ? String(r.HISTORICO).trim() : 'Lançamento em Caixa';
        return {
          idLan: Number(r.IDEXTRATO ?? r.IDLAN ?? 0),
          codCaixa: r.CODCAIXA ? String(r.CODCAIXA).trim() : codCaixaConfig,
          nomeCaixa: r.NOME_CAIXA ? String(r.NOME_CAIXA).trim() : nomeCaixaConfig,
          codForma: r.CODFORMA ? String(r.CODFORMA).trim() : undefined,
          nomeForma: String(r.NOME_FORMA || 'Não Identificado').trim(),
          nomeCliente: historicoRaw,
          historico: undefined,
          dataBaixa: r.DATA ? String(r.DATA).split('T')[0] : '',
          dataDigitacao: r.DATADIGITACAO ? String(r.DATADIGITACAO) : undefined,
          compensado: r.COMPENSADO === 'T' || r.COMPENSADO === true,
          valorOriginal: Number(r.VALOR ?? r.VALORORIGINAL ?? 0),
          valorBaixado: Number(r.VALOR ?? r.VALORBAIXADO ?? 0),
          statusLan: String(r.TIPO || 'D').trim(),
          ...resolveBranchName(r.CODFILIAL),
        };
      });

      // Filtro local por busca textual se houver
      if (busca) {
        const query = busca.toLowerCase();
        settled = settled.filter(
          (item) =>
            item.nomeCliente.toLowerCase().includes(query) ||
            (item.nomeForma && item.nomeForma.toLowerCase().includes(query)) ||
            String(item.idLan).includes(query)
        );
      }

      const totalEntradas = settled
        .filter((item) => item.statusLan === 'D' && item.valorBaixado >= 0)
        .reduce((acc, curr) => acc + curr.valorBaixado, 0);
      const totalSaidas = settled
        .filter((item) => item.statusLan !== 'D' || item.valorBaixado < 0)
        .reduce((acc, curr) => acc + Math.abs(curr.valorBaixado), 0);
      const saldoLiquido = totalEntradas - totalSaidas;
      const resolvedNomeCaixa =
        nomeCaixaConfig || (codCaixaConfig ? settled.find((s) => s.codCaixa === codCaixaConfig)?.nomeCaixa : undefined);

      const response: DashboardDetailsResponseDTO = {
        tipo,
        period,
        codCaixa: codCaixaConfig,
        nomeCaixa: resolvedNomeCaixa,
        totalEntradas,
        totalSaidas,
        saldoLiquido,
        count: settled.length,
        totalValor: saldoLiquido,
        settled,
      };
      return res.json(response);
    }

    return res.status(400).json({ error: 'Tipo de detalhamento inválido.' });
  } catch (err: any) {
    console.error('[Dashboard] Erro ao consultar detalhes do dashboard:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

