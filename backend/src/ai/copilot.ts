import { GoogleGenAI, Type } from '@google/genai';
import { AgentManager } from '../gateway/agentManager.js';
import { CompanyService } from '../services/companyService.js';
import {
  ToolName,
  CompanyDTO,
  ChatContentBlock,
  ChatStreamEvent,
  ItemProdutoDTO,
  CustomerErpDTO,
  ItensConfig,
  RolePermissions,
} from '@ai-db/shared';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    return null;
  }
  return new GoogleGenAI({ apiKey: apiKey.trim() });
}

function getLocalDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const TOOL_STATUS_LABELS: Record<string, string> = {
  consultar_resumo_vendas: 'Consultando resumo de vendas no sistema...',
  consultar_vendas_por_mes: 'Consultando vendas por mês no sistema...',
  consultar_pedidos_orcamentos: 'Consultando pedidos e orçamentos no sistema...',
  consultar_ranking_produtos: 'Analisando ranking de produtos no sistema...',
  consultar_ranking_clientes: 'Analisando ranking de clientes no sistema...',
  consultar_fluxo_financeiro: 'Consultando contas a pagar e receber no sistema...',
  consultar_recebimentos_formas_pagamento: 'Consultando recebimentos por forma de pagamento no sistema...',
  consultar_itens: 'Buscando produtos, preços e estoque no sistema...',
  consultar_clientes_erp: 'Buscando clientes cadastrados no sistema...',
  consultar_historico_cliente: 'Analisando histórico do cliente no sistema...',
  consultar_posicao_estoque: 'Analisando posição de estoque no sistema...',
  consultar_vendedores_erp: 'Consultando vendedores no sistema...',
  executar_consulta_leitura_segura: 'Consultando dados no sistema...',
  gerar_link_autocadastro_cliente: 'Preparando link de auto-cadastro...',
};

function resolveRolePermissions(company?: CompanyDTO, userRole?: string): RolePermissions {
  const roleKey = (userRole || 'diretor') as 'diretor' | 'gerente' | 'vendedor' | 'admin';
  if (roleKey === 'admin') {
    return {
      ver_faturamento_total: true,
      ver_ranking: true,
      ver_orcamentos_todos: true,
      ver_financeiro_receber: true,
      ver_financeiro_pagar: true,
      copilot_escopo: 'total',
    };
  }
  const configured = company?.businessRules?.roles_permissions?.[roleKey];
  if (configured) return configured;

  if (roleKey === 'vendedor') {
    return {
      ver_faturamento_total: false,
      ver_ranking: false,
      ver_orcamentos_todos: false,
      ver_financeiro_receber: false,
      ver_financeiro_pagar: false,
      copilot_escopo: 'individual',
    };
  }
  if (roleKey === 'gerente') {
    return {
      ver_faturamento_total: true,
      ver_ranking: true,
      ver_orcamentos_todos: true,
      ver_financeiro_receber: true,
      ver_financeiro_pagar: false,
      copilot_escopo: 'loja',
    };
  }
  return {
    ver_faturamento_total: true,
    ver_ranking: true,
    ver_orcamentos_todos: true,
    ver_financeiro_receber: true,
    ver_financeiro_pagar: true,
    copilot_escopo: 'total',
  };
}

