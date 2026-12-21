import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { CompanyService } from '../services/companyService.js';
import { AgentReleaseInfoDTO, AgentVersionInfoDTO } from '@ai-db/shared';

export const agentUpdatesRouter = Router();

// Diretórios candidatos onde os arquivos de release podem residir
function getReleasesDir(): string {
  const candidates = [
    process.env.AGENT_RELEASES_DIR,
    path.resolve(process.cwd(), 'releases'),
    path.resolve(process.cwd(), 'backend', 'releases'),
    path.resolve(__dirname, '..', '..', 'releases'),
    path.resolve(__dirname, '..', '..', '..', 'releases'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      return dir;
    }
  }

  // Padrão de fallback: cria ou retorna 'releases' na raiz atual de execução
  const defaultDir = path.resolve(process.cwd(), 'releases');
  if (!fs.existsSync(defaultDir)) {
    try {
      fs.mkdirSync(defaultDir, { recursive: true });
    } catch {}
  }
  return defaultDir;
}

// Função utilitária para comparação semântica de versões (ex: 1.1.0 > 1.0.0)
export function isVersionNewer(remote: string, current: string): boolean {
  if (!current || !current.trim()) return true;
  const clean = (v: string) =>
    v
      .replace(/^[^\d]*/, '')
      .split('.')
      .map((n) => parseInt(n, 10) || 0);

  const [rMaj = 0, rMin = 0, rPat = 0] = clean(remote);
  const [cMaj = 0, cMin = 0, cPat = 0] = clean(current);

  if (rMaj !== cMaj) return rMaj > cMaj;
  if (rMin !== cMin) return rMin > cMin;
  return rPat > cPat;
}

// Lê o manifesto version.json atual do servidor
export function readCurrentReleaseManifest(): AgentReleaseInfoDTO | null {
  const releasesDir = getReleasesDir();
  const versionJsonPath = path.join(releasesDir, 'version.json');

  if (fs.existsSync(versionJsonPath)) {
    try {
      const raw = fs.readFileSync(versionJsonPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        name: parsed.name || 'Voron - Agente Local',
        version: parsed.version || '1.0.0',
        sha256: parsed.sha256 || '',
        sizeBytes: Number(parsed.sizeBytes) || 0,
        releaseDate: parsed.releaseDate || new Date().toISOString(),
        isMandatory: Boolean(parsed.isMandatory),
        downloadUrl: parsed.downloadUrl || '/api/agent/update/download',
        changelog: Array.isArray(parsed.changelog)
          ? parsed.changelog
          : ['Versao estavel do Voron - Agente Local'],
        tray: parsed.tray && parsed.tray.downloadUrl ? parsed.tray : undefined,
        installerUrl: typeof parsed.installerUrl === 'string' && parsed.installerUrl.trim()
          ? parsed.installerUrl.trim()
          : undefined,
      };
    } catch (err: any) {
      console.warn(`[AgentUpdates] Falha ao ler version.json: ${err.message}`);
    }
  }

  // Fallback para desenvolvimento: tenta ler a versão do package.json do agent
  const agentPkgPath = path.resolve(process.cwd(), 'agent', 'package.json');
  if (fs.existsSync(agentPkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(agentPkgPath, 'utf-8'));
      return {
        name: 'Voron - Agente Local',
        version: pkg.version || '1.0.0',
        sha256: '',
        sizeBytes: 0,
        releaseDate: new Date().toISOString(),
        isMandatory: false,
        downloadUrl: '/api/agent/update/download',
        changelog: ['Versao estavel do Voron - Agente Local'],
      };
    } catch {}
  }

  return null;
}

