import {
  DashboardOverviewDTO,
  DashboardPeriod,
  DashboardDetailType,
  DashboardDetailsResponseDTO,
  ChatMessageDTO,
  ChatStreamEvent,
  CopilotMode,
  UserProfileDTO,
  CompanyDTO,
  CompanyInviteDTO,
  ItemProdutoDTO,
  ItensConfig,
  CustomerRegistrationPayload,
  CustomerRegistrationRecord,
  CustomerErpDTO,
  CheckEmailResultDTO,
  AppNotificationDTO,
  NotificationFilterDTO,
  ErpFormaPagamentoDTO,
  ErpCaixaDTO,
  ErpTipoDocumentoDTO,
  ErpFilialDTO,
  BranchOptionDTO,
  AgentReleaseInfoDTO,
  BatchAgentUpdateResultDTO,
} from '@ai-db/shared';
import { supabase } from './supabase.js';
import { isDemoContext } from '../demo/demoMode.js';

const loadDemoDataset = () => import('../demo/demoDataset.js');
const loadDemoCopilot = () => import('../demo/demoCopilot.js');

const rawApiUrl = (import.meta as any).env?.VITE_API_URL;
const API_BASE = rawApiUrl ? `${rawApiUrl.replace(/\/+$/, '')}/api` : '/api';

// Cache leve em memória para evitar chamadas repetidas a getSession() e localStorage em cada request
let cachedAccessToken: string | null | undefined = undefined;
let cachedSelectedCompanyId: string | null | undefined = undefined;

export function setCachedAuthToken(token: string | null): void {
  cachedAccessToken = token;
}

export function setCachedCompanyId(companyId: string | null): void {
  cachedSelectedCompanyId = companyId;
}

/**
 * Utilitário fetch autenticado que injeta automaticamente o token JWT
 * da sessão ativa do Supabase no cabeçalho Authorization: Bearer <token>.
 */
async function authFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  let token: string | undefined = cachedAccessToken ?? undefined;
  if (cachedAccessToken === undefined) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      token = session?.access_token;
      cachedAccessToken = token ?? null;
    } catch (err) {
      console.warn('[authFetch] Falha ao obter sessão do Supabase:', err);
    }
  }

  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  // Anexa o contexto da empresa selecionada quando disponível no client
  if (typeof window !== 'undefined' && !headers.has('x-company-id')) {
    let saved = cachedSelectedCompanyId;
    if (saved === undefined) {
      try {
        saved = localStorage.getItem('ai_db_selected_company');
        cachedSelectedCompanyId = saved;
      } catch {
        saved = null;
      }
    }
    if (saved && saved !== 'null' && saved !== 'undefined') {
      headers.set('x-company-id', saved);
    }
  }

  return fetch(input, {
    ...init,
    headers,
  });
}

export async function fetchCompanyBranches(
  companyId: string = 'empresa-piloto-001'
): Promise<{
  branches: BranchOptionDTO[];
  canViewAll: boolean;
  defaultFilial: number | null;
  multiBranchEnabled: boolean;
}> {
  if (isDemoContext(companyId)) {
    return {
      branches: [],
      canViewAll: false,
      defaultFilial: null,
      multiBranchEnabled: false,
    };
  }
  const params = new URLSearchParams({ companyId });
  const res = await authFetch(`${API_BASE}/dashboard/branches?${params.toString()}`);
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || 'Falha ao carregar filiais');
  }
  return res.json();
}

export async function fetchDashboardOverview(
  companyId: string = 'empresa-piloto-001',
  period: DashboardPeriod = 'dia',
  dataInicio?: string,
  dataFim?: string,
  signal?: AbortSignal,
  codFilial?: number | null
): Promise<DashboardOverviewDTO> {
  if (isDemoContext(companyId)) {
    const demo = await loadDemoDataset();
    return demo.getDemoDashboardOverview(period, dataInicio, dataFim);
  }

  const params = new URLSearchParams({
    companyId,
    period,
  });
  if (dataInicio) params.set('dataInicio', dataInicio);
  if (dataFim) params.set('dataFim', dataFim);
  if (codFilial !== undefined && codFilial !== null) {
    params.set('codFilial', String(codFilial));
  }

  const res = await authFetch(`${API_BASE}/dashboard/overview?${params.toString()}`, { signal });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    const error: any = new Error(errData.message || 'Falha ao carregar visão do dashboard');
    error.code = errData.error;
    error.company = errData.company;
    throw error;
  }
  return res.json();
}

