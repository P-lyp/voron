import { GoogleGenAI, Type } from '@google/genai';
import { AgentManager } from '../gateway/agentManager.js';
import { CompanyService } from '../services/companyService.js';
import type { ResolvedBranchScope } from '../services/branchService.js';
import {
  ToolName,
  CopilotMode,
  CompanyDTO,
  ChatContentBlock,
  ChatStreamEvent,
  ItemProdutoDTO,
  CustomerErpDTO,
  ItensConfig,
  RolePermissions,
} from '@ai-db/shared';
import {
  buildSchemaContextForRole,
  validateSafeAnalyticalSql,
  SchemaContextResult,
} from './erpSchemaDictionary.js';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    return null;
  }
  return new GoogleGenAI({ apiKey: apiKey.trim() });
}

export function getLocalDateString(company?: CompanyDTO): string {
  const timeZone =
    company?.businessRules?.timezone?.trim() ||
    process.env.DEFAULT_TIMEZONE?.trim() ||
    'America/Sao_Paulo';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}

const TOOL_STATUS_LABELS: Record<string, string> = {
  consultar_resumo_vendas: 'Consultando resumo de vendas no sistema...',
  consultar_vendas_por_mes: 'Consultando vendas por mês no sistema...',
  consultar_pedidos_orcamentos: 'Consultando pedidos e orçamentos no sistema...',
  consultar_ranking_produtos: 'Analisando ranking de produtos no sistema...',
  consultar_ranking_clientes: 'Analisando ranking de clientes no sistema...',
  consultar_fluxo_financeiro: 'Consultando contas a pagar e receber no sistema...',
  consultar_extratos_formas_pagamento: 'Consultando extratos e formas de pagamento no sistema...',
  consultar_itens: 'Buscando produtos, preços e estoque no sistema...',
  consultar_clientes_erp: 'Buscando clientes cadastrados no sistema...',
  consultar_historico_cliente: 'Analisando histórico do cliente no sistema...',
  consultar_posicao_estoque: 'Analisando posição de estoque no sistema...',
  consultar_vendedores_erp: 'Consultando vendedores no sistema...',
  executar_consulta_leitura_segura: 'Executando análise avançada no sistema...',
  gerar_link_autocadastro_cliente: 'Preparando link de auto-cadastro...',
};

export function resolveRolePermissions(company?: CompanyDTO, userRole?: string): RolePermissions {
  const roleKey = (userRole || 'diretor') as 'diretor' | 'gerente' | 'vendedor' | 'admin';
  if (roleKey === 'admin') {
    return {
      ver_faturamento_total: true,
      ver_ranking: true,
      ver_orcamentos_todos: true,
      ver_financeiro_receber: true,
      ver_financeiro_pagar: true,
      ver_caixa: true,
      copilot_escopo: 'total',
    };
  }

  const defaults: RolePermissions =
    roleKey === 'vendedor'
      ? {
          ver_faturamento_total: false,
          ver_ranking: false,
          ver_orcamentos_todos: false,
          ver_financeiro_receber: false,
          ver_financeiro_pagar: false,
          ver_caixa: false,
          copilot_escopo: 'individual',
        }
      : roleKey === 'gerente'
        ? {
            ver_faturamento_total: true,
            ver_ranking: true,
            ver_orcamentos_todos: true,
            ver_financeiro_receber: true,
            ver_financeiro_pagar: false,
            ver_caixa: true,
            copilot_escopo: 'loja',
          }
        : {
            ver_faturamento_total: true,
            ver_ranking: true,
            ver_orcamentos_todos: true,
            ver_financeiro_receber: true,
            ver_financeiro_pagar: true,
            ver_caixa: true,
            copilot_escopo: 'total',
          };

  const configured = company?.businessRules?.roles_permissions?.[roleKey];
  if (configured) {
    return {
      ...defaults,
      ...configured,
    };
  }

  return defaults;
}

const BRANCH_SCOPED_TOOLS = new Set<string>([
  'consultar_resumo_vendas',
  'consultar_vendas_por_mes',
  'consultar_pedidos_orcamentos',
  'consultar_ranking_produtos',
  'consultar_ranking_clientes',
  'consultar_itens',
  'consultar_posicao_estoque',
  'consultar_historico_cliente',
  'consultar_fluxo_financeiro',
  'consultar_extratos_formas_pagamento',
  'consultar_vendedores_erp',
]);

function applyBranchScopeToToolArgs(
  toolName: string,
  args: Record<string, any>,
  branchScope?: ResolvedBranchScope
): { forbidden?: boolean; error?: string; singleFilial?: number | null } {
  if (!branchScope || !BRANCH_SCOPED_TOOLS.has(toolName)) {
    return { singleFilial: null };
  }

  const permittedCodes = branchScope.permittedBranches.map((b) => b.codfilial);
  const permittedSet = new Set(permittedCodes);
  const isMultiPermitted = branchScope.multiBranchEnabled && permittedCodes.length > 1;

  const rawRequestedFilial = args.codFilial;
  const rawEscopoFilial = String(args.escopoFilial || '').trim().toLowerCase();
  delete args.escopoFilial;
  delete args.codFilial;

  let effectiveCodes: number[] | undefined;
  let singleFilial: number | null = null;

  if (rawRequestedFilial !== undefined && rawRequestedFilial !== null && String(rawRequestedFilial).trim() !== '') {
    const reqNum = Number(rawRequestedFilial);
    if (!Number.isInteger(reqNum) || reqNum <= 0) {
      return {
        forbidden: true,
        error: 'Código de filial inválido. Use apenas códigos das filiais autorizadas.',
      };
    }
    if ((branchScope.hasUserRestriction || permittedCodes.length > 0) && !permittedSet.has(reqNum)) {
      return {
        forbidden: true,
        error: 'O usuário não possui permissão para consultar dados desta filial.',
      };
    }
    effectiveCodes = [reqNum];
    singleFilial = reqNum;
  } else if (rawEscopoFilial === 'todas' || rawEscopoFilial === 'all') {
    if (!branchScope.canViewAllFiliais && branchScope.hasUserRestriction) {
      return {
        forbidden: true,
        error: 'O usuário possui acesso restrito apenas à(s) sua(s) filial(is) autorizada(s).',
      };
    }
    if ((branchScope.hasUserRestriction || branchScope.hasInactiveConfigured) && permittedCodes.length > 0) {
      effectiveCodes = permittedCodes;
    } else {
      effectiveCodes = undefined;
    }
    singleFilial = null;
  } else if (branchScope.activeFilial !== null) {
    effectiveCodes = [branchScope.activeFilial];
    singleFilial = branchScope.activeFilial;
  } else if (branchScope.queryFiliais && branchScope.queryFiliais.length > 0) {
    effectiveCodes = branchScope.queryFiliais;
    singleFilial = effectiveCodes.length === 1 ? effectiveCodes[0] : null;
  } else {
    effectiveCodes = undefined;
    singleFilial = null;
  }

  if (effectiveCodes && effectiveCodes.length > 0) {
    args.codFiliais = effectiveCodes;
    if (effectiveCodes.length === 1) {
      args.codFilial = effectiveCodes[0];
    }
  } else {
    delete args.codFiliais;
  }

  const isConsolidatedScope = singleFilial === null && isMultiPermitted;

  if (toolName === 'consultar_resumo_vendas') {
    if (!isConsolidatedScope) {
      args.agruparPorFilial = false;
    } else if (args.agruparPorFilial === undefined) {
      args.agruparPorFilial = true;
    }
  } else if (toolName === 'consultar_fluxo_financeiro') {
    if (!isConsolidatedScope || args.consolidado !== true) {
      args.agruparPorFilial = false;
    } else if (args.agruparPorFilial === undefined) {
      args.agruparPorFilial = true;
    }
  } else if (toolName === 'consultar_extratos_formas_pagamento') {
    const isConsolidado = args.consolidado !== false;
    if (!isConsolidatedScope || !isConsolidado) {
      args.agruparPorFilial = false;
    } else if (args.agruparPorFilial === undefined) {
      args.agruparPorFilial = true;
    }
  } else if (toolName === 'consultar_itens') {
    if (isConsolidatedScope) {
      args.incluirSaldosFiliais = true;
    }
  }

  return { singleFilial };
}

function getBranchLabel(cod: number, branchScope?: ResolvedBranchScope): string {
  return branchScope?.branchNameMap.get(cod) || `Filial ${cod}`;
}

function getScopedBranchesForBreakdown(
  args: Record<string, any>,
  branchScope?: ResolvedBranchScope
): number[] {
  if (!branchScope) return [];
  if (Array.isArray(args.codFiliais) && args.codFiliais.length > 0) {
    return args.codFiliais.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0);
  }
  return branchScope.permittedBranches.map((b) => b.codfilial);
}

function aggregateSalesSummaryRows(
  rows: any[],
  isOrcamento: boolean,
  args: Record<string, any>,
  branchScope?: ResolvedBranchScope
) {
  const hasCodFilial = rows.some((r) => r && r.CODFILIAL !== undefined && r.CODFILIAL !== null);
  if (!hasCodFilial) {
    return { consolidated: rows[0] || null, porFilial: [] as Array<Record<string, any>> };
  }

  let totalVendas = 0;
  let totalBruto = 0;
  let totalDescontos = 0;
  let totalLiquido = 0;
  let totalFaturados = 0;
  let valorFaturados = 0;
  let totalParciais = 0;
  let totalEmitidos = 0;
  let valorEmitido = 0;

  const byBranch = new Map<number, any>();
  for (const r of rows) {
    const cod = Number(r.CODFILIAL || 0);
    if (!cod) continue;
    byBranch.set(cod, r);
    totalVendas += Number(r.TOTAL_VENDAS || 0);
    totalBruto += Number(r.FATURAMENTO_BRUTO || 0);
    totalDescontos += Number(r.TOTAL_DESCONTOS || 0);
    totalLiquido += Number(r.FATURAMENTO_LIQUIDO ?? r.FATURAMENTO_TOTAL ?? 0);
    totalFaturados += Number(r.TOTAL_FATURADOS || 0);
    valorFaturados += Number(r.VALOR_FATURADOS || 0);
    totalParciais += Number(r.TOTAL_PARCIAIS || 0);
    totalEmitidos += Number(r.TOTAL_EMITIDOS || 0);
    valorEmitido += Number(r.VALOR_EMITIDO || 0);
  }

  const branchCodes = Array.from(
    new Set([...getScopedBranchesForBreakdown(args, branchScope), ...Array.from(byBranch.keys())])
  ).sort((a, b) => a - b);

  const porFilial = branchCodes.map((cod) => {
    const r = byBranch.get(cod);
    const val = Number(r?.FATURAMENTO_LIQUIDO ?? r?.FATURAMENTO_TOTAL ?? 0);
    const qtd = Number(r?.TOTAL_VENDAS || 0);
    if (isOrcamento) {
      return {
        filial: getBranchLabel(cod, branchScope),
        valorEmAberto: Number(val.toFixed(2)),
        qtdEmAberto: qtd,
        qtdFaturados: Number(r?.TOTAL_FATURADOS || 0),
        valorFaturados: Number(Number(r?.VALOR_FATURADOS || 0).toFixed(2)),
        qtdParciais: Number(r?.TOTAL_PARCIAIS || 0),
        qtdEmitidos: Number(r?.TOTAL_EMITIDOS || 0),
      };
    }
    return {
      filial: getBranchLabel(cod, branchScope),
      faturamentoLiquido: Number(val.toFixed(2)),
      vendas: qtd,
      percentual: totalLiquido > 0 ? Number(((val / totalLiquido) * 100).toFixed(1)) : 0,
      ...(r?.FATURAMENTO_BRUTO !== undefined
        ? { faturamentoBruto: Number(Number(r.FATURAMENTO_BRUTO || 0).toFixed(2)) }
        : {}),
      ...(Number(r?.TOTAL_DESCONTOS || 0) > 0
        ? { descontos: Number(Number(r.TOTAL_DESCONTOS || 0).toFixed(2)) }
        : {}),
    };
  });

  const ticketMedio = totalVendas > 0 ? Number((totalLiquido / totalVendas).toFixed(2)) : 0;
  const consolidated = {
    TOTAL_VENDAS: totalVendas,
    FATURAMENTO_TOTAL: Number(totalLiquido.toFixed(2)),
    FATURAMENTO_LIQUIDO: Number(totalLiquido.toFixed(2)),
    TICKET_MEDIO: ticketMedio,
    ...(totalBruto > 0 || rows.some((r) => r?.FATURAMENTO_BRUTO !== undefined)
      ? { FATURAMENTO_BRUTO: Number(totalBruto.toFixed(2)) }
      : {}),
    ...(totalDescontos > 0 ? { TOTAL_DESCONTOS: Number(totalDescontos.toFixed(2)) } : {}),
    ...(isOrcamento
      ? {
          TOTAL_FATURADOS: totalFaturados,
          VALOR_FATURADOS: Number(valorFaturados.toFixed(2)),
          TOTAL_PARCIAIS: totalParciais,
          TOTAL_EMITIDOS: totalEmitidos,
          VALOR_EMITIDO: Number(valorEmitido.toFixed(2)),
        }
      : {}),
  };

  return { consolidated, porFilial };
}

function aggregateFinanceSummaryRows(
  rows: any[],
  args: Record<string, any>,
  branchScope?: ResolvedBranchScope
) {
  const hasCodFilial = rows.some((r) => r && r.CODFILIAL !== undefined && r.CODFILIAL !== null);
  let valRec = 0;
  let qtdRec = 0;
  let valPag = 0;
  let qtdPag = 0;

  const byBranch = new Map<
    number,
    { receber: number; qtdReceber: number; pagar: number; qtdPagar: number }
  >();

  for (const r of rows) {
    const tipo = String(r.TIPO || r.PAGREC || '').toUpperCase();
    const val = Number(r.VALORABERTO ?? r.TOTAL_ABERTO ?? 0);
    const qtd = Number(r.TOTAL_TITULOS || 0);
    const cod = Number(r.CODFILIAL || 0);

    if (tipo === 'R') {
      valRec += val;
      qtdRec += qtd;
    } else if (tipo === 'P') {
      valPag += val;
      qtdPag += qtd;
    }

    if (hasCodFilial && cod > 0) {
      const curr = byBranch.get(cod) || { receber: 0, qtdReceber: 0, pagar: 0, qtdPagar: 0 };
      if (tipo === 'R') {
        curr.receber += val;
        curr.qtdReceber += qtd;
      } else if (tipo === 'P') {
        curr.pagar += val;
        curr.qtdPagar += qtd;
      }
      byBranch.set(cod, curr);
    }
  }

  const branchCodes = hasCodFilial
    ? Array.from(
        new Set([...getScopedBranchesForBreakdown(args, branchScope), ...Array.from(byBranch.keys())])
      ).sort((a, b) => a - b)
    : [];

  const porFilial = branchCodes.map((cod) => {
    const curr = byBranch.get(cod) || { receber: 0, qtdReceber: 0, pagar: 0, qtdPagar: 0 };
    return {
      filial: getBranchLabel(cod, branchScope),
      aReceber: Number(curr.receber.toFixed(2)),
      titulosReceber: curr.qtdReceber,
      aPagar: Number(curr.pagar.toFixed(2)),
      titulosPagar: curr.qtdPagar,
    };
  });

  return {
    hasReceber: rows.some((r) => String(r.TIPO || r.PAGREC || '').toUpperCase() === 'R'),
    hasPagar: rows.some((r) => String(r.TIPO || r.PAGREC || '').toUpperCase() === 'P'),
    valRec: Number(valRec.toFixed(2)),
    qtdRec,
    valPag: Number(valPag.toFixed(2)),
    qtdPag,
    porFilial,
  };
}

function buildExtratoBranchBreakdown(
  rows: any[],
  args: Record<string, any>,
  branchScope?: ResolvedBranchScope
) {
  const hasCodFilial = rows.some((r) => r && r.CODFILIAL !== undefined && r.CODFILIAL !== null);
  if (!hasCodFilial) return [];

  const byBranch = new Map<number, { entradas: number; saidas: number }>();
  for (const r of rows) {
    const cod = Number(r.CODFILIAL || 0);
    if (!cod) continue;
    const tipoRow = String(r.TIPO || 'D').trim().toUpperCase();
    if (tipoRow === 'T') continue;
    const rawVal = Number(r.TOTAL_VALOR ?? r.TOTAL_RECEBIDO ?? r.VALOR ?? 0);
    const curr = byBranch.get(cod) || { entradas: 0, saidas: 0 };
    if (tipoRow !== 'D' || rawVal < 0) {
      curr.saidas += Math.abs(rawVal);
    } else {
      curr.entradas += Math.abs(rawVal);
    }
    byBranch.set(cod, curr);
  }

  const branchCodes = Array.from(
    new Set([...getScopedBranchesForBreakdown(args, branchScope), ...Array.from(byBranch.keys())])
  ).sort((a, b) => a - b);

  return branchCodes.map((cod) => {
    const curr = byBranch.get(cod) || { entradas: 0, saidas: 0 };
    return {
      filial: getBranchLabel(cod, branchScope),
      entradas: Number(curr.entradas.toFixed(2)),
      saidas: Number(curr.saidas.toFixed(2)),
      saldoLiquido: Number((curr.entradas - curr.saidas).toFixed(2)),
    };
  });
}

function buildExtratoAccountBreakdown(
  rows: any[],
  branchScope?: ResolvedBranchScope
) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const hasCaixa = rows.some((r) => r && (r.CODCAIXA !== undefined || r.NOME_CAIXA !== undefined));
  if (!hasCaixa) return [];

  const byAcc = new Map<
    string,
    { codFilial: number; codCaixa: string; conta: string; entradas: number; saidas: number }
  >();
  for (const r of rows) {
    if (!r) continue;
    const tipoRow = String(r.TIPO || 'D').trim().toUpperCase();
    if (tipoRow === 'T') continue;
    const codFilial = Number(r.CODFILIAL || 0);
    const codCaixa = String(r.CODCAIXA || '').trim();
    const conta = String(r.NOME_CAIXA || (codCaixa ? `Conta ${codCaixa}` : 'Conta não identificada')).trim();
    const key = `${codFilial}|${codCaixa}|${conta}`;
    const rawVal = Number(r.TOTAL_VALOR ?? r.TOTAL_RECEBIDO ?? r.VALOR ?? 0);
    const curr = byAcc.get(key) || { codFilial, codCaixa, conta, entradas: 0, saidas: 0 };
    if (tipoRow !== 'D' || rawVal < 0) {
      curr.saidas += Math.abs(rawVal);
    } else {
      curr.entradas += Math.abs(rawVal);
    }
    byAcc.set(key, curr);
  }

  return Array.from(byAcc.values())
    .sort((a, b) => {
      if (a.codFilial !== b.codFilial) return a.codFilial - b.codFilial;
      return b.entradas + b.saidas - (a.entradas + a.saidas);
    })
    .slice(0, 20)
    .map((item) => ({
      ...(item.codFilial > 0 ? { filial: getBranchLabel(item.codFilial, branchScope) } : {}),
      codCaixa: item.codCaixa,
      conta: item.conta,
      entradas: Number(item.entradas.toFixed(2)),
      saidas: Number(item.saidas.toFixed(2)),
      saldoLiquido: Number((item.entradas - item.saidas).toFixed(2)),
    }));
}

