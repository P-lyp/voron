import { Router, Request, Response } from 'express';
import { CompanyService } from '../services/companyService.js';
import { AgentManager } from '../gateway/agentManager.js';
import { fetchErpFiliaisRaw, invalidateBranchCache, normalizeAllowedFiliais } from '../services/branchService.js';
import { readCurrentReleaseManifest, isVersionNewer } from './agentUpdates.js';
import {
  BatchAgentUpdateResultDTO,
  ErpTipoMovimentoDTO,
  ErpVendedorDTO,
  ErpFormaPagamentoDTO,
  ErpCaixaDTO,
  ErpTipoDocumentoDTO,
  ErpFilialDTO,
  UserRole,
} from '@ai-db/shared';
import { authenticateToken, requireAdmin } from '../middleware/authMiddleware.js';

export const adminRouter = Router();
const companyService = CompanyService.getInstance();
const agentManager = AgentManager.getInstance();

// Proteção Obrigatória: Toda rota administrativa exige JWT de Super Administrador
adminRouter.use(authenticateToken);
adminRouter.use(requireAdmin);


// 1. Listar todas as empresas cadastradas com status online e telemetria ao vivo
adminRouter.get('/companies', async (req: Request, res: Response) => {
  try {
    const companies = await companyService.getAllCompanies(req.user?.token);
    const enriched = companies.map((c) => ({
      ...c,
      isOnline: agentManager.isAgentOnline(c.slug),
      agentVersion: agentManager.getAgentVersion(c.slug) || c.agentVersion,
      trayVersion: agentManager.getTrayVersion(c.slug) || c.trayVersion,
      agentLastUpdatedAt: agentManager.getAgentLastUpdatedAt(c.slug) || c.agentLastUpdatedAt || null,
      updateProgress: agentManager.getAgentUpdateProgress(c.slug),
    }));
    return res.json(enriched);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 2. Criar nova empresa com token inicial
adminRouter.post('/companies', async (req: Request, res: Response) => {
  try {
    const { slug, name, token, phone } = req.body;
    if (!slug || !name || !token) {
      return res.status(400).json({ error: 'Campos slug, name e token são obrigatórios.' });
    }

    const created = await companyService.createCompany(
      slug.trim().toLowerCase(),
      name.trim(),
      token.trim(),
      phone ? String(phone).trim() : undefined,
      req.user?.token
    );
    return res.status(201).json(created);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 3. Obter detalhes e configurações de uma empresa
adminRouter.get('/companies/:slug', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const company = await companyService.getCompanyBySlug(slug);
    return res.json({
      ...company,
      isOnline: agentManager.isAgentOnline(slug),
      agentVersion: agentManager.getAgentVersion(slug) || company.agentVersion,
      trayVersion: agentManager.getTrayVersion(slug) || company.trayVersion,
      agentLastUpdatedAt: agentManager.getAgentLastUpdatedAt(slug) || company.agentLastUpdatedAt || null,
      updateProgress: agentManager.getAgentUpdateProgress(slug),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 3.1 Consultar tokens do agente da empresa
adminRouter.get('/companies/:slug/tokens', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const tokens = await companyService.getCompanyTokens(slug, req.user?.token);
    return res.json({ success: true, count: tokens.length, data: tokens });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 3.2 Gerar/adicionar novo token do agente para a empresa
adminRouter.post('/companies/:slug/tokens', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const { token, name } = req.body || {};
    const created = await companyService.createCompanyToken(slug, token, name, req.user?.token);
    return res.status(201).json(created);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 4. Salvar configurações e regras de negócio da empresa
adminRouter.put('/companies/:slug/config', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const { businessRules, name } = req.body;

    if (!businessRules) {
      return res.status(400).json({ error: 'businessRules é obrigatório.' });
    }

    const updated = await companyService.updateCompanyConfig(slug, businessRules, name, req.user?.token);
    invalidateBranchCache(slug);
    return res.json(updated);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 4.1 Atualizar status de bloqueio e validade da empresa
adminRouter.put('/companies/:slug/status', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const { isActive, activeUntil, blockedReason } = req.body;

    if (isActive === undefined) {
      return res.status(400).json({ error: 'Campo isActive é obrigatório.' });
    }

    const updated = await companyService.updateCompanyStatus(
      slug,
      Boolean(isActive),
      activeUntil || null,
      blockedReason,
      req.user?.token
    );
    return res.json(updated);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 5. Buscar tipos de movimentos diretamente do Firebird do cliente (2.1% e 2.2%)
adminRouter.get('/companies/:slug/erp-movimentos', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O agente local da empresa está offline. Conecte o servidor da loja para consultar o ERP.',
      });
    }

    const rows = await agentManager.sendQuery(slug, 'consultar_tipos_movimento_erp', {}, 10000);
    const movimentos: ErpTipoMovimentoDTO[] = Array.isArray(rows)
      ? rows.map((r: any) => ({
          codtmv: String(r.CODTMV || '').trim(),
          descricao: String(r.DESCRICAO || '').trim(),
        }))
      : [];

    return res.json({ success: true, count: movimentos.length, data: movimentos });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 6. Buscar vendedores cadastrados no Firebird para vínculo de usuários
adminRouter.get('/companies/:slug/erp-vendedores', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O agente local da empresa está offline. Conecte o servidor da loja para consultar os vendedores.',
      });
    }

    const rows = await agentManager.sendQuery(slug, 'consultar_vendedores_erp', {}, 10000);
    const vendedores: ErpVendedorDTO[] = Array.isArray(rows)
      ? rows.map((r: any) => ({
          codven: String(r.CODVEN || '').trim(),
          nome: String(r.NOME || '').trim(),
        }))
      : [];

    return res.json({ success: true, count: vendedores.length, data: vendedores });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 7. Buscar formas de pagamento cadastradas no Firebird do cliente (FFORMAPAG)
adminRouter.get('/companies/:slug/erp-formas-pagamento', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O agente local da empresa está offline. Conecte o servidor da loja para consultar as formas de pagamento.',
      });
    }

    const rows = await agentManager.sendQuery(slug, 'consultar_formas_pagamento_erp', {}, 10000);
    const formas: ErpFormaPagamentoDTO[] = Array.isArray(rows)
      ? rows.map((r: any) => ({
          codforma: String(r.CODFORMA || '').trim(),
          descricao: String(r.DESCRICAO || '').trim(),
          inativo: r.INATIVO,
        }))
      : [];

    return res.json({ success: true, count: formas.length, data: formas });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 7b. Buscar caixas cadastrados no Firebird do cliente (FCAIXA)
adminRouter.get('/companies/:slug/erp-caixas', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O agente local da empresa está offline. Conecte o servidor da loja para consultar os caixas.',
      });
    }

    const rows = await agentManager.sendQuery(slug, 'consultar_caixas_erp', {}, 10000);
    const caixas: ErpCaixaDTO[] = Array.isArray(rows)
      ? rows.map((r: any) => ({
          codcaixa: String(r.CODCAIXA || '').trim(),
          descricao: String(r.DESCRICAO || '').trim(),
          inativo: r.INATIVO,
        }))
      : [];

    return res.json({ success: true, count: caixas.length, data: caixas });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 7c. Buscar tipos de documento cadastrados no Firebird do cliente (FTIPODOC)
adminRouter.get('/companies/:slug/erp-tipos-documento', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O agente local da empresa está offline. Conecte o servidor da loja para consultar os tipos de documento.',
      });
    }

    const rows = await agentManager.sendQuery(slug, 'consultar_tipos_documento_erp', {}, 10000);
    const tipos: ErpTipoDocumentoDTO[] = Array.isArray(rows)
      ? rows.map((r: any) => ({
          codtipodoc: String(r.CODTIPODOC || '').trim(),
          descricao: String(r.DESCRICAO || '').trim(),
          pagrec: r.PAGREC ? String(r.PAGREC).trim() : null,
          classificacao: r.CLASSIFICACAO ? String(r.CLASSIFICACAO).trim() : null,
          inativo: r.INATIVO,
        }))
      : [];

    return res.json({ success: true, count: tipos.length, data: tipos });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 7d. Buscar filiais cadastradas no Firebird do cliente (GFILIAL)
adminRouter.get('/companies/:slug/erp-filiais', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O agente local da empresa está offline. Conecte o servidor da loja para consultar as filiais.',
      });
    }

    invalidateBranchCache(slug);
    const filiais: ErpFilialDTO[] = await fetchErpFiliaisRaw(slug, { forceRefresh: true });
    return res.json({ success: true, count: filiais.length, data: filiais });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 8. Teste de conexão e diagnóstico ao vivo com o Firebird
adminRouter.post('/companies/:slug/test-connection', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const isOnline = agentManager.isAgentOnline(slug);

    if (!isOnline) {
      return res.json({
        online: false,
        message: 'Servidor local offline. O agente do Windows não está conectado ao gateway.',
      });
    }

    const start = Date.now();
    const rows = await agentManager.sendQuery(
      slug,
      'executar_consulta_leitura_segura',
      { sql: 'SELECT 1 AS PING FROM RDB$DATABASE' },
      5000
    );
    const latencyMs = Date.now() - start;

    return res.json({
      online: true,
      latencyMs,
      message: `Conexão bem-sucedida com Firebird 5.0 (latência: ${latencyMs}ms)`,
      raw: rows,
    });
  } catch (err: any) {
    return res.status(500).json({ online: false, error: err.message });
  }
});

