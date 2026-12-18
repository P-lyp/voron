import { ChatContentBlock, ChatStreamEvent, CopilotMode } from '@ai-db/shared';
import {
  DEMO_ITENS_CONFIG,
  getDemoDashboardOverview,
  getDemoItems,
  getDemoTodayOrders,
  getDemoTodayQuotes,
  getDemoWeekBills,
  searchDemoCustomers,
} from './demoDataset.js';
import { DEMO_COMPANY_NAME } from './demoMode.js';

interface DemoChatResponse {
  statusSteps: Array<{ label: string; toolName?: string }>;
  text: string;
  blocks?: ChatContentBlock[];
  suggestedQuestions: string[];
  toolsUsed: string[];
}

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function getMonthNamePt(monthIndex: number): string {
  const names = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ];
  return names[(monthIndex + 12) % 12];
}

function buildDemoChatResponse(rawMessage: string, mode: CopilotMode): DemoChatResponse {
  const q = normalizeText(rawMessage);
  const todayOverview = getDemoDashboardOverview('dia');
  const todayOrders = getDemoTodayOrders();

  // 1. Modo Avançado: Dia da semana que mais vende
  if (q.includes('dia da semana')) {
    return {
      statusSteps: [
        { label: 'Consolidando vendas diárias do mês...', toolName: 'executar_consulta_leitura_segura' },
        { label: 'Comparando médias por dia da semana...' },
      ],
      text: `Neste mês, **sexta-feira** lidera com folga o faturamento da **${DEMO_COMPANY_NAME}**, somando **R$ 98.420,00** (média de **R$ 32.806,67 por sexta**), seguida por quinta-feira (**R$ 86.150,00**). O pico ocorre entre **10h e 15h**, impulsionado por reposições de mercados e restaurantes para o fim de semana.`,
      blocks: [
        {
          type: 'chart_bar',
          title: 'Faturamento por dia da semana (Este mês)',
          subtitle: 'Pedidos faturados líquidos — Comercial Horizonte',
          valueFormat: 'currency',
          items: [
            { label: 'Sexta-feira', value: 98420, hint: '51 pedidos • Ticket médio R$ 1.929,80' },
            { label: 'Quinta-feira', value: 86150, hint: '46 pedidos • Ticket médio R$ 1.872,83' },
            { label: 'Quarta-feira', value: 74890, hint: '41 pedidos • Ticket médio R$ 1.826,59' },
            { label: 'Terça-feira', value: 68340, hint: '39 pedidos • Ticket médio R$ 1.752,31' },
            { label: 'Segunda-feira', value: 59120, hint: '35 pedidos • Ticket médio R$ 1.689,14' },
            { label: 'Sábado', value: 31480, hint: '22 pedidos • Ticket médio R$ 1.430,91' },
          ],
        },
      ],
      suggestedQuestions: [
        'Qual a média de itens por venda neste mês?',
        'Quais produtos são mais vendidos juntos nos últimos 90 dias?',
        'Quanto faturamos hoje em vendas?',
      ],
      toolsUsed: ['executar_consulta_leitura_segura'],
    };
  }

  // 3. Modo Avançado: Produtos mais vendidos juntos (Cross-sell)
  if (q.includes('vendidos juntos') || q.includes('juntos') || q.includes('combinac')) {
    return {
      statusSteps: [
        { label: 'Cruzando cestas de compras dos últimos 90 dias...', toolName: 'executar_consulta_leitura_segura' },
        { label: 'Calculando pares com maior recorrência...' },
      ],
      text: `Nos últimos **90 dias**, o par com maior recorrência na mesma nota fiscal é **Papel Sulfite A4 75g + Bobina Térmica 80mm**, presente junto em **64 pedidos** (taxa de combinação de 41%). Abaixo estão os 5 pares mais frequentes para montar combos ou sugerir na venda:`,
      blocks: [
        {
          type: 'table',
          title: 'Combinações mais frequentes (90 dias)',
          columns: [
            { key: 'combo', label: 'Par de Produtos', format: 'text' },
            { key: 'pedidos', label: 'Pedidos', format: 'number' },
            { key: 'faturamento', label: 'Faturamento', format: 'currency' },
          ],
          rows: [
            {
              combo: 'Papel Sulfite A4 + Bobina Térmica PDV',
              pedidos: 64,
              faturamento: 42680,
            },
            {
              combo: 'Embalagem Térmica 750ml + Copo 200ml',
              pedidos: 58,
              faturamento: 31940,
            },
            {
              combo: 'Detergente 5L + Papel Toalha Interfolha',
              pedidos: 49,
              faturamento: 24120,
            },
            {
              combo: 'Café Tradicional 500g + Açúcar Cristal 5kg',
              pedidos: 43,
              faturamento: 29450,
            },
            {
              combo: 'Saco de Lixo 100L + Desinfetante 5L',
              pedidos: 37,
              faturamento: 16890,
            },
          ],
        },
      ],
      suggestedQuestions: [
        'Quais clientes recorrentes não compram há mais de 60 dias?',
        'Qual a média de itens por venda neste mês?',
        'Quais produtos estão com estoque zerado?',
      ],
      toolsUsed: ['executar_consulta_leitura_segura'],
    };
  }

  // 4. Modo Avançado: Clientes recorrentes inativos > 60 dias
  if (q.includes('60 dias') || q.includes('inativo') || q.includes('nao compram') || q.includes('recorrente')) {
    return {
      statusSteps: [
        { label: 'Identificando carteira recorrente sem compras há 60+ dias...', toolName: 'executar_consulta_leitura_segura' },
      ],
      text: `Identifiquei **4 clientes recorrentes** (com 3 ou mais pedidos no ano) que não compram há mais de **60 dias** — juntos, representavam cerca de **R$ 19.400/mês** em compras. Vale acionar pelo WhatsApp para reativação:`,
      blocks: [
        {
          type: 'table',
          title: 'Clientes recorrentes para reativação',
          columns: [
            { key: 'cliente', label: 'Cliente', format: 'text' },
            { key: 'dias', label: 'Dias s/ compra', format: 'number' },
            { key: 'ticket', label: 'Ticket médio', format: 'currency' },
          ],
          rows: [
            { cliente: 'Lanchonete Bom Paladar Ltda', dias: 74, ticket: 2890 },
            { cliente: 'Clínica Odontológica Sorrir', dias: 68, ticket: 2140 },
            { cliente: 'Mercado Vila Nova EIRELI', dias: 65, ticket: 4620 },
            { cliente: 'Colégio Horizonte Azul', dias: 62, ticket: 3180 },
          ],
        },
      ],
      suggestedQuestions: [
        'Quais os maiores clientes de hoje?',
        'Como estão os orçamentos em aberto hoje?',
        'Quais produtos mais venderam hoje?',
      ],
      toolsUsed: ['executar_consulta_leitura_segura'],
    };
  }

  // 5. Modo Avançado: Média de itens por venda
  if (q.includes('media de itens') || q.includes('itens por venda') || q.includes('cesta')) {
    return {
      statusSteps: [
        { label: 'Calculando mix de itens por pedido no mês...', toolName: 'executar_consulta_leitura_segura' },
      ],
      text: `A média neste mês está em **6,4 itens distintos por venda** (alta de **+0,9 item** frente ao mês anterior), com ticket médio de **R$ 1.917,18**. Pedidos faturados via NF-e (atacado/empresas) puxam o indicador com média de **9,2 itens**, enquanto o balcão gira em torno de **3,8 itens**.`,
      blocks: [
        {
          type: 'kpi_summary',
          title: 'Mix de Vendas — Este Mês',
          primaryLabel: 'Média de itens por pedido',
          primaryValue: 6.4,
          isCurrency: false,
          secondaryMetrics: [
            { label: 'Pedidos no mês', value: 199 },
            { label: 'Média mês anterior', value: '5,5 itens' },
            { label: 'Ticket médio', value: 1917.18, isCurrency: true },
            { label: 'Maior cesta do mês', value: '27 itens' },
          ],
        },
      ],
      suggestedQuestions: [
        'Quais produtos são mais vendidos juntos nos últimos 90 dias?',
        'Em qual dia da semana vendemos mais este mês?',
        'Quanto faturamos hoje em vendas?',
      ],
      toolsUsed: ['executar_consulta_leitura_segura'],
    };
  }

  // 6. Qual mês vendeu mais este ano?
  if (q.includes('mes vendeu mais') || q.includes('melhor mes') || q.includes('por mes') || q.includes('este ano')) {
    const now = new Date();
    const currentMonth = now.getMonth();
    const recentMonths = [
      { idx: currentMonth - 5, val: 318400 },
      { idx: currentMonth - 4, val: 342900 },
      { idx: currentMonth - 3, val: 389650 },
      { idx: currentMonth - 2, val: 468920 },
      { idx: currentMonth - 1, val: 421780 },
      { idx: currentMonth, val: 381135 },
    ];
    const champion = recentMonths.reduce((best, cur) => (cur.val > best.val ? cur : best), recentMonths[0]);
    const championName = getMonthNamePt(champion.idx);

    return {
      statusSteps: [
        { label: 'Consultando histórico mensal de vendas...', toolName: 'consultar_vendas_por_mes' },
      ],
      text: `O melhor mês do ano até agora foi **${championName}**, com **R$ 468.920,00** faturados em **242 pedidos** (ticket médio de **R$ 1.937,69**). No mês atual já acumulamos **R$ 381.135,00** em ritmo **+14,8%** acima do período anterior.`,
      blocks: [
        {
          type: 'chart_bar',
          title: `Evolução mensal de vendas (${now.getFullYear()})`,
          subtitle: 'Últimos 6 meses — faturamento líquido',
          valueFormat: 'currency',
          items: recentMonths.map((m) => ({
            label: getMonthNamePt(m.idx),
            value: m.val,
            hint: m.idx === champion.idx ? 'Melhor mês do ano' : undefined,
          })),
        },
      ],
      suggestedQuestions: [
        'Quanto faturamos hoje em vendas?',
        'Quais produtos mais venderam hoje?',
        'Quanto entrou e saiu por forma de pagamento hoje?',
      ],
      toolsUsed: ['consultar_vendas_por_mes'],
    };
  }

  // 7. Forma de pagamento / Caixa hoje
  if (
    q.includes('forma de pagamento') ||
    q.includes('formas de pagamento') ||
    q.includes('caixa') ||
    q.includes('pix') ||
    q.includes('entrou e saiu')
  ) {
    const breakdown = todayOverview.paymentBreakdown!;
    return {
      statusSteps: [
        { label: 'Consultando extrato do Caixa Principal...', toolName: 'consultar_extratos_formas_pagamento' },
      ],
      text: `No **Caixa Principal (#01)** hoje entraram **R$ 24.840,50** e saíram **R$ 1.830,00**, fechando com saldo líquido de **R$ 23.010,50**. O **PIX** concentra **46%** dos recebimentos (**R$ 11.420,00** em entradas).`,
      blocks: [
        {
          type: 'kpi_summary',
          title: 'Movimentação do Caixa — Hoje',
          primaryLabel: 'Saldo líquido em caixa',
          primaryValue: breakdown.saldoLiquido ?? 23010.5,
          isCurrency: true,
          secondaryMetrics: [
            { label: 'Total entradas', value: breakdown.totalRecebido, isCurrency: true },
            { label: 'Total saídas', value: breakdown.totalSaidas ?? 1830, isCurrency: true },
            { label: 'Lançamentos', value: breakdown.totalTitulos },
            { label: 'Principal meio', value: 'PIX (46%)' },
          ],
        },
        {
          type: 'chart_bar',
          title: 'Entradas por forma de pagamento',
          subtitle: 'Caixa Principal (#01) — Hoje',
          valueFormat: 'currency',
          items: breakdown.items.map((item) => ({
            label: item.nomeForma,
            value: item.totalRecebido,
            hint:
              (item.totalSaidas || 0) > 0
                ? `${item.percentual}% das entradas • Saídas R$ ${(item.totalSaidas || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                : `${item.percentual}% das entradas • ${item.quantidade} lançamentos`,
          })),
        },
      ],
      suggestedQuestions: [
        'Quais contas vencem esta semana?',
        'Quanto faturamos hoje em vendas?',
        'Como estão os orçamentos em aberto?',
      ],
      toolsUsed: ['consultar_extratos_formas_pagamento'],
    };
  }

  // 8. Contas a vencer / Financeiro / Pagar / Receber
  if (
    q.includes('conta') ||
    q.includes('vence') ||
    q.includes('pagar') ||
    q.includes('receber') ||
    q.includes('financeir') ||
    q.includes('boleto')
  ) {
    const week = getDemoWeekBills();
    const totalReceber = week.receber.reduce((acc, i) => acc + i.valorAberto, 0);
    const totalPagar = week.pagar.reduce((acc, i) => acc + i.valorAberto, 0);
    const saldoProjetado = totalReceber - totalPagar;

    return {
      statusSteps: [
        { label: 'Consultando títulos a receber e pagar da semana...', toolName: 'consultar_fluxo_financeiro' },
      ],
      text: `Para esta semana há **R$ ${totalReceber.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}** a receber contra **R$ ${totalPagar.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}** a pagar — fluxo projetado positivo de **R$ ${saldoProjetado.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}**. Os maiores compromissos vencem hoje e amanhã:`,
      blocks: [
        {
          type: 'kpi_summary',
          title: 'Fluxo Previsto — Esta Semana',
          primaryLabel: 'Saldo projetado (Receber − Pagar)',
          primaryValue: saldoProjetado,
          isCurrency: true,
          secondaryMetrics: [
            { label: 'A Receber (5 títulos)', value: totalReceber, isCurrency: true },
            { label: 'A Pagar (4 títulos)', value: totalPagar, isCurrency: true },
          ],
        },
        {
          type: 'record_list',
          title: 'Principais vencimentos a pagar',
          totalCount: week.pagar.length,
          items: week.pagar.map((p) => ({
            id: String(p.idLan),
            primary: p.nomeCfo,
            docCode: String(p.idLan),
            date: p.dataVencimento,
            dateLabel: 'Venc.',
            value: p.valorAberto,
            valueFormat: 'currency' as const,
          })),
          footer: {
            label: `Total listado (${week.pagar.length})`,
            value: totalPagar,
            isCurrency: true,
          },
        },
      ],
      suggestedQuestions: [
        'Quanto entrou e saiu por forma de pagamento hoje?',
        'Quanto faturamos hoje em vendas?',
        'Quais orçamentos estão em aberto hoje?',
      ],
      toolsUsed: ['consultar_fluxo_financeiro'],
    };
  }

  // 9. Estoque / Produtos zerados / Preço de produto
  if (
    q.includes('estoque') ||
    q.includes('zerado') ||
    q.includes('falta') ||
    q.includes('preco') ||
    q.includes('produto') ||
    q.includes('item') ||
    q.includes('itens')
  ) {
    const isZeroQuery = q.includes('zerado') || q.includes('falta') || q.includes('negativ') || q.includes('sem estoque');
    if (isZeroQuery) {
      const zeroItems = getDemoItems('', 'sem_estoque', 10).items;
      return {
        statusSteps: [{ label: 'Verificando saldos zerados ou negativos...', toolName: 'consultar_posicao_estoque' }],
        text: `Encontrei **${zeroItems.length} itens com estoque zerado ou negativo** no depósito principal que merecem reposição imediata:`,
        blocks: [
          {
            type: 'product_list',
            title: 'Produtos com estoque crítico',
            items: zeroItems,
            itensConfig: DEMO_ITENS_CONFIG,
          },
        ],
        suggestedQuestions: [
          'Quais produtos mais venderam hoje?',
          'Quanto faturamos hoje em vendas?',
          'Quais contas vencem esta semana?',
        ],
        toolsUsed: ['consultar_posicao_estoque'],
      };
    }

    if (q.includes('mais vend') || q.includes('ranking') || q.includes('top')) {
      return {
        statusSteps: [{ label: 'Calculando ranking de produtos vendidos hoje...', toolName: 'consultar_ranking_produtos' }],
        text: `O campeão de vendas hoje é o **Papel Sulfite A4 75g (Caixa 5000 fls)** com **R$ 5.736,00** (21% do faturamento do dia), seguido pelo **Kit Embalagem Térmica 750ml** com **R$ 4.560,00**.`,
        blocks: [
          {
            type: 'chart_bar',
            title: 'Top 5 produtos — Hoje',
            subtitle: 'Participação sobre o faturamento do dia',
            valueFormat: 'currency',
            items: todayOverview.topProducts.map((p) => ({
              label: p.name,
              value: p.total,
              hint: `${p.quantity} ${(p.unit || 'UN').toLowerCase()} • ${p.percent}% do faturamento`,
            })),
          },
        ],
        suggestedQuestions: [
          'Quais produtos estão sem estoque?',
          'Quanto faturamos hoje em vendas?',
          'Quais os maiores clientes de hoje?',
        ],
        toolsUsed: ['consultar_ranking_produtos'],
      };
    }

    const catalog = getDemoItems('', 'com_estoque', 5).items;
    return {
      statusSteps: [{ label: 'Consultando tabela de preços e saldos...', toolName: 'consultar_itens' }],
      text: `Aqui estão os **5 itens de maior giro** no catálogo da **${DEMO_COMPANY_NAME}** com preço vigente e saldo atualizado:`,
      blocks: [
        {
          type: 'product_list',
          title: 'Destaques do catálogo em estoque',
          items: catalog,
          itensConfig: DEMO_ITENS_CONFIG,
        },
      ],
      suggestedQuestions: [
        'Quais produtos estão sem estoque?',
        'Quais produtos mais venderam hoje?',
        'Quanto faturamos hoje em vendas?',
      ],
      toolsUsed: ['consultar_itens'],
    };
  }

  // 10. Orçamentos / Cotações
  if (q.includes('orcamento') || q.includes('cotac') || q.includes('proposta')) {
    const quotes = getDemoTodayQuotes();
    const openQuotes = quotes.filter((item) => item.statusPedido === 'D');
    const convertedQuotes = quotes.filter((item) => item.statusPedido === 'A');
    const openTotal = openQuotes.reduce((acc, item) => acc + item.valorLiquido, 0);
    const convertedTotal = convertedQuotes.reduce((acc, item) => acc + item.valorLiquido, 0);

    return {
      statusSteps: [{ label: 'Consultando pipeline de orçamentos de hoje...', toolName: 'consultar_pedidos_orcamentos' }],
      text: `Hoje temos **${openQuotes.length} orçamentos em aberto** totalizando **R$ ${openTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}**, além de **${convertedQuotes.length} propostas já convertidas em venda** (**R$ ${convertedTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}**).`,
      blocks: [
        {
          type: 'kpi_summary',
          title: 'Orçamentos & Cotações — Hoje',
          primaryLabel: 'Em negociação (abertos)',
          primaryValue: openTotal,
          isCurrency: true,
          secondaryMetrics: [
            { label: 'Propostas abertas', value: openQuotes.length },
            { label: 'Já faturados hoje', value: convertedTotal, isCurrency: true },
          ],
        },
        {
          type: 'record_list',
          title: 'Orçamentos abertos prioritários',
          ranked: true,
          totalCount: openQuotes.length,
          items: openQuotes.map((item) => ({
            id: String(item.idMov),
            primary: item.nomeCliente,
            docCode: item.numeroMov,
            secondary: item.vendedor || undefined,
            value: item.valorLiquido,
            valueFormat: 'currency' as const,
            badge: {
              label: item.descricaoStatusPedido || 'Em aberto',
              tone: 'amber' as const,
            },
          })),
          footer: {
            label: `Total listado (${openQuotes.length})`,
            value: openTotal,
            isCurrency: true,
          },
        },
      ],
      suggestedQuestions: [
        'Quanto faturamos hoje em vendas?',
        'Quais os maiores clientes de hoje?',
        'Quanto entrou e saiu por forma de pagamento hoje?',
      ],
      toolsUsed: ['consultar_pedidos_orcamentos'],
    };
  }

  // 11. Clientes
  if (q.includes('cliente')) {
    const topClients = searchDemoCustomers('', 5).data;
    return {
      statusSteps: [{ label: 'Consultando ranking e cadastro de clientes...', toolName: 'consultar_ranking_clientes' }],
      text: `O maior comprador hoje é o **Supermercado Boa Vista Ltda** (**R$ 4.820,00**), seguido pelo **Hotel & Eventos Alvorada** (**R$ 3.690,00**). Você pode acionar qualquer cliente direto no WhatsApp abaixo:`,
      blocks: [
        {
          type: 'customer_list',
          title: 'Principais clientes ativos',
          customers: topClients,
        },
      ],
      suggestedQuestions: [
        'Quais produtos mais venderam hoje?',
        'Quanto faturamos hoje em vendas?',
        'Como estão os orçamentos em aberto?',
      ],
      toolsUsed: ['consultar_ranking_clientes'],
    };
  }

  // 12. Padrão & Vendas/Faturamento de Hoje
  const topOrders = todayOrders.slice(0, 4);
  const intro =
    mode === 'avancada'
      ? `Hoje a **${DEMO_COMPANY_NAME}** já faturou **R$ 26.840,50** em **14 vendas**, superando a meta diária de **R$ 24.000,00** em **11,8%** e crescendo **+18,3%** frente a ontem (**R$ 22.680,00**). A vendedora **Marina Costa** lidera o dia com **R$ 11.350,50** (42% do total).`
      : `Hoje faturamos **R$ 26.840,50** em **14 pedidos**, com ticket médio de **R$ 1.917,18** — **+18,3%** acima de ontem (**R$ 22.680,00**) e **111,8% da meta diária** batida.`;

  return {
    statusSteps: [
      { label: 'Consultando resumo de vendas de hoje...', toolName: 'consultar_resumo_vendas' },
    ],
    text: intro,
    blocks: [
      {
        type: 'kpi_summary',
        title: 'Resumo de Vendas — Hoje',
        primaryLabel: 'Faturamento líquido confirmado',
        primaryValue: todayOverview.revenueToday,
        isCurrency: true,
        secondaryMetrics: [
          { label: 'Pedidos faturados', value: todayOverview.salesCountToday },
          { label: 'Ticket médio', value: todayOverview.averageTicketToday, isCurrency: true },
          { label: 'Faturamento ontem', value: todayOverview.revenueYesterday, isCurrency: true },
          { label: 'Meta diária', value: '111,8% batida' },
        ],
      },
      {
        type: 'record_list',
        title: 'Maiores vendas de hoje',
        ranked: true,
        totalCount: todayOrders.length,
        items: topOrders.map((o) => ({
          id: String(o.idMov),
          primary: o.nomeCliente,
          docCode: o.numeroMov,
          secondary: o.vendedor || undefined,
          value: o.valorLiquido,
          valueFormat: 'currency' as const,
        })),
        footer: {
          label: `Subtotal (${topOrders.length} exibidas)`,
          value: topOrders.reduce((acc, o) => acc + o.valorLiquido, 0),
          isCurrency: true,
        },
      },
    ],
    suggestedQuestions: [
      'Quanto entrou e saiu por forma de pagamento hoje?',
      'Quais produtos mais venderam hoje?',
      'Quais contas vencem esta semana?',
    ],
    toolsUsed: ['consultar_resumo_vendas'],
  };
}

/**
 * Simula streaming SSE realista no modo /demo respeitando AbortSignal.
 */
export async function streamDemoChatMessage(
  message: string,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
  mode: CopilotMode = 'direta'
): Promise<void> {
  const response = buildDemoChatResponse(message, mode);

  for (const step of response.statusSteps) {
    onEvent({
      type: 'status',
      step: step.toolName ? 'tool' : 'thinking',
      toolName: step.toolName,
      label: step.label,
    });
    await waitMs(mode === 'avancada' ? 420 : 300, signal);
  }

  // Emite os blocos visuais assim que a consulta termina para resposta imediata na interface
  if (response.blocks && response.blocks.length > 0) {
    onEvent({ type: 'blocks', blocks: response.blocks });
    onEvent({ type: 'status', step: 'generating', label: 'Resumindo análise...' });
    await waitMs(120, signal);
  }

  // Streaming progressivo por blocos pequenos de palavras para sensação fluida e rápida
  const tokens = response.text.split(/(\s+)/);
  const chunkSize = 4;
  for (let i = 0; i < tokens.length; i += chunkSize) {
    const chunk = tokens.slice(i, i + chunkSize).join('');
    onEvent({ type: 'delta', text: chunk });
    await waitMs(22, signal);
  }

  if (response.suggestedQuestions.length > 0) {
    onEvent({ type: 'suggestions', suggestedQuestions: response.suggestedQuestions });
  }

  onEvent({
    type: 'done',
    toolsUsed: response.toolsUsed,
    mode,
  });
}
