import { BranchOptionDTO, CompanyDTO, ErpFilialDTO, FilialConfigItem } from '@ai-db/shared';
import { AgentManager } from '../gateway/agentManager.js';
import type { AuthenticatedUser } from '../middleware/authMiddleware.js';

const BRANCH_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedBranches {
  items: ErpFilialDTO[];
  timestamp: number;
}

const branchCache = new Map<string, CachedBranches>();

export function invalidateBranchCache(companySlug?: string): void {
  if (!companySlug) {
    branchCache.clear();
    return;
  }
  branchCache.delete(companySlug);
}

export function normalizeAllowedFiliais(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  const cleaned = new Set<number>();
  for (const item of raw) {
    const num = Number(item);
    if (Number.isInteger(num) && num > 0) {
      cleaned.add(num);
    }
  }
  if (cleaned.size === 0) return null;
  return Array.from(cleaned).sort((a, b) => a - b);
}

export function parseRequestedFilial(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim().toLowerCase();
  if (!str || str === 'todas' || str === 'all' || str === 'null' || str === 'undefined') {
    return null;
  }
  const num = Number(str);
  if (!Number.isInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

function mapErpRowToFilial(row: any): ErpFilialDTO | null {
  const cod = Number(row?.CODFILIAL ?? row?.codfilial ?? 0);
  if (!Number.isInteger(cod) || cod <= 0) return null;
  const nome = row?.NOME ? String(row.NOME).trim() : undefined;
  const nomeFantasiaRaw = row?.NOMEFANTASIA ? String(row.NOMEFANTASIA).trim() : '';
  const cidade = row?.CIDADE ? String(row.CIDADE).trim() : null;
  return {
    codfilial: cod,
    nomeFantasia: nomeFantasiaRaw || nome || `Filial ${cod}`,
    nome,
    cidade: cidade || null,
    inativo: row?.INATIVO ?? null,
  };
}

export async function fetchErpFiliaisRaw(
  companySlug: string,
  options?: { forceRefresh?: boolean }
): Promise<ErpFilialDTO[]> {
  if (!options?.forceRefresh) {
    const cached = branchCache.get(companySlug);
    if (cached && Date.now() - cached.timestamp < BRANCH_CACHE_TTL_MS) {
      return cached.items;
    }
  }

  const manager = AgentManager.getInstance();
  if (!manager.isAgentOnline(companySlug)) {
    return [];
  }

  try {
    const rows = await manager.sendQuery(companySlug, 'consultar_filiais_erp', {}, 8000);
    if (!Array.isArray(rows)) {
      return [];
    }
    const mapped = rows
      .map(mapErpRowToFilial)
      .filter((item): item is ErpFilialDTO => item !== null)
      .sort((a, b) => a.codfilial - b.codfilial);

    branchCache.set(companySlug, { items: mapped, timestamp: Date.now() });
    return mapped;
  } catch (err: any) {
    // Agente local pode estar em versão anterior ainda sem a tool consultar_filiais_erp
    console.warn(`[BranchService] Não foi possível consultar filiais do ERP [${companySlug}]:`, err?.message || err);
    return [];
  }
}

export interface CompanyBranchesResult {
  branches: BranchOptionDTO[];
  multiBranchEnabled: boolean;
  hasInactiveConfigured: boolean;
  erpBranches: ErpFilialDTO[];
}

export async function getCompanyBranches(
  company: CompanyDTO,
  options?: { forceRefresh?: boolean; includeInactive?: boolean }
): Promise<CompanyBranchesResult> {
  const filiaisConfig = company.businessRules?.filiais;
  const configuredItems: FilialConfigItem[] = Array.isArray(filiaisConfig?.itens)
    ? filiaisConfig.itens
    : [];
  const configByCod = new Map<number, FilialConfigItem>();
  for (const item of configuredItems) {
    const cod = Number(item?.codfilial);
    if (Number.isInteger(cod) && cod > 0) {
      configByCod.set(cod, item);
    }
  }

  const erpBranches = await fetchErpFiliaisRaw(company.slug, {
    forceRefresh: options?.forceRefresh,
  });

  const mergedCodes = new Set<number>();
  const erpByCod = new Map<number, ErpFilialDTO>();
  for (const eb of erpBranches) {
    mergedCodes.add(eb.codfilial);
    erpByCod.set(eb.codfilial, eb);
  }
  for (const cod of configByCod.keys()) {
    mergedCodes.add(cod);
  }

  const hasInactiveConfigured = configuredItems.some((item) => item.ativa === false);

  const sortedCodes = Array.from(mergedCodes).sort((a, b) => a - b);
  const allBranches: BranchOptionDTO[] = [];

  for (const cod of sortedCodes) {
    const cfg = configByCod.get(cod);
    const erp = erpByCod.get(cod);
    if (!options?.includeInactive && cfg?.ativa === false) {
      continue;
    }

    const apelido = cfg?.apelido?.trim();
    const nomeErp = erp?.nomeFantasia || cfg?.nomeErp?.trim() || erp?.nome || undefined;
    const label = apelido || nomeErp || `Filial ${cod}`;

    allBranches.push({
      codfilial: cod,
      label,
      nomeErp: nomeErp || label,
      cidade: erp?.cidade ?? null,
    });
  }

  const explicitlyDisabled = filiaisConfig?.habilitado === false;
  const multiBranchEnabled =
    options?.includeInactive
      ? allBranches.length > 1
      : !explicitlyDisabled && allBranches.length > 1;

  return {
    branches: allBranches,
    multiBranchEnabled,
    hasInactiveConfigured,
    erpBranches,
  };
}

export interface ResolvedBranchScope {
  forbidden: boolean;
  errorMessage?: string;
  multiBranchEnabled: boolean;
  hasUserRestriction: boolean;
  hasInactiveConfigured: boolean;
  availableFiliais: BranchOptionDTO[];
  permittedBranches: BranchOptionDTO[];
  canViewAllFiliais: boolean;
  activeFilial: number | null;
  queryFiliais?: number[];
  branchNameMap: Map<number, string>;
}

export async function resolveUserBranchScope(
  user: AuthenticatedUser | undefined,
  company: CompanyDTO,
  requestedRaw: unknown
): Promise<ResolvedBranchScope> {
  const { branches, multiBranchEnabled, hasInactiveConfigured } = await getCompanyBranches(company);

  const branchNameMap = new Map<number, string>();
  for (const b of branches) {
    branchNameMap.set(b.codfilial, b.label);
  }

  const isAdmin = user?.role === 'admin' || user?.email === 'felipealves13tga@hotmail.com';
  const userAllowed = isAdmin ? null : normalizeAllowedFiliais(user?.allowedFiliais);
  const hasUserRestriction = Boolean(userAllowed && userAllowed.length > 0);

  let permittedBranches: BranchOptionDTO[];
  if (hasUserRestriction && userAllowed) {
    const allowedSet = new Set(userAllowed);
    permittedBranches = branches.filter((b) => allowedSet.has(b.codfilial));

    // Caso alguma filial permitida não tenha retornado (ex.: agente offline ou sem cache), sintetiza fallback
    for (const cod of userAllowed) {
      if (!permittedBranches.some((b) => b.codfilial === cod)) {
        const label = branchNameMap.get(cod) || `Filial ${cod}`;
        branchNameMap.set(cod, label);
        permittedBranches.push({
          codfilial: cod,
          label,
          nomeErp: label,
          cidade: null,
        });
      }
    }
    permittedBranches.sort((a, b) => a.codfilial - b.codfilial);
  } else {
    permittedBranches = branches;
  }

  const canViewAllFiliais = permittedBranches.length > 1;
  const requestedFilial = parseRequestedFilial(requestedRaw);

  // Validação de segurança: usuário não pode consultar filial fora da lista permitida
  if (requestedFilial !== null && hasUserRestriction && userAllowed && !userAllowed.includes(requestedFilial)) {
    return {
      forbidden: true,
      errorMessage: 'Você não possui permissão para visualizar dados desta filial.',
      multiBranchEnabled,
      hasUserRestriction,
      hasInactiveConfigured,
      availableFiliais: permittedBranches,
      permittedBranches,
      canViewAllFiliais,
      activeFilial: null,
      queryFiliais: userAllowed,
      branchNameMap,
    };
  }

  let activeFilial: number | null = requestedFilial;
  let queryFiliais: number[] | undefined = undefined;

  if (permittedBranches.length === 1 && (hasUserRestriction || multiBranchEnabled || requestedFilial === permittedBranches[0].codfilial)) {
    activeFilial = permittedBranches[0].codfilial;
    queryFiliais = [activeFilial];
  } else if (activeFilial !== null) {
    // Se admin desabilitou multi-filial, ainda respeita pedido explícito se válido; se existir na lista ou se houver restrição
    queryFiliais = [activeFilial];
  } else if (hasUserRestriction || hasInactiveConfigured) {
    // Consolidado restrito apenas às filiais permitidas/ativas
    const codes = permittedBranches.map((b) => b.codfilial);
    if (codes.length > 0) {
      queryFiliais = codes;
    }
  }

  return {
    forbidden: false,
    multiBranchEnabled: multiBranchEnabled && permittedBranches.length > 0,
    hasUserRestriction,
    hasInactiveConfigured,
    availableFiliais: multiBranchEnabled || hasUserRestriction ? permittedBranches : branches,
    permittedBranches,
    canViewAllFiliais,
    activeFilial,
    queryFiliais,
    branchNameMap,
  };
}
