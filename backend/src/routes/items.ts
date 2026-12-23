import { Router, Request, Response } from 'express';
import { AgentManager } from '../gateway/agentManager.js';
import { CompanyService } from '../services/companyService.js';
import { resolveUserBranchScope } from '../services/branchService.js';
import { ItemBranchStockDTO, ItemProdutoDTO, ItensConfig } from '@ai-db/shared';
import { authenticateToken, requireCompanyAccess } from '../middleware/authMiddleware.js';

export const itemsRouter = Router();

// Proteção Obrigatória: Autenticação e isolamento por empresa
itemsRouter.use(authenticateToken);
itemsRouter.use(requireCompanyAccess);


itemsRouter.get('/', async (req: Request, res: Response) => {
  const companyId = (req.query.companyId as string) || 'empresa-piloto-001';
  const busca = (req.query.busca as string) || '';
  const filtroEstoque = (req.query.filtroEstoque as string) || 'todos';
  const limite = Math.min(Math.max(Number(req.query.limite) || 40, 1), 100);

  // Busca configurações da empresa para saber qual tabela de preço e saldos utilizar
  const companyService = CompanyService.getInstance();
  const company = await companyService.getCompanyBySlug(companyId);
  const statusCheck = companyService.isCompanySuspended(company);
  if (statusCheck.suspended) {
    return res.status(403).json({
      success: false,
      error: 'COMPANY_SUSPENDED',
      message: statusCheck.reason,
      items: [],
    });
  }

  const itensConfig: ItensConfig = company?.businessRules?.itens || {
    tabelaPreco: 'PRECO1',
    exibirSaldoFisico: true,
    exibirSaldoFiscal: false,
  };

  const branchScope = await resolveUserBranchScope(req.user, company, req.query.codFilial);
  if (branchScope.forbidden) {
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN_BRANCH_ACCESS',
      message: branchScope.errorMessage || 'Acesso negado a esta filial.',
      items: [],
      config: itensConfig,
    });
  }

  // Proteção de sobrecarga do servidor: se o usuário não digitou nada, retorna lista vazia imediatamente
  if (!busca || !busca.trim()) {
    return res.json({
      success: true,
      count: 0,
      items: [],
      config: itensConfig,
    });
  }

  const manager = AgentManager.getInstance();

  if (!manager.isAgentOnline(companyId)) {
    return res.status(503).json({
      success: false,
      error: 'O agente local da empresa está desconectado. Verifique se o computador principal e o serviço estão em execução.',
      items: [],
      config: itensConfig,
    });
  }

  try {
    const includeBranchBreakdown =
      branchScope.multiBranchEnabled &&
      branchScope.activeFilial === null &&
      branchScope.permittedBranches.length > 1;

    const rawData = await manager.sendQuery(
      companyId,
      'consultar_itens',
      {
        busca: busca.trim(),
        filtroEstoque,
        tabelaSaldo: itensConfig.exibirSaldoFisico ? 'saldo1' : 'saldo2',
        codFiliais: branchScope.queryFiliais,
        incluirSaldosFiliais: includeBranchBreakdown,
        limite,
      },
      6000
    );

    const permittedSet = new Set(branchScope.permittedBranches.map((b) => b.codfilial));

    const items: ItemProdutoDTO[] = (rawData || []).map((row: any) => {
      const preco1 = typeof row.PRECO1 === 'number' ? row.PRECO1 : parseFloat(row.PRECO1 || 0);
      const preco2 = typeof row.PRECO2 === 'number' ? row.PRECO2 : parseFloat(row.PRECO2 || 0);
      const saldoFisico = typeof row.SALDO_FISICO === 'number' ? row.SALDO_FISICO : parseFloat(row.SALDO_FISICO || 0);
      const saldoFiscal = typeof row.SALDO_FISCAL === 'number' ? row.SALDO_FISCAL : parseFloat(row.SALDO_FISCAL || 0);

      // Aplica a regra de negócio da empresa para preço ativo e saldo principal
      const preco = itensConfig.tabelaPreco === 'PRECO2' ? preco2 : preco1;
      const saldo = itensConfig.exibirSaldoFisico ? saldoFisico : saldoFiscal;

      let saldosPorFilial: ItemBranchStockDTO[] | undefined = undefined;
      if (includeBranchBreakdown && Array.isArray(row.SALDOS_FILIAIS)) {
        const mappedMap = new Map<number, { saldoFisico: number; saldoFiscal: number }>();
        for (const sr of row.SALDOS_FILIAIS) {
          const cod = Number(sr?.CODFILIAL);
          if (!Number.isInteger(cod) || cod <= 0) continue;
          if (permittedSet.size > 0 && !permittedSet.has(cod)) continue;
          mappedMap.set(cod, {
            saldoFisico: Number(sr?.SALDO_FISICO || 0),
            saldoFiscal: Number(sr?.SALDO_FISCAL || 0),
          });
        }
        saldosPorFilial = branchScope.permittedBranches.map((b) => {
          const st = mappedMap.get(b.codfilial) || { saldoFisico: 0, saldoFiscal: 0 };
          return {
            codfilial: b.codfilial,
            nomeFilial: b.label,
            saldoFisico: st.saldoFisico,
            saldoFiscal: st.saldoFiscal,
          };
        });
      }

      return {
        codigo: String(row.CODIGO || '').trim(),
        nome: String(row.NOME || 'Item sem descrição').trim(),
        unidade: String(row.UNIDADE || 'UN').trim(),
        preco,
        preco1,
        preco2,
        saldo,
        saldoFisico,
        saldoFiscal,
        codigoBarras: row.CODIGO_BARRAS ? String(row.CODIGO_BARRAS).trim() : null,
        saldosPorFilial,
      };
    });

    return res.json({
      success: true,
      count: items.length,
      items,
      config: itensConfig,
    });
  } catch (err: any) {
    console.error('[Items Route] Erro ao consultar itens:', err.message);
    return res.status(500).json({
      success: false,
      error: err.message || 'Falha ao consultar itens no banco Firebird',
      items: [],
      config: itensConfig,
    });
  }
});