export async function fetchDashboardDetails(
  companyId: string = 'empresa-piloto-001',
  tipo: DashboardDetailType = 'faturamento',
  period: DashboardPeriod = 'dia',
  dataInicio?: string,
  dataFim?: string,
  busca?: string,
  statusPedido?: string,
  codForma?: string,
  codFilial?: number | null
): Promise<DashboardDetailsResponseDTO> {
  if (isDemoContext(companyId)) {
    const demo = await loadDemoDataset();
    return demo.getDemoDashboardDetails(
      tipo,
      period,
      dataInicio,
      dataFim,
      busca,
      statusPedido,
      codForma
    );
  }

  const params = new URLSearchParams({
    companyId,
    tipo,
    period,
  });
  if (dataInicio) params.set('dataInicio', dataInicio);
  if (dataFim) params.set('dataFim', dataFim);
  if (busca) params.set('busca', busca);
  if (statusPedido) params.set('statusPedido', statusPedido);
  if (codForma) params.set('codForma', codForma);
  if (codFilial !== undefined && codFilial !== null) {
    params.set('codFilial', String(codFilial));
  }

  const res = await authFetch(`${API_BASE}/dashboard/details?${params.toString()}`);
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    const error: any = new Error(errData.message || 'Falha ao carregar detalhes');
    error.code = errData.error;
    throw error;
  }
  return res.json();
}

export async function fetchItems(
  companyId: string = 'empresa-piloto-001',
  busca: string = '',
  filtroEstoque: 'todos' | 'com_estoque' | 'sem_estoque' = 'todos',
  limite: number = 40,
  signal?: AbortSignal,
  codFilial?: number | null
): Promise<{ success: boolean; count: number; items: ItemProdutoDTO[]; config?: ItensConfig }> {
  if (isDemoContext(companyId)) {
    const demo = await loadDemoDataset();
    return demo.getDemoItems(busca, filtroEstoque, limite);
  }

  const params = new URLSearchParams({
    companyId,
    busca,
    filtroEstoque,
    limite: String(limite),
  });
  if (codFilial !== undefined && codFilial !== null) {
    params.set('codFilial', String(codFilial));
  }
  const res = await authFetch(`${API_BASE}/items?${params.toString()}`, { signal });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || 'Falha ao buscar itens');
  }
  return res.json();
}

export async function sendChatMessage(
  message: string,
  companyId: string = 'empresa-piloto-001',
  history?: Array<{ role: 'user' | 'assistant'; content: string }>,
  mode: CopilotMode = 'direta',
  codFilial?: number | null
): Promise<Partial<ChatMessageDTO>> {
  const res = await authFetch(`${API_BASE}/chat/message`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message,
      companyId,
      history,
      mode,
      ...(codFilial !== null && codFilial !== undefined ? { codFilial } : {}),
    }),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || errorData.error || 'Falha na resposta do Voron AI');
  }

  return res.json();
}