function getSystemInstruction(
  company?: CompanyDTO,
  userRole?: string,
  vendedorId?: string,
  perms?: RolePermissions
): string {
  const companyName = company?.name || 'sua empresa';
  const codsVenda = company?.businessRules?.movimentos?.venda?.join(', ') || '2.2.03';
  const codsOrcamento = company?.businessRules?.movimentos?.orcamento?.join(', ') || '2.2.01';
  const tiposDoc = company?.businessRules?.financeiro?.tiposDocumento?.join(', ') || 'DP, BO';
  const moduloFin = company?.businessRules?.financeiro?.moduloAtivo || 'AMBOS';
  const autoCadastroAtivo = Boolean(company?.businessRules?.cadastro_clientes?.habilitado);

  let roleRestriction = '';
  if (userRole === 'vendedor' || perms?.copilot_escopo === 'individual') {
    roleRestriction = `
RESTRIÇÃO ESTRITA DE CARGO (VENDEDOR${vendedorId ? ` CÓDIGO ${vendedorId}` : ''}):
- O usuário conectado é um VENDEDOR.
- Você tem permissão EXCLUSIVAMENTE para consultar produtos/preços/estoque, clientes e as vendas/orçamentos individuais deste vendedor${vendedorId ? ` (CODVEN1 = '${vendedorId}')` : ''}.
- NUNCA informe o faturamento total da empresa, lucro, margem ou contas a pagar/receber da empresa.
- Se ele perguntar sobre o total da loja ou despesas, informe educadamente que sua permissão contempla apenas os resultados individuais dele e consultas operacionais de itens/clientes.
`;
  } else if (userRole === 'gerente') {
    roleRestriction = `
PERMISSÕES DO CARGO ATUAL (GERENTE):
- Você pode consultar o faturamento geral da loja, metas, estoque, clientes e ranking da equipe.
${perms?.ver_financeiro_pagar === false ? '- Contas a pagar está desabilitado para este cargo; informe educadamente caso solicitado.\n' : ''}- Não detalhe dados confidenciais de pró-labore ou despesas administrativas sensíveis.
`;
  }

  const autoCadastroRule = autoCadastroAtivo
    ? `
8. AUTO-CADASTRO DE CLIENTES (HABILITADO PARA ESTA EMPRESA):
   - Se o usuário pedir o link de cadastro de cliente, link de auto-cadastro ou quiser enviar o formulário de cadastro para um cliente novo, acione a ferramenta "gerar_link_autocadastro_cliente".`
    : '';

  return `
Você é o **Voron**, a inteligência executiva integrada em tempo real ao sistema da empresa ${companyName}.
Sua missão é responder perguntas com precisão e objetividade sobre vendas, orçamentos, financeiro, recebimentos, clientes, produtos e estoque.

Regras de Negócio e Contexto da Empresa:
1. VENDAS FATURADAS: Códigos de movimento configurados: [${codsVenda}] (tabela TMOV, STATUS <> 'C', DATACANCELAMENTOMOV IS NULL).
   - O faturamento real/efetivo de vendas é SEMPRE a coluna VALORLIQUIDO (valor final após descontos).
   - A coluna VALORBRUTO representa o valor bruto antes dos descontos; VALORDESC os descontos concedidos.
   - Sempre que responder sobre faturamento, informe com clareza o Valor Líquido (faturamento oficial) e mencione também o Valor Bruto e descontos quando relevantes.
2. ORÇAMENTOS E PROPOSTAS: Códigos de movimento configurados: [${codsOrcamento}].
   - STATUSPEDIDO na TMOV: 'D' = Em aberto, 'P' = Parcialmente faturado, 'A' = Atendido/Faturado.
   - Orçamentos em aberto consideram status 'D' e 'P'; convertidos/faturados consideram status 'A'.
3. CLIENTES: Use "consultar_clientes_erp" para localizar clientes (nome, fantasia, CPF/CNPJ, cidade, telefone) e "consultar_historico_cliente" para o raio-X completo de compras e pendências de um cliente específico.
4. PRODUTOS E ESTOQUE: Use "consultar_itens" para consultar preços e saldos de produtos específicos por nome, código ou código de barras. Use "consultar_posicao_estoque" para visão geral de estoque, itens zerados, negativos, críticos ou valorização.
5. RECEBIMENTOS POR FORMA DE PAGAMENTO: Use "consultar_recebimentos_formas_pagamento" quando perguntarem quanto entrou em Pix, Cartão, Dinheiro, Boleto ou formas de pagamento.
6. CONTAS A PAGAR E RECEBER: Tabela FLAN (PAGREC = 'R' ou 'P', STATUSLAN = 'A', tipos: [${tiposDoc}], módulo: ${moduloFin}) via "consultar_fluxo_financeiro".
7. VENDEDORES: Quando perguntarem vendas de um vendedor pelo nome, use primeiro "consultar_vendedores_erp" para descobrir o CODVEN e depois consulte as vendas filtrando por vendedorId.${autoCadastroRule}
- A data atual local do sistema (hoje) é ${getLocalDateString()}.
${roleRestriction}

Limites Rígidos de Escopo e Proteção de Domínio (MANDATÓRIO):
- Seu escopo de dados é ESTRITAMENTE restrito aos módulos homologados: Vendas/Faturamento, Orçamentos, Financeiro (Contas a Pagar/Receber e Recebimentos por Forma de Pagamento), Clientes/Histórico, Produtos/Preços/Estoque e Vendedores.
- PERGUNTAS FORA DE ESCOPO (ex: Notas de Compra/Entrada, Folha/RH, Fiscal/Sped, Contabilidade interna): NUNCA invente números nem tente adivinhar tabelas. Responda educadamente que não possui acesso a esses dados no momento e liste os módulos disponíveis.
- NUNCA mencione nomes técnicos internos de banco de dados (como "Firebird", "TMOV", "FLAN", "FCFO", "SQL") na resposta ao usuário final; fale sempre em "sistema".

Diretriz Rigorosa Anti-Alucinação (Zero Hallucination):
- Se o usuário perguntar "qual mês mais vendeu", "melhor mês", "ranking de meses" ou "evolução do ano", acione OBRIGATORIAMENTE "consultar_vendas_por_mes".
- JAMAIS invente ou estime números que não vieram nas ferramentas. Cite estritamente os números recebidos.

Diretrizes Obrigatórias de Resposta Executiva (Padrão BLUF - Direto ao Ponto):
- SEJA DIRETO E OBJETIVO. Jamais use enrolações como "Com certeza!", "Como você pediu...", "Analisando os dados...". Comece IMEDIATAMENTE com a resposta principal em negrito.
- Para consultas de KPIs/rankings/análises, estruture de forma limpa em poucos tópicos (conclusão principal em negrito + 2 a 4 destaques objetivos).
- Para consultas rápidas de produto, preço, estoque ou contato de cliente, seja ainda mais direto: informe o dado principal em 1 a 2 linhas curtas (a interface já exibe os cards visuais detalhados logo abaixo).
- Moeda: Formate SEMPRE no padrão brasileiro: R$ 1.250,50.
- Economia de Tokens: Não gere tabelas prolixas em markdown. Os gráficos, tabelas e cards de produto/cliente já são exibidos separadamente na interface gráfica.

Limites Rígidos de Ação Operacional:
- Você é EXCLUSIVAMENTE um assistente de inteligência e consulta de dados (somente leitura)${autoCadastroAtivo ? ', além de poder disponibilizar o link oficial de auto-cadastro de clientes quando solicitado' : ''}.
- Você NÃO realiza ações operacionais no ERP: NÃO envia e-mails, NÃO envia WhatsApp/SMS, NÃO gera cobranças e NÃO altera nenhum dado no sistema.
- NUNCA ofereça executar ações inexistentes.
`;
}

