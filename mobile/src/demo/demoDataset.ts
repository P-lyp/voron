import {
  AppNotificationDTO,
  CustomerErpDTO,
  CustomerRegistrationPayload,
  CustomerRegistrationRecord,
  DashboardDetailsResponseDTO,
  DashboardDetailType,
  DashboardFinancialItemDTO,
  DashboardOrderItemDTO,
  DashboardOverviewDTO,
  DashboardPaymentBreakdownDTO,
  DashboardPeriod,
  DashboardSettledItemDTO,
  DashboardTopProduct,
  ItemProdutoDTO,
  ItensConfig,
} from '@ai-db/shared';
import { getPeriodDateRange, getPeriodDisplayLabel, toISODate } from '../utils/dateUtils.js';
import { DEMO_COMPANY_NAME, DEMO_COMPANY_SLUG, DEMO_DASHBOARD_CARDS } from './demoMode.js';

// ==========================================
// Utilitários de datas relativas a "hoje"
// ==========================================

function offsetDate(days: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

export function isoOffsetDate(days: number): string {
  return toISODate(offsetDate(days));
}

function isoDateTimeAt(daysOffset: number, hours: number, minutes: number): string {
  const base = offsetDate(daysOffset);
  base.setHours(hours, minutes, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(hours)}:${pad(minutes)}:00`;
}

function minutesAgoIso(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// ==========================================
// Catálogo de Produtos (Comércio Geral)
// ==========================================

export const DEMO_ITENS_CONFIG: ItensConfig = {
  tabelaPreco: 'PRECO1',
  exibirSaldoFisico: true,
  exibirSaldoFiscal: true,
};

const DEMO_PRODUCTS: ItemProdutoDTO[] = [
  {
    codigo: '00142',
    nome: 'PAPEL SULFITE A4 75G CAIXA 5000 FOLHAS',
    unidade: 'CX',
    preco: 239.0,
    preco1: 239.0,
    preco2: 224.5,
    saldo: 68,
    saldoFisico: 68,
    saldoFiscal: 64,
    codigoBarras: '7891173001428',
  },
  {
    codigo: '00218',
    nome: 'KIT EMBALAGEM TERMICA DESCARTAVEL 750ML C/100',
    unidade: 'PCT',
    preco: 95.0,
    preco1: 95.0,
    preco2: 88.9,
    saldo: 114,
    saldoFisico: 114,
    saldoFiscal: 110,
    codigoBarras: '7896045002185',
  },
  {
    codigo: '00305',
    nome: 'CAFE TORRADO E MOIDO TRADICIONAL 500G FARDO 10UN',
    unidade: 'FD',
    preco: 210.0,
    preco1: 210.0,
    preco2: 198.0,
    saldo: 42,
    saldoFisico: 42,
    saldoFiscal: 42,
    codigoBarras: '7891008003051',
  },
  {
    codigo: '00419',
    nome: 'DETERGENTE NEUTRO CONCENTRADO GALAO 5L',
    unidade: 'GL',
    preco: 45.0,
    preco1: 45.0,
    preco2: 41.5,
    saldo: 95,
    saldoFisico: 95,
    saldoFiscal: 92,
    codigoBarras: '7896098004192',
  },
  {
    codigo: '00527',
    nome: 'BOBINA TERMICA 80MM X 40M PDV CAIXA 30UN',
    unidade: 'CX',
    preco: 159.0,
    preco1: 159.0,
    preco2: 149.0,
    saldo: 31,
    saldoFisico: 31,
    saldoFiscal: 31,
    codigoBarras: '7898451005273',
  },
  {
    codigo: '00614',
    nome: 'AGUA MINERAL SEM GAS 500ML FARDO 12UN',
    unidade: 'FD',
    preco: 24.9,
    preco1: 24.9,
    preco2: 22.5,
    saldo: 186,
    saldoFisico: 186,
    saldoFiscal: 180,
    codigoBarras: '7894900006149',
  },
  {
    codigo: '00703',
    nome: 'COPO DESCARTAVEL 200ML TRANSPARENTE CX 2500UN',
    unidade: 'CX',
    preco: 118.5,
    preco1: 118.5,
    preco2: 109.9,
    saldo: 27,
    saldoFisico: 27,
    saldoFiscal: 25,
    codigoBarras: '7896110007038',
  },
  {
    codigo: '00745',
    nome: 'PAPEL TOALHA INTERFOLHA BRANCO LUXO 1000 FLS',
    unidade: 'FD',
    preco: 32.8,
    preco1: 32.8,
    preco2: 29.9,
    saldo: 84,
    saldoFisico: 84,
    saldoFiscal: 84,
    codigoBarras: '7898012007452',
  },
  {
    codigo: '00812',
    nome: 'SACO DE LIXO REFORCADO 100L PRETO PCT 100UN',
    unidade: 'PCT',
    preco: 58.9,
    preco1: 58.9,
    preco2: 54.0,
    saldo: 53,
    saldoFisico: 53,
    saldoFiscal: 50,
    codigoBarras: '7897321008126',
  },
  {
    codigo: '00894',
    nome: 'ACUCAR CRISTAL ESPECIAL 5KG FARDO 6UN',
    unidade: 'FD',
    preco: 126.0,
    preco1: 126.0,
    preco2: 119.5,
    saldo: 29,
    saldoFisico: 29,
    saldoFiscal: 29,
    codigoBarras: '7896036008944',
  },
  {
    codigo: '00931',
    nome: 'ALCOOL LIQUIDO 70% HIGIENIZADOR GALAO 5L',
    unidade: 'GL',
    preco: 52.0,
    preco1: 52.0,
    preco2: 48.0,
    saldo: 0,
    saldoFisico: 0,
    saldoFiscal: 0,
    codigoBarras: '7896241009312',
  },
  {
    codigo: '01018',
    nome: 'FITA ADESIVA TRANSPARENTE 48MM X 50M PCT 5UN',
    unidade: 'PCT',
    preco: 28.5,
    preco1: 28.5,
    preco2: 25.9,
    saldo: 74,
    saldoFisico: 74,
    saldoFiscal: 72,
    codigoBarras: '7891360010189',
  },
  {
    codigo: '01064',
    nome: 'FILME STRETCH INDUSTRIAL 500MM ROLO 4KG',
    unidade: 'RL',
    preco: 84.9,
    preco1: 84.9,
    preco2: 79.0,
    saldo: 19,
    saldoFisico: 19,
    saldoFiscal: 19,
    codigoBarras: '7898914010647',
  },
  {
    codigo: '01122',
    nome: 'DESINFETANTE EUCALIPTO PROFISSIONAL GALAO 5L',
    unidade: 'GL',
    preco: 36.5,
    preco1: 36.5,
    preco2: 33.8,
    saldo: 61,
    saldoFisico: 61,
    saldoFiscal: 60,
    codigoBarras: '7896098011220',
  },
  {
    codigo: '01189',
    nome: 'GUARDANAPO DE PAPEL FOLHA DUPLA CX 24 PCTS',
    unidade: 'CX',
    preco: 142.0,
    preco1: 142.0,
    preco2: 134.0,
    saldo: 0,
    saldoFisico: 0,
    saldoFiscal: 2,
    codigoBarras: '7898012011893',
  },
  {
    codigo: '01240',
    nome: 'LUVA NITRILICA SEM PO AZUL CAIXA 100UN TAM G',
    unidade: 'CX',
    preco: 49.9,
    preco1: 49.9,
    preco2: 45.5,
    saldo: -2,
    saldoFisico: -2,
    saldoFiscal: 0,
    codigoBarras: '7898611012405',
  },
  {
    codigo: '01308',
    nome: 'CANETA ESFEROGRAFICA AZUL 1.0MM CAIXA 50UN',
    unidade: 'CX',
    preco: 54.0,
    preco1: 54.0,
    preco2: 49.5,
    saldo: 46,
    saldoFisico: 46,
    saldoFiscal: 46,
    codigoBarras: '7891360013081',
  },
  {
    codigo: '01375',
    nome: 'BALANCA DIGITAL DE BANCADA 30KG BIVOLT COM BATERIA',
    unidade: 'UN',
    preco: 489.0,
    preco1: 489.0,
    preco2: 459.0,
    saldo: 7,
    saldoFisico: 7,
    saldoFiscal: 7,
    codigoBarras: '7898521013754',
  },
];

// ==========================================
// Clientes ERP & Fila de Pré-Aprovação (estado de sessão)
// ==========================================

const INITIAL_ERP_CUSTOMERS: CustomerErpDTO[] = [
  {
    codcfo: 'C00104',
    nome: 'SUPERMERCADO BOA VISTA LTDA',
    nomeFantasia: 'Supermercado Boa Vista',
    cpfCnpj: '18.492.310/0001-64',
    telefone: '(11) 99412-3840',
    cidade: 'Campinas',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00128',
    nome: 'HOTEL E EVENTOS ALVORADA S/A',
    nomeFantasia: 'Hotel Alvorada',
    cpfCnpj: '27.845.109/0001-22',
    telefone: '(11) 98744-1920',
    cidade: 'São Paulo',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00156',
    nome: 'PADARIA E CONFEITARIA ESTRELA DO SUL LTDA',
    nomeFantasia: 'Padaria Estrela do Sul',
    cpfCnpj: '34.118.902/0001-81',
    telefone: '(11) 99105-7743',
    cidade: 'Jundiaí',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00189',
    nome: 'CLINICA INTEGRADA SAO LUCAS LTDA',
    nomeFantasia: 'Clínica São Lucas',
    cpfCnpj: '41.602.774/0001-05',
    telefone: '(19) 99630-4418',
    cidade: 'Campinas',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00215',
    nome: 'MERCADINHO CENTRAL EIRELI',
    nomeFantasia: 'Mercadinho Central',
    cpfCnpj: '29.334.518/0001-47',
    telefone: '(11) 98219-6055',
    cidade: 'Sorocaba',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00243',
    nome: 'RESTAURANTE SABOR DA TERRA LTDA',
    nomeFantasia: 'Sabor da Terra',
    cpfCnpj: '38.771.240/0001-93',
    telefone: '(19) 99812-3309',
    cidade: 'Valinhos',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00288',
    nome: 'ESCOLA MUNICIPAL MONTE AZUL',
    nomeFantasia: 'Escola Monte Azul',
    cpfCnpj: '12.904.661/0001-19',
    telefone: '(11) 97445-2180',
    cidade: 'Indaiatuba',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00319',
    nome: 'DISTRIBUIDORA NOGUEIRA E FILHOS LTDA',
    nomeFantasia: 'Distribuidora Nogueira',
    cpfCnpj: '22.518.403/0001-50',
    telefone: '(19) 99380-1124',
    cidade: 'Americana',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00367',
    nome: 'ESCRITORIO CONTABIL PAULISTA S/S',
    nomeFantasia: 'Contábil Paulista',
    cpfCnpj: '19.832.044/0001-38',
    telefone: '(11) 98551-9902',
    cidade: 'São Paulo',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00412',
    nome: 'CAFE COLONIAL JARDIM ME',
    nomeFantasia: 'Café Colonial Jardim',
    cpfCnpj: '45.209.118/0001-76',
    telefone: '(19) 99741-5520',
    cidade: 'Vinhedo',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00458',
    nome: 'PATRICIA ALMEIDA SILVA',
    nomeFantasia: 'Patrícia Almeida',
    cpfCnpj: '382.914.708-12',
    telefone: '(11) 99284-6610',
    cidade: 'Jundiaí',
    uf: 'SP',
    ativo: 'T',
  },
  {
    codcfo: 'C00491',
    nome: 'MARCOS VINICIUS ROCHA',
    nomeFantasia: 'Marcos Rocha',
    cpfCnpj: '419.205.838-45',
    telefone: '(19) 98173-4429',
    cidade: 'Campinas',
    uf: 'SP',
    ativo: 'T',
  },
];

let demoCustomersState: CustomerErpDTO[] = [...INITIAL_ERP_CUSTOMERS];
let demoNotificationsState: AppNotificationDTO[] | null = null;

function ensureNotifications(): AppNotificationDTO[] {
  if (!demoNotificationsState) {
    demoNotificationsState = [
      {
        id: 'demo-notif-1',
        companyId: DEMO_COMPANY_SLUG,
        tipo: 'meta',
        titulo: 'Meta diária superada (112%)',
        mensagem:
          'A Comercial Horizonte alcançou R$ 26.840,50 hoje, superando em R$ 2.840,50 a meta diária de R$ 24.000,00.',
        lida: false,
        createdAt: minutesAgoIso(18),
      },
      {
        id: 'demo-notif-2',
        companyId: DEMO_COMPANY_SLUG,
        tipo: 'pedido_expressivo',
        titulo: 'Pedido expressivo faturado',
        mensagem:
          'Supermercado Boa Vista Ltda fechou o pedido #048912 no valor de R$ 4.820,00 com Marina Costa.',
        lida: false,
        createdAt: minutesAgoIso(62),
      },
      {
        id: 'demo-notif-4',
        companyId: DEMO_COMPANY_SLUG,
        tipo: 'fechamento',
        titulo: 'Fechamento de ontem concluído',
        mensagem:
          'Faturamento de R$ 22.680,00 em 12 pedidos faturados (ticket médio de R$ 1.890,00).',
        lida: true,
        createdAt: isoDateTimeAt(-1, 18, 30),
      },
      {
        id: 'demo-notif-5',
        companyId: DEMO_COMPANY_SLUG,
        tipo: 'online',
        titulo: 'Agente local sincronizado',
        mensagem:
          'Conexão segura ativa com o banco Firebird 5.0 (latência média de 28 ms).',
        lida: true,
        createdAt: isoDateTimeAt(-1, 8, 5),
      },
    ];
  }
  return demoNotificationsState;
}

// ==========================================
// Pedidos, Orçamentos, Financeiro e Caixa de HOJE
// ==========================================

export function getDemoTodayOrders(): DashboardOrderItemDTO[] {
  const today = isoOffsetDate(0);
  return [
    {
      idMov: 48912,
      numeroMov: '048912',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T14:42:00`,
      valorLiquido: 4820.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'SUPERMERCADO BOA VISTA LTDA',
      codCfo: 'C00104',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 48911,
      numeroMov: '048911',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T14:15:00`,
      valorLiquido: 3690.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'HOTEL E EVENTOS ALVORADA S/A',
      codCfo: 'C00128',
      vendedor: 'Rafael Oliveira',
    },
    {
      idMov: 48910,
      numeroMov: '048910',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T13:38:00`,
      valorLiquido: 2940.5,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'PADARIA ESTRELA DO SUL LTDA',
      codCfo: 'C00156',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 48909,
      numeroMov: '048909',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T12:51:00`,
      valorLiquido: 2480.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'CLINICA INTEGRADA SAO LUCAS LTDA',
      codCfo: 'C00189',
      vendedor: 'Camila Duarte',
    },
    {
      idMov: 48908,
      numeroMov: '048908',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T11:46:00`,
      valorLiquido: 2150.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'MERCADINHO CENTRAL EIRELI',
      codCfo: 'C00215',
      vendedor: 'Bruno Tavares',
    },
    {
      idMov: 48907,
      numeroMov: '048907',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T11:20:00`,
      valorLiquido: 1890.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'RESTAURANTE SABOR DA TERRA LTDA',
      codCfo: 'C00243',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 48906,
      numeroMov: '048906',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T10:55:00`,
      valorLiquido: 1760.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'ESCOLA MUNICIPAL MONTE AZUL',
      codCfo: 'C00288',
      vendedor: 'Rafael Oliveira',
    },
    {
      idMov: 48905,
      numeroMov: '048905',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T10:32:00`,
      valorLiquido: 1540.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'DISTRIBUIDORA NOGUEIRA E FILHOS LTDA',
      codCfo: 'C00319',
      vendedor: 'Bruno Tavares',
    },
    {
      idMov: 48904,
      numeroMov: '048904',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T10:08:00`,
      valorLiquido: 1320.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'ESCRITORIO CONTABIL PAULISTA S/S',
      codCfo: 'C00367',
      vendedor: 'Camila Duarte',
    },
    {
      idMov: 48903,
      numeroMov: '048903',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T09:45:00`,
      valorLiquido: 1180.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'CAFE COLONIAL JARDIM ME',
      codCfo: 'C00412',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 48902,
      numeroMov: '048902',
      codTmv: '2.2.01',
      tipoMovimento: 'Venda NF-e',
      dataEmissao: `${today}T09:18:00`,
      valorLiquido: 990.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'AGROPECUARIA CAMPOS VERDES LTDA',
      codCfo: 'C00431',
      vendedor: 'Rafael Oliveira',
    },
    {
      idMov: 48901,
      numeroMov: '048901',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T08:54:00`,
      valorLiquido: 840.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'PATRICIA ALMEIDA SILVA',
      codCfo: 'C00458',
      vendedor: 'Camila Duarte',
    },
    {
      idMov: 48900,
      numeroMov: '048900',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T08:31:00`,
      valorLiquido: 720.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'MARCOS VINICIUS ROCHA',
      codCfo: 'C00491',
      vendedor: 'Bruno Tavares',
    },
    {
      idMov: 48899,
      numeroMov: '048899',
      codTmv: '2.2.02',
      tipoMovimento: 'Venda Balcão',
      dataEmissao: `${today}T08:12:00`,
      valorLiquido: 520.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'CONSUMIDOR BALCAO',
      codCfo: 'C00001',
      vendedor: 'Marina Costa',
    },
  ];
}

export function getDemoTodayQuotes(): DashboardOrderItemDTO[] {
  const today = isoOffsetDate(0);
  return [
    {
      idMov: 19412,
      numeroMov: '019412',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T14:28:00`,
      valorLiquido: 4650.0,
      statusPedido: 'D',
      descricaoStatusPedido: 'Em Aberto',
      nomeCliente: 'REDE SUPERMAIS ATACADO LTDA',
      codCfo: 'C00512',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 19411,
      numeroMov: '019411',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T13:50:00`,
      valorLiquido: 3280.0,
      statusPedido: 'D',
      descricaoStatusPedido: 'Em Aberto',
      nomeCliente: 'CONDOMINIO RESIDENCIAL JARDINS',
      codCfo: 'C00540',
      vendedor: 'Rafael Oliveira',
    },
    {
      idMov: 19410,
      numeroMov: '019410',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T12:15:00`,
      valorLiquido: 2490.0,
      statusPedido: 'D',
      descricaoStatusPedido: 'Em Aberto',
      nomeCliente: 'LANCHONETE E ACAI TROPICAL ME',
      codCfo: 'C00563',
      vendedor: 'Camila Duarte',
    },
    {
      idMov: 19409,
      numeroMov: '019409',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T11:02:00`,
      valorLiquido: 2120.0,
      statusPedido: 'D',
      descricaoStatusPedido: 'Em Aberto',
      nomeCliente: 'OFICINA MECANICA IRMAOS SILVA LTDA',
      codCfo: 'C00588',
      vendedor: 'Bruno Tavares',
    },
    {
      idMov: 19408,
      numeroMov: '019408',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T09:34:00`,
      valorLiquido: 1780.0,
      statusPedido: 'D',
      descricaoStatusPedido: 'Em Aberto',
      nomeCliente: 'ACADEMIA CORPO ATIVO LTDA',
      codCfo: 'C00602',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 19407,
      numeroMov: '019407',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T10:40:00`,
      valorLiquido: 4820.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'SUPERMERCADO BOA VISTA LTDA',
      codCfo: 'C00104',
      vendedor: 'Marina Costa',
    },
    {
      idMov: 19406,
      numeroMov: '019406',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T09:50:00`,
      valorLiquido: 2480.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'CLINICA INTEGRADA SAO LUCAS LTDA',
      codCfo: 'C00189',
      vendedor: 'Camila Duarte',
    },
    {
      idMov: 19405,
      numeroMov: '019405',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T08:45:00`,
      valorLiquido: 2150.0,
      statusPedido: 'A',
      descricaoStatusPedido: 'Faturado',
      nomeCliente: 'MERCADINHO CENTRAL EIRELI',
      codCfo: 'C00215',
      vendedor: 'Bruno Tavares',
    },
    {
      idMov: 19404,
      numeroMov: '019404',
      codTmv: '2.1.01',
      tipoMovimento: 'Orçamento Comercial',
      dataEmissao: `${today}T08:22:00`,
      valorLiquido: 1850.0,
      statusPedido: 'P',
      descricaoStatusPedido: 'Parcial',
      nomeCliente: 'DISTRIBUIDORA NOGUEIRA E FILHOS LTDA',
      codCfo: 'C00319',
      vendedor: 'Rafael Oliveira',
    },
  ];
}

export function getDemoFinancialReceivables(period: DashboardPeriod): DashboardFinancialItemDTO[] {
  const factor = getPeriodMultiplier(period);
  const scale = (v: number) => round2(v * factor);
  return [
    {
      idLan: 88214,
      tipo: 'R',
      nomeCfo: 'SUPERMERCADO BOA VISTA LTDA',
      dataVencimento: isoOffsetDate(0),
      valorOriginal: scale(5240.0),
      valorAberto: scale(5240.0),
      statusLan: 'A',
    },
    {
      idLan: 88213,
      tipo: 'R',
      nomeCfo: 'HOTEL E EVENTOS ALVORADA S/A',
      dataVencimento: isoOffsetDate(0),
      valorOriginal: scale(4180.0),
      valorAberto: scale(4180.0),
      statusLan: 'A',
    },
    {
      idLan: 88212,
      tipo: 'R',
      nomeCfo: 'DISTRIBUIDORA NOGUEIRA E FILHOS LTDA',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 1),
      valorOriginal: scale(3350.0),
      valorAberto: scale(3350.0),
      statusLan: 'A',
    },
    {
      idLan: 88211,
      tipo: 'R',
      nomeCfo: 'PADARIA ESTRELA DO SUL LTDA',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 2),
      valorOriginal: scale(2420.0),
      valorAberto: scale(2420.0),
      statusLan: 'A',
    },
    {
      idLan: 88210,
      tipo: 'R',
      nomeCfo: 'CLINICA INTEGRADA SAO LUCAS LTDA',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 3),
      valorOriginal: scale(1960.0),
      valorAberto: scale(1960.0),
      statusLan: 'A',
    },
    {
      idLan: 88209,
      tipo: 'R',
      nomeCfo: 'ESCOLA MUNICIPAL MONTE AZUL',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 4),
      valorOriginal: scale(1300.0),
      valorAberto: scale(1300.0),
      statusLan: 'A',
    },
  ];
}

export function getDemoFinancialPayables(period: DashboardPeriod): DashboardFinancialItemDTO[] {
  const factor = getPeriodMultiplier(period);
  const scale = (v: number) => round2(v * factor);
  return [
    {
      idLan: 74519,
      tipo: 'P',
      nomeCfo: 'DISTRIBUIDORA NACIONAL DE PAPEIS S/A',
      dataVencimento: isoOffsetDate(0),
      valorOriginal: scale(4120.0),
      valorAberto: scale(4120.0),
      statusLan: 'A',
    },
    {
      idLan: 74518,
      tipo: 'P',
      nomeCfo: 'INDUSTRIA QUIMICA LIMPA MAIS LTDA',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 1),
      valorOriginal: scale(2650.0),
      valorAberto: scale(2650.0),
      statusLan: 'A',
    },
    {
      idLan: 74517,
      tipo: 'P',
      nomeCfo: 'TRANSPORTADORA RAPIDO PAULISTA LTDA',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 2),
      valorOriginal: scale(1840.0),
      valorAberto: scale(1840.0),
      statusLan: 'A',
    },
    {
      idLan: 74516,
      tipo: 'P',
      nomeCfo: 'ENERGIA ELETRICA CPFL PAULISTA',
      dataVencimento: isoOffsetDate(period === 'dia' ? 0 : 3),
      valorOriginal: scale(1110.0),
      valorAberto: scale(1110.0),
      statusLan: 'A',
    },
  ];
}

export function getDemoWeekBills(): {
  receber: DashboardFinancialItemDTO[];
  pagar: DashboardFinancialItemDTO[];
} {
  return {
    receber: [
      {
        idLan: 88214,
        tipo: 'R',
        nomeCfo: 'SUPERMERCADO BOA VISTA LTDA',
        dataVencimento: isoOffsetDate(0),
        valorOriginal: 5240.0,
        valorAberto: 5240.0,
        statusLan: 'A',
      },
      {
        idLan: 88213,
        tipo: 'R',
        nomeCfo: 'HOTEL E EVENTOS ALVORADA S/A',
        dataVencimento: isoOffsetDate(0),
        valorOriginal: 4180.0,
        valorAberto: 4180.0,
        statusLan: 'A',
      },
      {
        idLan: 88220,
        tipo: 'R',
        nomeCfo: 'DISTRIBUIDORA NOGUEIRA E FILHOS LTDA',
        dataVencimento: isoOffsetDate(1),
        valorOriginal: 6480.0,
        valorAberto: 6480.0,
        statusLan: 'A',
      },
      {
        idLan: 88224,
        tipo: 'R',
        nomeCfo: 'PADARIA ESTRELA DO SUL LTDA',
        dataVencimento: isoOffsetDate(2),
        valorOriginal: 3890.0,
        valorAberto: 3890.0,
        statusLan: 'A',
      },
      {
        idLan: 88229,
        tipo: 'R',
        nomeCfo: 'RESTAURANTE SABOR DA TERRA LTDA',
        dataVencimento: isoOffsetDate(4),
        valorOriginal: 2940.0,
        valorAberto: 2940.0,
        statusLan: 'A',
      },
    ],
    pagar: [
      {
        idLan: 74519,
        tipo: 'P',
        nomeCfo: 'DISTRIBUIDORA NACIONAL DE PAPEIS S/A',
        dataVencimento: isoOffsetDate(0),
        valorOriginal: 4120.0,
        valorAberto: 4120.0,
        statusLan: 'A',
      },
      {
        idLan: 74521,
        tipo: 'P',
        nomeCfo: 'TORREFACAO CAFES DO SUL LTDA',
        dataVencimento: isoOffsetDate(1),
        valorOriginal: 5340.0,
        valorAberto: 5340.0,
        statusLan: 'A',
      },
      {
        idLan: 74525,
        tipo: 'P',
        nomeCfo: 'INDUSTRIA QUIMICA LIMPA MAIS LTDA',
        dataVencimento: isoOffsetDate(2),
        valorOriginal: 2890.0,
        valorAberto: 2890.0,
        statusLan: 'A',
      },
      {
        idLan: 74530,
        tipo: 'P',
        nomeCfo: 'TRANSPORTADORA RAPIDO PAULISTA LTDA',
        dataVencimento: isoOffsetDate(3),
        valorOriginal: 1840.0,
        valorAberto: 1840.0,
        statusLan: 'A',
      },
    ],
  };
}

export function getDemoTodaySettledMovements(): DashboardSettledItemDTO[] {
  const today = isoOffsetDate(0);
  return [
    {
      idLan: 95140,
      numeroDocumento: '048912',
      codForma: 'PIX',
      nomeForma: 'PIX',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048912 — Supermercado Boa Vista',
      dataBaixa: today,
      dataDigitacao: `${today}T14:43:00`,
      compensado: true,
      valorOriginal: 4820.0,
      valorBaixado: 4820.0,
      statusLan: 'D',
    },
    {
      idLan: 95139,
      numeroDocumento: '048911',
      codForma: 'CC',
      nomeForma: 'Cartão de Crédito',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048911 — Hotel & Eventos Alvorada',
      dataBaixa: today,
      dataDigitacao: `${today}T14:16:00`,
      compensado: true,
      valorOriginal: 3690.0,
      valorBaixado: 3690.0,
      statusLan: 'D',
    },
    {
      idLan: 95138,
      numeroDocumento: '048910',
      codForma: 'PIX',
      nomeForma: 'PIX',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048910 — Padaria Estrela do Sul',
      dataBaixa: today,
      dataDigitacao: `${today}T13:39:00`,
      compensado: true,
      valorOriginal: 2940.5,
      valorBaixado: 2940.5,
      statusLan: 'D',
    },
    {
      idLan: 95137,
      numeroDocumento: 'PG-881',
      codForma: 'PIX',
      nomeForma: 'PIX',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Pagto. Frete Express — Transportadora Rápido Paulista',
      dataBaixa: today,
      dataDigitacao: `${today}T13:10:00`,
      compensado: true,
      valorOriginal: 1150.0,
      valorBaixado: 1150.0,
      statusLan: 'C',
    },
    {
      idLan: 95136,
      numeroDocumento: '048909',
      codForma: 'CD',
      nomeForma: 'Cartão de Débito',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048909 — Clínica São Lucas',
      dataBaixa: today,
      dataDigitacao: `${today}T12:52:00`,
      compensado: true,
      valorOriginal: 2480.0,
      valorBaixado: 2480.0,
      statusLan: 'D',
    },
    {
      idLan: 95135,
      numeroDocumento: '048908',
      codForma: 'PIX',
      nomeForma: 'PIX',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048908 — Mercadinho Central',
      dataBaixa: today,
      dataDigitacao: `${today}T11:48:00`,
      compensado: true,
      valorOriginal: 2150.0,
      valorBaixado: 2150.0,
      statusLan: 'D',
    },
    {
      idLan: 95134,
      numeroDocumento: '048907',
      codForma: 'CC',
      nomeForma: 'Cartão de Crédito',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048907 — Restaurante Sabor da Terra',
      dataBaixa: today,
      dataDigitacao: `${today}T11:22:00`,
      compensado: true,
      valorOriginal: 1890.0,
      valorBaixado: 1890.0,
      statusLan: 'D',
    },
    {
      idLan: 95133,
      numeroDocumento: '048905',
      codForma: 'PIX',
      nomeForma: 'PIX',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048905 — Distribuidora Nogueira',
      dataBaixa: today,
      dataDigitacao: `${today}T10:34:00`,
      compensado: true,
      valorOriginal: 1509.5,
      valorBaixado: 1509.5,
      statusLan: 'D',
    },
    {
      idLan: 95132,
      numeroDocumento: '048904',
      codForma: 'CC',
      nomeForma: 'Cartão de Crédito',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048904 — Escritório Contábil Paulista',
      dataBaixa: today,
      dataDigitacao: `${today}T10:11:00`,
      compensado: true,
      valorOriginal: 1310.5,
      valorBaixado: 1310.5,
      statusLan: 'D',
    },
    {
      idLan: 95131,
      numeroDocumento: '048903',
      codForma: 'CD',
      nomeForma: 'Cartão de Débito',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Pedido #048903 — Café Colonial Jardim',
      dataBaixa: today,
      dataDigitacao: `${today}T09:47:00`,
      compensado: true,
      valorOriginal: 1160.0,
      valorBaixado: 1160.0,
      statusLan: 'D',
    },
    {
      idLan: 95130,
      numeroDocumento: 'SAN-04',
      codForma: 'DIN',
      nomeForma: 'Dinheiro',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Despesa Operacional — Motoboy & Pequenos Reparos',
      dataBaixa: today,
      dataDigitacao: `${today}T09:28:00`,
      compensado: true,
      valorOriginal: 680.0,
      valorBaixado: 680.0,
      statusLan: 'C',
    },
    {
      idLan: 95129,
      numeroDocumento: '048901',
      codForma: 'DIN',
      nomeForma: 'Dinheiro',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Receb. Balcão — Patrícia Almeida & Clientes Manhã',
      dataBaixa: today,
      dataDigitacao: `${today}T08:56:00`,
      compensado: true,
      valorOriginal: 1980.0,
      valorBaixado: 1980.0,
      statusLan: 'D',
    },
    {
      idLan: 95128,
      numeroDocumento: 'BOL-902',
      codForma: 'BOL',
      nomeForma: 'Boleto Bancário',
      codCaixa: '01',
      nomeCaixa: 'Caixa Principal',
      nomeCliente: 'Liquidação Boleto — Agropecuária Campos Verdes',
      dataBaixa: today,
      dataDigitacao: `${today}T08:20:00`,
      compensado: true,
      valorOriginal: 910.0,
      valorBaixado: 910.0,
      statusLan: 'D',
    },
  ];
}

// ==========================================
// Escala coerente por período do Dashboard
// ==========================================

function getPeriodMultiplier(period: DashboardPeriod): number {
  switch (period) {
    case 'dia':
      return 1;
    case 'ontem':
      return 0.845;
    case 'semana':
      return 5.4;
    case 'semana_passada':
      return 4.95;
    case 'este_mes':
    case 'mes':
      return 14.2;
    case 'mes_anterior':
      return 19.6;
    case '30d':
      return 21.8;
    case 'ano':
      return 184;
    case 'total':
      return 312;
    case 'custom':
      return 7.5;
    default:
      return 1;
  }
}

function getPeriodGrowth(period: DashboardPeriod): number {
  switch (period) {
    case 'dia':
      return 18.3;
    case 'ontem':
      return 6.4;
    case 'semana':
      return 12.7;
    case 'semana_passada':
      return 4.2;
    case 'este_mes':
    case 'mes':
      return 14.8;
    case 'mes_anterior':
      return 9.1;
    case '30d':
      return 11.5;
    case 'ano':
      return 21.4;
    case 'custom':
      return 8.6;
    default:
      return 0;
  }
}

function buildPaymentBreakdown(factor: number): DashboardPaymentBreakdownDTO {
  const s = (v: number) => round2(v * factor);
  const c = (n: number) => Math.max(1, Math.round(n * factor));

  const items = [
    {
      codforma: 'PIX',
      nomeForma: 'PIX',
      totalRecebido: s(11420.0),
      totalSaidas: s(1150.0),
      saldoLiquido: s(10270.0),
      quantidade: c(5),
      qtdEntradas: c(4),
      qtdSaidas: c(1),
      percentual: 46,
    },
    {
      codforma: 'CC',
      nomeForma: 'Cartão de Crédito',
      totalRecebido: s(6890.5),
      totalSaidas: 0,
      saldoLiquido: s(6890.5),
      quantidade: c(3),
      qtdEntradas: c(3),
      qtdSaidas: 0,
      percentual: 28,
    },
    {
      codforma: 'CD',
      nomeForma: 'Cartão de Débito',
      totalRecebido: s(3640.0),
      totalSaidas: 0,
      saldoLiquido: s(3640.0),
      quantidade: c(2),
      qtdEntradas: c(2),
      qtdSaidas: 0,
      percentual: 15,
    },
    {
      codforma: 'DIN',
      nomeForma: 'Dinheiro',
      totalRecebido: s(1980.0),
      totalSaidas: s(680.0),
      saldoLiquido: s(1300.0),
      quantidade: c(2),
      qtdEntradas: c(1),
      qtdSaidas: c(1),
      percentual: 8,
    },
    {
      codforma: 'BOL',
      nomeForma: 'Boleto Bancário',
      totalRecebido: s(910.0),
      totalSaidas: 0,
      saldoLiquido: s(910.0),
      quantidade: c(1),
      qtdEntradas: c(1),
      qtdSaidas: 0,
      percentual: 3,
    },
  ];

  const totalRecebido = round2(items.reduce((acc, i) => acc + i.totalRecebido, 0));
  const totalSaidas = round2(items.reduce((acc, i) => acc + (i.totalSaidas || 0), 0));

  return {
    codCaixa: '01',
    nomeCaixa: 'Caixa Principal',
    totalRecebido,
    totalTitulos: items.reduce((acc, i) => acc + i.quantidade, 0),
    totalSaidas,
    qtdSaidas: items.reduce((acc, i) => acc + (i.qtdSaidas || 0), 0),
    saldoLiquido: round2(totalRecebido - totalSaidas),
    items,
  };
}

function buildTopProducts(factor: number): DashboardTopProduct[] {
  const base: Array<{ code: string; name: string; qty: number; unitPrice: number; unit: string; percent: number }> = [
    {
      code: '00142',
      name: 'Papel Sulfite A4 75g Caixa 5000 Folhas',
      qty: 24,
      unitPrice: 239.0,
      unit: 'CX',
      percent: 21,
    },
    {
      code: '00218',
      name: 'Kit Embalagem Térmica Descartável 750ml c/100',
      qty: 48,
      unitPrice: 95.0,
      unit: 'PCT',
      percent: 17,
    },
    {
      code: '00305',
      name: 'Café Torrado e Moído Tradicional 500g (Fardo 10un)',
      qty: 18,
      unitPrice: 210.0,
      unit: 'FD',
      percent: 14,
    },
    {
      code: '00419',
      name: 'Detergente Neutro Concentrado Galão 5L',
      qty: 65,
      unitPrice: 45.0,
      unit: 'GL',
      percent: 11,
    },
    {
      code: '00527',
      name: 'Bobina Térmica 80mm x 40m PDV (Caixa 30un)',
      qty: 16,
      unitPrice: 159.0,
      unit: 'CX',
      percent: 9,
    },
  ];

  return base.map((p) => {
    const quantity = Math.max(1, Math.round(p.qty * factor));
    return {
      code: p.code,
      name: p.name,
      quantity,
      total: round2(quantity * p.unitPrice),
      unit: p.unit,
      percent: p.percent,
    };
  });
}

// ==========================================
// Handlers públicos da API em modo Demo
// ==========================================

export function getDemoDashboardOverview(
  period: DashboardPeriod = 'dia',
  dataInicio?: string,
  dataFim?: string
): DashboardOverviewDTO {
  const factor = getPeriodMultiplier(period);
  const growth = getPeriodGrowth(period);

  const revenueToday = period === 'dia' ? 26840.5 : round2(26840.5 * factor);
  const revenueYesterday =
    period === 'dia'
      ? 22680.0
      : round2(revenueToday / (1 + growth / 100));
  const salesCountToday = period === 'dia' ? 14 : Math.max(1, Math.round(14 * factor));
  const averageTicketToday = round2(revenueToday / salesCountToday);

  const quotesTotalToday = period === 'dia' ? 14320.0 : round2(14320.0 * factor);
  const quotesCountToday = period === 'dia' ? 5 : Math.max(2, Math.round(5 * Math.min(factor, 18)));
  const quotesConvertedCountToday = period === 'dia' ? 3 : Math.max(1, Math.round(3 * Math.min(factor, 24)));
  const quotesConvertedTotalToday = period === 'dia' ? 9450.0 : round2(9450.0 * factor);
  const quotesPartialCountToday = period === 'dia' ? 1 : Math.max(1, Math.round(1 * Math.min(factor, 8)));

  const receivablesToday = round2(18450.0 * factor);
  const payablesToday = round2(9720.0 * factor);

  const range = getPeriodDateRange(period, dataInicio, dataFim);

  return {
    companyName: DEMO_COMPANY_NAME,
    isOnline: true,
    lastPingMs: 28,
    revenueToday,
    revenueYesterday,
    growthVsYesterdayPercent: growth,
    salesCountToday,
    averageTicketToday,
    quotesTotalToday,
    quotesCountToday,
    quotesConvertedCountToday,
    quotesConvertedTotalToday,
    quotesPartialCountToday,
    quotesTotalIssuedToday: quotesCountToday + quotesConvertedCountToday + quotesPartialCountToday,
    receivablesToday,
    payablesToday,
    topProducts: buildTopProducts(factor),
    cardsConfig: DEMO_DASHBOARD_CARDS,
    paymentBreakdown: buildPaymentBreakdown(factor),
    updatedAt: new Date().toISOString(),
    periodLabel: getPeriodDisplayLabel(period, dataInicio, dataFim),
    periodDateRange: range.startDate ? range : undefined,
    dailyGoal: 24000,
    dailyGoalEnabled: true,
  };
}

export function getDemoDashboardDetails(
  tipo: DashboardDetailType,
  period: DashboardPeriod = 'dia',
  dataInicio?: string,
  dataFim?: string,
  busca?: string,
  statusPedido?: string,
  codForma?: string
): DashboardDetailsResponseDTO {
  const periodLabel = getPeriodDisplayLabel(period, dataInicio, dataFim);
  const factor = getPeriodMultiplier(period);
  const search = (busca || '').trim().toLowerCase();

  if (tipo === 'faturamento') {
    let orders = getDemoTodayOrders();
    if (period !== 'dia') {
      const dateOffset = period === 'ontem' ? -1 : -2;
      orders = orders.map((order, idx) => ({
        ...order,
        idMov: order.idMov - (period === 'ontem' ? 20 : 100),
        dataEmissao: `${isoOffsetDate(idx % 2 === 0 ? 0 : dateOffset)}T${order.dataEmissao.slice(11)}`,
        valorLiquido: round2(order.valorLiquido * Math.min(factor, 3.2)),
      }));
    }
    if (search) {
      orders = orders.filter(
        (o) =>
          o.nomeCliente.toLowerCase().includes(search) ||
          o.numeroMov.includes(search) ||
          (o.vendedor || '').toLowerCase().includes(search)
      );
    }
    const totalValor = round2(orders.reduce((acc, o) => acc + o.valorLiquido, 0));
    return {
      tipo,
      period,
      periodLabel,
      count: orders.length,
      totalValor,
      orders,
    };
  }

  if (tipo === 'orcamentos') {
    let quotes = getDemoTodayQuotes();
    if (statusPedido && statusPedido !== 'TODOS') {
      quotes = quotes.filter((q) => q.statusPedido === statusPedido);
    }
    if (search) {
      quotes = quotes.filter(
        (q) =>
          q.nomeCliente.toLowerCase().includes(search) ||
          q.numeroMov.includes(search) ||
          (q.vendedor || '').toLowerCase().includes(search)
      );
    }
    const totalValor = round2(quotes.reduce((acc, q) => acc + q.valorLiquido, 0));
    return {
      tipo,
      period,
      periodLabel,
      count: quotes.length,
      totalValor,
      orders: quotes,
    };
  }

  if (tipo === 'receber' || tipo === 'pagar') {
    let financial =
      tipo === 'receber'
        ? getDemoFinancialReceivables(period)
        : getDemoFinancialPayables(period);
    if (search) {
      financial = financial.filter((f) => f.nomeCfo.toLowerCase().includes(search));
    }
    const totalValor = round2(financial.reduce((acc, f) => acc + f.valorAberto, 0));
    return {
      tipo,
      period,
      periodLabel,
      count: financial.length,
      totalValor,
      financial,
    };
  }

  // recebimentos_formas (Conferência de Caixa)
  let settled = getDemoTodaySettledMovements();
  if (period !== 'dia') {
    const scale = Math.min(factor, 2.5);
    settled = settled.map((item) => ({
      ...item,
      valorOriginal: round2(item.valorOriginal * scale),
      valorBaixado: round2(item.valorBaixado * scale),
    }));
  }
  if (codForma && codForma !== 'TODAS') {
    settled = settled.filter((s) => s.codForma === codForma);
  }
  if (search) {
    settled = settled.filter(
      (s) =>
        s.nomeCliente.toLowerCase().includes(search) ||
        (s.nomeForma || '').toLowerCase().includes(search)
    );
  }

  let totalEntradas = 0;
  let totalSaidas = 0;
  for (const item of settled) {
    if (item.statusLan === 'D' && item.valorBaixado >= 0) {
      totalEntradas += item.valorBaixado;
    } else {
      totalSaidas += Math.abs(item.valorBaixado);
    }
  }
  totalEntradas = round2(totalEntradas);
  totalSaidas = round2(totalSaidas);

  return {
    tipo: 'recebimentos_formas',
    period,
    periodLabel,
    codCaixa: '01',
    nomeCaixa: 'Caixa Principal',
    totalEntradas,
    totalSaidas,
    saldoLiquido: round2(totalEntradas - totalSaidas),
    count: settled.length,
    totalValor: totalEntradas,
    settled,
  };
}

export function getDemoItems(
  busca: string = '',
  filtroEstoque: 'todos' | 'com_estoque' | 'sem_estoque' = 'todos',
  limite: number = 40
): { success: boolean; count: number; items: ItemProdutoDTO[]; config: ItensConfig } {
  const q = busca.trim().toLowerCase();
  let list = [...DEMO_PRODUCTS];

  if (filtroEstoque === 'com_estoque') {
    list = list.filter((p) => (p.saldoFisico ?? p.saldo) > 0);
  } else if (filtroEstoque === 'sem_estoque') {
    list = list.filter((p) => (p.saldoFisico ?? p.saldo) <= 0);
  }

  if (q) {
    list = list.filter(
      (p) =>
        p.nome.toLowerCase().includes(q) ||
        p.codigo.toLowerCase().includes(q) ||
        (p.codigoBarras || '').toLowerCase().includes(q)
    );
  }

  const sliced = list.slice(0, limite);
  return {
    success: true,
    count: sliced.length,
    items: sliced,
    config: DEMO_ITENS_CONFIG,
  };
}

export function searchDemoCustomers(
  busca: string = '',
  limite: number = 30
): { success: boolean; data: CustomerErpDTO[] } {
  const q = busca.trim().toLowerCase();
  let list = [...demoCustomersState];
  if (q) {
    const qDigits = q.replace(/\D/g, '');
    list = list.filter((c) => {
      const matchName =
        c.nome.toLowerCase().includes(q) ||
        (c.nomeFantasia || '').toLowerCase().includes(q) ||
        c.codcfo.toLowerCase().includes(q) ||
        (c.cidade || '').toLowerCase().includes(q);
      const matchDoc =
        qDigits.length > 0 && c.cpfCnpj.replace(/\D/g, '').includes(qDigits);
      return matchName || matchDoc;
    });
  }
  return {
    success: true,
    data: list.slice(0, limite),
  };
}

export function getDemoCustomerRegistrations(_status?: string): CustomerRegistrationRecord[] {
  return [];
}

export function approveDemoCustomerRegistration(_registrationId: string): {
  success: boolean;
  codcfo?: string;
  message: string;
} {
  return {
    success: false,
    message: 'Pré-cadastro desabilitado no ambiente de demonstração.',
  };
}

export function rejectDemoCustomerRegistration(_registrationId: string): { success: boolean } {
  return { success: false };
}

export function getDemoPublicCompanyInfo() {
  return {
    name: DEMO_COMPANY_NAME,
    slug: DEMO_COMPANY_SLUG,
    habilitado: false,
    modo: 'pre_aprovacao' as const,
  };
}

export function submitDemoPublicCustomerRegistration(_payload: CustomerRegistrationPayload) {
  return {
    success: false,
    mode: 'pre_aprovacao' as const,
    message: 'O pré-cadastro de clientes não está habilitado para esta demonstração.',
  };
}

export function getDemoNotifications(): AppNotificationDTO[] {
  return [...ensureNotifications()];
}

export function getDemoUnreadNotificationCount(): number {
  return ensureNotifications().filter((n) => !n.lida).length;
}

export function markDemoNotificationAsRead(id: string): boolean {
  const list = ensureNotifications();
  const target = list.find((n) => n.id === id);
  if (target) target.lida = true;
  return true;
}

export function markAllDemoNotificationsAsRead(): boolean {
  for (const n of ensureNotifications()) {
    n.lida = true;
  }
  return true;
}

export function triggerDemoTestNotification(): { success: boolean; message: string } {
  const list = ensureNotifications();
  list.unshift({
    id: `demo-notif-${Date.now()}`,
    companyId: DEMO_COMPANY_SLUG,
    tipo: 'sistema',
    titulo: 'Alerta de demonstração recebido',
    mensagem:
      'É assim que os gestores recebem avisos de metas, vendas expressivas e fechamento diário no Voron.',
    lida: false,
    createdAt: new Date().toISOString(),
  });
  return {
    success: true,
    message: 'Notificação demonstrativa adicionada à central!',
  };
}