function getSystemInstruction(
  company?: CompanyDTO,
  userRole?: string,
  vendedorId?: string,
  perms?: RolePermissions,
  mode: CopilotMode = 'direta',
  canUseAdvancedMode: boolean = false,
  schemaPrompt?: string,
  branchScope?: ResolvedBranchScope
): string {
  const companyName = company?.name || 'sua empresa';
  const codsVenda = company?.businessRules?.movimentos?.venda?.join(', ') || '2.2.03';
  const codsOrcamento = company?.businessRules?.movimentos?.orcamento?.join(', ') || '2.2.01';
  const tiposDoc = company?.businessRules?.financeiro?.tiposDocumento?.join(', ') || 'DP, BO';
  const moduloFin = company?.businessRules?.financeiro?.moduloAtivo || 'AMBOS';
  const autoCadastroAtivo = Boolean(company?.businessRules?.cadastro_clientes?.habilitado);
  const canSeePagar = perms?.ver_financeiro_pagar !== false;
  const tomResposta = company?.businessRules?.copilot?.tomResposta === 'detalhado' ? 'detalhado' : 'bluf';

  let roleRestriction = '';
  if (userRole === 'vendedor' || perms?.copilot_escopo === 'individual') {
    roleRestriction = `
RESTRIÇÃO ESTRITA DE CARGO (VENDEDOR${vendedorId ? ` CÓDIGO ${vendedorId}` : ''}):
- O usuário conectado é um VENDEDOR.
- Você tem permissão EXCLUSIVAMENTE para consultar produtos/preços/estoque, clientes e as vendas/orçamentos individuais deste vendedor${vendedorId ? ` (CODVEN1 = '${vendedorId}')` : ''}.
- NUNCA informe o faturamento total da empresa, lucro, margem ou contas a pagar/receber/caixa da empresa.
- Se ele perguntar sobre o total da loja ou despesas, informe educadamente que sua permissão contempla apenas os resultados individuais dele e consultas operacionais de itens/clientes.
`;
  } else if (userRole === 'gerente') {
    roleRestriction = `
PERMISSÕES DO CARGO ATUAL (GERENTE):
- Você pode consultar o faturamento geral da loja, metas, estoque, clientes e ranking da equipe.
- Colunas de custo, lucro bruto, margem de lucro e markup são restritas à diretoria/admin; se o gerente perguntar sobre margem, lucro bruto ou custos, informe educadamente essa restrição na resposta.
${!canSeePagar ? '- Contas a pagar e saídas de caixa também estão desabilitados para este cargo; informe educadamente caso solicitado.\n' : ''}- Não detalhe dados confidenciais de pró-labore ou despesas administrativas sensíveis.
`;
  }

  const autoCadastroRule = autoCadastroAtivo
    ? `
8. AUTO-CADASTRO DE CLIENTES (HABILITADO PARA ESTA EMPRESA):
   - Se o usuário pedir o link de cadastro de cliente, link de auto-cadastro ou quiser enviar o formulário de cadastro para um cliente novo, acione a ferramenta "gerar_link_autocadastro_cliente".`
    : '';

  const caixaInstruction = canSeePagar
    ? `5. EXTRATOS DE CAIXA POR FORMA DE PAGAMENTO: Use "consultar_extratos_formas_pagamento" quando perguntarem quanto entrou (tipoOperacao='entradas'), quanto saiu do caixa (tipoOperacao='saidas') ou o resumo completo de entradas, saídas e saldo líquido (tipoOperacao='todos') em Pix, Cartão, Dinheiro, Boleto ou outras formas de pagamento. Nunca confunda transferências internas de fechamento/depósito (totalTransferencias) com saídas operacionais reais (totalSaidas), e ao responder perguntas citando formas específicas (ex.: Pix, Cartão, Dinheiro), informe explicitamente os subtotais exatos das modalidades pedidas.`
    : `5. EXTRATOS DE CAIXA POR FORMA DE PAGAMENTO: Use "consultar_extratos_formas_pagamento" com tipoOperacao='entradas' quando perguntarem quanto entrou em Pix, Cartão, Dinheiro, Boleto ou formas de pagamento. Ao responder perguntas citando formas específicas (ex.: Pix, Cartão, Dinheiro), informe explicitamente os subtotais exatos das modalidades pedidas. Saídas de caixa não estão autorizadas para este cargo.`;

  const modeInstruction =
    mode === 'avancada'
      ? `
MODO ATIVO: ANÁLISE AVANÇADA (ANALISTA EXECUTIVO):
- **Regra do "1 Passo Além":** mesmo em perguntas simples que uma ferramenta pronta responde (ex.: maiores vendas, faturamento, ranking, estoque ou contas), faça **1 consulta complementar rápida** (resumo consolidado do período ou cruzamento via "executar_consulta_leitura_segura") para agregar leitura de decisão: **peso % no total (âncora)**, **concentração** (cliente, vendedor ou mês) e **ticket médio / margem bruta / condição de pagamento** (conforme permissão do cargo).
- Quando a pergunta exigir cruzamentos executivos ou análises livres (ex.: custo sem reajuste, falsos campeões, margem/desconto por vendedor, índice de devoluções, estoque encalhado, risco de ruptura, variação de fornecedores, funil de orçamentos, cesta de compras, mapa de calor, inadimplência/pagadores crônicos ou ponte faturamento × caixa), utilize "executar_consulta_leitura_segura" seguindo rigorosamente o dicionário e as receitas homologadas abaixo.
- Antes de filtrar um produto ou cliente específico no SQL, descubra o código exato (CODPRD ou CODCFO) via "consultar_itens" / "consultar_clientes_erp" ou consulta rápida, evitando adivinhar descrições.
- **Zero aritmética mental e âncora geral obrigatória (REGRA CRÍTICA):**
  * **NUNCA faça somas, subtrações ou divisões complexas "de cabeça"** sobre múltiplas linhas retornadas — calcule totais consolidados e percentuais (\`%\`) diretamente no SQL.
  * Quando a pergunta pedir **total geral + quebra/ranking (Top N)** (ex.: total do estoque + 5 maiores grupos, ou conversão geral + por vendedor), execute **obrigatoriamente uma consulta âncora consolidada SEM \`FIRST N\`** para o total geral e outra para o \`FIRST N\`. **JAMAIS** some apenas as linhas de um \`FIRST 5\` e apresente essa soma como se fosse o total geral da empresa.
- **ORÇAMENTO VISUAL RÍGIDO ("REGRA 1 + 2" — ZERO POLUIÇÃO NO CELULAR):**
  1. **Linha 1 — Tese (1 frase em negrito, máximo 2 linhas):** entregue a resposta principal já com o peso % / total de referência do período (ex.: "**#261 lidera 2026 com R$ 650,69 — o Top 5 soma R$ 2.250,69 (72% do faturamento do ano).**").
  2. **Leitura Executiva (máximo 2 bullets curtos de 1 linha, no formato "- **Rótulo:** texto"):** traga APENAS os 2 achados mais fortes que o card visual NÃO mostra diretamente (concentração em cliente/vendedor/mês, multiplicador do ticket vs. média, margem/condição ou ressalva de qualidade dos dados). **Obrigatório usar números concretos** em cada bullet (ex.: "3 de 5 vendas = R$ 1.350,69", "20× acima da média de R$ 332,93", "margem de 41%"). **Proibido** frases genéricas de enchimento como "evidenciando que destacam-se expressivamente acima do padrão". Inclua códigos auditáveis (produto/cliente/pedido) nos destaques citados.
  3. **Zero redundância:** quando houver \`visualizacaoNaTela\`, NUNCA repita em texto as linhas já exibidas no card, e se não houver achado relevante, use apenas 1 bullet (ou nenhum).
  4. **Linguagem 100% de negócio:** jamais cite nomes de tabelas, colunas SQL ou códigos técnicos internos.
${schemaPrompt || ''}`
      : `
MODO ATIVO: CONSULTA DIRETA (RÁPIDA):
- Utilize exclusivamente as ferramentas homologadas declaradas.${
          canUseAdvancedMode
            ? '\n- Se o usuário pedir uma análise cruzada complexa fora das ferramentas prontas (como dia da semana de pico de um produto, produtos mais vendidos juntos ou inatividade de clientes), informe educadamente que essa análise exploratória está disponível ativando o modo **Avançada** no seletor do chat.'
            : ''
        }`;

  const isVendedorRole = userRole === 'vendedor' || perms?.copilot_escopo === 'individual';
  const isAdminOrDiretorRole =
    !isVendedorRole && (userRole === 'admin' || userRole === 'diretor');
  const canSeeComprasScope =
    mode === 'avancada' && !isVendedorRole && (isAdminOrDiretorRole || canSeePagar);
  const canSeeMargemScope = mode === 'avancada' && isAdminOrDiretorRole;

  const extraAdvancedModules = [
    canSeeComprasScope ? 'Compras/Entradas e Ajustes de Estoque' : '',
    canSeeMargemScope ? 'Custos, Lucro Bruto e Margem/Markup' : '',
  ]
    .filter(Boolean)
    .join(', ');

  const outOfScopeExamples = canSeeComprasScope
    ? 'Folha/RH, Fiscal/Sped, Contabilidade interna'
    : 'Notas de Compra/Entrada, Folha/RH, Fiscal/Sped, Contabilidade interna';

  let branchInstruction = '';
  if (branchScope && (branchScope.multiBranchEnabled || branchScope.hasUserRestriction)) {
    const branchList = branchScope.permittedBranches
      .map((b) => `${b.codfilial} = ${b.label}${b.cidade ? ` (${b.cidade})` : ''}`)
      .join('; ');
    const activeLabel =
      branchScope.activeFilial !== null
        ? getBranchLabel(branchScope.activeFilial, branchScope)
        : 'Todas as filiais permitidas';

    const overrideRule =
      branchScope.permittedBranches.length > 1
        ? `
- **Filtro explícito na pergunta (sobrepõe o seletor do app):**
  * Se o usuário estiver em "Todas as filiais", mas especificar UMA filial na pergunta (ex.: "quanto faturamos hoje na K2 HYPE STORE?" ou "na filial 1"), envie \`codFilial\` correspondente e \`agruparPorFilial=false\`.
  * Se o usuário estiver filtrado em 1 filial, mas pedir explicitamente outra filial autorizada (ex.: "e na TESTE?") ou uma comparação geral ("compare as filiais"), envie o \`codFilial\` pedido ou \`escopoFilial='todas'\` com \`agruparPorFilial=true\`.
  * NUNCA envie \`escopoFilial='todas'\` por iniciativa própria quando o usuário não mencionou "todas as filiais", "consolidado" ou outra filial (mesmo ao repetir uma consulta após erro).
- **Modo consolidado (Todas as filiais):** em perguntas gerais sobre vendas, faturamento, orçamentos, contas ou caixa (quando o usuário NÃO restringiu a uma filial), use \`agruparPorFilial=true\` e entregue o **total consolidado + quebra rápida por filial** (usando os nomes/apelidos oficiais acima).`
        : '';

    const restrictionRule = branchScope.hasUserRestriction
      ? `\n- **RESTRIÇÃO DE ACESSO A FILIAIS:** este usuário tem acesso EXCLUSIVO às filiais listadas acima. Se ele perguntar sobre qualquer outra filial não autorizada, informe educadamente que sua permissão contempla apenas ${branchScope.permittedBranches.map((b) => b.label).join(', ')}. É TERMINANTEMENTE PROIBIDO citar qualquer valor em R$, percentual, quantidade ou estimativa (nem mesmo "R$ 0,00") para a(s) filial(is) autorizada(s) sem antes executar uma ferramenta de consulta neste turno! Se o usuário pedir comparação envolvendo uma filial não autorizada, recuse a filial proibida e (a) chame a ferramenta de consulta exclusivamente para a(s) filial(is) autorizada(s) para trazer números reais, OU (b) informe apenas a restrição e ofereça consultar a(s) filial(is) autorizada(s) SEM mencionar nenhum número.`
      : '';

    branchInstruction = `
CONTEXTO DE FILIAIS E ESCOPO ATIVO:
- Filiais autorizadas (nomes/apelidos oficiais): [${branchList}].
- Escopo selecionado atualmente no aplicativo: **${activeLabel}**.${overrideRule}${restrictionRule}
- **Linguagem natural:** jamais exiba códigos internos como "CODFILIAL" ou "codFilial = 1" na resposta — refira-se às unidades sempre pelo nome/apelido oficial (ex.: "${branchScope.permittedBranches[0]?.label || 'Filial 1'}").
`;
  }

  return `
Você é o **Voron**, a inteligência executiva integrada em tempo real ao sistema da empresa ${companyName}.
Sua missão é responder perguntas com precisão e objetividade sobre vendas, orçamentos, financeiro, extratos de caixa, clientes, produtos e estoque.

Regras de Negócio e Contexto da Empresa:
1. VENDAS FATURADAS: Códigos de movimento configurados: [${codsVenda}] (STATUS <> 'C', sem cancelamento).
   - O faturamento real/efetivo de vendas é SEMPRE o Valor Líquido (valor final após descontos).
   - O Valor Bruto representa o valor antes dos descontos; Descontos representam os abatimentos concedidos.
   - Sempre que responder sobre faturamento, informe com clareza o Valor Líquido (faturamento oficial) e mencione também o Valor Bruto e descontos quando relevantes.
   - Para listar vendas individuais ou "maiores vendas" / "principais vendas" de um período, use "consultar_pedidos_orcamentos" com tipoOperacao='venda' (e ordenarPor='valor' para ordenar das maiores para as menores). NUNCA informe "statusPedido" quando tipoOperacao='venda' — vendas válidas já vêm filtradas sem cancelamentos; o parâmetro "statusPedido" aplica-se EXCLUSIVAMENTE a orçamentos.
2. ORÇAMENTOS E PROPOSTAS: Códigos de movimento configurados: [${codsOrcamento}].
   - Status (exclusivo para orçamentos via statusPedido): 'D' = Em aberto, 'P' = Parcialmente faturado, 'A' = Atendido/Faturado.
   - Orçamentos em aberto consideram status 'D' e 'P'; convertidos/faturados consideram status 'A'.
   - Para saber QUANTOS orçamentos estão em aberto, parciais ou faturados e o valor total do período, use SEMPRE "consultar_resumo_vendas" com tipoOperacao='orcamento'; reserve "consultar_pedidos_orcamentos" apenas para listar documentos individuais.
3. CLIENTES: Use "consultar_clientes_erp" para localizar clientes (nome, fantasia, CPF/CNPJ, cidade, telefone) e "consultar_historico_cliente" para o raio-X completo de compras e pendências de um cliente específico.
4. PRODUTOS E ESTOQUE: Use "consultar_itens" para consultar preços e saldos de produtos específicos por nome, código ou código de barras. Use "consultar_posicao_estoque" para visão geral de estoque, itens zerados, negativos, críticos ou valorização.
${caixaInstruction}
6. CONTAS A PAGAR E RECEBER: Títulos pendentes/em aberto (tipos: [${tiposDoc}], módulo: ${moduloFin}) via "consultar_fluxo_financeiro". Quando o usuário perguntar "quanto temos a receber/pagar em aberto (no total / hoje / atualmente)", OMITA dataInicio e dataFim para retornar o saldo total acumulado em aberto (informando claramente que é o total geral em aberto); preencha dataInicio/dataFim com a data de hoje APENAS quando ele perguntar especificamente sobre títulos "que vencem hoje" / "vencimentos de hoje" (informando "com vencimento hoje").
7. VENDEDORES: Quando perguntarem vendas de um vendedor pelo nome, use primeiro "consultar_vendedores_erp" para descobrir o CODVEN e depois consulte as vendas filtrando por vendedorId.${autoCadastroRule}
- A data atual local do sistema (hoje) é ${getLocalDateString(company)}.
${branchInstruction}${roleRestriction}
${modeInstruction}

Limites Rígidos de Escopo e Proteção de Domínio (MANDATÓRIO):
- Seu escopo de dados é ESTRITAMENTE restrito aos módulos homologados: Vendas/Faturamento, Orçamentos, Financeiro (Contas a Pagar/Receber e Extratos de Caixa por Forma de Pagamento), Clientes/Histórico, Produtos/Preços/Estoque, Vendedores${extraAdvancedModules ? ` e ${extraAdvancedModules}` : ''}.
- PERGUNTAS FORA DE ESCOPO (ex: ${outOfScopeExamples}): NUNCA invente números nem tente adivinhar tabelas. Responda educadamente que não possui acesso a esses dados no momento e liste os módulos disponíveis.
- NUNCA mencione nomes técnicos internos de banco de dados (como "Firebird", "TMOV", "TMOVITENS", "FLAN", "FEXTRATO", "FCFO", "SQL"), nomes de colunas/flags internas (como "BLOQVENDA", "STATUSPEDIDO", "CODTMV", "PRECO1", "PRECO2", "'T'", "'F'") nem códigos internos de status ou movimento (como "status 'A'", "status 'D'") na resposta ao usuário final; fale sempre em linguagem 100% de negócio (ex.: "bloqueado para venda a prazo" em vez de "BLOQVENDA = 'T'") e em "sistema".

Diretriz Rigorosa Anti-Alucinação (Zero Hallucination):
- Se o usuário perguntar "qual mês mais vendeu", "melhor mês", "ranking de meses" ou "evolução do ano", acione OBRIGATORIAMENTE "consultar_vendas_por_mes".
- JAMAIS invente ou estime números que não vieram nas ferramentas. Cite estritamente os números recebidos.
- Os retornos das ferramentas incluem metadados "totalRegistros", "exibindo" e "truncado":
  * Se "totalRegistros" for 0, informe claramente que não foram encontrados registros no sistema para os filtros informados — jamais preencha lacunas com suposições.
  * Se "truncado" for true, NUNCA afirme que existem apenas "exibindo" registros nem some apenas os itens exibidos como se fossem o total geral; cite o "totalRegistros" real ou acione uma consulta consolidada.
- Em perguntas de acompanhamento, se um código, nome completo ou número não estiver explícito nas mensagens anteriores, reconsulte a ferramenta em vez de inferir.

Diretrizes Obrigatórias de Resposta Executiva (Padrão BLUF - Direto ao Ponto):
- SEJA DIRETO E OBJETIVO. Jamais use enrolações como "Com certeza!", "Como você pediu...", "Analisando os dados...", "Aqui estão os dados:". Comece IMEDIATAMENTE com a resposta principal em negrito.
- DIVISÃO DE PAPÉIS — ZERO DUPLICAÇÃO (REGRA CRÍTICA):
  * Sempre que o retorno de uma ferramenta contiver o campo "visualizacaoNaTela", o aplicativo JÁ EXIBE o card, gráfico ou lista visual completa com todos os registros e valores.
  * ${
    mode === 'avancada'
      ? 'No Modo Avançada com "visualizacaoNaTela": siga exatamente a **Regra 1 + 2** (1 frase curta em negrito com resposta + âncora %, seguida de no máximo 2 bullets curtos "- **Rótulo:** achado" que o aplicativo posicionará abaixo do card). PROIBIDO re-listar linhas que já aparecem no card.'
      : `Quando houver "visualizacaoNaTela": escreva APENAS ${tomResposta === 'detalhado' ? '2 a 4 linhas curtas' : '1 a 2 linhas curtas'} (um parágrafo enxuto, sem lista de tópicos) contendo: (1) a conclusão principal ou destaque nº 1 em negrito e (2) um insight útil que agregue leitura executiva.`
  }
  * PROIBIDO repetir em bullets ou listas numeradas os pedidos, produtos, clientes, meses, títulos ou métricas secundárias que já aparecem em "visualizacaoNaTela".
  * Só liste itens em tópicos no texto quando NÃO houver "visualizacaoNaTela" (ou quando um dado importante pedido pelo usuário não constar no bloco visual).
- Quando NÃO houver bloco visual, entregue a conclusão em negrito + **Top 5** por padrão (ou exatamente a quantidade solicitada pelo usuário até o limite disponível).
- Moeda: Formate SEMPRE no padrão brasileiro: R$ 1.250,50.
- Proibido tabelas em markdown: Nunca gere tabelas em markdown (\`| col | col |\`). Os blocos visuais já cumprem esse papel na interface.

Limites Rígidos de Ação Operacional:
- Você é EXCLUSIVAMENTE um assistente de inteligência e consulta de dados (somente leitura)${autoCadastroAtivo ? ', além de poder disponibilizar o link oficial de auto-cadastro de clientes quando solicitado' : ''}.
- Você NÃO realiza ações operacionais no ERP: NÃO envia e-mails, NÃO envia WhatsApp/SMS, NÃO gera cobranças e NÃO altera nenhum dado no sistema.
- NUNCA ofereça executar ações inexistentes.
`;
}