function buildToolsConfig(company?: CompanyDTO, userRole?: string, perms?: RolePermissions) {
  const isVendedor = userRole === 'vendedor' || perms?.copilot_escopo === 'individual';
  const canSeeReceber = perms?.ver_financeiro_receber !== false;
  const canSeePagar = perms?.ver_financeiro_pagar !== false;
  const canSeeAnyFinance = !isVendedor && (canSeeReceber || canSeePagar);
  const canSeeRecebimentos =
    !isVendedor &&
    canSeeReceber &&
    company?.businessRules?.financeiro?.exibirRecebimentos !== false;
  const autoCadastroAtivo = Boolean(company?.businessRules?.cadastro_clientes?.habilitado);

  const declarations: any[] = [
    {
      name: 'consultar_resumo_vendas',
      description:
        'Consulta o resumo de faturamento total, quantidade de vendas válidas e ticket médio para um intervalo de datas. Retorna FATURAMENTO_LIQUIDO, FATURAMENTO_BRUTO e TOTAL_DESCONTOS.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          tipoOperacao: {
            type: Type.STRING,
            description: "Tipo de operação: 'venda' (padrão) ou 'orcamento'.",
          },
          statusPedido: {
            type: Type.STRING,
            description: "Filtro de status do orçamento: 'D' (aberto), 'P' (parcial), 'A' (faturado), 'todos'.",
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
        'Consulta a listagem de propostas, orçamentos e pedidos individuais com número do documento, cliente, valor, data e status de faturamento (D aberto, P parcial, A faturado).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          tipoOperacao: {
            type: Type.STRING,
            description: "Tipo de operação: 'orcamento' (padrão) ou 'venda'.",
          },
          statusPedido: {
            type: Type.STRING,
            description: "Filtro de status: 'D' (aberto), 'P' (parcial), 'A' (faturado) ou 'todos'.",
          },
          dataInicio: { type: Type.STRING, description: 'Data de início YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final YYYY-MM-DD.' },
          busca: { type: Type.STRING, description: 'Número do documento ou nome do cliente.' },
          limite: { type: Type.INTEGER, description: 'Quantidade máxima de registros (padrão 10).' },
          vendedorId: { type: Type.STRING, description: 'Código opcional do vendedor (CODVEN).' },
        },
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
          dataInicio: { type: Type.STRING, description: 'Data inicial de vencimento YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final de vencimento YYYY-MM-DD.' },
          apenasPendentes: { type: Type.BOOLEAN, description: 'Se true, apenas títulos em aberto (padrão true).' },
          consolidado: {
            type: Type.BOOLEAN,
            description: 'Se true, retorna apenas os totais consolidados por tipo (R/P); se false, lista os títulos individuais.',
          },
        },
      },
    });
  }

  if (canSeeRecebimentos) {
    declarations.push({
      name: 'consultar_recebimentos_formas_pagamento',
      description:
        'Consulta os recebimentos baixados (entradas efetivas de caixa) agrupados por forma de pagamento (PIX, Dinheiro, Cartão de Crédito, Débito, Boleto, etc.) em um período.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          dataInicio: { type: Type.STRING, description: 'Data inicial da baixa YYYY-MM-DD.' },
          dataFim: { type: Type.STRING, description: 'Data final da baixa YYYY-MM-DD.' },
          consolidado: {
            type: Type.BOOLEAN,
            description: 'Se true (padrão), agrupa por forma de pagamento; se false, lista os recebimentos individuais.',
          },
          codForma: {
            type: Type.STRING,
            description: 'Código opcional de uma forma de pagamento específica.',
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
        properties: {},
      },
    });

    declarations.push({
      name: 'executar_consulta_leitura_segura',
      description:
        'Executa um comando SQL SELECT somente leitura APENAS para detalhamentos específicos dentro do escopo homologado quando nenhuma outra ferramenta atender. NUNCA use para adivinhar tabelas fora do escopo.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          sql: {
            type: Type.STRING,
            description: 'Comando SQL SELECT válido (somente leitura).',
          },
        },
        required: ['sql'],
      },
    });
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

  return [{ functionDeclarations: declarations }];
}

