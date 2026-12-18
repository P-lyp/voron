import type { User } from '@supabase/supabase-js';
import {
  CompanyDTO,
  DEFAULT_DASHBOARD_CARDS,
  DEFAULT_NOTIFICACOES_CONFIG,
  UserProfileDTO,
} from '@ai-db/shared';

export const DEMO_COMPANY_SLUG = 'demo-horizonte';
export const DEMO_COMPANY_ID = 'demo-company-horizonte';
export const DEMO_COMPANY_NAME = 'Comercial Horizonte';
export const DEMO_USER_ID = 'demo-user-lucas-mendes';
export const DEMO_USER_NAME = 'Lucas Mendes';
export const DEMO_USER_EMAIL = 'lucas@comercialhorizonte.com.br';

export const DEMO_DASHBOARD_CARDS = DEFAULT_DASHBOARD_CARDS.map((card) => {
  if (card.id === 'orcamentos') return { ...card, ordem: 1 };
  if (card.id === 'faturamento') return { ...card, ordem: 2 };
  return card;
});

/**
 * Verifica se o navegador está acessando a rota pública de demonstração (/demo).
 */
export function isDemoMode(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname;
  return path === '/demo' || path.startsWith('/demo/');
}

/**
 * Verifica se uma requisição de autoatendimento/API pertence à empresa de demonstração.
 */
export function isDemoContext(slugOrCompanyId?: string | null): boolean {
  if (isDemoMode()) return true;
  if (!slugOrCompanyId) return false;
  return slugOrCompanyId === DEMO_COMPANY_SLUG || slugOrCompanyId === DEMO_COMPANY_ID;
}

/**
 * Constrói sessão e perfil em memória para o modo /demo,
 * sem alterar nem encerrar nenhuma sessão real do Supabase.
 */
export function createDemoAuthObjects(): {
  user: User;
  profile: UserProfileDTO;
  company: CompanyDTO;
} {
  const nowIso = new Date().toISOString();

  const user = {
    id: DEMO_USER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    email: DEMO_USER_EMAIL,
    app_metadata: { provider: 'demo' },
    user_metadata: { full_name: DEMO_USER_NAME },
    created_at: nowIso,
  } as unknown as User;

  const profile: UserProfileDTO = {
    id: DEMO_USER_ID,
    companyId: DEMO_COMPANY_ID,
    role: 'diretor',
    erpVendedorId: null,
    fullName: DEMO_USER_NAME,
    email: DEMO_USER_EMAIL,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const company: CompanyDTO = {
    id: DEMO_COMPANY_ID,
    slug: DEMO_COMPANY_SLUG,
    name: DEMO_COMPANY_NAME,
    isActive: true,
    activeUntil: null,
    blockedReason: null,
    isOnline: true,
    lastPingMs: 28,
    businessRules: {
      movimentos: {
        orcamento: ['2.1.01'],
        venda: ['2.2.01', '2.2.02'],
      },
      financeiro: {
        moduloAtivo: 'AMBOS',
        tiposDocumento: ['01', '02', '05'],
        ignorarPrevisoes: true,
        exibirRecebimentos: true,
        codCaixa: '01',
        nomeCaixa: 'Caixa Principal',
        formasPagamentoSelecionadas: ['PIX', 'CC', 'CD', 'DIN', 'BOL'],
        agruparOutrasFormas: false,
      },
      roles_permissions: {
        diretor: {
          ver_faturamento_total: true,
          ver_ranking: true,
          ver_orcamentos_todos: true,
          ver_financeiro_receber: true,
          ver_financeiro_pagar: true,
          ver_caixa: true,
          copilot_escopo: 'total',
        },
        gerente: {
          ver_faturamento_total: true,
          ver_ranking: true,
          ver_orcamentos_todos: true,
          ver_financeiro_receber: true,
          ver_financeiro_pagar: true,
          ver_caixa: true,
          copilot_escopo: 'loja',
        },
        vendedor: {
          ver_faturamento_total: false,
          ver_ranking: true,
          ver_orcamentos_todos: false,
          ver_financeiro_receber: false,
          ver_financeiro_pagar: false,
          ver_caixa: false,
          copilot_escopo: 'individual',
        },
      },
      copilot: {
        tomResposta: 'bluf',
        sugestoesPerguntas: [],
        permitirModoAvancado: true,
      },
      timezone: 'America/Sao_Paulo',
      visao_geral: {
        cards: DEMO_DASHBOARD_CARDS,
      },
      itens: {
        tabelaPreco: 'PRECO1',
        exibirSaldoFisico: true,
        exibirSaldoFiscal: true,
      },
      cadastro_clientes: {
        habilitado: false,
        modo: 'pre_aprovacao',
      },
      notificacoes: {
        ...DEFAULT_NOTIFICACOES_CONFIG,
        metas: {
          ...DEFAULT_NOTIFICACOES_CONFIG.metas,
          valorMetaDiaria: 24000,
          alertaPedidoExpressivo: true,
          valorMinimoPedidoExpressivo: 3500,
        },
      },
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return { user, profile, company };
}
