import { GoogleGenAI, Type } from '@google/genai';
import { AgentManager } from '../gateway/agentManager.js';
import { CompanyService } from '../services/companyService.js';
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

function getSystemInstruction(
  company?: CompanyDTO,
  userRole?: string,
  vendedorId?: string,
  perms?: RolePermissions,
  mode: CopilotMode = 'direta',
  canUseAdvancedMode: boolean = false,
  schemaPrompt?: string
): string {
  const companyName = company?.name || 'sua empresa';
  const codsVenda = company?.businessRules?.movimentos?.venda?.join(', ') || '2.2.03';
  const codsOrcamento = company?.businessRules?.movimentos?.orcamento?.join(', ') || '2.2.01';
  const tiposDoc = company?.businessRules?.financeiro?.tiposDocumento?.join(', ') || 'DP, BO';
  const moduloFin = company?.businessRules?.financeiro?.moduloAtivo || 'AMBOS';
  const autoCadastroAtivo = Boolean(company?.businessRules?.cadastro_clientes?.habilitado);
  const canSeePagar = perms?.ver_financeiro_pagar !== false;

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
${!canSeePagar ? '- Contas a pagar e saídas de caixa estão desabilitados para este cargo; informe educadamente caso solicitado.\n' : ''}- Não detalhe dados confidenciais de pró-labore ou despesas administrativas sensíveis.
`;
  }

  const autoCadastroRule = autoCadastroAtivo
    ? `
8. AUTO-CADASTRO DE CLIENTES (HABILITADO PARA ESTA EMPRESA):
   - Se o usuário pedir o link de cadastro de cliente, link de auto-cadastro ou quiser enviar o formulário de cadastro para um cliente novo, acione a ferramenta "gerar_link_autocadastro_cliente".`
    : '';

  const caixaInstruction = canSeePagar
    ? `5. EXTRATOS DE CAIXA POR FORMA DE PAGAMENTO: Use "consultar_extratos_formas_pagamento" quando perguntarem quanto entrou (tipoOperacao='entradas'), quanto saiu do caixa (tipoOperacao='saidas') ou o resumo completo de entradas, saídas e saldo líquido (tipoOperacao='todos') em Pix, Cartão, Dinheiro, Boleto ou outras formas de pagamento.`
    : `5. EXTRATOS DE CAIXA POR FORMA DE PAGAMENTO: Use "consultar_extratos_formas_pagamento" com tipoOperacao='entradas' quando perguntarem quanto entrou em Pix, Cartão, Dinheiro, Boleto ou formas de pagamento. Saídas de caixa não estão autorizadas para este cargo.`;

  const modeInstruction =
    mode === 'avancada'
      ? `
MODO ATIVO: ANÁLISE AVANÇADA (EXPLORATÓRIA):
- Prefira sempre as ferramentas homologadas prontas quando elas responderem diretamente à pergunta.
- Quando a pergunta exigir cruzamentos que não existem nas ferramentas prontas (ex.: dia da semana ou horário de pico de vendas, faturamento por grupo/marca/condição de pagamento, conversão de orçamentos, cesta de compras, clientes inativos, centros de custo ou margem bruta quando autorizada), utilize "executar_consulta_leitura_segura" seguindo rigorosamente o dicionário e as regras Firebird 5.0 abaixo.
- Antes de filtrar um produto ou cliente específico no SQL, descubra o código exato (CODPRD ou CODCFO) via "consultar_itens" / "consultar_clientes_erp" ou consulta rápida, evitando adivinhar descrições.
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

  return `
Você é o **Voron**, a inteligência executiva integrada em tempo real ao sistema da empresa ${companyName}.
Sua missão é responder perguntas com precisão e objetividade sobre vendas, orçamentos, financeiro, extratos de caixa, clientes, produtos e estoque.

Regras de Negócio e Contexto da Empresa:
1. VENDAS FATURADAS: Códigos de movimento configurados: [${codsVenda}] (STATUS <> 'C', sem cancelamento).
   - O faturamento real/efetivo de vendas é SEMPRE o Valor Líquido (valor final após descontos).
   - O Valor Bruto representa o valor antes dos descontos; Descontos representam os abatimentos concedidos.
   - Sempre que responder sobre faturamento, informe com clareza o Valor Líquido (faturamento oficial) e mencione também o Valor Bruto e descontos quando relevantes.
2. ORÇAMENTOS E PROPOSTAS: Códigos de movimento configurados: [${codsOrcamento}].
   - Status: 'D' = Em aberto, 'P' = Parcialmente faturado, 'A' = Atendido/Faturado.
   - Orçamentos em aberto consideram status 'D' e 'P'; convertidos/faturados consideram status 'A'.
3. CLIENTES: Use "consultar_clientes_erp" para localizar clientes (nome, fantasia, CPF/CNPJ, cidade, telefone) e "consultar_historico_cliente" para o raio-X completo de compras e pendências de um cliente específico.
4. PRODUTOS E ESTOQUE: Use "consultar_itens" para consultar preços e saldos de produtos específicos por nome, código ou código de barras. Use "consultar_posicao_estoque" para visão geral de estoque, itens zerados, negativos, críticos ou valorização.
${caixaInstruction}
6. CONTAS A PAGAR E RECEBER: Títulos pendentes/em aberto (tipos: [${tiposDoc}], módulo: ${moduloFin}) via "consultar_fluxo_financeiro".
7. VENDEDORES: Quando perguntarem vendas de um vendedor pelo nome, use primeiro "consultar_vendedores_erp" para descobrir o CODVEN e depois consulte as vendas filtrando por vendedorId.${autoCadastroRule}
- A data atual local do sistema (hoje) é ${getLocalDateString(company)}.
${roleRestriction}
${modeInstruction}

Limites Rígidos de Escopo e Proteção de Domínio (MANDATÓRIO):
- Seu escopo de dados é ESTRITAMENTE restrito aos módulos homologados: Vendas/Faturamento, Orçamentos, Financeiro (Contas a Pagar/Receber e Extratos de Caixa por Forma de Pagamento), Clientes/Histórico, Produtos/Preços/Estoque, Vendedores${extraAdvancedModules ? ` e ${extraAdvancedModules}` : ''}.
- PERGUNTAS FORA DE ESCOPO (ex: ${outOfScopeExamples}): NUNCA invente números nem tente adivinhar tabelas. Responda educadamente que não possui acesso a esses dados no momento e liste os módulos disponíveis.
- NUNCA mencione nomes técnicos internos de banco de dados (como "Firebird", "TMOV", "TMOVITENS", "FLAN", "FEXTRATO", "FCFO", "SQL") na resposta ao usuário final; fale sempre em "sistema".

Diretriz Rigorosa Anti-Alucinação (Zero Hallucination):
- Se o usuário perguntar "qual mês mais vendeu", "melhor mês", "ranking de meses" ou "evolução do ano", acione OBRIGATORIAMENTE "consultar_vendas_por_mes".
- JAMAIS invente ou estime números que não vieram nas ferramentas. Cite estritamente os números recebidos.
- Os retornos das ferramentas incluem metadados "totalRegistros", "exibindo" e "truncado":
  * Se "totalRegistros" for 0, informe claramente que não foram encontrados registros no sistema para os filtros informados — jamais preencha lacunas com suposições.
  * Se "truncado" for true, NUNCA afirme que existem apenas "exibindo" registros nem some apenas os itens exibidos como se fossem o total geral; cite o "totalRegistros" real ou acione uma consulta consolidada.
- Em perguntas de acompanhamento, se um código, nome completo ou número não estiver explícito nas mensagens anteriores, reconsulte a ferramenta em vez de inferir.

Diretrizes Obrigatórias de Resposta Executiva (Padrão BLUF - Direto ao Ponto):
- SEJA DIRETO E OBJETIVO. Jamais use enrolações como "Com certeza!", "Como você pediu...", "Analisando os dados...". Comece IMEDIATAMENTE com a resposta principal em negrito.
- Para consultas de KPIs/rankings/análises, estruture de forma limpa em poucos tópicos: conclusão principal em negrito + **Top 5** itens por padrão quando o usuário NÃO especificar a quantidade (quando o usuário solicitar explicitamente uma quantidade como "Top 10", "Top 15" ou "liste os 20", entregue exatamente a quantidade solicitada até o limite disponível).
- Para consultas rápidas de produto, preço, estoque ou contato de cliente, seja ainda mais direto: informe o dado principal em 1 a 2 linhas curtas (a interface já exibe os cards visuais detalhados logo abaixo).
- Moeda: Formate SEMPRE no padrão brasileiro: R$ 1.250,50.
- Economia de Tokens: Não gere tabelas prolixas em markdown. Os gráficos, tabelas e cards de produto/cliente já são exibidos separadamente na interface gráfica.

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
  mode: CopilotMode = 'direta'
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
        properties: {},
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
  dados: any;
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

  const filtered = safeRows.filter((row) => {
    const tipoRow = String(row.TIPO || 'D').trim().toUpperCase();
    const rawVal = Number(row.TOTAL_VALOR ?? row.TOTAL_RECEBIDO ?? row.VALOR ?? 0);
    const isSaida = tipoRow !== 'D' || rawVal < 0;
    if (tipoOperacao === 'entradas') return !isSaida;
    if (tipoOperacao === 'saidas') return isSaida;
    return true;
  });

  if (!consolidado) {
    return filtered.map((row) => {
      const tipoRow = String(row.TIPO || 'D').trim().toUpperCase();
      const rawVal = Number(row.VALOR ?? 0);
      const isSaida = tipoRow !== 'D' || rawVal < 0;
      return {
        ...row,
        OPERACAO: isSaida ? 'Saída' : 'Entrada',
        VALOR_ABS: Number(Math.abs(rawVal).toFixed(2)),
        DATA_STR: row.DATA ? String(row.DATA).split('T')[0] : '',
      };
    });
  }

  let totalEntradas = 0;
  let totalSaidas = 0;
  let qtdEntradas = 0;
  let qtdSaidas = 0;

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
    const tipoRow = String(row.TIPO || 'D').trim().toUpperCase();
    const cod = String(row.CODFORMA || '').trim();
    const nome = String(row.NOME_FORMA || 'Não identificado').trim();
    const rawVal = Number(row.TOTAL_VALOR ?? row.TOTAL_RECEBIDO ?? 0);
    const qtd = Number(row.QTD_LANCAMENTOS ?? row.QTD_RECEBIMENTOS ?? 0);
    const isSaida = tipoRow !== 'D' || rawVal < 0;
    const absVal = Math.abs(rawVal);

    const key = cod || 'SEM_FORMA';
    const curr = map.get(key) || {
      codforma: cod,
      nomeForma: nome,
      entradas: 0,
      saidas: 0,
      qtdEntradas: 0,
      qtdSaidas: 0,
    };

    if (isSaida) {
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
      return Math.abs(b.saldoLiquido) - Math.abs(a.saldoLiquido);
    });

  return {
    consolidado: true,
    tipoOperacao,
    totalEntradas: Number(totalEntradas.toFixed(2)),
    totalSaidas: Number(totalSaidas.toFixed(2)),
    saldoLiquido: Number((totalEntradas - totalSaidas).toFixed(2)),
    qtdEntradas,
    qtdSaidas,
    formas,
  };
}

function humanizeColumnLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/(^|\s)\S/g, (ch) => ch.toUpperCase());
}

function inferColumnFormat(
  key: string,
  rows: Array<Record<string, any>>
): 'currency' | 'number' | 'date' | 'text' {
  const sampleValues = rows
    .map((r) => r[key])
    .filter((v) => v !== null && v !== undefined && v !== '');

  if (sampleValues.length === 0) return 'text';

  const allNumeric = sampleValues.every((v) => typeof v === 'number' && Number.isFinite(v));
  const upperKey = key.toUpperCase();

  if (allNumeric) {
    const looksLikeCount =
      /QTD|QUANT|COUNT|TOTAL_VENDAS|TOTAL_COMPRAS|TOTAL_TITULOS|TOTAL_PRODUTOS|PEDIDOS|VEZES|DIAS|DIA|MES|ANO|RANK|POSICAO|NSEQ|IDMOV|IDLAN/.test(
        upperKey
      );
    const looksLikeCurrency =
      /VALOR|FATURAMENTO|RECEITA|BRUTO|LIQUIDO|DESCONTO|TICKET|PRECO|ENTRADA|SAIDA|ABERTO|VENCIDO|TOTAL_PAGO|TOTAL_RECEBIDO/.test(
        upperKey
      );
    if (looksLikeCurrency && !looksLikeCount) {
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

function buildBlocksForAnalyticalSql(rows: Array<Record<string, any>>): ChatContentBlock[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const first = rows[0];
  if (!first || typeof first !== 'object') return [];

  const keys = Object.keys(first)
    .filter((k) => rows.some((r) => r[k] !== null && r[k] !== undefined && r[k] !== ''))
    .slice(0, 5);

  if (keys.length === 0) return [];

  const columns = keys.map((key) => ({
    key,
    label: humanizeColumnLabel(key),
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
          ],
        },
      ];

      const chartItems = normalized.formas
        .slice(0, 8)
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
    return [
      {
        type: 'table',
        title:
          tipoOp === 'saidas'
            ? 'Saídas detalhadas do caixa'
            : tipoOp === 'entradas'
              ? 'Entradas detalhadas do caixa'
              : 'Extrato detalhado do caixa',
        columns: [
          { key: 'HISTORICO', label: 'Histórico', format: 'text' },
          { key: 'NOME_FORMA', label: 'Forma', format: 'text' },
          ...(tipoOp === 'todos' ? [{ key: 'OPERACAO', label: 'Operação', format: 'text' as const }] : []),
          { key: 'DATA_STR', label: 'Data', format: 'date' },
          { key: 'VALOR_ABS', label: 'Valor', format: 'currency' },
        ],
        rows: normalized.slice(0, 8),
      },
    ];
  }

  if (toolName === 'executar_consulta_leitura_segura') {
    return buildBlocksForAnalyticalSql(queryData);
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
  mode: CopilotMode = 'direta'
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

  const cacheKey = normalizeQuery(
    `${companyId}:${userRole || 'diretor'}:${vendedorId || ''}:${effectiveMode}`,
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
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
    ])
  );

  // Janela enxuta de histórico (últimos 6 turnos) para boa continuidade sem estourar TPM gratuito
  const historySliceLimit = effectiveMode === 'avancada' ? 900 : 600;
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
      ? buildSchemaContextForRole(company, perms, userRole)
      : undefined;
  const systemInstruction = getSystemInstruction(
    company,
    userRole,
    vendedorId,
    perms,
    effectiveMode,
    canUseAdvancedMode,
    schemaContext?.schemaPrompt
  );
  const toolsConfig = buildToolsConfig(company, userRole, perms, effectiveMode);

  for (const model of candidateModels) {
    let emittedAnyDelta = false;

    try {
      console.log(`[Copilot] Consultando Gemini (${model}) [modo=${effectiveMode}]...`);

      let currentContents: any[] = [...initialContents];
      let tableData: any[] | undefined = undefined;
      const collectedBlocks: ChatContentBlock[] = [];
      const toolsUsed: string[] = [];
      const toolOutputs = new Map<string, any[]>();
      const MAX_TOOL_TURNS = effectiveMode === 'avancada' ? 6 : 4;
      const queryTimeoutMs = effectiveMode === 'avancada' ? 15000 : 10000;
      let finalText = '';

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
          }

          console.log(
            `[Gemini Copilot] (Turno ${turn + 1} | ${effectiveMode}) Invocando ferramenta: ${toolName}`,
            args
          );

          try {
            const queryData = await manager.sendQuery(companyId, toolName, args, queryTimeoutMs);

            if (Array.isArray(queryData) && queryData.length > 0) {
              toolOutputs.set(toolName, queryData);
              const maxTableRows =
                toolName === 'consultar_vendas_por_mes'
                  ? 12
                  : toolName === 'executar_consulta_leitura_segura'
                    ? 20
                    : 8;
              if (!tableData) {
                tableData = queryData.slice(0, maxTableRows);
              }
              const blocks = buildRichBlocksFromTool(toolName, args, queryData, company);
              if (blocks.length > 0) {
                collectedBlocks.push(...blocks);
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
                const formasLimitadas = normalized.formas.slice(0, 10);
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
                        ...(totalFormas > formasLimitadas.length
                          ? {
                              aviso: `Os totais gerais (totalEntradas, totalSaidas, saldoLiquido) consideram todas as ${totalFormas} formas; a lista detalhada exibe as ${formasLimitadas.length} principais.`,
                            }
                          : {}),
                        dados: {
                          ...normalized,
                          formas: formasLimitadas,
                        },
                      };
              }
            } else {
              const maxAiRows =
                toolName === 'consultar_vendas_por_mes'
                  ? 12
                  : toolName === 'executar_consulta_leitura_segura'
                    ? 30
                    : 6;
              envelopeForModel = formatToolOutputForModel(queryData, maxAiRows);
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

      // Limita no máximo 3 blocos ricos por resposta para manter o chat limpo (Apple HIG / anti-poluição)
      const finalBlocks = collectedBlocks.slice(0, 3);
      if (finalBlocks.length > 0) {
        emit({ type: 'blocks', blocks: finalBlocks, tableData });
      }

      const suggestedQuestions = buildContextualSuggestions(
        toolsUsed,
        toolOutputs,
        company,
        userRole,
        perms
      );
      emit({ type: 'suggestions', suggestedQuestions });
      emit({ type: 'done', toolsUsed, mode: effectiveMode });

      const finalResult: CopilotResponse = {
        role: 'assistant',
        mode: effectiveMode,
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
  mode: CopilotMode = 'direta'
): Promise<CopilotResponse> {
  return askCopilotStream(userMessage, companyId, history, userRole, vendedorId, undefined, mode);
}