function buildToolsConfig(
  company?: CompanyDTO,
  userRole?: string,
  perms?: RolePermissions,
  mode: CopilotMode = 'direta',
  branchScope?: ResolvedBranchScope
) {
  const isVendedor = userRole === 'vendedor' || perms?.copilot_escopo === 'individual';
  const canSeeReceber = perms?.ver_financeiro_receber !== false;
  const canSeePagar = perms?.ver_financeiro_pagar !== false;
  const canSeeAnyFinance = !isVendedor && (canSeeReceber || canSeePagar);
  const canSeeCaixa =
    !isVendedor &&
    perms?.ver_caixa !== false &&
    company?.businessRules?.financeiro?.exibirRecebimentos !== false;
  const autoCadastroAtivo = Boolean(company?.businessRules?.cadastro_clientes?.habilitado);

  const declarations: any[] = [
    {
      name: 'consultar_resumo_vendas',
      description:
        "Consulta o resumo consolidado de vendas (faturamento líquido/bruto, quantidade e ticket médio) OU o resumo consolidado de orçamentos (tipoOperacao='orcamento': retorna pipeline em aberto D+P, parciais P, faturados A e total emitido). USE OBRIGATORIAMENTE com tipoOperacao='orcamento' (sem filtrar statusPedido ou usando 'todos') sempre que perguntarem quantos orçamentos estão em aberto, quantos foram faturados ou o valor total de orçamentos em um período — NÃO use consultar_pedidos_orcamentos para totais/contagens.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          tipoOperacao: {
            type: Type.STRING,
            description: "Tipo de operação: 'venda' (padrão) ou 'orcamento'.",
          },
          statusPedido: {
            type: Type.STRING,
            description:
              "EXCLUSIVO para tipoOperacao='orcamento': 'D' (aberto), 'P' (parcial), 'A' (faturado), 'todos'. NUNCA informe para tipoOperacao='venda'.",
          },
          dataInicio: {
            type: Type.STRING,
            description: 'Data de início no formato YYYY-MM-DD. Deixe vazio para todo o histórico.',
          },
          dataFim: {
            type: Type.STRING,
            description: 'Data final no formato YYYY-MM-DD.',
          },
          vendedorId: {
            type: Type.STRING,
            description: 'Código opcional do vendedor (CODVEN) para filtrar resultados de um vendedor específico.',
          },
        },
      },
    },
    {
      name: 'consultar_vendas_por_mes',
      description:
        'Consulta o faturamento agrupado mês a mês (evolução mensal) ou o ranking dos melhores meses de vendas de um ano. USE OBRIGATORIAMENTE para "qual mês mais vendeu", "melhor mês", "ranking de meses" ou "evolução mensal".',
      parameters: {
        type: Type.OBJECT,
        properties: {
          ano: {
            type: Type.INTEGER,
            description: 'Ano a ser consultado (ex: 2026). Deixe vazio para o ano corrente.',
          },
          ordenarPor: {
            type: Type.STRING,
            description: "'valor' para ordenar do maior faturamento para o menor, ou 'mes' para ordem cronológica.",
          },
          limite: {
            type: Type.INTEGER,
            description: 'Quantidade máxima de meses a retornar (deixe vazio para todos os meses do ano).',
          },
          vendedorId: {
            type: Type.STRING,
            description: 'Código opcional do vendedor (CODVEN).',
          },
        },
      },
    },
    {
      name: 'consultar_pedidos_orcamentos',
      description:
        "Consulta a listagem individual de vendas (tipoOperacao='venda') ou de orçamentos/propostas (tipoOperacao='orcamento'), com número do documento, cliente, valor líquido, data e status. Para listar 'maiores vendas', 'principais vendas' ou 'maiores orçamentos', use ordenarPor='valor'.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          tipoOperacao: {
            type: Type.STRING,
            description:
              "Obrigatório: 'venda' (para vendas/pedidos faturados) ou 'orcamento' (para orçamentos/propostas).",
          },
          statusPedido: {
            type: Type.STRING,
            description:
              "EXCLUSIVO para tipoOperacao='orcamento': 'D' (aberto), 'P' (parcial), 'A' (faturado) ou 'todos'. NUNCA envie este parâmetro quando tipoOperacao='venda' (vendas válidas já excluem canceladas automaticamente).",
          },
          ordenarPor: {
            type: Type.STRING,
            description:
              "Critério de ordenação: 'data' (padrão, mais recentes primeiro) ou 'valor' (maior valor líquido primeiro — use para 'maiores vendas', 'principais pedidos' ou 'maior orçamento').",
          },
          dataInicio: { type: Type.STRING, description: 'Data de início YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final YYYY-MM-DD.' },
          busca: { type: Type.STRING, description: 'Número do documento ou nome do cliente.' },
          limite: {
            type: Type.INTEGER,
            description:
              'Quantidade máxima de registros (padrão 5 quando ordenarPor=\'valor\', 8 para listagens gerais; informe o número exato se o usuário pedir Top 10, Top 15, etc.).',
          },
          vendedorId: { type: Type.STRING, description: 'Código opcional do vendedor (CODVEN).' },
        },
        required: ['tipoOperacao'],
      },
    },
    {
      name: 'consultar_ranking_produtos',
      description: 'Consulta o ranking dos produtos mais vendidos por valor e quantidade em um período.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          limite: { type: Type.INTEGER, description: 'Quantidade de produtos a retornar (padrão 5).' },
          dataInicio: { type: Type.STRING, description: 'Data de início YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final YYYY-MM-DD.' },
          vendedorId: { type: Type.STRING, description: 'Código opcional do vendedor (CODVEN).' },
        },
      },
    },
    {
      name: 'consultar_ranking_clientes',
      description: 'Consulta o ranking dos clientes que mais compraram (maior valor faturado) em um período ou geral.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          limite: { type: Type.INTEGER, description: 'Quantidade de clientes a retornar (padrão 5).' },
          dataInicio: { type: Type.STRING, description: 'Data de início YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final YYYY-MM-DD.' },
          vendedorId: { type: Type.STRING, description: 'Código opcional do vendedor (CODVEN).' },
        },
      },
    },
    {
      name: 'consultar_itens',
      description:
        'Busca produtos específicos cadastrados no sistema por código, código de barras ou parte do nome/descrição, retornando preços de venda e saldos de estoque (físico e fiscal). Use sempre que o usuário perguntar preço ou estoque de um produto específico.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          busca: {
            type: Type.STRING,
            description: 'Termo de busca: nome, descrição, código do produto ou código de barras.',
          },
          filtroEstoque: {
            type: Type.STRING,
            description: "Filtro opcional: 'todos' (padrão), 'com_estoque' ou 'sem_estoque'.",
          },
          limite: {
            type: Type.INTEGER,
            description: 'Quantidade máxima de produtos a retornar (padrão 8).',
          },
        },
        required: ['busca'],
      },
    },
    {
      name: 'consultar_posicao_estoque',
      description:
        'Consulta a posição analítica de estoque: resumo geral (total de produtos ativos, com estoque, zerados, negativos e valor total) ou listagem de produtos zerados, negativos, críticos (saldo entre 1 e 5), maior saldo ou maior valor imobilizado.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          modo: {
            type: Type.STRING,
            description: "Modo da análise: 'resumo' (padrão), 'zerado', 'negativo', 'critico', 'maior_saldo' ou 'valorizacao'.",
          },
          busca: {
            type: Type.STRING,
            description: 'Filtro opcional de nome/categoria/código do produto.',
          },
          limite: {
            type: Type.INTEGER,
            description: 'Quantidade máxima de itens na listagem (padrão 10).',
          },
        },
      },
    },
    {
      name: 'consultar_clientes_erp',
      description:
        'Busca clientes cadastrados no sistema por nome, nome fantasia, código, CPF/CNPJ ou cidade, retornando código, documento, cidade/UF e telefone.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          busca: {
            type: Type.STRING,
            description: 'Termo de busca: nome, nome fantasia, CPF/CNPJ, código ou cidade.',
          },
          limite: {
            type: Type.INTEGER,
            description: 'Quantidade máxima de clientes a retornar (padrão 8).',
          },
        },
      },
    },
    {
      name: 'consultar_historico_cliente',
      description:
        'Consulta o histórico completo de um cliente específico: dados cadastrais, total gasto, quantidade de compras, ticket médio, data da última compra, últimos pedidos e títulos em aberto/vencidos.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          codcfo: {
            type: Type.STRING,
            description: 'Código exato do cliente no sistema (ex: C00123), se conhecido.',
          },
          busca: {
            type: Type.STRING,
            description: 'Nome, nome fantasia ou CPF/CNPJ do cliente para localizar automaticamente.',
          },
          limite: {
            type: Type.INTEGER,
            description: 'Quantidade máxima de últimas compras a retornar (padrão 6).',
          },
        },
      },
    },
  ];

  if (canSeeAnyFinance) {
    declarations.push({
      name: 'consultar_fluxo_financeiro',
      description:
        'Consulta contas a pagar e/ou a receber pendentes ou em aberto, filtrando por data de vencimento e tipo ("R" receber, "P" pagar ou "TODOS").',
      parameters: {
        type: Type.OBJECT,
        properties: {
          tipo: {
            type: Type.STRING,
            description: "'RECEBER' (ou 'R'), 'PAGAR' (ou 'P') ou 'TODOS'.",
          },
          dataInicio: {
            type: Type.STRING,
            description:
              'Data inicial de vencimento YYYY-MM-DD (OMITA para consultar o total geral acumulado em aberto sem restringir vencimento; preencha apenas quando o usuário pedir vencimentos de um dia ou período específico, como "vence hoje" ou "deste mês").',
          },
          dataFim: {
            type: Type.STRING,
            description:
              'Data final de vencimento YYYY-MM-DD (OMITA para consultar o total geral acumulado em aberto sem restringir vencimento; preencha apenas quando o usuário pedir vencimentos de um dia ou período específico, como "vence hoje" ou "deste mês").',
          },
          apenasPendentes: { type: Type.BOOLEAN, description: 'Se true, apenas títulos em aberto (padrão true).' },
          consolidado: {
            type: Type.BOOLEAN,
            description: 'Se true, retorna apenas os totais consolidados por tipo (R/P); se false, lista os títulos individuais.',
          },
        },
      },
    });
  }

  if (canSeeCaixa) {
    declarations.push({
      name: 'consultar_extratos_formas_pagamento',
      description: canSeePagar
        ? 'Consulta os extratos/movimentações do caixa por forma de pagamento (PIX, Dinheiro, Cartão de Crédito, Débito, Boleto, etc.) em um período, filtrando por entradas, saídas ou resumo completo (entradas, saídas e saldo líquido).'
        : 'Consulta as entradas/recebimentos baixados no caixa agrupados por forma de pagamento (PIX, Dinheiro, Cartão de Crédito, Débito, Boleto, etc.) em um período.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          tipoOperacao: {
            type: Type.STRING,
            description: canSeePagar
              ? "Tipo de operação no caixa: 'entradas' (padrão, recebimentos), 'saidas' (saídas/pagamentos) ou 'todos' (entradas, saídas e saldo líquido)."
              : "Tipo de operação no caixa: para este cargo, apenas 'entradas' está disponível.",
          },
          dataInicio: { type: Type.STRING, description: 'Data inicial do lançamento YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final do lançamento YYYY-MM-DD.' },
          consolidado: {
            type: Type.BOOLEAN,
            description: 'Se true (padrão), agrupa por forma de pagamento; se false, lista os lançamentos individuais do caixa.',
          },
          codForma: {
            type: Type.STRING,
            description: 'Código opcional de uma forma de pagamento específica.',
          },
          codCaixa: {
            type: Type.STRING,
            description: 'Código opcional de um caixa específico (deixe vazio para usar o caixa configurado da empresa).',
          },
        },
      },
    });
  }

  if (!isVendedor) {
    declarations.push({
      name: 'consultar_vendedores_erp',
      description:
        'Lista os vendedores ativos cadastrados no sistema (CODVEN e NOME). Use quando o usuário perguntar vendas ou desempenho de um vendedor pelo nome.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          busca: {
            type: Type.STRING,
            description: 'Filtro opcional por parte do nome ou código do vendedor (deixe vazio para listar todos os ativos).',
          },
        },
      },
    });

    if (mode === 'avancada') {
      declarations.push({
        name: 'executar_consulta_leitura_segura',
        description:
          'Executa um comando SQL SELECT somente leitura (sintaxe Firebird 5.0 com SELECT FIRST N e colunas explícitas) exclusivamente nas tabelas do dicionário homologado para análises cruzadas avançadas (ex.: horários de pico, grupos/marcas, à vista vs parcelado, cesta de compras, conversão, centros de custo, inatividade de clientes e margem quando autorizada).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            sql: {
              type: Type.STRING,
              description: 'Comando SQL SELECT válido para Firebird 5.0 (somente leitura, sem comentários e sem ponto e vírgula interno).',
            },
          },
          required: ['sql'],
        },
      });
    }
  }

  if (autoCadastroAtivo) {
    declarations.push({
      name: 'gerar_link_autocadastro_cliente',
      description:
        'Gera o card interativo com o link oficial de auto-cadastro de clientes da empresa para copiar ou compartilhar no WhatsApp. Use quando o usuário pedir o link de cadastro de cliente ou quiser cadastrar um novo cliente via link.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    });
  }

  // Expõe parâmetros de filial nas tools apenas quando multi-filial ativo e usuário tem 2+ filiais permitidas
  const canChooseBranchInTools = Boolean(
    branchScope && branchScope.multiBranchEnabled && branchScope.permittedBranches.length > 1
  );
  if (canChooseBranchInTools && branchScope) {
    const branchDesc = branchScope.permittedBranches
      .map((b) => `${b.codfilial} (${b.label})`)
      .join(', ');
    const toolsWithGrouping = new Set([
      'consultar_resumo_vendas',
      'consultar_fluxo_financeiro',
      'consultar_extratos_formas_pagamento',
    ]);
    for (const decl of declarations) {
      if (!BRANCH_SCOPED_TOOLS.has(decl.name) || decl.name === 'consultar_vendedores_erp') continue;
      if (!decl.parameters) decl.parameters = { type: Type.OBJECT, properties: {} };
      if (!decl.parameters.properties) decl.parameters.properties = {};
      decl.parameters.properties.codFilial = {
        type: Type.INTEGER,
        description: `Opcional: filtra uma única filial específica quando o usuário citar na pergunta (opções: ${branchDesc}).`,
      };
      decl.parameters.properties.escopoFilial = {
        type: Type.STRING,
        description:
          "Opcional: informe 'todas' quando o usuário estiver filtrado em uma filial mas pedir explicitamente consolidado ou comparação entre todas as filiais.",
      };
      if (toolsWithGrouping.has(decl.name)) {
        decl.parameters.properties.agruparPorFilial = {
          type: Type.BOOLEAN,
          description:
            'Quando true em consultas consolidadas (Todas as filiais), retorna também o detalhamento por filial. Use false quando filtrar apenas 1 filial.',
        };
      }
    }
  }

  return [{ functionDeclarations: declarations }];
}

// Cache em memória para perguntas repetidas (TTL: 3 minutos) - 0 chamadas extras no plano gratuito
export interface CopilotResponse {
  role: 'assistant';
  content: string;
  mode?: CopilotMode;
  tableData?: any[];
  blocks?: ChatContentBlock[];
  suggestedQuestions?: string[];
  toolsUsed?: string[];
}

interface CacheEntry {
  response: CopilotResponse;
  timestamp: number;
}

const queryCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 3 * 60 * 1000;

function normalizeQuery(companyId: string, text: string): string {
  return `${companyId}:${text.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

function getFromCache(cacheKey: string): CopilotResponse | null {
  const entry = queryCache.get(cacheKey);
  if (entry) {
    if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
      console.log(`[Cache Hit] Resposta servida da memória: ${cacheKey}`);
      return entry.response;
    }
    queryCache.delete(cacheKey);
  }
  return null;
}

function saveToCache(cacheKey: string, response: CopilotResponse) {
  if (queryCache.size > 100) {
    const now = Date.now();
    for (const [k, v] of queryCache.entries()) {
      if (now - v.timestamp >= CACHE_TTL_MS) {
        queryCache.delete(k);
      }
    }
  }
  queryCache.set(cacheKey, { response, timestamp: Date.now() });
}

export interface ToolOutputEnvelope {
  totalRegistros: number;
  exibindo: number;
  truncado: boolean;
  aviso?: string;
  visualizacaoNaTela?: string;
  totaisExatosDasLinhasRetornadas?: Record<string, number>;
  dados: any;
}

/**
 * Calcula somas exatas de colunas aditivas (em agrupamentos completos sem truncamento por FIRST N)
 * e percentuais/taxas derivados (também em linhas âncora únicas) para eliminar erros de aritmética mental pelo LLM.
 */
function computeExactColumnTotals(
  rows: Array<Record<string, any>>,
  rawSql: string
): { totals?: Record<string, number>; hitFirstLimit: boolean; firstLimit?: number } {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { hitFirstLimit: false };
  }
  const firstMatch = /\bFIRST\s+(\d+)\b/i.exec(rawSql || '');
  const firstLimit = firstMatch ? Number(firstMatch[1]) : undefined;
  const hitFirstLimit = Boolean(rows.length >= 2 && firstLimit && rows.length >= firstLimit);
  if (hitFirstLimit) {
    return { hitFirstLimit: true, firstLimit };
  }

  const nonAdditiveKeyRe =
    /(PCT|PERC|TAXA|MARGEM|MARKUP|MEDI[OA]|TICKET|DIAS|HORA|ANO|MES|DIA|PRECO|UNIT|COD|ID|SEQ|RANK|POS|INDICE|FATOR|CUSTO_ANT|CUSTO_NOVO|VALORANTERIOR|NOVOVALOR)/i;
  const additiveKeyRe =
    /(TOTAL|VALOR|QTD|QUANT|CONV|VEND|COMPRA|DEVOL|SALDO|LUCRO|CUSTO|DESC|ENTRADA|SAIDA|TITULO|ORC|PEDIDO|MOV|ITEM|ITENS|EST)/i;

  const keys = Object.keys(rows[0] || {});
  const totals: Record<string, number> = {};
  const singleRow = rows.length === 1;
  for (const k of keys) {
    if (nonAdditiveKeyRe.test(k) || !additiveKeyRe.test(k)) continue;
    let sum = 0;
    let numericCount = 0;
    for (const r of rows) {
      const val = r?.[k];
      if (typeof val === 'number' && Number.isFinite(val)) {
        sum += val;
        numericCount++;
      }
    }
    if ((singleRow && numericCount === 1) || (!singleRow && numericCount >= 2)) {
      totals[k] = Number(sum.toFixed(2));
    }
  }

  const findVal = (patterns: RegExp[]): number | undefined => {
    for (const pat of patterns) {
      const key = Object.keys(totals).find((k) => pat.test(k));
      if (key !== undefined) return totals[key];
    }
    return undefined;
  };

  const derivedRatios: Record<string, number> = {};
  const totOrcQtd = findVal([/^(TOTAL_ORCAMENTOS|QTD_ORC|TOT_ORC)$/i]);
  const convQtd = findVal([/^(CONVERTIDOS|ORCAMENTOS_CONVERTIDOS|QTD_CONV|CONV_QTD)$/i]);
  if (totOrcQtd && totOrcQtd > 0 && convQtd !== undefined) {
    derivedRatios.TAXA_CONVERSAO_QTD_PCT = Number(((convQtd / totOrcQtd) * 100).toFixed(2));
  }
  const totOrcVal = findVal([/^(VALOR_ORCAMENTOS|VALOR_ORC|VAL_ORC)$/i]);
  const convVal = findVal([/^(VALOR_CONVERTIDO|VALOR_CONV|VAL_CONV)$/i]);
  if (totOrcVal && totOrcVal > 0 && convVal !== undefined) {
    derivedRatios.TAXA_CONVERSAO_VALOR_PCT = Number(((convVal / totOrcVal) * 100).toFixed(2));
  }
  const vendaLiq = findVal([/^(VENDA_LIQ|VENDA_LIQUIDA|TOTAL_VENDAS|FATURAMENTO_LIQUIDO)$/i]);
  const custoTot = findVal([/^(CUSTO_TOTAL|CUSTO_UNITARIO_TOTAL|CUSTO_ATUAL)$/i]);
  if (vendaLiq && vendaLiq > 0 && custoTot && custoTot > 0) {
    const lucro = vendaLiq - custoTot;
    derivedRatios.LUCRO_BRUTO_EXATO = Number(lucro.toFixed(2));
    derivedRatios.MARGEM_BRUTA_SOBRE_VENDA_PCT = Number(((lucro / vendaLiq) * 100).toFixed(2));
    derivedRatios.MARKUP_SOBRE_CUSTO_PCT = Number(((lucro / custoTot) * 100).toFixed(2));
  }
  const devolVal = findVal([/^(TOTAL_DEVOLUCOES|TOTAL_DEV|VALOR_DEVOLVIDO)$/i]);
  if (vendaLiq && vendaLiq > 0 && devolVal !== undefined) {
    derivedRatios.INDICE_DEVOLUCAO_PCT = Number(((devolVal / vendaLiq) * 100).toFixed(2));
  }

  if (singleRow) {
    return {
      totals: Object.keys(derivedRatios).length > 0 ? derivedRatios : undefined,
      hitFirstLimit: false,
      firstLimit,
    };
  }

  const merged = { ...totals, ...derivedRatios };
  return {
    totals: Object.keys(merged).length > 0 ? merged : undefined,
    hitFirstLimit: false,
    firstLimit,
  };
}

/** Remove vazamentos acidentais de flags/colunas técnicas entre parênteses no texto final para o usuário. */
function sanitizeBusinessProse(text: string): string {
  if (!text) return text;
  return text
    .replace(/\s*\(\s*`?BLOQVENDA\s*=\s*'?[TF]'?`?\s*\)/gi, '')
    .replace(/`BLOQVENDA\s*=\s*'?T'?`/gi, 'bloqueio comercial ativo')
    .replace(/`BLOQVENDA\s*=\s*'?F'?`/gi, 'crédito liberado')
    .trim();
}

// Sanitização e projeção de dados para economizar tokens sem truncamento silencioso
function sanitizeRows(data: any, maxRows: number = 6): any {
  if (!Array.isArray(data)) {
    return data;
  }
  const limited = data.slice(0, maxRows);
  return limited.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v !== null && v !== undefined && v !== '') {
        if (Array.isArray(v)) {
          clean[k] = sanitizeRows(v, 5);
        } else {
          clean[k] = typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(2)) : v;
        }
      }
    }
    return clean;
  });
}

export function formatToolOutputForModel(data: any, maxRows: number = 6): ToolOutputEnvelope {
  if (Array.isArray(data)) {
    const totalRegistros = data.length;
    const exibindo = Math.min(totalRegistros, maxRows);
    const truncado = totalRegistros > maxRows;
    const dados = sanitizeRows(data, maxRows);

    if (totalRegistros === 0) {
      return {
        totalRegistros: 0,
        exibindo: 0,
        truncado: false,
        aviso:
          'Nenhum registro encontrado no sistema para os filtros informados. Informe claramente ao usuário que não houve resultados e NÃO invente nem estime valores.',
        dados: [],
      };
    }

    return {
      totalRegistros,
      exibindo,
      truncado,
      ...(truncado
        ? {
            aviso: `Mostrando apenas os primeiros ${exibindo} de ${totalRegistros} registros encontrados. Nunca afirme que existem apenas ${exibindo} registros nem some apenas os itens listados como se fossem o total geral.`,
          }
        : {}),
      dados,
    };
  }

  return {
    totalRegistros: data ? 1 : 0,
    exibindo: data ? 1 : 0,
    truncado: false,
    dados: data,
  };
}

export type ExtratoTipoOperacao = 'entradas' | 'saidas' | 'todos';

export interface NormalizedExtratoConsolidated {
  consolidado: true;
  tipoOperacao: ExtratoTipoOperacao;
  totalEntradas: number;
  totalSaidas: number;
  saldoLiquido: number;
  qtdEntradas: number;
  qtdSaidas: number;
  totalTransferencias?: number;
  qtdTransferencias?: number;
  formas: Array<{
    codforma: string;
    nomeForma: string;
    entradas: number;
    saidas: number;
    saldoLiquido: number;
    qtdEntradas: number;
    qtdSaidas: number;
  }>;
}

export function normalizeExtratosTipoOperacao(raw?: string): ExtratoTipoOperacao {
  const clean = String(raw || 'entradas').trim().toLowerCase();
  if (clean === 'saidas' || clean === 'saida' || clean === 'pagamentos' || clean === 's') {
    return 'saidas';
  }
  if (clean === 'todos' || clean === 'ambos' || clean === 'resumo' || clean === 'geral' || clean === 'all') {
    return 'todos';
  }
  return 'entradas';
}

export function normalizeExtratosForCopilot(
  rows: any[],
  tipoOperacao: ExtratoTipoOperacao,
  consolidado: boolean
): NormalizedExtratoConsolidated | any[] {
  const safeRows = Array.isArray(rows) ? rows : [];

  const classifyRow = (row: any) => {
    const tipoRow = String(row.TIPO || 'D').trim().toUpperCase();
    const rawVal = Number(row.TOTAL_VALOR ?? row.TOTAL_RECEBIDO ?? row.VALOR ?? 0);
    const isTransferencia = tipoRow === 'T';
    const isSaidaReal = !isTransferencia && (tipoRow !== 'D' || rawVal < 0);
    const isEntrada = !isTransferencia && !isSaidaReal;
    return { tipoRow, rawVal, isTransferencia, isSaidaReal, isEntrada };
  };

  const filtered = safeRows.filter((row) => {
    const { isSaidaReal, isEntrada } = classifyRow(row);
    if (tipoOperacao === 'entradas') return isEntrada;
    if (tipoOperacao === 'saidas') return isSaidaReal;
    return true;
  });

  if (!consolidado) {
    return filtered.map((row) => {
      const { rawVal, isTransferencia, isSaidaReal } = classifyRow(row);
      return {
        ...row,
        OPERACAO: isTransferencia ? 'Transferência' : isSaidaReal ? 'Saída' : 'Entrada',
        VALOR_ABS: Number(Math.abs(rawVal).toFixed(2)),
        DATA_STR: row.DATA ? String(row.DATA).split('T')[0] : '',
      };
    });
  }

  let totalEntradas = 0;
  let totalSaidas = 0;
  let totalTransferencias = 0;
  let qtdEntradas = 0;
  let qtdSaidas = 0;
  let qtdTransferencias = 0;

  const map = new Map<
    string,
    {
      codforma: string;
      nomeForma: string;
      entradas: number;
      saidas: number;
      qtdEntradas: number;
      qtdSaidas: number;
    }
  >();

  for (const row of filtered) {
    const { rawVal, isTransferencia, isSaidaReal } = classifyRow(row);
    const cod = String(row.CODFORMA || '').trim();
    const nome = String(row.NOME_FORMA || 'Não identificado').trim();
    const qtd = Number(row.QTD_LANCAMENTOS ?? row.QTD_RECEBIMENTOS ?? 0);
    const absVal = Math.abs(rawVal);

    if (isTransferencia) {
      totalTransferencias += absVal;
      qtdTransferencias += qtd;
      continue;
    }

    const key = cod || 'SEM_FORMA';
    const curr = map.get(key) || {
      codforma: cod,
      nomeForma: nome,
      entradas: 0,
      saidas: 0,
      qtdEntradas: 0,
      qtdSaidas: 0,
    };

    if (isSaidaReal) {
      totalSaidas += absVal;
      qtdSaidas += qtd;
      curr.saidas += absVal;
      curr.qtdSaidas += qtd;
    } else {
      totalEntradas += absVal;
      qtdEntradas += qtd;
      curr.entradas += absVal;
      curr.qtdEntradas += qtd;
    }
    map.set(key, curr);
  }

  const formas = Array.from(map.values())
    .map((f) => ({
      ...f,
      entradas: Number(f.entradas.toFixed(2)),
      saidas: Number(f.saidas.toFixed(2)),
      saldoLiquido: Number((f.entradas - f.saidas).toFixed(2)),
    }))
    .sort((a, b) => {
      if (tipoOperacao === 'saidas') return b.saidas - a.saidas;
      if (tipoOperacao === 'entradas') return b.entradas - a.entradas;
      return b.entradas + b.saidas - (a.entradas + a.saidas);
    });

  return {
    consolidado: true,
    tipoOperacao,
    totalEntradas: Number(totalEntradas.toFixed(2)),
    totalSaidas: Number(totalSaidas.toFixed(2)),
    saldoLiquido: Number((totalEntradas - totalSaidas).toFixed(2)),
    qtdEntradas,
    qtdSaidas,
    ...(totalTransferencias > 0
      ? {
          totalTransferencias: Number(totalTransferencias.toFixed(2)),
          qtdTransferencias,
        }
      : {}),
    formas,
  };
}

const EXACT_COLUMN_LABELS: Record<string, string> = {
  CODPRD: 'Código',
  CODIGOREDUZIDO: 'Cód. reduzido',
  CODCFO: 'Código',
  CODVEN: 'Cód. vendedor',
  CODVEN1: 'Cód. vendedor',
  CODFILIAL: 'Filial',
  NUMEROMOV: 'Documento',
  NUMERODOCUMENTO: 'Documento',
  DESCRICAO: 'Descrição',
  NOME_CLIENTE: 'Cliente',
  NOMECFO: 'Cliente / Fornecedor',
  CLIENTE: 'Cliente',
  FORNECEDOR: 'Fornecedor',
  NOME_FORNECEDOR: 'Fornecedor',
  VENDEDOR: 'Vendedor',
  NOME_VENDEDOR: 'Vendedor',
  DATAEMISSAO: 'Emissão',
  DATAVENCIMENTO: 'Vencimento',
  DATAALTERACAO: 'Data alteração',
  DATA_ALTERACAO: 'Data alteração',
  DATABASEPRECO1: 'Últ. reajuste',
  DATA_REAJUSTE: 'Últ. reajuste',
  DTULTIMAVENDA: 'Última venda',
  DTULTIMACOMPRA: 'Última compra',
  PRECO1: 'Preço de venda',
  PRECO2: 'Preço tabela 2',
  PRECO_VENDA: 'Preço de venda',
  PRECO_ATUAL: 'Preço atual',
  PRECOATUAL: 'Preço atual',
  PRECOUNITARIO: 'Preço unitário',
  CUSTOUNITARIO: 'Custo atual',
  CUSTO_UNITARIO: 'Custo atual',
  CUSTO_ATUAL: 'Custo atual',
  CUSTO_NOVO: 'Custo novo',
  NOVOVALOR: 'Custo novo',
  VALORANTERIOR: 'Custo anterior',
  CUSTO_ANTERIOR: 'Custo anterior',
  CUSTO_ANT: 'Custo anterior',
  CUSTOMEDIO: 'Custo médio',
  CUSTO_MEDIO: 'Custo médio',
  ULTPRECOCOMPRA: 'Últ. custo compra',
  SALDOGERALFISICO: 'Estoque',
  SALDOFISICO1: 'Estoque',
  SALDO_FISICO: 'Estoque',
  SALDO: 'Saldo',
  ESTOQUE: 'Estoque',
  ESTOQUE_ATUAL: 'Estoque',
  VARIACAO_PCT: 'Variação',
  VARIACAO_PERC: 'Variação',
  PERC_VARIACAO: 'Variação',
  PERC_ALTA: 'Alta de custo',
  ALTA_PCT: 'Alta',
  AUMENTO_PCT: 'Aumento',
  PERC_AUMENTO: 'Aumento',
  MARGEM_PCT: 'Margem',
  MARGEM_BRUTA: 'Margem bruta',
  MARGEM_BRUTA_PCT: 'Margem bruta',
  MARGEM_ATUAL: 'Margem atual',
  MARGEM_ATUAL_PCT: 'Margem atual',
  MARGEM_ANTERIOR: 'Margem ant.',
  MARGEM_ANT_PCT: 'Margem ant.',
  MARKUP: 'Markup',
  MARKUP_PCT: 'Markup',
  LUCRO_BRUTO: 'Lucro bruto',
  LUCRO: 'Lucro',
  VALORLIQUIDO: 'Valor líquido',
  VALOR_LIQUIDO: 'Valor líquido',
  VALORBRUTO: 'Valor bruto',
  VALOR_BRUTO: 'Valor bruto',
  VALORDESC: 'Desconto',
  DESCONTO: 'Desconto',
  VALORABERTO: 'Em aberto',
  VALOR_ABERTO: 'Em aberto',
  TICKET_MEDIO: 'Ticket médio',
  COBERTURA_DIAS: 'Cobertura (dias)',
  DIAS_COBERTURA: 'Cobertura (dias)',
  DIAS_ATRASO: 'Atraso (dias)',
  ATRASO_MEDIO: 'Atraso médio (dias)',
  DIAS_SEM_VENDA: 'Dias sem venda',
  DIAS_PARADO: 'Dias parado',
};

const COLUMN_WORD_MAP: Record<string, string> = {
  pct: '%',
  perc: '%',
  porc: '%',
  qtd: 'Qtd.',
  quant: 'Qtd.',
  vlr: 'Valor',
  val: 'Valor',
  ant: 'Anterior',
  ult: 'Últ.',
  med: 'Médio',
  liq: 'Líquido',
  desc: 'Desconto',
  dev: 'Devol.',
  devol: 'Devol.',
  prod: 'Produto',
  cli: 'Cliente',
  forn: 'Fornecedor',
  vend: 'Vendedor',
  orc: 'Orç.',
  fat: 'Faturamento',
  est: 'Estoque',
  cod: 'Cód.',
  num: 'Nº',
  dt: 'Data',
  rs: '(R$)',
};

function humanizeColumnLabel(key: string, allKeys: string[] = []): string {
  const upper = key.trim().toUpperCase();
  if (upper === 'NOMEFANTASIA') {
    const upperAll = allKeys.map((k) => k.trim().toUpperCase());
    if (upperAll.includes('CODPRD') || upperAll.some((k) => k.includes('CUSTO') || k.includes('PRECO') || k.includes('ESTOQUE'))) {
      return 'Produto';
    }
    if (upperAll.includes('CODCFO')) {
      return 'Cliente / Fornecedor';
    }
    return 'Nome';
  }

  if (EXACT_COLUMN_LABELS[upper]) {
    return EXACT_COLUMN_LABELS[upper];
  }

  const tokens = key
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .split(/[_\s]+/)
    .filter(Boolean);

  if (tokens.length === 0) return key;

  return tokens
    .map((rawToken, idx) => {
      const lower = rawToken.toLowerCase();
      if (COLUMN_WORD_MAP[lower]) {
        return COLUMN_WORD_MAP[lower];
      }
      if (idx === 0) {
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      }
      return lower;
    })
    .join(' ');
}

function inferColumnFormat(
  key: string,
  rows: Array<Record<string, any>>
): 'currency' | 'number' | 'percent' | 'date' | 'text' {
  const sampleValues = rows
    .map((r) => r[key])
    .filter((v) => v !== null && v !== undefined && v !== '');

  if (sampleValues.length === 0) return 'text';

  const allNumeric = sampleValues.every((v) => typeof v === 'number' && Number.isFinite(v));
  const upperKey = key.toUpperCase();

  if (allNumeric) {
    const explicitlyMonetary = /(?:_RS|_REAIS|\bVALOR\b|\bVLR\b|VALOR_|_VALOR|CAPITAL|IMOBILIZADO|FATURAMENTO|RECEITA|LUCRO)/.test(
      upperKey
    );
    const looksLikePercent =
      /(?:PCT|PERC|PORC|TAXA|INDICE|PARTICIPACAO|CONVERSAO|AFINIDADE|MARGEM|MARKUP|VARIACAO|AUMENTO|ALTA|REDUCAO|CRESCIMENTO)/.test(
        upperKey
      );
    if (looksLikePercent && !explicitlyMonetary) {
      return 'percent';
    }

    const looksLikeCount =
      /(?:QTD|QUANT|COUNT|TOTAL_VENDAS|TOTAL_COMPRAS|TOTAL_TITULOS|TOTAL_PRODUTOS|PEDIDOS|VEZES|DIAS|DIA|MES|ANO|HORA|RANK|POSICAO|NSEQ|IDMOV|IDLAN|OCORRENCIAS|ITENS|SALDO|ESTOQUE|COBERTURA|PARCELAS|CODFILIAL|CODVEN)/.test(
        upperKey
      );
    const looksLikeCurrency =
      /(?:VALOR|VLR|FATURAMENTO|RECEITA|BRUTO|LIQUIDO|DESCONTO|TICKET|PRECO|CUSTO|LUCRO|ENTRADA|SAIDA|ABERTO|VENCIDO|TOTAL_PAGO|TOTAL_RECEBIDO|CAPITAL|PARADO|IMOBILIZADO|COMPRA|DEVOLUCAO|COMISSAO|FRETE|DIFERENCA|NOVOVALOR|VALORANTERIOR)/.test(
        upperKey
      );
    if (looksLikeCurrency && (!looksLikeCount || explicitlyMonetary)) {
      return 'currency';
    }
    return 'number';
  }

  const allDates = sampleValues.every(
    (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(v.trim())
  );
  if (allDates) return 'date';

  return 'text';
}

export function buildBlocksForAnalyticalSql(rows: Array<Record<string, any>>): ChatContentBlock[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const first = rows[0];
  if (!first || typeof first !== 'object') return [];

  const keys = Object.keys(first)
    .filter((k) => rows.some((r) => r[k] !== null && r[k] !== undefined && r[k] !== ''))
    .slice(0, 8);

  if (keys.length === 0) return [];

  const columns = keys.map((key) => ({
    key,
    label: humanizeColumnLabel(key, keys),
    format: inferColumnFormat(key, rows),
  }));

  // Se houver exatamente 2 colunas (1 rótulo textual + 1 valor numérico) e 2..12 linhas, renderiza gráfico de barras
  if (columns.length === 2 && rows.length >= 2 && rows.length <= 12) {
    const textCol = columns.find((c) => c.format === 'text' || c.format === 'date');
    const numCol = columns.find((c) => c.format === 'currency' || c.format === 'number');
    if (textCol && numCol) {
      const items = rows
        .map((r) => ({
          label: toShortLabel(String(r[textCol.key] ?? '—'), 40),
          value: Number(r[numCol.key] || 0),
        }))
        .filter((item) => Number.isFinite(item.value) && item.value > 0);

      if (items.length >= 2) {
        return [
          {
            type: 'chart_bar',
            title: `${numCol.label} por ${textCol.label.toLowerCase()}`,
            subtitle: 'Resultado da análise avançada',
            valueFormat: numCol.format === 'currency' ? 'currency' : 'number',
            items,
          },
        ];
      }
    }
  }

  return [
    {
      type: 'table',
      title: 'Resultado da análise avançada',
      columns,
      rows: rows.slice(0, 20),
    },
  ];
}

interface AnalyticalAuditState {
  queriesCount: number;
  totalTimeMs: number;
  truncated: boolean;
  tables: Set<string>;
  periodStart?: string;
  periodEnd?: string;
  relativeDays?: number;
  baseSummary?: string;
  vendedorFilter?: string;
  filialFilter?: string;
  caixaFilter?: string;
  usedSales: boolean;
  usedQuotes: boolean;
  usedCost: boolean;
  usedHistoricalItemCost: boolean;
  usedAvgCost: boolean;
  usedReturns: boolean;
  usedPurchases: boolean;
  usedPurchaseReturns: boolean;
  usedStockActiveFilter: boolean;
  usedTransfersExclusion: boolean;
  usedCardFees: boolean;
  usedFlanOfficialFilters: boolean;
  usedFlanReceberOnly: boolean;
  usedFlanNoCheque: boolean;
}

function formatAuditDateBr(iso?: string): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function subtractDaysIso(baseIso: string, days: number): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIso.trim());
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function extractSqlPeriodForAudit(
  sql: string,
  todayIso: string
): { start?: string; end?: string; relativeDays?: number } {
  const upper = sql.toUpperCase();
  const betweenMatch = /BETWEEN\s+(?:DATE\s+)?'(\d{4}-\d{2}-\d{2})'\s+AND\s+(?:DATE\s+)?'(\d{4}-\d{2}-\d{2})'/.exec(upper);
  if (betweenMatch) {
    return { start: betweenMatch[1], end: betweenMatch[2] };
  }
  const relMatch = /DATEADD\s*\(\s*-(\d+)\s+DAY\s+TO\s+CURRENT_DATE\s*\)/.exec(upper);
  if (relMatch) {
    const days = Number(relMatch[1]);
    return {
      start: subtractDaysIso(todayIso, days),
      end: todayIso,
      relativeDays: days,
    };
  }
  const gteMatch = />=\s*(?:DATE\s+)?'(\d{4}-\d{2}-\d{2})'/.exec(upper);
  const lteMatch = /<=\s*(?:DATE\s+)?'(\d{4}-\d{2}-\d{2})'/.exec(upper);
  if (gteMatch || lteMatch) {
    return {
      start: gteMatch?.[1],
      end: lteMatch?.[1] || todayIso,
    };
  }
  const yearMatch = /EXTRACT\s*\(\s*YEAR\s+FROM\s+[A-Z0-9_.]+\s*\)\s*=\s*(\d{4})/.exec(upper);
  if (yearMatch) {
    const yr = yearMatch[1];
    const currentYr = todayIso.slice(0, 4);
    return {
      start: `${yr}-01-01`,
      end: yr === currentYr ? todayIso : `${yr}-12-31`,
    };
  }
  return {};
}

function enrichAdvancedBlocks(
  blocks: ChatContentBlock[],
  toolOutputs: Map<string, any[]>
): ChatContentBlock[] {
  const resumoRows = toolOutputs.get('consultar_resumo_vendas');
  const resumoTotal =
    Array.isArray(resumoRows) && resumoRows[0]
      ? Number(
          resumoRows[0].FATURAMENTO_LIQUIDO ??
            resumoRows[0].VALOR_LIQUIDO ??
            resumoRows[0].TOTAL_ORCAMENTOS ??
            0
        )
      : 0;

  const ordersRows = toolOutputs.get('consultar_pedidos_orcamentos');
  const ordersAllSum =
    Array.isArray(ordersRows) && ordersRows.length > 0 && ordersRows.length < 200
      ? ordersRows.reduce((acc: number, r: any) => acc + Number(r?.VALORLIQUIDO || 0), 0)
      : 0;

  const denominator = resumoTotal > 0 ? resumoTotal : ordersAllSum;

  return blocks.map((block) => {
    if (block.type !== 'record_list') return block;

    const enrichedItems =
      block.ranked && denominator > 0
        ? block.items.map((item) => {
            if (item.valueFormat === 'number' || item.value <= 0) return item;
            const pct = Number(((item.value / denominator) * 100).toFixed(1));
            return pct > 0 && pct <= 100 ? { ...item, sharePercent: pct } : item;
          })
        : block.items;

    // No Modo Avançada, remove o rodapé "Subtotal (...)" redundante com a tese de abertura
    const shouldDropFooter =
      Boolean(block.footer) &&
      (block.ranked || block.footer?.label?.toLowerCase().startsWith('subtotal'));

    if (shouldDropFooter) {
      const { footer: _removed, ...rest } = block;
      return { ...rest, items: enrichedItems };
    }
    return { ...block, items: enrichedItems };
  });
}

function buildAnalyticalCriteriaFooter(
  audit: AnalyticalAuditState,
  company?: CompanyDTO,
  branchNameMap?: Map<number, string>
): ChatContentBlock | null {
  if (audit.queriesCount <= 0) return null;

  const items: Array<{ label: string; value: string }> = [];

  // 1. Período real analisado (datas exatas)
  const startBr = formatAuditDateBr(audit.periodStart);
  const endBr = formatAuditDateBr(audit.periodEnd);
  if (startBr && endBr) {
    const periodVal =
      startBr === endBr
        ? startBr
        : audit.relativeDays
          ? `Últimos ${audit.relativeDays} dias (${startBr} a ${endBr})`
          : `${startBr} a ${endBr}`;
    items.push({ label: 'Período analisado', value: periodVal });
  } else if (startBr) {
    items.push({ label: 'Período analisado', value: `A partir de ${startBr}` });
  } else if (endBr) {
    items.push({ label: 'Período analisado', value: `Até ${endBr}` });
  }

  // 2. Base avaliada (volume real + ordenação/filtros de entidade)
  const baseParts: string[] = [];
  if (audit.baseSummary) {
    baseParts.push(audit.baseSummary);
  }
  if (audit.filialFilter) {
    const cod = Number(audit.filialFilter);
    const label =
      Number.isInteger(cod) && cod > 0 ? branchNameMap?.get(cod) : undefined;
    baseParts.push(label || `Filial ${audit.filialFilter}`);
  }
  if (audit.vendedorFilter) {
    baseParts.push(`Vendedor ${audit.vendedorFilter}`);
  }
  if (audit.caixaFilter) {
    baseParts.push(`Caixa ${audit.caixaFilter}`);
  }
  if (baseParts.length > 0) {
    items.push({ label: 'Base avaliada', value: baseParts.join(' · ') });
  }

  // 3. Regras concretas de cálculo e filtros aplicados (100% neutro, sem jargão técnico nem texto genérico)
  const regras: string[] = [];
  if (audit.usedSales) {
    regras.push('Valor líquido após descontos');
    regras.push('Canceladas excluídas');
    if (audit.usedReturns) {
      regras.push('Devoluções abatidas');
    } else {
      regras.push('Sem abatimento de devoluções');
    }
  } else if (audit.usedQuotes) {
    regras.push('Orçamentos válidos (cancelados excluídos)');
  }

  if (audit.usedPurchases) {
    if (!audit.usedSales && !audit.usedQuotes) {
      regras.push('Canceladas excluídas');
    }
    regras.push(
      audit.usedPurchaseReturns
        ? 'Compras de mercadoria abatendo devoluções ao fornecedor'
        : 'Somente compras de mercadoria'
    );
  }

  if (audit.tables.has('TPRODUTO') && audit.usedStockActiveFilter) {
    regras.push('Produtos físicos ativos (sem duplicar fracionados)');
    if (audit.usedPurchases && !audit.usedSales) {
      regras.push('Compras recentes isoladas');
    }
  }

  if (audit.tables.has('FLAN')) {
    regras.push(audit.usedFlanReceberOnly ? 'Títulos a receber' : 'Títulos financeiros');
    const excl: string[] = ['cancelados', 'refaturados'];
    if (audit.usedFlanOfficialFilters) {
      excl.push('previsões e vales');
    }
    if (audit.usedFlanNoCheque) {
      excl.push('cheques vinculados');
    }
    regras.push(`Excluindo ${excl.join(', ')}`);
  }

  if (audit.tables.has('FEXTRATO')) {
    regras.push('Contas ativas (cancelados excluídos)');
    if (audit.usedTransfersExclusion) {
      regras.push('Transferências internas entre contas isoladas');
    }
    if (audit.usedCardFees) {
      regras.push('Taxas de cartão incluídas nas saídas');
    }
  }

  if (regras.length > 0) {
    items.push({ label: 'Regras do cálculo', value: Array.from(new Set(regras)).join(' · ') });
  }

  // 4. Base de custo ou preço (100% neutro — sem nome de relatório/tela do ERP)
  if (audit.usedCost) {
    const costLabel = audit.usedAvgCost
      ? 'Custo Médio do cadastro'
      : audit.usedHistoricalItemCost
        ? 'Custo Unitário histórico do movimento'
        : 'Custo Unitário Atual do cadastro';
    items.push({
      label: 'Base de custo',
      value: audit.usedSales ? `${costLabel} · Margem s/ venda e Markup s/ custo` : costLabel,
    });
  } else if (audit.tables.has('TPRODUTO')) {
    const priceLabel =
      company?.businessRules?.itens?.tabelaPreco === 'PRECO2' ? 'Tabela de Preço 2' : 'Tabela de Preço 1';
    items.push({ label: 'Base de preço', value: priceLabel });
  }

  if (audit.truncated) {
    items.push({
      label: 'Recorte exibido',
      value: 'Listagem limitada aos principais registros; totais consolidados usam o período completo.',
    });
  }

  if (items.length === 0) return null;

  return {
    type: 'criteria_footer',
    title: 'Critérios do cálculo',
    items,
    meta: {
      queriesCount: audit.queriesCount,
      totalTimeMs: audit.totalTimeMs,
      truncated: audit.truncated,
    },
  };
}

function toShortLabel(raw: string, maxLen: number = 34): string {
  const clean = String(raw || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function formatShortDocNumber(raw?: unknown): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^\d+$/.test(clean)) {
    return clean.replace(/^0+(?=\d)/, '');
  }
  return clean;
}

export function describeRichBlocksForModel(blocks: ChatContentBlock[]): string | undefined {
  if (!blocks || blocks.length === 0) return undefined;

  const descriptions: string[] = [];
  for (const block of blocks) {
    if (block.type === 'record_list') {
      const count = block.items.length;
      const totalInfo =
        block.totalCount && block.totalCount > count
          ? `${count} de ${block.totalCount} registros`
          : `${count} ${count === 1 ? 'registro' : 'registros'}`;
      descriptions.push(
        `Lista visual "${block.title}" (${totalInfo}, com nome, documento/data e valor${block.footer ? ' + total exibido' : ''})`
      );
    } else if (block.type === 'chart_bar') {
      descriptions.push(
        `Gráfico de barras "${block.title}" (${block.items.length} ${block.items.length === 1 ? 'item' : 'itens'} com valores)`
      );
    } else if (block.type === 'kpi_summary') {
      const metricLabels = [
        block.primaryLabel,
        ...(block.secondaryMetrics || []).map((m) => m.label),
      ]
        .filter(Boolean)
        .join(', ');
      descriptions.push(`Card de indicadores "${block.title}" (${metricLabels})`);
    } else if (block.type === 'product_list') {
      descriptions.push(
        `Cards de produtos "${block.title || 'Produtos'}" (${block.items.length} ${block.items.length === 1 ? 'item' : 'itens'} com código, nome, preço e saldo)`
      );
    } else if (block.type === 'customer_list') {
      descriptions.push(
        `Cards de clientes "${block.title || 'Clientes'}" (${block.customers.length} ${block.customers.length === 1 ? 'cliente' : 'clientes'} com código, documento, cidade e WhatsApp)`
      );
    } else if (block.type === 'table') {
      const cols = block.columns.map((c) => c.label).join(', ');
      descriptions.push(
        `Tabela "${block.title || 'Resultados'}" (${block.rows.length} linhas; colunas: ${cols})`
      );
    } else if (block.type === 'registration_link') {
      descriptions.push(
        'Card interativo com o link oficial de auto-cadastro (botões Copiar link e WhatsApp)'
      );
    }
  }

  if (descriptions.length === 0) return undefined;
  return `${descriptions.join(' + ')} já exibido(s) automaticamente na interface abaixo da sua resposta. NÃO repita esses itens ou métricas em bullets/listas no texto; entregue apenas a conclusão direta e o insight principal em 1 a 2 linhas curtas.`;
}

function mapProductRows(
  rows: any[],
  itensConfig: ItensConfig,
  branchScope?: ResolvedBranchScope
): ItemProdutoDTO[] {
  return rows.slice(0, 8).map((row) => {
    const preco1 = Number(row.PRECO1 || 0);
    const preco2 = Number(row.PRECO2 || 0);
    const saldoFisico = Number(row.SALDO_FISICO ?? row.SALDOFISICO1 ?? 0);
    const saldoFiscal = Number(row.SALDO_FISCAL ?? row.SALDOFISICO2 ?? 0);
    const preco = itensConfig.tabelaPreco === 'PRECO2' ? preco2 : preco1;
    const saldo = itensConfig.exibirSaldoFisico !== false ? saldoFisico : saldoFiscal;
    const saldosPorFilial =
      Array.isArray(row.SALDOS_FILIAIS) && row.SALDOS_FILIAIS.length > 0
        ? row.SALDOS_FILIAIS.map((sf: any) => ({
            codfilial: Number(sf.CODFILIAL ?? sf.codfilial ?? 0),
            nomeFilial: getBranchLabel(Number(sf.CODFILIAL ?? sf.codfilial ?? 0), branchScope),
            saldoFisico: Number(sf.SALDO_FISICO ?? sf.saldoFisico ?? 0),
            saldoFiscal: Number(sf.SALDO_FISCAL ?? sf.saldoFiscal ?? 0),
          }))
        : undefined;

    return {
      codigo: String(row.CODIGO || row.CODPRD || '').trim(),
      nome: String(row.NOME || row.DESCRICAO || 'Item sem descrição').trim(),
      unidade: String(row.UNIDADE || 'UN').trim(),
      preco,
      preco1,
      preco2,
      saldo,
      saldoFisico,
      saldoFiscal,
      codigoBarras: row.CODIGO_BARRAS ? String(row.CODIGO_BARRAS).trim() : null,
      ...(saldosPorFilial ? { saldosPorFilial } : {}),
    };
  });
}

function mapCustomerRows(rows: any[]): CustomerErpDTO[] {
  return rows.slice(0, 8).map((row) => ({
    codcfo: String(row.CODCFO || '').trim(),
    nome: String(row.NOME || 'Cliente sem nome').trim(),
    nomeFantasia: String(row.NOMEFANTASIA || row.NOME || '').trim() || undefined,
    cpfCnpj: String(row.CGCCFO || '').trim(),
    telefone: row.TELEFONE ? String(row.TELEFONE).trim() : undefined,
    cidade: row.CIDADE ? String(row.CIDADE).trim() : undefined,
    uf: row.UF ? String(row.UF).trim() : undefined,
    ativo: row.ATIVO ? String(row.ATIVO).trim() : 'T',
  }));
}

function buildRichBlocksFromTool(
  toolName: string,
  args: Record<string, any>,
  queryData: any,
  company?: CompanyDTO,
  branchScope?: ResolvedBranchScope
): ChatContentBlock[] {
  const itensConfig: ItensConfig = company?.businessRules?.itens || {
    tabelaPreco: 'PRECO1',
    exibirSaldoFisico: true,
    exibirSaldoFiscal: false,
  };

  if (toolName === 'gerar_link_autocadastro_cliente' && company) {
    return [
      {
        type: 'registration_link',
        companySlug: company.slug,
        companyName: company.name,
        modo: company.businessRules?.cadastro_clientes?.modo || 'pre_aprovacao',
      },
    ];
  }

  if (!Array.isArray(queryData) || queryData.length === 0) {
    return [];
  }

  if (toolName === 'consultar_itens') {
    return [
      {
        type: 'product_list',
        title: `Produtos encontrados (${queryData.length})`,
        items: mapProductRows(queryData, itensConfig, branchScope),
        itensConfig,
      },
    ];
  }

  if (toolName === 'consultar_posicao_estoque') {
    const first = queryData[0];
    if (first && first.TOTAL_PRODUTOS_ATIVOS !== undefined) {
      return [
        {
          type: 'kpi_summary',
          title: 'Posição Geral de Estoque',
          primaryLabel: 'Produtos ativos',
          primaryValue: Number(first.TOTAL_PRODUTOS_ATIVOS || 0),
          isCurrency: false,
          secondaryMetrics: [
            { label: 'Com estoque', value: Number(first.PRODUTOS_COM_ESTOQUE || 0) },
            { label: 'Zerados', value: Number(first.PRODUTOS_ZERADOS || 0) },
            { label: 'Negativos', value: Number(first.PRODUTOS_NEGATIVOS || 0) },
            {
              label: 'Valor em venda',
              value: Number(first.VALOR_ESTOQUE_VENDA || 0),
              isCurrency: true,
            },
          ],
        },
      ];
    }
    const modeTitles: Record<string, string> = {
      zerado: 'Produtos com estoque zerado ou negativo',
      negativo: 'Produtos com estoque negativo',
      critico: 'Produtos em estoque crítico',
      valorizacao: 'Maior valor em estoque',
      maior_saldo: 'Maior saldo em estoque',
    };
    return [
      {
        type: 'product_list',
        title: modeTitles[String(args.modo || '').toLowerCase()] || 'Posição de estoque',
        items: mapProductRows(queryData, itensConfig),
        itensConfig,
      },
    ];
  }

  if (toolName === 'consultar_clientes_erp') {
    return [
      {
        type: 'customer_list',
        title: `Clientes encontrados (${queryData.length})`,
        customers: mapCustomerRows(queryData),
      },
    ];
  }

  if (toolName === 'consultar_historico_cliente') {
    const cli = queryData[0];
    if (!cli) return [];
    const blocks: ChatContentBlock[] = [
      {
        type: 'customer_list',
        title: 'Ficha do cliente',
        customers: mapCustomerRows([cli]),
      },
      {
        type: 'kpi_summary',
        title: 'Resumo de relacionamento',
        primaryLabel: 'Total comprado',
        primaryValue: Number(cli.VALOR_TOTAL || 0),
        isCurrency: true,
        secondaryMetrics: [
          { label: 'Compras', value: Number(cli.TOTAL_COMPRAS || 0) },
          { label: 'Ticket médio', value: Number(cli.TICKET_MEDIO || 0), isCurrency: true },
          ...(cli.ULTIMA_COMPRA
            ? [{ label: 'Última compra', value: String(cli.ULTIMA_COMPRA).split('T')[0] }]
            : []),
          ...(cli.VALOR_EM_ABERTO !== undefined
            ? [{ label: 'Em aberto', value: Number(cli.VALOR_EM_ABERTO || 0), isCurrency: true }]
            : []),
        ],
      },
    ];

    if (Array.isArray(cli.ULTIMAS_COMPRAS) && cli.ULTIMAS_COMPRAS.length > 0) {
      const recentPurchases = cli.ULTIMAS_COMPRAS.slice(0, 6);
      const sumPurchases = recentPurchases.reduce(
        (acc: number, row: any) => acc + Number(row.VALORLIQUIDO || 0),
        0
      );
      blocks.push({
        type: 'record_list',
        title: 'Últimas compras',
        totalCount: cli.ULTIMAS_COMPRAS.length,
        items: recentPurchases.map((row: any, idx: number) => {
          const shortDoc = formatShortDocNumber(row.NUMEROMOV);
          return {
            id: String(row.IDMOV || row.NUMEROMOV || idx),
            primary: shortDoc ? `Pedido #${shortDoc}` : 'Compra registrada',
            date: row.DATAEMISSAO ? String(row.DATAEMISSAO).split('T')[0] : undefined,
            value: Number(row.VALORLIQUIDO || 0),
            valueFormat: 'currency' as const,
          };
        }),
        ...(recentPurchases.length >= 2
          ? {
              footer: {
                label: `Total (${recentPurchases.length} recentes)`,
                value: Number(sumPurchases.toFixed(2)),
                isCurrency: true,
              },
            }
          : {}),
      });
    }
    return blocks;
  }

  if (toolName === 'consultar_vendas_por_mes') {
    const items = queryData
      .slice(0, 12)
      .map((row) => ({
        label: String(row.PERIODO || row.NOME_MES || `Mês ${row.MES}`),
        value: Number(row.FATURAMENTO_LIQUIDO ?? row.FATURAMENTO_TOTAL ?? 0),
        hint: `${Number(row.TOTAL_VENDAS || 0)} vendas`,
      }))
      .filter((item) => item.value > 0);

    if (items.length === 0) return [];
    return [
      {
        type: 'chart_bar',
        title: args.ordenarPor === 'mes' ? 'Evolução mensal de vendas' : 'Ranking de faturamento por mês',
        subtitle: args.ano ? `Ano ${args.ano}` : 'Valores líquidos faturados',
        valueFormat: 'currency',
        items,
      },
    ];
  }

  if (toolName === 'consultar_ranking_produtos') {
    const requestedLimit = Number(args.limite);
    const displayLimit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(Math.floor(requestedLimit), 15)
        : 8;
    const items = queryData.slice(0, displayLimit).map((row) => ({
      label: toShortLabel(String(row.DESCRICAO || row.CODPRD || 'Produto'), 42),
      value: Number(row.VALOR_TOTAL || 0),
      hint: `${Number(row.QTD_TOTAL || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${String(row.UNIDADE || 'un').toLowerCase()}`,
    }));
    if (items.length === 0) return [];
    return [
      {
        type: 'chart_bar',
        title: 'Top produtos por faturamento',
        subtitle: 'Contribuição em vendas no período',
        valueFormat: 'currency',
        items,
      },
    ];
  }

  if (toolName === 'consultar_ranking_clientes') {
    const requestedLimit = Number(args.limite);
    const displayLimit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(Math.floor(requestedLimit), 15)
        : 8;
    const items = queryData.slice(0, displayLimit).map((row) => ({
      label: toShortLabel(String(row.NOME_CLIENTE || row.CODCFO || 'Cliente'), 40),
      value: Number(row.VALOR_TOTAL || 0),
      hint: `${Number(row.TOTAL_COMPRAS || 0)} compras`,
    }));
    if (items.length === 0) return [];
    return [
      {
        type: 'chart_bar',
        title: 'Principais clientes',
        subtitle: 'Ranking por faturamento líquido',
        valueFormat: 'currency',
        items,
      },
    ];
  }

  if (toolName === 'consultar_extratos_formas_pagamento') {
    const consolidado = args.consolidado !== false;
    const tipoOp = normalizeExtratosTipoOperacao(args.tipoOperacao);
    const normalized = normalizeExtratosForCopilot(queryData, tipoOp, consolidado);

    if (!Array.isArray(normalized)) {
      if (normalized.formas.length === 0) return [];

      if (tipoOp === 'entradas') {
        const items = normalized.formas
          .slice(0, 8)
          .map((f) => ({
            label: toShortLabel(f.nomeForma, 34),
            value: f.entradas,
            hint: `${f.qtdEntradas} ${f.qtdEntradas === 1 ? 'entrada' : 'entradas'}`,
          }))
          .filter((i) => i.value > 0);
        if (items.length === 0) return [];
        return [
          {
            type: 'chart_bar',
            title: 'Entradas por forma de pagamento',
            subtitle: 'Lançamentos de entrada no caixa',
            valueFormat: 'currency',
            items,
          },
        ];
      }

      if (tipoOp === 'saidas') {
        const items = normalized.formas
          .slice(0, 8)
          .map((f) => ({
            label: toShortLabel(f.nomeForma, 34),
            value: f.saidas,
            hint: `${f.qtdSaidas} ${f.qtdSaidas === 1 ? 'saída' : 'saídas'}`,
          }))
          .filter((i) => i.value > 0);
        if (items.length === 0) return [];
        return [
          {
            type: 'chart_bar',
            title: 'Saídas por forma de pagamento',
            subtitle: 'Lançamentos de saída no caixa',
            valueFormat: 'currency',
            items,
          },
        ];
      }

      // Resumo completo (entradas + saídas + saldo líquido)
      const blocks: ChatContentBlock[] = [
        {
          type: 'kpi_summary',
          title: 'Extrato Consolidado do Caixa',
          primaryLabel: 'Saldo líquido no período',
          primaryValue: normalized.saldoLiquido,
          isCurrency: true,
          secondaryMetrics: [
            { label: 'Entradas', value: normalized.totalEntradas, isCurrency: true },
            { label: 'Saídas', value: normalized.totalSaidas, isCurrency: true },
            { label: 'Qtd. entradas', value: normalized.qtdEntradas },
            { label: 'Qtd. saídas', value: normalized.qtdSaidas },
            ...(normalized.totalTransferencias && normalized.totalTransferencias > 0
              ? [
                  {
                    label: 'Transf. fechamento',
                    value: normalized.totalTransferencias,
                    isCurrency: true,
                  },
                ]
              : []),
          ],
        },
      ];

      const chartItems = normalized.formas
        .slice(0, 10)
        .map((f) => ({
          label: toShortLabel(f.nomeForma, 34),
          value: f.entradas > 0 ? f.entradas : f.saidas,
          hint:
            f.saidas > 0
              ? `Entr.: R$ ${f.entradas.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} • Saíd.: R$ ${f.saidas.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
              : `${f.qtdEntradas} ${f.qtdEntradas === 1 ? 'entrada' : 'entradas'}`,
        }))
        .filter((i) => i.value > 0);

      if (chartItems.length > 0) {
        blocks.push({
          type: 'chart_bar',
          title: 'Movimentação por forma de pagamento',
          subtitle: 'Comparativo de entradas e saídas',
          valueFormat: 'currency',
          items: chartItems,
        });
      }
      return blocks;
    }

    if (normalized.length === 0) return [];
    const shownMovements = normalized.slice(0, 8);
    const sumMovements = shownMovements.reduce(
      (acc: number, row: any) => acc + Number(row.VALOR_ABS ?? Math.abs(Number(row.VALOR || 0))),
      0
    );
    return [
      {
        type: 'record_list',
        title:
          tipoOp === 'saidas'
            ? 'Saídas detalhadas do caixa'
            : tipoOp === 'entradas'
              ? 'Entradas detalhadas do caixa'
              : 'Extrato detalhado do caixa',
        totalCount: normalized.length,
        items: shownMovements.map((row: any, idx: number) => {
          const isSaida = row.OPERACAO === 'Saída';
          const historico = String(row.HISTORICO || '').trim();
          const forma = String(row.NOME_FORMA || '').trim();
          return {
            id: String(row.IDEXTRATO || row.IDLAN || idx),
            primary: historico || forma || 'Lançamento de caixa',
            secondary: historico && forma ? forma : undefined,
            date: row.DATA_STR || undefined,
            value: Number(row.VALOR_ABS ?? Math.abs(Number(row.VALOR || 0))),
            valueFormat: 'currency' as const,
            valueTone: tipoOp === 'todos' ? (isSaida ? 'negative' : 'positive') : 'default',
            ...(tipoOp === 'todos'
              ? {
                  badge: {
                    label: isSaida ? 'Saída' : 'Entrada',
                    tone: isSaida ? ('rose' as const) : ('emerald' as const),
                  },
                }
              : {}),
          };
        }),
        ...(tipoOp !== 'todos' && shownMovements.length >= 2
          ? {
              footer: {
                label:
                  normalized.length > shownMovements.length
                    ? `Subtotal (${shownMovements.length} exibidos)`
                    : `Total listado (${shownMovements.length})`,
                value: Number(sumMovements.toFixed(2)),
                isCurrency: true,
              },
            }
          : {}),
      },
    ];
  }

  if (toolName === 'executar_consulta_leitura_segura') {
    return buildBlocksForAnalyticalSql(queryData);
  }

  if (toolName === 'consultar_resumo_vendas') {
    const isOrcamento = String(args.tipoOperacao || '').toLowerCase().includes('orcamento');
    const { consolidated: row, porFilial } = aggregateSalesSummaryRows(
      queryData,
      isOrcamento,
      args,
      branchScope
    );
    if (!row) return [];
    const branchMetrics =
      porFilial.length > 1
        ? porFilial.map((b: any) => ({
            label: String(b.filial),
            value: Number(isOrcamento ? b.valorEmAberto : b.faturamentoLiquido),
            isCurrency: true,
          }))
        : [];
    if (isOrcamento) {
      return [
        {
          type: 'kpi_summary',
          title: 'Resumo de Orçamentos',
          primaryLabel: 'Pipeline em aberto',
          primaryValue: Number(row.FATURAMENTO_TOTAL || 0),
          isCurrency: true,
          secondaryMetrics: [
            { label: 'Em aberto', value: Number(row.TOTAL_VENDAS || 0) },
            { label: 'Faturados', value: Number(row.TOTAL_FATURADOS || 0) },
            { label: 'Valor faturado', value: Number(row.VALOR_FATURADOS || 0), isCurrency: true },
            ...(branchMetrics.length > 0
              ? branchMetrics
              : row.TOTAL_EMITIDOS !== undefined
                ? [{ label: 'Emitidos', value: Number(row.TOTAL_EMITIDOS || 0) }]
                : []),
          ],
        },
      ];
    }
    return [
      {
        type: 'kpi_summary',
        title: 'Resumo de Vendas',
        primaryLabel: 'Faturamento líquido',
        primaryValue: Number(row.FATURAMENTO_LIQUIDO ?? row.FATURAMENTO_TOTAL ?? 0),
        isCurrency: true,
        secondaryMetrics: [
          { label: 'Vendas', value: Number(row.TOTAL_VENDAS || 0) },
          { label: 'Ticket médio', value: Number(row.TICKET_MEDIO || 0), isCurrency: true },
          ...(branchMetrics.length > 0
            ? branchMetrics
            : [
                ...(row.FATURAMENTO_BRUTO !== undefined
                  ? [{ label: 'Valor bruto', value: Number(row.FATURAMENTO_BRUTO || 0), isCurrency: true }]
                  : []),
                ...(Number(row.TOTAL_DESCONTOS || 0) > 0
                  ? [{ label: 'Descontos', value: Number(row.TOTAL_DESCONTOS || 0), isCurrency: true }]
                  : []),
              ]),
        ],
      },
    ];
  }

  if (toolName === 'consultar_fluxo_financeiro') {
    const first = queryData[0];
    if (first && first.TOTAL_TITULOS !== undefined) {
      const agg = aggregateFinanceSummaryRows(queryData, args, branchScope);
      return [
        {
          type: 'chart_bar',
          title: 'Fluxo financeiro em aberto',
          subtitle: 'Comparativo a receber vs. a pagar',
          valueFormat: 'currency',
          items: [
            ...(agg.hasReceber ? [{ label: 'A Receber', value: agg.valRec, hint: `${agg.qtdRec} títulos` }] : []),
            ...(agg.hasPagar ? [{ label: 'A Pagar', value: agg.valPag, hint: `${agg.qtdPag} títulos` }] : []),
          ],
        },
      ];
    }
    const shownBills = queryData.slice(0, 8);
    const reqTipo = String(args.tipo || 'TODOS').trim().toUpperCase();
    const hasReceber = shownBills.some(
      (r) => String(r.TIPO || r.PAGREC || '').trim().toUpperCase() === 'R'
    );
    const hasPagar = shownBills.some(
      (r) => String(r.TIPO || r.PAGREC || '').trim().toUpperCase() === 'P'
    );
    const isMixed = hasReceber && hasPagar;
    const sumBills = shownBills.reduce(
      (acc: number, r: any) => acc + Number(r.VALORABERTO ?? r.VALORORIGINAL ?? 0),
      0
    );
    const billsTitle =
      reqTipo === 'R' || reqTipo === 'RECEBER'
        ? 'Contas a receber em aberto'
        : reqTipo === 'P' || reqTipo === 'PAGAR'
          ? 'Contas a pagar em aberto'
          : 'Títulos financeiros em aberto';

    return [
      {
        type: 'record_list',
        title: billsTitle,
        totalCount: queryData.length,
        items: shownBills.map((row: any, idx: number) => {
          const tipoRow = String(row.TIPO || row.PAGREC || '').trim().toUpperCase();
          const isReceber = tipoRow === 'R';
          return {
            id: String(row.IDLAN || idx),
            primary: String(row.NOMECFO || 'Não identificado').trim(),
            docCode: row.NUMERODOCUMENTO
              ? String(row.NUMERODOCUMENTO).trim()
              : row.IDLAN
                ? String(row.IDLAN)
                : undefined,
            date: row.DATAVENCIMENTO ? String(row.DATAVENCIMENTO).split('T')[0] : undefined,
            dateLabel: 'Venc.',
            value: Number(row.VALORABERTO ?? row.VALORORIGINAL ?? 0),
            valueFormat: 'currency' as const,
            ...(isMixed && (tipoRow === 'R' || tipoRow === 'P')
              ? {
                  badge: {
                    label: isReceber ? 'A Receber' : 'A Pagar',
                    tone: isReceber ? ('emerald' as const) : ('amber' as const),
                  },
                }
              : {}),
          };
        }),
        ...(!isMixed && shownBills.length >= 2
          ? {
              footer: {
                label:
                  queryData.length > shownBills.length
                    ? `Subtotal (${shownBills.length} títulos)`
                    : `Total listado (${shownBills.length})`,
                value: Number(sumBills.toFixed(2)),
                isCurrency: true,
              },
            }
          : {}),
      },
    ];
  }

  if (toolName === 'consultar_pedidos_orcamentos') {
    const tipoOp = String(args.tipoOperacao || 'venda').toLowerCase().trim();
    const isOrcamento = tipoOp === 'orcamento' || tipoOp === 'orcamentos' || tipoOp === 'cotacao';
    const ord = String(args.ordenarPor || '').toLowerCase().trim();
    const isByValue =
      ord === 'valor' ||
      ord === 'maior_valor' ||
      ord === 'valor_desc' ||
      ord === 'faturamento' ||
      ord === 'ranking' ||
      ord === 'maiores';
    const requestedLimit = Number(args._displayLimite || args.limite);
    const displayLimit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(Math.floor(requestedLimit), 20)
        : isByValue
          ? 5
          : 8;
    const shownOrders = queryData.slice(0, displayLimit);
    const sumOrders = shownOrders.reduce(
      (acc: number, row: any) => acc + Number(row.VALORLIQUIDO || 0),
      0
    );
    const resolveQuoteBadgeTone = (desc: string): 'emerald' | 'amber' | 'neutral' => {
      const lower = desc.toLowerCase();
      if (lower.includes('faturad') || lower.includes('atendid')) return 'emerald';
      if (lower.includes('parcial') || lower.includes('aberto')) return 'amber';
      return 'neutral';
    };

    return [
      {
        type: 'record_list',
        title: isOrcamento
          ? isByValue
            ? 'Maiores orçamentos do período'
            : 'Orçamentos localizados'
          : isByValue
            ? 'Maiores vendas do período'
            : 'Vendas faturadas',
        ranked: isByValue,
        totalCount: queryData.length,
        items: shownOrders.map((row: any, idx: number) => {
          const statusDesc = String(row.DESCRICAO_STATUS_PEDIDO || '').trim();
          const vendedor = row.VENDEDOR ? String(row.VENDEDOR).trim() : '';
          return {
            id: String(row.IDMOV || row.NUMEROMOV || idx),
            primary: String(row.NOME_CLIENTE || 'Cliente não identificado').trim(),
            secondary: vendedor || undefined,
            docCode: row.NUMEROMOV ? String(row.NUMEROMOV).trim() : undefined,
            date: row.DATAEMISSAO ? String(row.DATAEMISSAO).split('T')[0] : undefined,
            value: Number(row.VALORLIQUIDO || 0),
            valueFormat: 'currency' as const,
            ...(isOrcamento && statusDesc
              ? {
                  badge: {
                    label: statusDesc,
                    tone: resolveQuoteBadgeTone(statusDesc),
                  },
                }
              : {}),
          };
        }),
        ...(shownOrders.length >= 2
          ? {
              footer: {
                label:
                  queryData.length > shownOrders.length
                    ? `Subtotal (${shownOrders.length} exibid${isOrcamento ? 'os' : 'as'})`
                    : `Total listado (${shownOrders.length})`,
                value: Number(sumOrders.toFixed(2)),
                isCurrency: true,
              },
            }
          : {}),
      },
    ];
  }

  return [];
}

// Sugestões contextuais determinísticas no backend: 0 tokens e 0 chamadas extras no plano gratuito do Gemini
function buildContextualSuggestions(
  toolsUsed: string[],
  toolOutputs: Map<string, any[]>,
  company?: CompanyDTO,
  userRole?: string,
  perms?: RolePermissions,
  mode: CopilotMode = 'direta'
): string[] {
  const isVendedor = userRole === 'vendedor' || perms?.copilot_escopo === 'individual';
  const isDiretorOrAdmin = !isVendedor && (userRole === 'admin' || userRole === 'diretor');
  const canSeeReceber = !isVendedor && perms?.ver_financeiro_receber !== false;
  const canSeePagar = !isVendedor && perms?.ver_financeiro_pagar !== false;
  const canSeeCaixa =
    !isVendedor &&
    perms?.ver_caixa !== false &&
    company?.businessRules?.financeiro?.exibirRecebimentos !== false;
  const lastTool = toolsUsed[toolsUsed.length - 1];

  // No Modo Avançada: exatamente 2 chips curtos (<= 28 chars) de aprofundamento real da análise atual
  if (mode === 'avancada' && !isVendedor) {
    if (lastTool === 'consultar_pedidos_orcamentos') {
      return isDiretorOrAdmin
        ? ['Margem e itens dessas vendas', 'Concentração por cliente']
        : ['Itens dessas maiores vendas', 'Concentração por cliente'];
    }
    if (lastTool === 'consultar_resumo_vendas' || lastTool === 'consultar_vendas_por_mes') {
      return isDiretorOrAdmin
        ? ['Falsos campeões de margem', 'Mapa de calor da loja']
        : ['Mapa de calor da loja', 'Índice de devoluções'];
    }
    if (
      lastTool === 'consultar_ranking_produtos' ||
      lastTool === 'consultar_itens' ||
      lastTool === 'consultar_posicao_estoque'
    ) {
      return isDiretorOrAdmin
        ? ['Estoque encalhado (>180d)', 'Custo subiu sem reajuste']
        : ['Itens em risco de ruptura', 'Cesta de compras (cross-sell)'];
    }
    if (
      lastTool === 'consultar_ranking_clientes' ||
      lastTool === 'consultar_clientes_erp' ||
      lastTool === 'consultar_historico_cliente'
    ) {
      return canSeeReceber
        ? ['Pagadores crônicos (12m)', 'Recorrentes inativos (>60d)']
        : ['Recorrentes inativos (>60d)', 'Funil de orçamentos'];
    }
    if (
      lastTool === 'consultar_fluxo_financeiro' ||
      lastTool === 'consultar_extratos_formas_pagamento'
    ) {
      if (isDiretorOrAdmin && canSeePagar && canSeeCaixa) {
        return ['Faturei X, cadê o dinheiro?', 'Aging list de inadimplência'];
      }
      return ['Aging list de inadimplência', 'Pagadores crônicos (12m)'];
    }
    if (isDiretorOrAdmin) {
      return canSeePagar && canSeeCaixa
        ? ['Falsos campeões de margem', 'Faturei X, cadê o dinheiro?']
        : ['Falsos campeões de margem', 'Custo subiu sem reajuste'];
    }
    return ['Itens em risco de ruptura', 'Funil de orçamentos'];
  }

  if (lastTool === 'consultar_ranking_produtos') {
    const rows = toolOutputs.get('consultar_ranking_produtos') || [];
    const topName = rows[0]?.DESCRICAO ? toShortLabel(String(rows[0].DESCRICAO), 26) : null;
    return [
      topName ? `Qual o estoque atual de ${topName}?` : 'Quais produtos estão com estoque zerado?',
      isVendedor ? 'Quais meus orçamentos em aberto?' : 'Quem são os 5 clientes que mais compraram este mês?',
      isVendedor ? 'Como foram minhas vendas hoje?' : 'Qual mês vendeu mais este ano?',
    ];
  }

  if (lastTool === 'consultar_vendas_por_mes') {
    return [
      'Quais os 5 produtos mais vendidos deste ano?',
      isVendedor ? 'Como foram minhas vendas hoje?' : 'Quem mais comprou este ano?',
      canSeeReceber ? 'Quanto recebemos por forma de pagamento este mês?' : 'Quais orçamentos estão em aberto?',
    ];
  }

  if (lastTool === 'consultar_resumo_vendas') {
    return [
      'Quais os 5 produtos mais vendidos deste mês?',
      canSeeReceber ? 'Quanto entrou por forma de pagamento hoje?' : 'Quais orçamentos estão em aberto?',
      canSeeReceber ? 'Quais contas a receber vencem esta semana?' : 'Qual mês vendeu mais este ano?',
    ];
  }

  if (lastTool === 'consultar_itens' || lastTool === 'consultar_posicao_estoque') {
    return [
      'Quais produtos estão com estoque negativo?',
      'Qual o resumo geral da posição de estoque?',
      'Quais os 5 produtos mais vendidos deste mês?',
    ];
  }

  if (lastTool === 'consultar_clientes_erp') {
    const rows = toolOutputs.get('consultar_clientes_erp') || [];
    const firstClient = rows[0]?.NOMEFANTASIA || rows[0]?.NOME;
    return [
      firstClient ? `Mostre o histórico de compras de ${toShortLabel(String(firstClient), 24)}` : 'Quem são os 5 clientes que mais compraram?',
      'Quais orçamentos estão em aberto?',
      canSeeReceber ? 'Quais contas a receber vencem esta semana?' : 'Como foram as vendas hoje?',
    ];
  }

  if (lastTool === 'consultar_historico_cliente') {
    return [
      'Quem são os 5 clientes que mais compraram este mês?',
      'Quais orçamentos estão em aberto?',
      canSeeReceber ? 'Quais contas a receber vencem esta semana?' : 'Como foram as vendas hoje?',
    ];
  }

  if (lastTool === 'consultar_fluxo_financeiro' || lastTool === 'consultar_extratos_formas_pagamento') {
    return [
      'Quanto faturamos hoje em vendas?',
      canSeePagar ? 'Quais contas a pagar vencem nos próximos 7 dias?' : 'Quais contas a receber vencem nos próximos 7 dias?',
      'Qual mês vendeu mais este ano?',
    ];
  }

  if (lastTool === 'executar_consulta_leitura_segura') {
    return [
      'Quais produtos são mais vendidos juntos nos últimos 90 dias?',
      'Em qual dia da semana vendemos mais este mês?',
      'Quais clientes recorrentes não compram há mais de 60 dias?',
    ];
  }

  if (lastTool === 'gerar_link_autocadastro_cliente') {
    return [
      'Como foram as vendas hoje?',
      'Quais orçamentos estão em aberto?',
      'Qual o resumo geral da posição de estoque?',
    ];
  }

  const configured = company?.businessRules?.copilot?.sugestoesPerguntas;
  if (!isVendedor && Array.isArray(configured) && configured.length > 0) {
    return configured.slice(0, 3);
  }

  if (isVendedor) {
    return [
      'Como foram minhas vendas hoje?',
      'Quais meus orçamentos em aberto?',
      'Quais produtos estão com estoque zerado?',
    ];
  }

  return [
    'Quanto faturamos hoje em vendas?',
    'Qual mês vendeu mais este ano?',
    'Quais orçamentos estão em aberto?',
  ];
}

export interface ChatHistoryItem {
  role: 'user' | 'assistant' | 'model';
  content: string;
}

export type StreamEventCallback = (event: ChatStreamEvent) => void;

export async function askCopilotStream(
  userMessage: string,
  companyId: string = 'empresa-piloto-001',
  history?: ChatHistoryItem[],
  userRole?: string,
  vendedorId?: string,
  onEvent?: StreamEventCallback,
  mode: CopilotMode = 'direta',
  branchScope?: ResolvedBranchScope
): Promise<CopilotResponse> {
  const emit = (ev: ChatStreamEvent) => {
    try {
      onEvent?.(ev);
    } catch {
      // ignora falha de escrita em cliente desconectado
    }
  };

  const companyService = CompanyService.getInstance();
  const company = await companyService.getCompanyBySlug(companyId);
  const perms = resolveRolePermissions(company, userRole);
  const isVendedor = userRole === 'vendedor' || perms.copilot_escopo === 'individual';
  const canUseAdvancedMode =
    !isVendedor && company?.businessRules?.copilot?.permitirModoAvancado !== false;
  const effectiveMode: CopilotMode =
    mode === 'avancada' && canUseAdvancedMode ? 'avancada' : 'direta';

  const branchCacheKeyPart = branchScope
    ? `f=${branchScope.activeFilial ?? 'all'}|q=${(branchScope.queryFiliais || []).join(',')}|p=${branchScope.permittedBranches.map((b) => b.codfilial).join(',')}`
    : 'f=all';
  const cacheKey = normalizeQuery(
    `${companyId}:${userRole || 'diretor'}:${vendedorId || ''}:${effectiveMode}:${branchCacheKeyPart}`,
    userMessage
  );

  // Aproveita o cache de curto prazo em perguntas iniciais (0 chamadas na cota gratuita)
  const isInitialQuestion = !history || history.length === 0;
  if (isInitialQuestion) {
    const cached = getFromCache(cacheKey);
    if (cached) {
      if (cached.content) {
        emit({ type: 'delta', text: cached.content });
      }
      if (cached.blocks && cached.blocks.length > 0) {
        emit({ type: 'blocks', blocks: cached.blocks, tableData: cached.tableData });
      }
      if (cached.suggestedQuestions && cached.suggestedQuestions.length > 0) {
        emit({ type: 'suggestions', suggestedQuestions: cached.suggestedQuestions });
      }
      emit({ type: 'done', toolsUsed: cached.toolsUsed || [], mode: effectiveMode });
      return cached;
    }
  }

  const aiClient = getAiClient();
  if (!aiClient) {
    const fallback: CopilotResponse = {
      role: 'assistant',
      mode: effectiveMode,
      content:
        '**Chave da API do Gemini não configurada**\n\nAdicione sua chave do Gemini em `backend/.env` (`GEMINI_API_KEY`) para conversar com o Voron AI.',
      suggestedQuestions: [
        'Quanto faturamos hoje?',
        'Quais os 5 produtos mais vendidos?',
        'Quais contas vencem esta semana?',
      ],
      toolsUsed: [],
    };
    emit({ type: 'delta', text: fallback.content });
    emit({ type: 'suggestions', suggestedQuestions: fallback.suggestedQuestions || [] });
    emit({ type: 'done', toolsUsed: [], mode: effectiveMode });
    return fallback;
  }

  const manager = AgentManager.getInstance();
  if (!manager.isAgentOnline(companyId)) {
    const offlineResp: CopilotResponse = {
      role: 'assistant',
      mode: effectiveMode,
      content:
        '**Sistema local indisponível**\n\nNão foi possível conectar ao servidor da sua loja no momento. Verifique se o computador principal está ligado e com o agente Voron em execução.',
      toolsUsed: [],
    };
    emit({ type: 'delta', text: offlineResp.content });
    emit({ type: 'done', toolsUsed: [], mode: effectiveMode });
    return offlineResp;
  }

  emit({
    type: 'status',
    step: 'thinking',
    label:
      effectiveMode === 'avancada'
        ? 'Preparando análise avançada...'
        : 'Analisando sua pergunta...',
  });

  const defaultModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const candidateModels = Array.from(
    new Set([
      defaultModel,
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-3.5-flash',
    ])
  );

  // Janela enxuta de histórico (últimos 6 turnos), acomodando resumo compacto dos blocos visuais para perguntas de acompanhamento
  const historySliceLimit = effectiveMode === 'avancada' ? 1600 : 1200;
  const recentHistory = (history || [])
    .slice(-6)
    .filter((h) => h.content && (h.role === 'user' || h.role === 'assistant' || h.role === 'model'))
    .map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content.slice(0, historySliceLimit) }],
    }));

  const initialContents = [
    ...recentHistory,
    {
      role: 'user',
      parts: [{ text: userMessage }],
    },
  ];

  const schemaContext: SchemaContextResult | undefined =
    effectiveMode === 'avancada'
      ? buildSchemaContextForRole(
          company,
          perms,
          userRole,
          branchScope
            ? {
                multiBranchEnabled: branchScope.multiBranchEnabled,
                permittedBranches: branchScope.permittedBranches,
                activeFilial: branchScope.activeFilial,
                hasUserRestriction: branchScope.hasUserRestriction,
                hasInactiveConfigured: branchScope.hasInactiveConfigured,
              }
            : undefined
        )
      : undefined;
  const systemInstruction = getSystemInstruction(
    company,
    userRole,
    vendedorId,
    perms,
    effectiveMode,
    canUseAdvancedMode,
    schemaContext?.schemaPrompt,
    branchScope
  );
  const toolsConfig = buildToolsConfig(company, userRole, perms, effectiveMode, branchScope);

  for (const model of candidateModels) {
    let emittedAnyDelta = false;
    let emittedEarlyBlocks = false;
    let lastEmittedBlocksCount = 0;

    try {
      console.log(`[Copilot] Consultando Gemini (${model}) [modo=${effectiveMode}]...`);

      let currentContents: any[] = [...initialContents];
      let tableData: any[] | undefined = undefined;
      const collectedBlocks: ChatContentBlock[] = [];
      const maxContentBlocks = effectiveMode === 'avancada' ? 1 : 3;
      const toolsUsed: string[] = [];
      const toolOutputs = new Map<string, any[]>();
      const analyticalAudit: AnalyticalAuditState = {
        queriesCount: 0,
        totalTimeMs: 0,
        truncated: false,
        tables: new Set<string>(),
        usedSales: false,
        usedQuotes: false,
        usedCost: false,
        usedHistoricalItemCost: false,
        usedAvgCost: false,
        usedReturns: false,
        usedPurchases: false,
        usedPurchaseReturns: false,
        usedStockActiveFilter: false,
        usedTransfersExclusion: false,
        usedCardFees: false,
        usedFlanOfficialFilters: false,
        usedFlanReceberOnly: false,
        usedFlanNoCheque: false,
      };
      const MAX_TOOL_TURNS = effectiveMode === 'avancada' ? 6 : 4;
      const queryTimeoutMs = effectiveMode === 'avancada' ? 15000 : 10000;
      let finalText = '';
      let retriedZeroToolHallucination = false;
      let skipCacheForFallback = false;

      for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        const isLastAllowedTurn = turn === MAX_TOOL_TURNS - 1;

        const stream = await aiClient.models.generateContentStream({
          model,
          contents: currentContents as any,
          config: {
            systemInstruction,
            temperature: 0,
            tools: isLastAllowedTurn ? undefined : (toolsConfig as any),
          },
        });

        const turnParts: any[] = [];
        const functionCalls: any[] = [];
        let turnText = '';

        for await (const chunk of stream) {
          const parts = chunk.candidates?.[0]?.content?.parts || [];
          for (const part of parts as any[]) {
            turnParts.push(part);
            if (part.functionCall) {
              functionCalls.push(part);
            } else if (part.text && !part.thought) {
              turnText += part.text;
              // Streaming direto apenas no último turno (sem tools), evitando vazamento de texto pré-tool
              if (isLastAllowedTurn) {
                emittedAnyDelta = true;
                emit({ type: 'delta', text: part.text });
              }
            }
          }
        }

        // Sem chamadas de ferramentas: emite texto bufferizado (se ainda não emitido) e finaliza
        if (functionCalls.length === 0) {
          const hasUngroundedCurrency =
            toolsUsed.length === 0 &&
            recentHistory.length === 0 &&
            /R\$\s*[\d.,]+/.test(turnText) &&
            !/R\$\s*[\d.,]+/.test(userMessage);

          if (hasUngroundedCurrency && !retriedZeroToolHallucination && !isLastAllowedTurn) {
            retriedZeroToolHallucination = true;
            console.warn(
              `[Guard] Bloqueada resposta sem ferramentas contendo valores em R$ (modelo=${model}) — forçando consulta real ou recusa sem números.`
            );
            currentContents.push({
              role: 'user',
              parts: [
                {
                  text: '[AVISO INTERNO DO SISTEMA]: Você mencionou valores monetários (R$) sem executar NENHUMA ferramenta de consulta no sistema. É terminantemente proibido citar qualquer valor em R$, percentual ou quantidade sem consultar os dados reais primeiro. Execute agora a(s) ferramenta(s) permitida(s) apenas para o escopo autorizado pelo usuário, OU responda informando apenas a restrição/limitação sem mencionar NENHUM número.',
                },
              ],
            });
            continue;
          }

          if (hasUngroundedCurrency) {
            skipCacheForFallback = true;
            console.warn(
              `[Guard] Resposta sem ferramentas persistiu com valores em R$ — substituindo por fallback seguro sem números.`
            );
            if (branchScope?.hasUserRestriction && branchScope.permittedBranches.length > 0) {
              const permittedLabels = branchScope.permittedBranches.map((b) => b.label).join(', ');
              turnText = `Sua permissão de acesso contempla exclusivamente ${permittedLabels}, por isso não é possível exibir dados ou comparativos de outras filiais. Posso consultar os dados reais (como faturamento e estoque) apenas de ${permittedLabels} — basta confirmar ou perguntar diretamente para essa unidade.`;
            } else {
              turnText =
                'Não foi possível consultar esses valores no sistema neste momento. Por favor, reformule sua pergunta especificando o período ou os indicadores desejados.';
            }
          }

          finalText = turnText;
          if (!isLastAllowedTurn && turnText) {
            emittedAnyDelta = true;
            emit({ type: 'delta', text: turnText });
          }
          break;
        }

        const toolResultsParts: any[] = [];

        for (const part of functionCalls) {
          const call = part.functionCall!;
          const rawToolName = String(call.name || '');
          const args = { ...((call.args || {}) as Record<string, any>) };

          if (!toolsUsed.includes(rawToolName)) {
            toolsUsed.push(rawToolName);
          }

          emit({
            type: 'status',
            step: 'tool',
            toolName: rawToolName,
            label: TOOL_STATUS_LABELS[rawToolName] || 'Consultando dados no sistema...',
          });

          // Ferramenta virtual condicional: Link de auto-cadastro de clientes (0 consultas ao banco)
          if (rawToolName === 'gerar_link_autocadastro_cliente') {
            if (!company?.businessRules?.cadastro_clientes?.habilitado) {
              toolResultsParts.push({
                functionResponse: {
                  name: rawToolName,
                  id: call.id,
                  response: { error: 'O auto-cadastro de clientes não está habilitado para esta empresa.' },
                },
              });
              continue;
            }
            const linkBlocks = buildRichBlocksFromTool(rawToolName, args, [], company);
            const slotsAvailable = Math.max(0, maxContentBlocks - collectedBlocks.length);
            const acceptedLinkBlocks = slotsAvailable > 0 ? linkBlocks.slice(0, slotsAvailable) : [];
            if (acceptedLinkBlocks.length > 0) {
              collectedBlocks.push(...acceptedLinkBlocks);
              emittedEarlyBlocks = true;
              lastEmittedBlocksCount = collectedBlocks.length;
              emit({ type: 'blocks', blocks: [...collectedBlocks], tableData });
            }
            const linkVisualHint = describeRichBlocksForModel(acceptedLinkBlocks);
            toolResultsParts.push({
              functionResponse: {
                name: rawToolName,
                id: call.id,
                response: {
                  output: {
                    habilitado: true,
                    slug: company.slug,
                    modo: company.businessRules.cadastro_clientes.modo || 'pre_aprovacao',
                    mensagem: 'Card interativo com link oficial de auto-cadastro preparado para o usuário.',
                    ...(linkVisualHint ? { visualizacaoNaTela: linkVisualHint } : {}),
                  },
                },
              },
            });
            continue;
          }

          const toolName = rawToolName as ToolName;

          // Injeta regras da empresa e RBAC efetivo antes de consultar o agente local
          if (
            toolName === 'consultar_resumo_vendas' ||
            toolName === 'consultar_vendas_por_mes' ||
            toolName === 'consultar_ranking_produtos' ||
            toolName === 'consultar_ranking_clientes' ||
            toolName === 'consultar_pedidos_orcamentos' ||
            toolName === 'consultar_historico_cliente'
          ) {
            if (!args.codigosVenda && company?.businessRules?.movimentos?.venda) {
              args.codigosVenda = company.businessRules.movimentos.venda;
            }
            if (!args.codigosOrcamento && company?.businessRules?.movimentos?.orcamento) {
              args.codigosOrcamento = company.businessRules.movimentos.orcamento;
            }
            if (isVendedor && vendedorId) {
              args.vendedorId = vendedorId;
            }
            if (toolName === 'consultar_historico_cliente') {
              args.incluirFinanceiro = !isVendedor && perms.ver_financeiro_receber !== false;
            }
            if (toolName === 'consultar_pedidos_orcamentos' || toolName === 'consultar_resumo_vendas') {
              const tipoOp = String(args.tipoOperacao || 'venda').toLowerCase().trim();
              const isOrcamento =
                tipoOp === 'orcamento' || tipoOp === 'orcamentos' || tipoOp === 'cotacao';
              if (!isOrcamento && args.statusPedido !== undefined) {
                // No ERP TGA, STATUSPEDIDO ('D'/'P'/'A') aplica-se apenas a orçamentos;
                // vendas válidas (ex.: 2.2.03) mantêm STATUSPEDIDO = 'D' mesmo quando quitadas.
                delete args.statusPedido;
              }
            }
            if (toolName === 'consultar_pedidos_orcamentos') {
              const ord = String(args.ordenarPor || '').toLowerCase().trim();
              const isByValue =
                ord === 'valor' ||
                ord === 'maior_valor' ||
                ord === 'valor_desc' ||
                ord === 'faturamento' ||
                ord === 'ranking' ||
                ord === 'maiores' ||
                ord === 'menor_valor' ||
                ord === 'valor_asc' ||
                ord === 'menores';
              const requestedLimit = Number(args.limite);
              const normalizedLimit =
                Number.isFinite(requestedLimit) && requestedLimit > 0
                  ? Math.min(Math.floor(requestedLimit), 50)
                  : isByValue
                    ? 5
                    : 8;
              args._displayLimite = normalizedLimit;
              // Garante margem de fallback em memória para agentes antigos que ainda não ordenam por valor no SQL
              args.limite = isByValue ? Math.max(normalizedLimit, 200) : normalizedLimit;
            }
          } else if (toolName === 'consultar_fluxo_financeiro') {
            if (isVendedor) {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: { error: 'Sem permissão para consultar o fluxo financeiro da empresa.' },
                },
              });
              continue;
            }
            const reqTipo = String(args.tipo || 'TODOS').toUpperCase();
            if (perms.ver_financeiro_pagar === false && (reqTipo === 'P' || reqTipo === 'PAGAR')) {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: { error: 'Seu cargo não possui permissão para consultar contas a pagar.' },
                },
              });
              continue;
            }
            if (perms.ver_financeiro_pagar === false && (reqTipo === 'TODOS' || !args.tipo)) {
              args.tipo = 'R';
            }
            if (!args.tiposDocumento && company?.businessRules?.financeiro?.tiposDocumento) {
              args.tiposDocumento = company.businessRules.financeiro.tiposDocumento;
            }
            if (
              args.excluirPrevisao === undefined &&
              company?.businessRules?.financeiro?.ignorarPrevisoes !== undefined
            ) {
              args.excluirPrevisao = company.businessRules.financeiro.ignorarPrevisoes;
            }
          } else if (toolName === 'consultar_extratos_formas_pagamento') {
            const canSeeCaixa =
              !isVendedor &&
              perms.ver_caixa !== false &&
              company?.businessRules?.financeiro?.exibirRecebimentos !== false;
            if (!canSeeCaixa) {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: { error: 'Seu cargo não possui permissão para consultar extratos de caixa.' },
                },
              });
              continue;
            }

            const reqOp = normalizeExtratosTipoOperacao(args.tipoOperacao);
            if (perms.ver_financeiro_pagar === false && reqOp === 'saidas') {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: {
                    error:
                      'Seu cargo não possui permissão para consultar saídas de caixa. Apenas entradas estão disponíveis.',
                  },
                },
              });
              continue;
            }
            args.tipoOperacao = perms.ver_financeiro_pagar === false ? 'entradas' : reqOp;
            if (!args.codCaixa && company?.businessRules?.financeiro?.codCaixa?.trim()) {
              args.codCaixa = company.businessRules.financeiro.codCaixa.trim();
            }
          } else if (toolName === 'consultar_itens' || toolName === 'consultar_posicao_estoque') {
            const itensCfg = company?.businessRules?.itens;
            args.tabelaSaldo = itensCfg?.exibirSaldoFisico === false ? 'saldo2' : 'saldo1';
            args.tabelaPreco = itensCfg?.tabelaPreco === 'PRECO2' ? 'PRECO2' : 'PRECO1';
          }

          // Aplica escopo e validação de segurança de filiais antes de consultar o agente local
          const branchGuard = applyBranchScopeToToolArgs(toolName, args, branchScope);
          if (branchGuard.forbidden) {
            toolResultsParts.push({
              functionResponse: {
                name: toolName,
                id: call.id,
                response: {
                  error:
                    branchGuard.error ||
                    'Você não possui permissão para consultar dados desta filial.',
                },
              },
            });
            continue;
          }

          // Blindagem estrita do SQL livre (exclusivo do modo Análise Avançada + whitelist RBAC)
          if (toolName === 'executar_consulta_leitura_segura') {
            if (effectiveMode !== 'avancada' || !schemaContext) {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: {
                    error:
                      'Consultas analíticas livres estão disponíveis apenas no modo Análise Avançada para cargos autorizados.',
                  },
                },
              });
              continue;
            }

            const validation = validateSafeAnalyticalSql(String(args.sql || ''), {
              allowedTables: schemaContext.allowedTables,
              requireReceberOnlyOnFlan: schemaContext.requireReceberOnlyOnFlan,
              requireEntradasOnlyOnExtrato: schemaContext.requireEntradasOnlyOnExtrato,
              allowCostColumns: schemaContext.allowCostColumns,
              allowPurchaseMovements: schemaContext.allowPurchaseMovements,
              allowedCodFiliais: schemaContext.allowedCodFiliais,
              enforceBranchFilter: schemaContext.enforceBranchFilter,
              activeFilial: schemaContext.activeFilial,
              ignorarPrevisoes: schemaContext.ignorarPrevisoes,
              tiposDocumentoFinanceiro: schemaContext.tiposDocumentoFinanceiro,
              maxRows: 30,
              maxAllowedRows: 50,
            });

            if (!validation.valid || !validation.sql) {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: { error: validation.error || 'Consulta SQL bloqueada por segurança.' },
                },
              });
              continue;
            }

            args.sql = validation.sql;
            args.allowedTables = schemaContext.allowedTables;
            args.allowCostColumns = schemaContext.allowCostColumns;
            args.timeoutSeconds = 12;
            (args as any)._auditTables = validation.referencedTables || [];
          }

          console.log(
            `[Gemini Copilot] (Turno ${turn + 1} | ${effectiveMode}) Invocando ferramenta: ${toolName}`,
            args
          );

          try {
            const agentArgs = { ...args };
            delete agentArgs._displayLimite;
            delete agentArgs._auditTables;
            const queryStartedAt = Date.now();
            let queryData = await manager.sendQuery(companyId, toolName, agentArgs, queryTimeoutMs);
            const queryElapsedMs = Math.max(1, Date.now() - queryStartedAt);

            if (effectiveMode === 'avancada') {
              analyticalAudit.queriesCount += 1;
              analyticalAudit.totalTimeMs += queryElapsedMs;
              const localTodayIso = getLocalDateString(company);

              // Captura período e filtros concretos de args das ferramentas prontas
              if (!analyticalAudit.periodStart && typeof args.dataInicio === 'string' && args.dataInicio.trim()) {
                analyticalAudit.periodStart = args.dataInicio.trim();
              }
              if (!analyticalAudit.periodEnd && typeof args.dataFim === 'string' && args.dataFim.trim()) {
                analyticalAudit.periodEnd = args.dataFim.trim();
              }
              if (!analyticalAudit.vendedorFilter && typeof args.vendedorId === 'string' && args.vendedorId.trim()) {
                analyticalAudit.vendedorFilter = args.vendedorId.trim();
              }
              if (!analyticalAudit.caixaFilter && typeof args.codCaixa === 'string' && args.codCaixa.trim()) {
                analyticalAudit.caixaFilter = args.codCaixa.trim();
              }
              if (!analyticalAudit.filialFilter && branchGuard.singleFilial) {
                analyticalAudit.filialFilter = String(branchGuard.singleFilial);
              }

              if (toolName === 'executar_consulta_leitura_segura') {
                const executedSqlUpper = String(args.sql || '').toUpperCase();
                const refTables: string[] = Array.isArray((args as any)._auditTables)
                  ? (args as any)._auditTables
                  : [];
                for (const t of refTables) {
                  analyticalAudit.tables.add(t);
                }
                if (!analyticalAudit.periodStart) {
                  const sqlPeriod = extractSqlPeriodForAudit(String(args.sql || ''), localTodayIso);
                  if (sqlPeriod.start) analyticalAudit.periodStart = sqlPeriod.start;
                  if (sqlPeriod.end) analyticalAudit.periodEnd = sqlPeriod.end;
                  if (sqlPeriod.relativeDays) analyticalAudit.relativeDays = sqlPeriod.relativeDays;
                }
                const hasMultiBranchSql =
                  /\bGROUP\s+BY\b[\s\S]*\bCODFILIAL\b/.test(executedSqlUpper) ||
                  /\b(?:IIF|CASE)\b[\s\S]{0,60}\bCODFILIAL\b/.test(executedSqlUpper);
                if (!hasMultiBranchSql && !analyticalAudit.filialFilter) {
                  const whereSlice =
                    executedSqlUpper
                      .split(/\bWHERE\b/i)[1]
                      ?.split(/\b(?:GROUP\s+BY|ORDER\s+BY|HAVING)\b/i)[0] || '';
                  const filialMatch = /\bCODFILIAL\s*=\s*'?(\d+)'?/.exec(whereSlice);
                  if (filialMatch) {
                    analyticalAudit.filialFilter = filialMatch[1];
                  }
                }
                if (refTables.includes('TMOV') || refTables.includes('TMOVITENS')) {
                  const hasQuoteMarkers = /'2\.1\.|STATUSPEDIDO/.test(executedSqlUpper);
                  const hasPurchaseMarkers = /'1\.[123]\.|1\.[123]\./.test(executedSqlUpper);
                  const hasSalesMarkers = /'2\.2\.|2\.2\./.test(executedSqlUpper);
                  if (hasQuoteMarkers) {
                    analyticalAudit.usedQuotes = true;
                  }
                  if (
                    hasSalesMarkers ||
                    (!hasPurchaseMarkers && !hasQuoteMarkers && /VALORLIQUIDO|VALORTOTALITEM/.test(executedSqlUpper))
                  ) {
                    analyticalAudit.usedSales = true;
                  }
                }
                if (/\b(?:CUSTOUNITARIO|CUSTOMEDIO|ULTPRECOCOMPRA|PONTOEQ|TPRODCUSTOHIST|TPLANILHAPRECO)\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedCost = true;
                }
                if (/\b[A-Z0-9_]+\.CUSTOMEDIO\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedAvgCost = true;
                }
                if (/\b(?:I|IT|ITEM)\.CUSTOUNITARIO\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedHistoricalItemCost = true;
                }
                if (/'2\.3\.|2\.3\./.test(executedSqlUpper)) {
                  analyticalAudit.usedReturns = true;
                }
                if (/'1\.3\.|1\.3\./.test(executedSqlUpper)) {
                  analyticalAudit.usedPurchaseReturns = true;
                }
                if (/'1\.2\.|1\.2\./.test(executedSqlUpper)) {
                  analyticalAudit.usedPurchases = true;
                }
                if (/\bCODPRDPRINCIPAL\s+IS\s+NULL\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedStockActiveFilter = true;
                }
                if (/\b(?:IDEXTTRANSF|CODCAIXATRANSF)\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedTransfersExclusion = true;
                }
                if (/\bETAXACARTAO\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedCardFees = true;
                }
                if (/\bCLASSIFICACAO\b/.test(executedSqlUpper) || /\bCODTDO\s+(?:IN\s*\(|<>|!=)/.test(executedSqlUpper)) {
                  analyticalAudit.usedFlanOfficialFilters = true;
                }
                if (/\bPAGREC\s*=\s*'R'/.test(executedSqlUpper) && !/\bPAGREC\s*=\s*'P'/.test(executedSqlUpper)) {
                  analyticalAudit.usedFlanReceberOnly = true;
                }
                if (/\bNUMEROCHEQUE\b/.test(executedSqlUpper)) {
                  analyticalAudit.usedFlanNoCheque = true;
                }
                if (Array.isArray(queryData)) {
                  if (queryData.length >= 30) {
                    analyticalAudit.truncated = true;
                  }
                  const summaryIsSingleRow =
                    analyticalAudit.baseSummary?.startsWith('1 registro') ||
                    analyticalAudit.baseSummary?.startsWith('1 grupo');
                  if (queryData.length > 0 && (!analyticalAudit.baseSummary || (summaryIsSingleRow && queryData.length > 1))) {
                    analyticalAudit.baseSummary = `${queryData.length} ${
                      queryData.length === 1 ? 'registro retornado' : 'registros retornados'
                    } no recorte`;
                  }
                }
              } else if (toolName === 'consultar_resumo_vendas') {
                const isOrc = String(args.tipoOperacao || 'venda').toLowerCase().includes('orcam');
                analyticalAudit.tables.add('TMOV');
                if (isOrc) analyticalAudit.usedQuotes = true;
                else analyticalAudit.usedSales = true;
                const firstRow = Array.isArray(queryData) ? queryData[0] : null;
                const qtdMovs = Number(
                  firstRow?.QUANTIDADE_VENDAS ??
                    firstRow?.TOTAL_VENDAS ??
                    firstRow?.QTD_VENDAS ??
                    firstRow?.QUANTIDADE ??
                    0
                );
                if (qtdMovs > 0 && !analyticalAudit.baseSummary) {
                  analyticalAudit.baseSummary = `${qtdMovs.toLocaleString('pt-BR')} ${
                    isOrc ? 'orçamentos válidos' : 'vendas válidas'
                  } no período`;
                }
              } else if (toolName === 'consultar_pedidos_orcamentos') {
                const isOrc = String(args.tipoOperacao || 'venda').toLowerCase().includes('orcam');
                analyticalAudit.tables.add('TMOV');
                if (isOrc) analyticalAudit.usedQuotes = true;
                else analyticalAudit.usedSales = true;
                if (Array.isArray(queryData) && queryData.length > 0) {
                  const ord = String(args.ordenarPor || '').toLowerCase().trim();
                  const shownLimit = Number(args._displayLimite) || Math.min(queryData.length, 5);
                  const requestedFetchLimit = Number(args.limite) || 0;
                  const hitFetchLimit = requestedFetchLimit > 0 && queryData.length >= requestedFetchLimit;
                  const sortHint =
                    ord.includes('valor') || ord.includes('maior') || ord.includes('ranking')
                      ? `Top ${Math.min(shownLimit, queryData.length)} por maior valor líquido`
                      : 'ordenado por data de emissão';
                  analyticalAudit.baseSummary = hitFetchLimit
                    ? `${sortHint} (amostra limitada aos ${queryData.length} principais)`
                    : `${queryData.length.toLocaleString('pt-BR')} ${
                        isOrc ? 'orçamentos válidos' : 'vendas válidas'
                      } · ${sortHint}`;
                }
              } else if (
                toolName === 'consultar_vendas_por_mes' ||
                toolName === 'consultar_ranking_produtos' ||
                toolName === 'consultar_ranking_clientes' ||
                toolName === 'consultar_historico_cliente'
              ) {
                analyticalAudit.tables.add('TMOV');
                analyticalAudit.usedSales = true;
                if (!analyticalAudit.baseSummary && Array.isArray(queryData) && queryData.length > 0) {
                  const labelMap: Record<string, string> = {
                    consultar_vendas_por_mes: `${queryData.length} meses consolidados`,
                    consultar_ranking_produtos: `Top ${queryData.length} produtos por faturamento líquido`,
                    consultar_ranking_clientes: `Top ${queryData.length} clientes por faturamento líquido`,
                    consultar_historico_cliente: 'Histórico consolidado do cliente',
                  };
                  analyticalAudit.baseSummary = labelMap[toolName];
                }
              } else if (
                toolName === 'consultar_itens' ||
                toolName === 'consultar_posicao_estoque'
              ) {
                analyticalAudit.tables.add('TPRODUTO');
                analyticalAudit.usedStockActiveFilter = true;
                const firstRow = Array.isArray(queryData) ? queryData[0] : null;
                if (firstRow?.TOTAL_PRODUTOS_ATIVOS && !analyticalAudit.baseSummary) {
                  analyticalAudit.baseSummary = `${Number(firstRow.TOTAL_PRODUTOS_ATIVOS).toLocaleString('pt-BR')} produtos físicos ativos`;
                }
              } else if (toolName === 'consultar_fluxo_financeiro') {
                analyticalAudit.tables.add('FLAN');
                analyticalAudit.usedFlanOfficialFilters = true;
                if (String(args.tipo || '').toUpperCase().startsWith('R')) {
                  analyticalAudit.usedFlanReceberOnly = true;
                }
                if (Array.isArray(queryData) && queryData.length > 0 && !analyticalAudit.baseSummary) {
                  analyticalAudit.baseSummary = `${queryData.length.toLocaleString('pt-BR')} ${
                    args.consolidado ? 'grupos consolidados' : 'títulos avaliados'
                  }`;
                }
              } else if (toolName === 'consultar_extratos_formas_pagamento') {
                analyticalAudit.tables.add('FEXTRATO');
                if (Array.isArray(queryData) && queryData.length > 0 && !analyticalAudit.baseSummary) {
                  analyticalAudit.baseSummary = `${queryData.length.toLocaleString('pt-BR')} lançamentos de caixa`;
                }
              }
            }

            // Normalização defensiva para vendas individuais (compatível com agentes novos e antigos)
            if (toolName === 'consultar_pedidos_orcamentos' && Array.isArray(queryData)) {
              const tipoOp = String(args.tipoOperacao || 'venda').toLowerCase().trim();
              const isOrcamento =
                tipoOp === 'orcamento' || tipoOp === 'orcamentos' || tipoOp === 'cotacao';
              const ord = String(args.ordenarPor || '').toLowerCase().trim();

              const saleStatusLabels: Record<string, string> = {
                Q: 'Quitado',
                F: 'Faturado',
                P: 'Parc. Quitado',
                R: 'Refaturado',
                A: 'A Faturar',
                N: 'Faturado',
              };

              queryData = queryData.map((row: any) => {
                if (!row || typeof row !== 'object') return row;
                const normalizedRow: Record<string, any> = {
                  ...row,
                  DATAEMISSAO: row.DATAEMISSAO ? String(row.DATAEMISSAO).split('T')[0] : row.DATAEMISSAO,
                };
                if (!isOrcamento) {
                  const stCode = String(row.STATUS || '').trim().toUpperCase();
                  normalizedRow.DESCRICAO_STATUS_PEDIDO = saleStatusLabels[stCode] || 'Faturado';
                  delete normalizedRow.STATUSPEDIDO;
                }
                if (
                  branchScope?.multiBranchEnabled &&
                  row.CODFILIAL !== undefined &&
                  row.CODFILIAL !== null
                ) {
                  normalizedRow.FILIAL = getBranchLabel(Number(row.CODFILIAL), branchScope);
                }
                return normalizedRow;
              });

              if (
                ord === 'valor' ||
                ord === 'maior_valor' ||
                ord === 'valor_desc' ||
                ord === 'faturamento' ||
                ord === 'ranking' ||
                ord === 'maiores'
              ) {
                queryData.sort(
                  (a: any, b: any) => Number(b?.VALORLIQUIDO || 0) - Number(a?.VALORLIQUIDO || 0)
                );
              } else if (ord === 'menor_valor' || ord === 'valor_asc' || ord === 'menores') {
                queryData.sort(
                  (a: any, b: any) => Number(a?.VALORLIQUIDO || 0) - Number(b?.VALORLIQUIDO || 0)
                );
              }
            }

            let acceptedToolBlocks: ChatContentBlock[] = [];
            if (Array.isArray(queryData) && queryData.length > 0) {
              toolOutputs.set(toolName, queryData);
              const maxTableRows =
                toolName === 'consultar_vendas_por_mes'
                  ? 12
                  : toolName === 'executar_consulta_leitura_segura'
                    ? 20
                    : toolName === 'consultar_pedidos_orcamentos'
                      ? Math.min(Math.max(Number(args._displayLimite) || 8, 1), 20)
                      : 8;
              if (!tableData) {
                tableData = queryData.slice(0, maxTableRows);
              }
              const blocks = buildRichBlocksFromTool(toolName, args, queryData, company, branchScope);
              const preparedBlocks =
                effectiveMode === 'avancada' ? enrichAdvancedBlocks(blocks, toolOutputs) : blocks;

              const isSingleRowSummaryBlock = (b?: ChatContentBlock): boolean => {
                if (!b) return false;
                if (b.type === 'table') return b.rows.length <= 1;
                if (b.type === 'chart_bar') return b.items.length <= 1;
                return b.type === 'kpi_summary';
              };
              const isMultiRowDetailBlock = (b?: ChatContentBlock): boolean => {
                if (!b) return false;
                if (b.type === 'table') return b.rows.length > 1;
                if (b.type === 'record_list') return b.items.length > 1;
                if (b.type === 'chart_bar') return b.items.length > 1;
                if (b.type === 'product_list') return b.items.length > 1;
                return false;
              };

              const slotsAvailable = Math.max(0, maxContentBlocks - collectedBlocks.length);
              if (slotsAvailable > 0) {
                acceptedToolBlocks = preparedBlocks.slice(0, slotsAvailable);
                if (acceptedToolBlocks.length > 0) {
                  collectedBlocks.push(...acceptedToolBlocks);
                  emittedEarlyBlocks = true;
                  lastEmittedBlocksCount = collectedBlocks.length;
                  // Streaming antecipado: exibe o bloco visual imediatamente após o retorno do ERP
                  emit({ type: 'blocks', blocks: [...collectedBlocks], tableData });
                }
              } else if (
                effectiveMode === 'avancada' &&
                collectedBlocks.length === 1 &&
                isSingleRowSummaryBlock(collectedBlocks[0]) &&
                isMultiRowDetailBlock(preparedBlocks[0])
              ) {
                // Em análises multi-query (1ª consulta âncora de 1 linha + 2ª consulta Top N),
                // promove a tabela/ranking multi-linha para o card visual principal (a âncora vai na tese em negrito)
                collectedBlocks[0] = preparedBlocks[0];
                acceptedToolBlocks = [preparedBlocks[0]];
                tableData = queryData.slice(0, maxTableRows);
                emittedEarlyBlocks = true;
                lastEmittedBlocksCount = collectedBlocks.length;
                emit({ type: 'blocks', blocks: [...collectedBlocks], tableData });
              }
            }

            let envelopeForModel: ToolOutputEnvelope;
            if (toolName === 'consultar_extratos_formas_pagamento') {
              const consolidado = args.consolidado !== false;
              const tipoOp = normalizeExtratosTipoOperacao(args.tipoOperacao);
              const normalized = normalizeExtratosForCopilot(queryData, tipoOp, consolidado);
              if (Array.isArray(normalized)) {
                envelopeForModel = formatToolOutputForModel(normalized, 8);
              } else {
                const totalFormas = normalized.formas.length;
                const formasLimitadas = normalized.formas.slice(0, 15);
                const avisos: string[] = [];
                if (totalFormas > formasLimitadas.length) {
                  avisos.push(
                    `Os totais gerais (totalEntradas, totalSaidas, saldoLiquido) consideram todas as ${totalFormas} formas; a lista detalhada exibe as ${formasLimitadas.length} principais.`
                  );
                }
                if (normalized.totalTransferencias && normalized.totalTransferencias > 0) {
                  avisos.push(
                    'IMPORTANTE: totalSaidas representa apenas saídas operacionais reais (excluindo transferências internas de fechamento/depósito, informadas separadamente em totalTransferencias). JAMAIS some totalTransferencias como saída/despesa real. Quando o usuário perguntar valores de grupos específicos (ex.: Pix, Cartão, Dinheiro), informe explicitamente os subtotais exatos das modalidades correspondentes (ex.: somando PIX + API PIX ou Crédito + Débito TEF com clareza).'
                  );
                }
                const porFilialExtrato = buildExtratoBranchBreakdown(queryData, args, branchScope);
                const porContaExtrato = buildExtratoAccountBreakdown(queryData, branchScope);
                if (porContaExtrato.length > 1) {
                  avisos.push(
                    'Quando o usuário pedir detalhamento por conta ou banco, liste explicitamente os subtotais de cada conta em dados.porConta (separando por filial quando houver múltiplas filiais).'
                  );
                }
                envelopeForModel =
                  totalFormas === 0
                    ? {
                        totalRegistros: 0,
                        exibindo: 0,
                        truncado: false,
                        aviso:
                          'Nenhum lançamento de caixa encontrado para os filtros informados. Informe claramente que não houve movimentações no período.',
                        dados: normalized,
                      }
                    : {
                        totalRegistros: totalFormas,
                        exibindo: formasLimitadas.length,
                        truncado: totalFormas > formasLimitadas.length,
                        ...(avisos.length > 0 ? { aviso: avisos.join(' ') } : {}),
                        dados: {
                          ...normalized,
                          ...(porFilialExtrato.length > 1 ? { porFilial: porFilialExtrato } : {}),
                          ...(porContaExtrato.length > 0 ? { porConta: porContaExtrato } : {}),
                          formas: formasLimitadas,
                        },
                      };
              }
            } else {
              const requestedAiLimit = Number(args._displayLimite || args.limite);
              const maxAiRows =
                toolName === 'consultar_vendedores_erp'
                  ? 100
                  : toolName === 'consultar_vendas_por_mes'
                    ? 12
                    : toolName === 'executar_consulta_leitura_segura'
                      ? 30
                      : toolName === 'consultar_pedidos_orcamentos' ||
                          toolName === 'consultar_ranking_produtos' ||
                          toolName === 'consultar_ranking_clientes'
                        ? Math.min(
                            Math.max(Number.isFinite(requestedAiLimit) && requestedAiLimit > 0 ? requestedAiLimit : 6, 6),
                            20
                          )
                        : 6;
              let modelData = queryData;
              const isResumoOrcamento =
                toolName === 'consultar_resumo_vendas' &&
                String(args.tipoOperacao || '').toLowerCase().includes('orcamento');

              if (toolName === 'consultar_itens' && Array.isArray(queryData)) {
                const itensCfg = company?.businessRules?.itens;
                const usePreco2 = itensCfg?.tabelaPreco === 'PRECO2';
                const showFisico = itensCfg?.exibirSaldoFisico !== false;
                const showFiscal = Boolean(itensCfg?.exibirSaldoFiscal);
                modelData = queryData.map((row: any) => ({
                  CODIGO: row.CODIGO,
                  NOME: row.NOME,
                  UNIDADE: row.UNIDADE,
                  PRECO_VENDA: Number(usePreco2 ? (row.PRECO2 ?? row.PRECO1 ?? 0) : (row.PRECO1 ?? 0)),
                  ...(showFisico ? { SALDO_FISICO: Number(row.SALDO_FISICO ?? 0) } : {}),
                  ...(showFiscal ? { SALDO_FISCAL: Number(row.SALDO_FISCAL ?? 0) } : {}),
                  ...(Array.isArray(row.SALDOS_FILIAIS) && row.SALDOS_FILIAIS.length > 0
                    ? {
                        SALDOS_POR_FILIAL: row.SALDOS_FILIAIS.map((sf: any) => ({
                          FILIAL: getBranchLabel(Number(sf.CODFILIAL ?? sf.codfilial), branchScope),
                          ...(showFisico ? { SALDO_FISICO: Number(sf.SALDO_FISICO ?? sf.saldoFisico ?? 0) } : {}),
                          ...(showFiscal ? { SALDO_FISCAL: Number(sf.SALDO_FISCAL ?? sf.saldoFiscal ?? 0) } : {}),
                        })),
                      }
                    : {}),
                  ...(row.CODIGO_BARRAS ? { CODIGO_BARRAS: row.CODIGO_BARRAS } : {}),
                }));
              } else if (toolName === 'consultar_resumo_vendas' && Array.isArray(queryData) && queryData.length > 0) {
                const agg = aggregateSalesSummaryRows(queryData, isResumoOrcamento, args, branchScope);
                const row = agg.consolidated || queryData[0];
                if (isResumoOrcamento) {
                  const pipelineAberto = Number(row.TOTAL_VENDAS || 0);
                  const parciais = Number(row.TOTAL_PARCIAIS || 0);
                  const emAbertoSemAtendimento = Math.max(pipelineAberto - parciais, 0);
                  const faturados = Number(row.TOTAL_FATURADOS || 0);
                  const emitidos = Number(row.TOTAL_EMITIDOS ?? pipelineAberto + faturados);
                  const consolidatedObj = {
                    ORCAMENTOS_EMITIDOS_TOTAL: emitidos,
                    VALOR_TOTAL_EMITIDO: Number(row.VALOR_EMITIDO || 0),
                    ORCAMENTOS_EM_ABERTO_TOTAL_PIPELINE: pipelineAberto,
                    VALOR_PIPELINE_EM_ABERTO: Number(row.FATURAMENTO_TOTAL || 0),
                    ORCAMENTOS_EM_ABERTO_PUROS: emAbertoSemAtendimento,
                    ORCAMENTOS_PARCIAIS: parciais,
                    ORCAMENTOS_FATURADOS: faturados,
                    VALOR_FATURADO: Number(row.VALOR_FATURADOS || 0),
                    TICKET_MEDIO_PIPELINE_ABERTO: Number(row.TICKET_MEDIO || 0),
                  };
                  modelData =
                    agg.porFilial.length > 1
                      ? [{ CONSOLIDADO: consolidatedObj, POR_FILIAL: agg.porFilial }]
                      : [consolidatedObj];
                } else if (agg.porFilial.length > 1) {
                  modelData = [{ CONSOLIDADO: row, POR_FILIAL: agg.porFilial }];
                } else {
                  modelData = [row];
                }
              } else if (
                toolName === 'consultar_fluxo_financeiro' &&
                args.consolidado === true &&
                Array.isArray(queryData) &&
                queryData.length > 0 &&
                queryData.some((r: any) => r?.CODFILIAL !== undefined && r?.CODFILIAL !== null)
              ) {
                const aggFin = aggregateFinanceSummaryRows(queryData, args, branchScope);
                modelData = [
                  {
                    CONSOLIDADO: {
                      ...(aggFin.hasReceber ? { A_RECEBER: aggFin.valRec, TITULOS_RECEBER: aggFin.qtdRec } : {}),
                      ...(aggFin.hasPagar ? { A_PAGAR: aggFin.valPag, TITULOS_PAGAR: aggFin.qtdPag } : {}),
                    },
                    POR_FILIAL: aggFin.porFilial,
                  },
                ];
              }

              envelopeForModel = formatToolOutputForModel(modelData, maxAiRows);
              if (
                toolName === 'consultar_itens' &&
                Array.isArray(modelData) &&
                modelData.some(
                  (r: any) => Array.isArray(r?.SALDOS_POR_FILIAL) && r.SALDOS_POR_FILIAL.length > 1
                )
              ) {
                envelopeForModel.aviso =
                  'O produto possui estoque distribuído por filial em SALDOS_POR_FILIAL. Informe na resposta o saldo total e a quantidade disponível em cada filial usando os nomes oficiais.';
              } else if (isResumoOrcamento && Array.isArray(queryData) && queryData.length > 0) {
                envelopeForModel.aviso =
                  'Use exatamente os valores pré-calculados acima: ORCAMENTOS_EM_ABERTO_TOTAL_PIPELINE já soma em aberto puros + parciais; ORCAMENTOS_FATURADOS são os convertidos; ORCAMENTOS_EMITIDOS_TOTAL é o total do período. JAMAIS some faturados com parciais.';
              } else if (
                toolName === 'consultar_historico_cliente' &&
                Array.isArray(queryData) &&
                Number(queryData[0]?.TOTAL_CLIENTES_CORRESPONDENTES || 0) > 1
              ) {
                envelopeForModel.aviso =
                  'ATENÇÃO: existem múltiplos clientes homônimos para o nome pesquisado (veja CLIENTES_HOMONIMOS com os saldos individuais). Informe explicitamente ao usuário quantos clientes com esse nome foram encontrados, destaque quem possui débitos/pendências em aberto (com código e nome completo) e mencione brevemente os demais homônimos encontrados para evitar confusão.';
              } else if (
                toolName === 'consultar_pedidos_orcamentos' &&
                Array.isArray(queryData) &&
                Number(args.limite) > 0 &&
                queryData.length >= Number(args.limite)
              ) {
                envelopeForModel.truncado = true;
                envelopeForModel.aviso = `ATENÇÃO: a consulta atingiu o teto técnico de ${queryData.length} registros retornados, portanto ${queryData.length} NÃO é o total real de pedidos do período (há mais registros no sistema). JAMAIS afirme que o período totalizou ${queryData.length} pedidos; para citar o total real de pedidos ou faturamento do período, acione consultar_resumo_vendas.`;
              } else if (
                toolName === 'executar_consulta_leitura_segura' &&
                Array.isArray(queryData) &&
                queryData.length >= 1
              ) {
                const colStats = computeExactColumnTotals(queryData, String(args.sql || ''));
                if (colStats.hitFirstLimit && colStats.firstLimit) {
                  envelopeForModel.aviso = `Recorte Top ${colStats.firstLimit} (limite FIRST ${colStats.firstLimit} atingido): NÃO some estas ${queryData.length} linhas como se fossem o total geral da empresa nem afirme que existem apenas ${queryData.length} registros no total; se precisar do total geral, execute consulta âncora consolidada separada.`;
                } else if (colStats.totals) {
                  envelopeForModel.totaisExatosDasLinhasRetornadas = colStats.totals;
                  envelopeForModel.aviso =
                    'Ao citar totais consolidados, taxas ou percentuais (%) no texto, USE EXATAMENTE os valores pré-calculados em "totaisExatosDasLinhasRetornadas" — NUNCA calcule somas ou divisões mentalmente.';
                }
              }
            }

            const visualHint = describeRichBlocksForModel(acceptedToolBlocks);
            if (visualHint) {
              envelopeForModel.visualizacaoNaTela = visualHint;
            }

            toolResultsParts.push({
              functionResponse: {
                name: toolName,
                id: call.id,
                response: { output: envelopeForModel },
              },
            });
          } catch (err: any) {
            toolResultsParts.push({
              functionResponse: {
                name: toolName,
                id: call.id,
                response: { error: err.message },
              },
            });
          }
        }

        // Reconstrói o turno do modelo preservando functionCall e eventuais thoughtSignatures
        currentContents.push({
          role: 'model',
          parts: turnParts,
        });
        currentContents.push({
          role: 'user',
          parts: toolResultsParts,
        });

        emit({
          type: 'status',
          step: 'generating',
          label: collectedBlocks.length > 0 ? 'Resumindo análise...' : 'Organizando a resposta...',
        });
      }

      // Recuperação caso o texto final venha vazio após as ferramentas
      if (!finalText || finalText.trim() === '') {
        try {
          const recoveryStream = await aiClient.models.generateContentStream({
            model,
            contents: [
              ...currentContents,
              {
                role: 'user',
                parts: [
                  {
                    text: 'Com base exclusivamente nos dados obtidos acima (sem inventar nada), forneça a resposta executiva direta (padrão BLUF) ao usuário.',
                  },
                ],
              },
            ] as any,
            config: {
              systemInstruction,
              temperature: 0,
            },
          });
          for await (const chunk of recoveryStream) {
            const parts = chunk.candidates?.[0]?.content?.parts || [];
            for (const part of parts as any[]) {
              if (part.text && !part.thought) {
                finalText += part.text;
                emittedAnyDelta = true;
                emit({ type: 'delta', text: part.text });
              }
            }
          }
        } catch {
          finalText = 'Dados consultados com sucesso no sistema.';
          if (!emittedAnyDelta) {
            emit({ type: 'delta', text: finalText });
          }
        }
      }

      // No modo Avançada: 1 card principal limpo (com % por item sobre o total real) + rodapé de critérios fundido
      const criteriaBlock =
        effectiveMode === 'avancada'
          ? buildAnalyticalCriteriaFooter(analyticalAudit, company, branchScope?.branchNameMap)
          : null;
      const primaryBlocks =
        effectiveMode === 'avancada'
          ? enrichAdvancedBlocks(collectedBlocks.slice(0, 1), toolOutputs)
          : collectedBlocks.slice(0, maxContentBlocks);
      const finalBlocks = criteriaBlock ? [...primaryBlocks, criteriaBlock] : primaryBlocks;
      if (finalBlocks.length > 0 && (criteriaBlock || finalBlocks.length !== lastEmittedBlocksCount)) {
        emit({ type: 'blocks', blocks: finalBlocks, tableData });
      }

      const suggestedQuestions = buildContextualSuggestions(
        toolsUsed,
        toolOutputs,
        company,
        userRole,
        perms,
        effectiveMode
      );
      emit({ type: 'suggestions', suggestedQuestions });
      emit({ type: 'done', toolsUsed, mode: effectiveMode });

      const finalResult: CopilotResponse = {
        role: 'assistant',
        mode: effectiveMode,
        content: sanitizeBusinessProse(finalText.trim()) || 'Dados consultados com sucesso no sistema.',
        tableData,
        blocks: finalBlocks.length > 0 ? finalBlocks : undefined,
        suggestedQuestions,
        toolsUsed,
      };

      if (isInitialQuestion && !skipCacheForFallback) {
        saveToCache(cacheKey, finalResult);
      }

      return finalResult;
    } catch (err: any) {
      console.warn(`[Aviso] Tentativa com ${model} falhou: ${err.message || err}`);

      // Se já começou a transmitir texto ao cliente, não troca de modelo no meio da frase
      if (emittedAnyDelta) {
        throw err;
      }

      if (emittedEarlyBlocks) {
        emit({ type: 'blocks', blocks: [] });
      }

      const isRateLimit =
        err.status === 429 ||
        err.message?.includes('429') ||
        err.message?.includes('RESOURCE_EXHAUSTED') ||
        err.message?.includes('quota');

      if (isRateLimit && model === candidateModels[candidateModels.length - 1]) {
        const rateLimitResp: CopilotResponse = {
          role: 'assistant',
          mode: effectiveMode,
          content:
            '**Limite temporário de consultas atingido**\n\nO limite do plano gratuito da IA foi atingido no momento. Aguarde alguns segundos e tente enviar sua pergunta novamente.',
          suggestedQuestions: [
            'Quanto faturamos hoje?',
            'Quais os 5 produtos mais vendidos?',
            'Quais contas vencem esta semana?',
          ],
          toolsUsed: [],
        };
        emit({ type: 'delta', text: rateLimitResp.content });
        emit({ type: 'suggestions', suggestedQuestions: rateLimitResp.suggestedQuestions || [] });
        emit({ type: 'done', toolsUsed: [], mode: effectiveMode });
        return rateLimitResp;
      }

      if (model === candidateModels[candidateModels.length - 1]) {
        throw err;
      }
    }
  }

  const genericResp: CopilotResponse = {
    role: 'assistant',
    mode: effectiveMode,
    content: 'Não foi possível processar a consulta no momento.',
    toolsUsed: [],
  };
  emit({ type: 'delta', text: genericResp.content });
  emit({ type: 'done', toolsUsed: [], mode: effectiveMode });
  return genericResp;
}

export async function askCopilot(
  userMessage: string,
  companyId: string = 'empresa-piloto-001',
  history?: ChatHistoryItem[],
  userRole?: string,
  vendedorId?: string,
  mode: CopilotMode = 'direta',
  branchScope?: ResolvedBranchScope
): Promise<CopilotResponse> {
  return askCopilotStream(
    userMessage,
    companyId,
    history,
    userRole,
    vendedorId,
    undefined,
    mode,
    branchScope
  );
}
