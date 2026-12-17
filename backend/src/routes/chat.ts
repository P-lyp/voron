import { Router, Request, Response } from 'express';
import { askCopilot, askCopilotStream } from '../ai/copilot.js';
import { chatRateLimiter } from '../middleware/rateLimiter.js';
import { CompanyService } from '../services/companyService.js';
import { authenticateToken, requireCompanyAccess } from '../middleware/authMiddleware.js';
import { ChatStreamEvent, CopilotMode } from '@ai-db/shared';

export const chatRouter = Router();

function resolveChatContext(req: Request) {
  const { message, companyId, history, mode } = req.body;
  const targetCompany =
    companyId || req.user?.companyId || process.env.DEFAULT_COMPANY_ID || 'empresa-piloto-001';

  // Prevenção de Elevação de Privilégio (Bypass de RBAC)
  const isAdmin = req.user?.role === 'admin' || req.user?.email === 'felipealves13tga@hotmail.com';
  const effectiveRole = isAdmin ? req.body.userRole || 'diretor' : req.user?.role;
  const effectiveVendedorId = isAdmin ? req.body.vendedorId : req.user?.erpVendedorId || undefined;
  const requestedMode: CopilotMode = mode === 'avancada' ? 'avancada' : 'direta';
  const effectiveMode: CopilotMode = effectiveRole === 'vendedor' ? 'direta' : requestedMode;

  return {
    message,
    history,
    targetCompany,
    effectiveRole,
    effectiveVendedorId,
    effectiveMode,
  };
}

// Endpoint síncrono (mantido por compatibilidade)
chatRouter.post(
  '/message',
  authenticateToken,
  requireCompanyAccess,
  chatRateLimiter.middleware(),
  async (req: Request, res: Response) => {
    const { message, history, targetCompany, effectiveRole, effectiveVendedorId, effectiveMode } =
      resolveChatContext(req);

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Campo "message" obrigatório.' });
    }

    const companyService = CompanyService.getInstance();
    const company = await companyService.getCompanyBySlug(targetCompany);
    const statusCheck = companyService.isCompanySuspended(company);
    if (statusCheck.suspended) {
      return res.status(403).json({
        error: 'COMPANY_SUSPENDED',
        message: statusCheck.reason,
      });
    }

    try {
      const response = await askCopilot(
        message,
        targetCompany,
        history,
        effectiveRole,
        effectiveVendedorId,
        effectiveMode
      );
      return res.json(response);
    } catch (err: any) {
      console.error('[Chat] Erro na rota de chat:', err.message);
      return res.status(500).json({ error: err.message });
    }
  }
);

// Endpoint SSE de streaming em tempo real com status de consultas e blocos visuais
chatRouter.post(
  '/stream',
  authenticateToken,
  requireCompanyAccess,
  chatRateLimiter.middleware(),
  async (req: Request, res: Response) => {
    const { message, history, targetCompany, effectiveRole, effectiveVendedorId, effectiveMode } =
      resolveChatContext(req);

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Campo "message" obrigatório.' });
    }

    const companyService = CompanyService.getInstance();
    const company = await companyService.getCompanyBySlug(targetCompany);
    const statusCheck = companyService.isCompanySuspended(company);
    if (statusCheck.suspended) {
      return res.status(403).json({
        error: 'COMPANY_SUSPENDED',
        message: statusCheck.reason,
      });
    }

    // Configura resposta Server-Sent Events (SSE)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientDisconnected = false;
    req.on('close', () => {
      clientDisconnected = true;
    });

    const writeEvent = (event: ChatStreamEvent) => {
      if (clientDisconnected || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      await askCopilotStream(
        message,
        targetCompany,
        history,
        effectiveRole,
        effectiveVendedorId,
        writeEvent,
        effectiveMode
      );
    } catch (err: any) {
      console.error('[Chat Stream] Erro durante streaming:', err.message);
      writeEvent({
        type: 'error',
        message: err.message || 'Não foi possível consultar os dados no sistema.',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
);