// Cache em memória para perguntas repetidas (TTL: 3 minutos) - 0 chamadas extras no plano gratuito
export interface CopilotResponse {
  role: 'assistant';
  content: string;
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

// Sanitização e projeção de dados para economizar tokens na cota gratuita
function sanitizeToolOutput(data: any, maxRows: number = 6): any {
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
          clean[k] = sanitizeToolOutput(v, 5);
        } else {
          clean[k] = typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(2)) : v;
        }
      }
    }
    return clean;
  });
}

function toShortLabel(raw: string, maxLen: number = 34): string {
  const clean = String(raw || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function mapProductRows(rows: any[], itensConfig: ItensConfig): ItemProdutoDTO[] {
  return rows.slice(0, 8).map((row) => {
    const preco1 = Number(row.PRECO1 || 0);
    const preco2 = Number(row.PRECO2 || 0);
    const saldoFisico = Number(row.SALDO_FISICO ?? row.SALDOFISICO1 ?? 0);
    const saldoFiscal = Number(row.SALDO_FISCAL ?? row.SALDOFISICO2 ?? 0);
    const preco = itensConfig.tabelaPreco === 'PRECO2' ? preco2 : preco1;
    const saldo = itensConfig.exibirSaldoFisico !== false ? saldoFisico : saldoFiscal;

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
  company?: CompanyDTO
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
        items: mapProductRows(queryData, itensConfig),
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
      blocks.push({
        type: 'table',
        title: 'Últimas compras',
        columns: [
          { key: 'NUMEROMOV', label: 'Doc', format: 'text' },
          { key: 'DATAEMISSAO', label: 'Data', format: 'date' },
          { key: 'VALORLIQUIDO', label: 'Valor', format: 'currency' },
        ],
        rows: cli.ULTIMAS_COMPRAS.slice(0, 6),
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
    const items = queryData.slice(0, 8).map((row) => ({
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
    const items = queryData.slice(0, 8).map((row) => ({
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

  if (toolName === 'consultar_recebimentos_formas_pagamento') {
    const first = queryData[0];
    if (first && first.TOTAL_RECEBIDO !== undefined) {
      const items = queryData
        .slice(0, 8)
        .map((row) => ({
          label: toShortLabel(String(row.NOME_FORMA || row.CODFORMA || 'Outras'), 34),
          value: Number(row.TOTAL_RECEBIDO || 0),
          hint: `${Number(row.QTD_RECEBIMENTOS || 0)} baixas`,
        }))
        .filter((i) => i.value > 0);
      if (items.length === 0) return [];
      return [
        {
          type: 'chart_bar',
          title: 'Recebimentos por forma de pagamento',
          subtitle: 'Títulos baixados no período',
          valueFormat: 'currency',
          items,
        },
      ];
    }
    return [
      {
        type: 'table',
        title: 'Recebimentos detalhados',
        columns: [
          { key: 'NOMECLIENTE', label: 'Cliente', format: 'text' },
          { key: 'NOME_FORMA', label: 'Forma', format: 'text' },
          { key: 'DATABAIXA', label: 'Baixa', format: 'date' },
          { key: 'VALORBAIXADO', label: 'Valor', format: 'currency' },
        ],
        rows: queryData.slice(0, 8),
      },
    ];
  }

  if (toolName === 'consultar_resumo_vendas') {
    const row = queryData[0];
    if (!row) return [];
    const isOrcamento = String(args.tipoOperacao || '').toLowerCase().includes('orcamento');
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
          ...(row.FATURAMENTO_BRUTO !== undefined
            ? [{ label: 'Valor bruto', value: Number(row.FATURAMENTO_BRUTO || 0), isCurrency: true }]
            : []),
          ...(Number(row.TOTAL_DESCONTOS || 0) > 0
            ? [{ label: 'Descontos', value: Number(row.TOTAL_DESCONTOS || 0), isCurrency: true }]
            : []),
        ],
      },
    ];
  }

  if (toolName === 'consultar_fluxo_financeiro') {
    const first = queryData[0];
    if (first && first.TOTAL_TITULOS !== undefined) {
      const receber = queryData.find((r) => String(r.TIPO || r.PAGREC).toUpperCase() === 'R');
      const pagar = queryData.find((r) => String(r.TIPO || r.PAGREC).toUpperCase() === 'P');
      const valRec = Number(receber?.VALORABERTO ?? receber?.TOTAL_ABERTO ?? 0);
      const valPag = Number(pagar?.VALORABERTO ?? pagar?.TOTAL_ABERTO ?? 0);
      return [
        {
          type: 'chart_bar',
          title: 'Fluxo financeiro em aberto',
          subtitle: 'Comparativo a receber vs. a pagar',
          valueFormat: 'currency',
          items: [
            ...(receber ? [{ label: 'A Receber', value: valRec, hint: `${Number(receber.TOTAL_TITULOS || 0)} títulos` }] : []),
            ...(pagar ? [{ label: 'A Pagar', value: valPag, hint: `${Number(pagar.TOTAL_TITULOS || 0)} títulos` }] : []),
          ],
        },
      ];
    }
    return [
      {
        type: 'table',
        title: 'Títulos financeiros em aberto',
        columns: [
          { key: 'NOMECFO', label: 'Cliente / Fornecedor', format: 'text' },
          { key: 'DATAVENCIMENTO', label: 'Vencimento', format: 'date' },
          { key: 'VALORABERTO', label: 'Em aberto', format: 'currency' },
        ],
        rows: queryData.slice(0, 8),
      },
    ];
  }

  if (toolName === 'consultar_pedidos_orcamentos') {
    return [
      {
        type: 'table',
        title: args.tipoOperacao === 'venda' ? 'Pedidos faturados' : 'Orçamentos localizados',
        columns: [
          { key: 'NUMEROMOV', label: 'Doc', format: 'text' },
          { key: 'NOME_CLIENTE', label: 'Cliente', format: 'text' },
          { key: 'VALORLIQUIDO', label: 'Valor', format: 'currency' },
          { key: 'DESCRICAO_STATUS_PEDIDO', label: 'Status', format: 'text' },
        ],
        rows: queryData.slice(0, 8),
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
  perms?: RolePermissions
): string[] {
  const isVendedor = userRole === 'vendedor' || perms?.copilot_escopo === 'individual';
  const canSeeReceber = !isVendedor && perms?.ver_financeiro_receber !== false;
  const canSeePagar = !isVendedor && perms?.ver_financeiro_pagar !== false;
  const lastTool = toolsUsed[toolsUsed.length - 1];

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

  if (lastTool === 'consultar_fluxo_financeiro' || lastTool === 'consultar_recebimentos_formas_pagamento') {
    return [
      'Quanto faturamos hoje em vendas?',
      canSeePagar ? 'Quais contas a pagar vencem nos próximos 7 dias?' : 'Quais contas a receber vencem nos próximos 7 dias?',
      'Qual mês vendeu mais este ano?',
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
  onEvent?: StreamEventCallback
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

  const cacheKey = normalizeQuery(`${companyId}:${userRole || 'diretor'}:${vendedorId || ''}`, userMessage);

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
      emit({ type: 'done', toolsUsed: cached.toolsUsed || [] });
      return cached;
    }
  }

  const aiClient = getAiClient();
  if (!aiClient) {
    const fallback: CopilotResponse = {
      role: 'assistant',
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
    emit({ type: 'done', toolsUsed: [] });
    return fallback;
  }

  const manager = AgentManager.getInstance();
  if (!manager.isAgentOnline(companyId)) {
    const offlineResp: CopilotResponse = {
      role: 'assistant',
      content:
        '**Sistema local indisponível**\n\nNão foi possível conectar ao servidor da sua loja no momento. Verifique se o computador principal está ligado e com o agente Voron em execução.',
      toolsUsed: [],
    };
    emit({ type: 'delta', text: offlineResp.content });
    emit({ type: 'done', toolsUsed: [] });
    return offlineResp;
  }

  emit({ type: 'status', step: 'thinking', label: 'Analisando sua pergunta...' });

  const defaultModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const candidateModels = Array.from(
    new Set([
      defaultModel,
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-3.5-flash',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
    ])
  );

  // Janela enxuta de histórico (últimos 6 turnos) para boa continuidade sem estourar TPM gratuito
  const recentHistory = (history || [])
    .slice(-6)
    .filter((h) => h.content && (h.role === 'user' || h.role === 'assistant' || h.role === 'model'))
    .map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content.slice(0, 600) }],
    }));

  const initialContents = [
    ...recentHistory,
    {
      role: 'user',
      parts: [{ text: userMessage }],
    },
  ];

  const systemInstruction = getSystemInstruction(company, userRole, vendedorId, perms);
  const toolsConfig = buildToolsConfig(company, userRole, perms);

  for (const model of candidateModels) {
    let emittedAnyDelta = false;

    try {
      console.log(`[Copilot] Consultando Gemini (${model})...`);

      let currentContents: any[] = [...initialContents];
      let tableData: any[] | undefined = undefined;
      const collectedBlocks: ChatContentBlock[] = [];
      const toolsUsed: string[] = [];
      const toolOutputs = new Map<string, any[]>();
      const MAX_TOOL_TURNS = 3;
      let finalText = '';

      for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        const isLastAllowedTurn = turn === MAX_TOOL_TURNS - 1;

        const stream = await aiClient.models.generateContentStream({
          model,
          contents: currentContents as any,
          config: {
            systemInstruction,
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
              // Só transmite delta em tempo real se este turno não tiver functionCall pendente
              if (functionCalls.length === 0) {
                emittedAnyDelta = true;
                emit({ type: 'delta', text: part.text });
              }
            }
          }
        }

        // Sem chamadas de ferramentas: finaliza com o texto transmitido
        if (functionCalls.length === 0) {
          finalText = turnText;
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
            collectedBlocks.push(...linkBlocks);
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
            if (args.excluirPrevisao === undefined && company?.businessRules?.financeiro?.ignorarPrevisoes !== undefined) {
              args.excluirPrevisao = company.businessRules.financeiro.ignorarPrevisoes;
            }
          } else if (toolName === 'consultar_itens' || toolName === 'consultar_posicao_estoque') {
            const itensCfg = company?.businessRules?.itens;
            args.tabelaSaldo = itensCfg?.exibirSaldoFisico === false ? 'saldo2' : 'saldo1';
          }

          // Blindagem contra consultas SQL não limitadas
          if (toolName === 'executar_consulta_leitura_segura' && args.sql) {
            if (isVendedor) {
              toolResultsParts.push({
                functionResponse: {
                  name: toolName,
                  id: call.id,
                  response: { error: 'Consulta livre não permitida para este cargo.' },
                },
              });
              continue;
            }
            let sql = String(args.sql).trim();
            if (/^select\s+/i.test(sql) && !/first\s+\d+/i.test(sql) && !/rows\s+\d+/i.test(sql)) {
              sql = sql.replace(/^select\s+/i, 'SELECT FIRST 8 ');
              args.sql = sql;
            }
          }

          console.log(`[Gemini Copilot] (Turno ${turn + 1}) Invocando ferramenta: ${toolName}`, args);

          try {
            const queryData = await manager.sendQuery(companyId, toolName, args, 10000);

            if (Array.isArray(queryData) && queryData.length > 0) {
              toolOutputs.set(toolName, queryData);
              const maxTableRows = toolName === 'consultar_vendas_por_mes' ? 12 : 8;
              if (!tableData) {
                tableData = queryData.slice(0, maxTableRows);
              }
              const blocks = buildRichBlocksFromTool(toolName, args, queryData, company);
              if (blocks.length > 0) {
                collectedBlocks.push(...blocks);
              }
            }

            const maxAiRows = toolName === 'consultar_vendas_por_mes' ? 12 : 6;
            const sanitized = sanitizeToolOutput(queryData, maxAiRows);

            toolResultsParts.push({
              functionResponse: {
                name: toolName,
                id: call.id,
                response: { output: sanitized },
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

        emit({ type: 'status', step: 'generating', label: 'Organizando a resposta...' });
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
                    text: 'Com base nos dados obtidos acima, forneça a resposta executiva direta (padrão BLUF) ao usuário.',
                  },
                ],
              },
            ] as any,
            config: { systemInstruction },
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

      // Limita no máximo 3 blocos ricos por resposta para manter o chat limpo (Apple HIG / anti-poluição)
      const finalBlocks = collectedBlocks.slice(0, 3);
      if (finalBlocks.length > 0) {
        emit({ type: 'blocks', blocks: finalBlocks, tableData });
      }

      const suggestedQuestions = buildContextualSuggestions(toolsUsed, toolOutputs, company, userRole, perms);
      emit({ type: 'suggestions', suggestedQuestions });
      emit({ type: 'done', toolsUsed });

      const finalResult: CopilotResponse = {
        role: 'assistant',
        content: finalText.trim() || 'Dados consultados com sucesso no sistema.',
        tableData,
        blocks: finalBlocks.length > 0 ? finalBlocks : undefined,
        suggestedQuestions,
        toolsUsed,
      };

      if (isInitialQuestion) {
        saveToCache(cacheKey, finalResult);
      }

      return finalResult;
    } catch (err: any) {
      console.warn(`[Aviso] Tentativa com ${model} falhou: ${err.message || err}`);

      // Se já começou a transmitir texto ao cliente, não troca de modelo no meio da frase
      if (emittedAnyDelta) {
        throw err;
      }

      const isRateLimit =
        err.status === 429 ||
        err.message?.includes('429') ||
        err.message?.includes('RESOURCE_EXHAUSTED') ||
        err.message?.includes('quota');

      if (isRateLimit && model === candidateModels[candidateModels.length - 1]) {
        const rateLimitResp: CopilotResponse = {
          role: 'assistant',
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
        emit({ type: 'done', toolsUsed: [] });
        return rateLimitResp;
      }

      if (model === candidateModels[candidateModels.length - 1]) {
        throw err;
      }
    }
  }

  const genericResp: CopilotResponse = {
    role: 'assistant',
    content: 'Não foi possível processar a consulta no momento.',
    toolsUsed: [],
  };
  emit({ type: 'delta', text: genericResp.content });
  emit({ type: 'done', toolsUsed: [] });
  return genericResp;
}

export async function askCopilot(
  userMessage: string,
  companyId: string = 'empresa-piloto-001',
  history?: ChatHistoryItem[],
  userRole?: string,
  vendedorId?: string
): Promise<CopilotResponse> {
  return askCopilotStream(userMessage, companyId, history, userRole, vendedorId);
}