export async function streamChatMessage(
  message: string,
  companyId: string = 'empresa-piloto-001',
  history: Array<{ role: 'user' | 'assistant'; content: string }> | undefined,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
  mode: CopilotMode = 'direta',
  codFilial?: number | null
): Promise<void> {
  if (isDemoContext(companyId)) {
    const demoCopilot = await loadDemoCopilot();
    await demoCopilot.streamDemoChatMessage(message, onEvent, signal, mode);
    return;
  }

  const res = await authFetch(`${API_BASE}/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      message,
      companyId,
      history,
      mode,
      ...(codFilial !== null && codFilial !== undefined ? { codFilial } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || errorData.error || 'Falha na resposta do Voron AI');
  }

  if (!res.body) {
    const fallback = await sendChatMessage(message, companyId, history, mode, codFilial);
    if (fallback.content) {
      onEvent({ type: 'delta', text: fallback.content });
    }
    if (fallback.blocks && fallback.blocks.length > 0) {
      onEvent({ type: 'blocks', blocks: fallback.blocks, tableData: fallback.tableData });
    }
    if (fallback.suggestedQuestions && fallback.suggestedQuestions.length > 0) {
      onEvent({ type: 'suggestions', suggestedQuestions: fallback.suggestedQuestions });
    }
    onEvent({ type: 'done', toolsUsed: fallback.toolsUsed || [], mode: fallback.mode || mode });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBuffer = () => {
    const normalized = buffer.replace(/\r\n/g, '\n');
    const frames = normalized.split('\n\n');
    buffer = frames.pop() || '';

    for (const frame of frames) {
      const lines = frame.split('\n');
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const rawJson = line.slice(5).trim();
        if (!rawJson) continue;
        try {
          const parsed = JSON.parse(rawJson) as ChatStreamEvent;
          onEvent(parsed);
        } catch {
          // ignora frames parciais/malformados
        }
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    processBuffer();
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    buffer += '\n\n';
    processBuffer();
  }
}

export async function fetchServerStatus(companyId: string = 'empresa-piloto-001') {
  if (isDemoContext(companyId)) {
    return { serverLocalOnline: true, latencyMs: 28, demo: true };
  }
  const res = await authFetch(`${API_BASE}/status?companyId=${encodeURIComponent(companyId)}`);
  return res.json();
}

// ==========================================
// Funções do Dashboard Administrativo
// ==========================================

export async function fetchAdminCompanies() {
  const res = await authFetch(`${API_BASE}/admin/companies`);
  if (!res.ok) throw new Error('Falha ao listar empresas no admin');
  return res.json();
}

export async function createAdminCompany(slug: string, name: string, token: string, phone?: string) {
  const res = await authFetch(`${API_BASE}/admin/companies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, name, token, phone }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao criar empresa');
  }
  return res.json();
}

export async function fetchCompanyConfig(slug: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}`);
  if (!res.ok) throw new Error('Falha ao carregar configurações da empresa');
  return res.json();
}

export async function updateCompanyConfig(slug: string, businessRules: any, name?: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessRules, name }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao salvar configurações');
  }
  return res.json();
}

export async function updateCompanyStatus(
  slug: string,
  isActive: boolean,
  activeUntil: string | null,
  blockedReason?: string | null
): Promise<CompanyDTO> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ isActive, activeUntil, blockedReason }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao atualizar status da empresa');
  }
  return res.json();
}

export async function fetchErpMovimentos(slug: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/erp-movimentos`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar tipos de movimento do ERP');
  }
  return res.json();
}

export async function fetchErpVendedores(slug: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/erp-vendedores`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar vendedores do ERP');
  }
  return res.json();
}

export async function fetchErpFormasPagamento(slug: string): Promise<{ success: boolean; count: number; data: ErpFormaPagamentoDTO[] }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/erp-formas-pagamento`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar formas de pagamento do ERP');
  }
  return res.json();
}

export async function fetchErpCaixas(slug: string): Promise<{ success: boolean; count: number; data: ErpCaixaDTO[] }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/erp-caixas`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar caixas do ERP');
  }
  return res.json();
}

export async function fetchErpTiposDocumento(slug: string): Promise<{ success: boolean; count: number; data: ErpTipoDocumentoDTO[] }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/erp-tipos-documento`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar tipos de documento do ERP');
  }
  return res.json();
}

export async function fetchErpFiliais(slug: string): Promise<{ success: boolean; count: number; data: ErpFilialDTO[] }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/erp-filiais`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar filiais do ERP');
  }
  return res.json();
}

export async function testCompanyConnection(slug: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/test-connection`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha no teste de conexão');
  }
  return res.json();
}

export async function fetchAdminAgentRelease(): Promise<{ release: AgentReleaseInfoDTO | null }> {
  const res = await authFetch(`${API_BASE}/admin/agent-release`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar versão publicada do agente');
  }
  return res.json();
}