// 1. Passo 1: Checagem Leve de Metadados da Versão (~400 bytes)
agentUpdatesRouter.get('/version', async (req: Request, res: Response) => {
  try {
    const currentVersion =
      (req.query.current as string) ||
      (req.headers['x-agent-version'] as string) ||
      '';
    const currentTrayVersion =
      (req.query.trayCurrent as string) ||
      (req.headers['x-tray-version'] as string) ||
      '';
    const currentTraySha256 =
      (req.query.traySha256 as string) ||
      (req.headers['x-tray-sha256'] as string) ||
      '';

    const manifest = readCurrentReleaseManifest();
    const latestVersion = manifest?.version || '1.0.0';
    const sha256 = manifest?.sha256 || '';
    const sizeBytes = manifest?.sizeBytes || 0;
    const releaseDate = manifest?.releaseDate || new Date().toISOString();
    const changelog = manifest?.changelog || ['Versao estavel do Voron - Agente Local'];
    const isMandatory = Boolean(manifest?.isMandatory);

    const isClientAhead = Boolean(currentVersion && isVersionNewer(currentVersion, latestVersion));
    const hasUpdate = !isClientAhead && isVersionNewer(latestVersion, currentVersion);

    let trayHasUpdate = false;
    if (!isClientAhead && manifest?.tray && manifest.tray.downloadUrl) {
      if (currentTrayVersion && isVersionNewer(currentTrayVersion, manifest.tray.version)) {
        // Cliente já está em versão do Tray mais nova que o servidor (nunca fazer downgrade)
        trayHasUpdate = false;
      } else if (currentTrayVersion && isVersionNewer(manifest.tray.version, currentTrayVersion)) {
        trayHasUpdate = true;
      } else if (currentTraySha256 && manifest.tray.sha256) {
        trayHasUpdate = currentTraySha256.trim().toLowerCase() !== manifest.tray.sha256.trim().toLowerCase();
      } else if (!currentTrayVersion) {
        trayHasUpdate = true;
      }
    }

    const info: AgentVersionInfoDTO = {
      current: currentVersion || undefined,
      latest: latestVersion,
      hasUpdate,
      isMandatory,
      sha256: hasUpdate || trayHasUpdate ? sha256 : undefined,
      sizeBytes: hasUpdate || trayHasUpdate ? sizeBytes : undefined,
      releaseDate: hasUpdate || trayHasUpdate ? releaseDate : undefined,
      downloadUrl: hasUpdate || trayHasUpdate ? (manifest?.downloadUrl || '/api/agent/update/download') : undefined,
      changelog: hasUpdate || trayHasUpdate ? changelog : undefined,
      tray: manifest?.tray,
      trayHasUpdate: manifest?.tray ? trayHasUpdate : undefined,
    };

    return res.json(info);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 2. Passo 2: Download do Pacote Completo (Apenas quando hasUpdate === true)
agentUpdatesRouter.get('/download', async (req: Request, res: Response) => {
  try {
    const agentToken = (req.headers['x-agent-token'] as string) || (req.query.token as string) || '';

    // Validação de autenticação para evitar downloads não autorizados
    if (!agentToken || !agentToken.trim()) {
      return res.status(401).json({ error: "Cabeçalho de autenticação 'x-agent-token' não fornecido." });
    }

    const validation = await CompanyService.getInstance().validateAgentToken(agentToken.trim());
    if (!validation.valid) {
      return res.status(403).json({ error: 'Token do agente inválido ou revogado.' });
    }

    const releasesDir = getReleasesDir();
    // Procura por voron-agent-latest.zip ou agent-latest.zip
    const candidates = [
      path.join(releasesDir, 'voron-agent-latest.zip'),
      path.join(releasesDir, 'agent-latest.zip'),
    ];

    let targetZip: string | null = null;
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        targetZip = c;
        break;
      }
    }

    if (!targetZip) {
      return res.status(404).json({
        error: 'Pacote de atualização não encontrado no servidor. O build de release ainda não foi gerado.',
      });
    }

    const stat = fs.statSync(targetZip);
    const fileName = path.basename(targetZip);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    const stream = fs.createReadStream(targetZip);
    stream.pipe(res);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});