// 8. Consultar usuários e convites da empresa
adminRouter.get('/companies/:slug/users', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const data = await companyService.getCompanyUsersAndInvites(slug);
    return res.json({ success: true, ...data });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 9. Criar convite para novo usuário na empresa
adminRouter.post('/companies/:slug/invites', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    const { email, role, erpVendedorId, allowedFiliais } = req.body || {};
    if (!email || !role) {
      return res.status(400).json({ error: 'Campos email e role são obrigatórios.' });
    }

    const invite = await companyService.createCompanyInvite(
      slug,
      email,
      role as UserRole,
      erpVendedorId,
      normalizeAllowedFiliais(allowedFiliais)
    );
    return res.status(201).json({ success: true, data: invite });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 10. Remover convite pendente
adminRouter.delete('/companies/:slug/invites/:inviteId', async (req: Request, res: Response) => {
  try {
    const { inviteId } = req.params;
    const success = await companyService.deleteCompanyInvite(inviteId);
    return res.json({ success });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 11. Atualizar cargo ou vendedor vinculado de usuário
adminRouter.put('/users/:userId/role', async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { role, erpVendedorId, allowedFiliais } = req.body || {};
    if (!role) {
      return res.status(400).json({ error: 'Campo role é obrigatório.' });
    }

    const updated = await companyService.updateUserRole(
      userId,
      role as UserRole,
      erpVendedorId,
      normalizeAllowedFiliais(allowedFiliais)
    );
    return res.json({ success: true, data: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 12. Consultar manifesto da release atual publicada no servidor
adminRouter.get('/agent-release', (_req: Request, res: Response) => {
  try {
    const release = readCurrentReleaseManifest();
    return res.json({ release });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 13. Disparar comando de atualizacao remota para o Voron - Agente Local da empresa
adminRouter.post('/companies/:slug/update-agent', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!agentManager.isAgentOnline(slug)) {
      return res.status(503).json({
        error: 'O Voron - Agente Local da empresa esta offline. Conecte o servidor da loja para atualizar.',
      });
    }

    const manifest = readCurrentReleaseManifest();
    const targetVersion = req.body?.targetVersion || manifest?.version;
    const sha256 = req.body?.sha256 || manifest?.sha256 || '';
    const downloadUrl = req.body?.downloadUrl || manifest?.downloadUrl || '/api/agent/update/download';
    const force = !!req.body?.force;
    const includeTray = Boolean(req.body?.includeTray && manifest?.tray?.downloadUrl);

    if (!targetVersion) {
      return res.status(400).json({ error: 'Nenhuma versao de atualizacao disponivel no servidor.' });
    }

    agentManager.sendUpdateCommand(slug, {
      targetVersion,
      downloadUrl,
      sha256,
      force,
      includeTray,
      trayVersion: includeTray ? manifest?.tray?.version : undefined,
      trayDownloadUrl: includeTray ? manifest?.tray?.downloadUrl : undefined,
      traySha256: includeTray ? manifest?.tray?.sha256 : undefined,
    });

    return res.json({
      success: true,
      message: `Comando de atualizacao para v${targetVersion}${includeTray ? ' (incluindo VoronTray)' : ''} despachado com sucesso para o Voron - Agente Local [${slug}].`,
      targetVersion,
      includeTray,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 14. Disparo em lote de atualizacao remota (clientes selecionados ou todos desatualizados)
adminRouter.post('/agents/update-batch', async (req: Request, res: Response) => {
  try {
    const manifest = readCurrentReleaseManifest();
    if (!manifest || !manifest.version) {
      return res.status(400).json({ error: 'Nenhuma versao de atualizacao disponivel no servidor.' });
    }

    const { slugs, allOutdated, includeTray: rawIncludeTray, force } = req.body || {};
    const includeTray = Boolean(rawIncludeTray && manifest.tray?.downloadUrl);

    const companies = await companyService.getAllCompanies(req.user?.token);
    const targetCompanies = Array.isArray(slugs) && slugs.length > 0
      ? companies.filter((c) => slugs.includes(c.slug))
      : allOutdated
      ? companies
      : [];

    const result: BatchAgentUpdateResultDTO = {
      targetVersion: manifest.version,
      includeTray,
      dispatched: [],
      skippedOffline: [],
      skippedUpToDate: [],
      failed: [],
    };

    let dispatchedCount = 0;
    for (const company of targetCompanies) {
      const liveAgentVer = agentManager.getAgentVersion(company.slug) || company.agentVersion || '';
      const liveTrayVer = agentManager.getTrayVersion(company.slug) || company.trayVersion || '';
      const isAgentOutdated = !liveAgentVer || isVersionNewer(manifest.version, liveAgentVer);
      const isTrayOutdated = Boolean(
        includeTray &&
          manifest.tray?.version &&
          (!liveTrayVer || isVersionNewer(manifest.tray.version, liveTrayVer))
      );

      if (!force && allOutdated && !isAgentOutdated && !isTrayOutdated) {
        result.skippedUpToDate.push(company.slug);
        continue;
      }

      if (!agentManager.isAgentOnline(company.slug)) {
        result.skippedOffline.push(company.slug);
        continue;
      }

      try {
        if (dispatchedCount >= 2) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        agentManager.sendUpdateCommand(company.slug, {
          targetVersion: manifest.version,
          downloadUrl: manifest.downloadUrl || '/api/agent/update/download',
          sha256: manifest.sha256 || '',
          force: Boolean(force),
          includeTray,
          trayVersion: includeTray ? manifest.tray?.version : undefined,
          trayDownloadUrl: includeTray ? manifest.tray?.downloadUrl : undefined,
          traySha256: includeTray ? manifest.tray?.sha256 : undefined,
        });
        result.dispatched.push(company.slug);
        dispatchedCount++;
      } catch (err: any) {
        result.failed.push({ slug: company.slug, error: err?.message || 'Erro desconhecido' });
      }
    }

    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