export async function triggerCompanyAgentUpdate(
  slug: string,
  options?: { includeTray?: boolean; force?: boolean }
): Promise<{ success: boolean; message: string; targetVersion: string; includeTray: boolean }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/update-agent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options || {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao enviar comando de atualização');
  }
  return res.json();
}

export async function triggerBatchAgentUpdate(payload: {
  slugs?: string[];
  allOutdated?: boolean;
  includeTray?: boolean;
  force?: boolean;
}): Promise<BatchAgentUpdateResultDTO> {
  const res = await authFetch(`${API_BASE}/admin/agents/update-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao disparar atualização em lote');
  }
  return res.json();
}

export async function fetchCompanyTokens(slug: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/tokens`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao consultar tokens do agente');
  }
  return res.json();
}

export async function createCompanyToken(slug: string, token?: string, name?: string) {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, name }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao gerar novo token');
  }
  return res.json();
}

// ==========================================
// Funções de Autenticação e Perfis
// ==========================================

export async function checkEmailAccess(email: string): Promise<CheckEmailResultDTO> {
  const res = await fetch(`${API_BASE}/auth/check-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao verificar e-mail.');
  }
  return res.json();
}

export async function syncUserProfile(
  userId: string,
  email: string,
  fullName?: string
): Promise<{ profile: UserProfileDTO; company: CompanyDTO | null }> {
  const res = await authFetch(`${API_BASE}/auth/sync-profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, email, fullName }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao sincronizar perfil do usuário');
  }
  return res.json();
}

export async function fetchUserProfile(userId: string): Promise<{ profile: UserProfileDTO; company: CompanyDTO | null }> {
  const res = await authFetch(`${API_BASE}/auth/profile/${encodeURIComponent(userId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao buscar perfil');
  }
  return res.json();
}

export async function claimCompanyWithCode(
  userId: string,
  activationCode: string
): Promise<{ success: boolean; company: CompanyDTO; profile: UserProfileDTO }> {
  const res = await authFetch(`${API_BASE}/auth/claim-company`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, activationCode }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Código de ativação inválido');
  }
  return res.json();
}

export async function verifyActivationCode(activationCode: string) {
  const res = await authFetch(`${API_BASE}/auth/verify-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ activationCode }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Código não encontrado');
  }
  return res.json();
}

export async function fetchCompanyUsersAndInvites(
  slug: string
): Promise<{ success: boolean; users: UserProfileDTO[]; invites: CompanyInviteDTO[] }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/users`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao buscar usuários e convites');
  }
  return res.json();
}

export async function createCompanyInvite(
  slug: string,
  email: string,
  role: string,
  erpVendedorId?: string,
  allowedFiliais?: number[] | null
): Promise<{ success: boolean; data: CompanyInviteDTO }> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/invites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, role, erpVendedorId, allowedFiliais }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao criar convite');
  }
  return res.json();
}

export async function deleteCompanyInvite(slug: string, inviteId: string): Promise<boolean> {
  const res = await authFetch(`${API_BASE}/admin/companies/${encodeURIComponent(slug)}/invites/${encodeURIComponent(inviteId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao remover convite');
  }
  const data = await res.json();
  return data.success;
}

export async function updateUserRole(
  userId: string,
  role: string,
  erpVendedorId?: string,
  allowedFiliais?: number[] | null
): Promise<{ success: boolean; data: UserProfileDTO }> {
  const res = await authFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, erpVendedorId, allowedFiliais }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao atualizar papel do usuário');
  }
  return res.json();
}

// ==========================================
// Funções Públicas de Autoatendimento
// ==========================================

export async function fetchPublicCompanyInfo(slug: string): Promise<{
  name: string;
  slug: string;
  habilitado: boolean;
  modo: 'direto' | 'pre_aprovacao';
  whatsappContato?: string;
}> {
  const cleanSlug = (slug || '').trim().replace(/\/+$/, '') || 'empresa-piloto-001';
  if (isDemoContext(cleanSlug)) {
    const demo = await loadDemoDataset();
    return demo.getDemoPublicCompanyInfo();
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/public/customers/company/${encodeURIComponent(cleanSlug)}/info`);
  } catch (err: any) {
    throw new Error('Não foi possível conectar ao servidor. Verifique se o backend está em execução.');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (res.status === 404) {
      throw new Error(err.error || `A loja [${cleanSlug}] não foi encontrada.`);
    }
    throw new Error(err.error || `Erro ao carregar dados da empresa (HTTP ${res.status}).`);
  }
  return res.json();
}

export async function submitPublicCustomerRegistration(
  slug: string,
  payload: CustomerRegistrationPayload
): Promise<{
  success: boolean;
  mode: 'direto' | 'pre_aprovacao';
  codcfo?: string;
  message: string;
  existingClient?: any;
  whatsappContato?: string;
}> {
  if (isDemoContext(slug)) {
    const demo = await loadDemoDataset();
    return demo.submitDemoPublicCustomerRegistration(payload);
  }
  const res = await fetch(`${API_BASE}/public/customers/register/${encodeURIComponent(slug)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 409) {
    throw new Error(data.error || 'Falha ao processar cadastro');
  }
  return data;
}

// ==========================================
// Funções de Gestão de Clientes ERP
// ==========================================

export async function searchErpCustomers(
  companySlug: string = 'empresa-piloto-001',
  busca: string = '',
  limite: number = 30,
  signal?: AbortSignal
): Promise<{ success: boolean; data: CustomerErpDTO[] }> {
  if (isDemoContext(companySlug)) {
    const demo = await loadDemoDataset();
    return demo.searchDemoCustomers(busca, limite);
  }
  const params = new URLSearchParams({
    companySlug,
    busca,
    limite: String(limite),
  });
  const res = await authFetch(`${API_BASE}/customers/search?${params.toString()}`, { signal });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao consultar clientes no ERP');
  }
  const result = await res.json();
  if (Array.isArray(result)) {
    return {
      success: true,
      data: result.map((row: any) => ({
        codcfo: (row.codcfo || row.CODCFO || '').trim(),
        nome: (row.nome || row.NOME || '').trim(),
        nomeFantasia: (row.nomeFantasia || row.NOMEFANTASIA || row.NOME || '').trim(),
        cpfCnpj: (row.cpfCnpj || row.CGCCFO || '').trim(),
        telefone: (row.telefone || row.TELEFONE || '').trim() || undefined,
        cidade: (row.cidade || row.CIDADE || '').trim() || undefined,
        uf: (row.uf || row.UF || '').trim() || undefined,
        ativo: (row.ativo || row.ATIVO || 'T').trim(),
      })),
    };
  }
  return result;
}

export async function fetchCustomerRegistrations(
  companySlug: string = 'empresa-piloto-001',
  status?: string
): Promise<CustomerRegistrationRecord[]> {
  if (isDemoContext(companySlug)) {
    const demo = await loadDemoDataset();
    return demo.getDemoCustomerRegistrations(status);
  }
  const params = new URLSearchParams({ companySlug });
  if (status) params.append('status', status);
  const res = await authFetch(`${API_BASE}/customers/registrations?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao carregar fila de cadastros');
  }
  return res.json();
}

export async function approveCustomerRegistration(
  registrationId: string,
  userId?: string
): Promise<{ success: boolean; codcfo?: string; message: string }> {
  if (isDemoContext()) {
    const demo = await loadDemoDataset();
    return demo.approveDemoCustomerRegistration(registrationId);
  }
  const res = await authFetch(`${API_BASE}/customers/registrations/${encodeURIComponent(registrationId)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao aprovar cadastro');
  }
  return res.json();
}

export async function rejectCustomerRegistration(
  registrationId: string,
  reason?: string
): Promise<{ success: boolean }> {
  if (isDemoContext()) {
    const demo = await loadDemoDataset();
    return demo.rejectDemoCustomerRegistration(registrationId);
  }
  const res = await authFetch(`${API_BASE}/customers/registrations/${encodeURIComponent(registrationId)}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao rejeitar cadastro');
  }
  return res.json();
}

// ==========================================
// Módulo de Notificações Push & In-App
// ==========================================

export async function fetchVapidPublicKey(): Promise<string> {
  const res = await fetch(`${API_BASE}/notifications/vapid-key`);
  if (!res.ok) {
    throw new Error('Falha ao obter chave pública VAPID');
  }
  const data = await res.json();
  return data.publicKey;
}

export async function registerPushSubscription(subscription: PushSubscription, companyId?: string): Promise<boolean> {
  const rawSub = subscription.toJSON();
  if (!rawSub.endpoint || !rawSub.keys?.p256dh || !rawSub.keys?.auth) {
    throw new Error('Assinatura Push incompleta');
  }

  const res = await authFetch(`${API_BASE}/notifications/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: rawSub.endpoint,
      keys: {
        p256dh: rawSub.keys.p256dh,
        auth: rawSub.keys.auth,
      },
      userAgent: navigator.userAgent,
      companyId,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao registrar assinatura push');
  }
  return true;
}

export async function unregisterPushSubscription(endpoint: string): Promise<boolean> {
  const res = await authFetch(`${API_BASE}/notifications/unsubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  return res.ok;
}

export async function fetchNotifications(
  companyIdOrFilter?: string | (NotificationFilterDTO & { companyId?: string })
): Promise<AppNotificationDTO[]> {
  const targetCompany =
    typeof companyIdOrFilter === 'string' ? companyIdOrFilter : companyIdOrFilter?.companyId;
  if (isDemoContext(targetCompany)) {
    const demo = await loadDemoDataset();
    return demo.getDemoNotifications();
  }
  const query = new URLSearchParams();

  if (typeof companyIdOrFilter === 'string') {
    if (companyIdOrFilter && companyIdOrFilter !== 'null') {
      query.set('companyId', companyIdOrFilter);
    }
  } else if (companyIdOrFilter) {
    if (companyIdOrFilter.companyId && companyIdOrFilter.companyId !== 'null') {
      query.set('companyId', companyIdOrFilter.companyId);
    }
    if (companyIdOrFilter.limit) query.set('limit', String(companyIdOrFilter.limit));
    if (companyIdOrFilter.offset) query.set('offset', String(companyIdOrFilter.offset));
    if (companyIdOrFilter.unreadOnly) query.set('unreadOnly', 'true');
    if (companyIdOrFilter.tipo) query.set('tipo', companyIdOrFilter.tipo);
  }

  const qs = query.toString();
  const res = await authFetch(`${API_BASE}/notifications${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    return [];
  }
  const data = await res.json();
  return data.notifications || [];
}

export async function fetchUnreadNotificationCount(companyId?: string): Promise<number> {
  if (isDemoContext(companyId)) {
    const demo = await loadDemoDataset();
    return demo.getDemoUnreadNotificationCount();
  }
  const params = companyId && companyId !== 'null' ? `?companyId=${encodeURIComponent(companyId)}` : '';
  const res = await authFetch(`${API_BASE}/notifications/unread-count${params}`);
  if (!res.ok) return 0;
  const data = await res.json();
  return data.count || 0;
}

export async function markNotificationAsRead(id: string): Promise<boolean> {
  if (isDemoContext()) {
    const demo = await loadDemoDataset();
    return demo.markDemoNotificationAsRead(id);
  }
  const res = await authFetch(`${API_BASE}/notifications/${id}/read`, {
    method: 'PATCH',
  });
  return res.ok;
}

export async function markAllNotificationsAsRead(): Promise<boolean> {
  if (isDemoContext()) {
    const demo = await loadDemoDataset();
    return demo.markAllDemoNotificationsAsRead();
  }
  const res = await authFetch(`${API_BASE}/notifications/read-all`, {
    method: 'POST',
  });
  return res.ok;
}

export async function triggerTestNotification(
  tipo?: string,
  companyId?: string
): Promise<{ success: boolean; message: string }> {
  if (isDemoContext(companyId)) {
    const demo = await loadDemoDataset();
    return demo.triggerDemoTestNotification();
  }
  const res = await authFetch(`${API_BASE}/notifications/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tipo, companyId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao disparar notificação de teste');
  }
  return res.json();
}
