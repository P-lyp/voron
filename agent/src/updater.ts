import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import http from 'http';
import https from 'https';
import { spawn, execSync } from 'child_process';
import {
  AgentUpdateCommandEnvelope,
  AgentUpdateProgressEnvelope,
  AgentVersionInfoDTO,
} from '@ai-db/shared';

export interface UpdaterOptions {
  gatewayUrl: string;
  companyId: string;
  agentToken: string;
  currentVersion: string;
  currentTrayVersion?: string;
  currentTraySha256?: string;
}

export interface AgentLocalUpdateStatus {
  agentVersion?: string;
  previousVersion?: string;
  trayVersion?: string;
  traySha256?: string;
  lastUpdatedAt?: string;
  lastUpdateResult?: 'success' | 'rollback' | 'failed';
  lastUpdateSource?: string;
  lastCheckedAt?: string;
  latestAvailable?: string;
  latestTrayAvailable?: string;
  hasUpdate?: boolean;
  trayHasUpdate?: boolean;
}

export class AgentUpdater {
  // Resolve o diretório raiz real do agente (funciona em serviço Windows, processo local e dev)
  public static resolveAgentBaseDir(): string {
    const candidates = [
      process.cwd(),
      path.join(process.cwd(), 'agent'),
      path.dirname(process.execPath),
      path.resolve(__dirname, '..'),
      path.resolve(__dirname, '..', '..'),
      path.resolve(__dirname, '..', '..', '..'),
      'C:\\Voron-Agente',
    ];

    const unique = Array.from(new Set(candidates.map((d) => path.resolve(d))));
    for (const dir of unique) {
      if (fs.existsSync(path.join(dir, 'voron.config.json'))) {
        return dir;
      }
    }
    for (const dir of unique) {
      const pkgPath = path.join(dir, 'package.json');
      if (!fs.existsSync(pkgPath)) continue;
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        if (pkg?.name === '@ai-db/agent') {
          return dir;
        }
      } catch {
        // continua procurando
      }
    }
    return process.cwd();
  }

  public static getUpdateStatusPath(): string {
    const logsDir = path.join(this.resolveAgentBaseDir(), 'logs');
    return path.join(logsDir, 'update-status.json');
  }

  public static readUpdateStatus(): AgentLocalUpdateStatus {
    const statusPath = this.getUpdateStatusPath();
    if (!fs.existsSync(statusPath)) {
      return {};
    }
    try {
      const raw = fs.readFileSync(statusPath, 'utf-8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  public static writeUpdateStatusPatch(patch: Partial<AgentLocalUpdateStatus>): void {
    const statusPath = this.getUpdateStatusPath();
    const logsDir = path.dirname(statusPath);
    try {
      fs.mkdirSync(logsDir, { recursive: true });
      const current = this.readUpdateStatus();
      const merged: AgentLocalUpdateStatus = {
        ...current,
        ...patch,
      };
      const tmpPath = `${statusPath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2), 'utf-8');
      fs.renameSync(tmpPath, statusPath);
    } catch (err: any) {
      console.warn(`[Updater] Falha ao persistir update-status.json: ${err?.message || err}`);
    }
  }

  public static computeFileSha256(filePath: string): string | undefined {
    try {
      if (!fs.existsSync(filePath)) return undefined;
      const hash = crypto.createHash('sha256');
      hash.update(fs.readFileSync(filePath));
      return hash.digest('hex');
    } catch {
      return undefined;
    }
  }

  public static recordUpdateCheck(info: AgentVersionInfoDTO | null): void {
    const patch: Partial<AgentLocalUpdateStatus> = {
      lastCheckedAt: new Date().toISOString(),
    };
    if (info) {
      patch.latestAvailable = info.latest;
      patch.hasUpdate = Boolean(info.hasUpdate);
      patch.trayHasUpdate = Boolean(info.trayHasUpdate);
      if (info.tray?.version) {
        patch.latestTrayAvailable = info.tray.version;
      }
      // Limpa estado "failed" obsoleto se o agente já está em dia com o servidor
      if (!info.hasUpdate && !info.trayHasUpdate && this.readUpdateStatus().lastUpdateResult === 'failed') {
        patch.lastUpdateResult = undefined;
      }
    }
    this.writeUpdateStatusPatch(patch);
  }

  // Converte a URL do Gateway WebSocket (ws:// ou wss://) para a URL base HTTP/HTTPS da API
  public static resolveHttpBaseUrl(gatewayUrl: string): string {
    let url = (gatewayUrl || '').trim();
    if (
      url.startsWith('ws://') &&
      !url.includes('localhost') &&
      !url.includes('127.0.0.1')
    ) {
      url = url.replace(/^ws:\/\//i, 'wss://');
    } else if (
      url.startsWith('wss://') &&
      (url.includes('localhost') || url.includes('127.0.0.1'))
    ) {
      url = url.replace(/^wss:\/\//i, 'ws://');
    }
    return url
      .replace(/^ws:\/\//i, 'http://')
      .replace(/^wss:\/\//i, 'https://')
      .replace(/\/agent-tunnel\/?$/i, '');
  }

  // 1. Passo 1: Checagem Leve de Metadados de Versão (~400 bytes)
  public static async checkUpdate(options: UpdaterOptions): Promise<AgentVersionInfoDTO | null> {
    const baseUrl = this.resolveHttpBaseUrl(options.gatewayUrl);
    const targetUrl = new URL('/api/agent/update/version', baseUrl);
    targetUrl.searchParams.set('current', options.currentVersion);
    if (options.currentTrayVersion) {
      targetUrl.searchParams.set('trayCurrent', options.currentTrayVersion);
    }
    if (options.currentTraySha256) {
      targetUrl.searchParams.set('traySha256', options.currentTraySha256);
    }

    const headers: Record<string, string> = {
      'x-company-id': options.companyId,
      'x-agent-token': options.agentToken,
      'x-agent-version': options.currentVersion,
    };
    if (options.currentTrayVersion) {
      headers['x-tray-version'] = options.currentTrayVersion;
    }
    if (options.currentTraySha256) {
      headers['x-tray-sha256'] = options.currentTraySha256;
    }

    return new Promise((resolve) => {
      const client = targetUrl.protocol === 'https:' ? https : http;
      const req = client.get(
        targetUrl.toString(),
        {
          headers,
          timeout: 8000,
        },
        (res) => {
          if (res.statusCode !== 200) {
            console.warn(`[Updater] Falha ao consultar versao remota (Status ${res.statusCode})`);
            return resolve(null);
          }

          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            try {
              const data = JSON.parse(body) as AgentVersionInfoDTO;
              resolve(data);
            } catch {
              resolve(null);
            }
          });
        }
      );

      req.on('error', (err) => {
        console.warn(`[Updater] Nao foi possivel verificar atualizacoes no momento: ${err.message}`);
        resolve(null);
      });

      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    });
  }

  // 2. Passo 2: Download do Pacote (Node + opcionalmente VoronTray), Validação Criptográfica e Disparo do Worker
  public static async executeUpdate(
    cmd: AgentUpdateCommandEnvelope,
    options: UpdaterOptions,
    onProgress: (progress: AgentUpdateProgressEnvelope) => void
  ): Promise<void> {
    const baseDir = this.resolveAgentBaseDir();
    const baseUrl = this.resolveHttpBaseUrl(options.gatewayUrl);
    const downloadUrl = cmd.downloadUrl.startsWith('http')
      ? cmd.downloadUrl
      : `${baseUrl}${cmd.downloadUrl.startsWith('/') ? '' : '/'}${cmd.downloadUrl}`;

    const stagingRoot = path.resolve(baseDir, 'updates', 'staging');
    const zipPath = path.join(stagingRoot, `voron-agent-${cmd.targetVersion}.zip`);
    const extractedDir = path.join(stagingRoot, 'extracted');

    // Prepara diretórios limpos para a operação
    if (fs.existsSync(stagingRoot)) {
      try {
        fs.rmSync(stagingRoot, { recursive: true, force: true });
      } catch {}
    }
    fs.mkdirSync(stagingRoot, { recursive: true });

    const emitProgress = (
      stage: AgentUpdateProgressEnvelope['stage'],
      percent?: number,
      message?: string,
      error?: string
    ) => {
      onProgress({
        correlationId: cmd.correlationId,
        type: 'AGENT_UPDATE_PROGRESS',
        stage,
        percent,
        message,
        targetVersion: cmd.targetVersion,
        error,
        timestamp: Date.now(),
      });
    };

    try {
      emitProgress('DOWNLOADING', 0, `Iniciando download da versao v${cmd.targetVersion}...`);

      // Download do pacote Node com streaming e cálculo de hash em tempo real
      await this.downloadWithHashVerification(
        downloadUrl,
        zipPath,
        cmd.sha256,
        options,
        baseUrl,
        (percent) => {
          emitProgress('DOWNLOADING', percent, `Baixando pacote Voron (${percent}%)...`);
        }
      );

      emitProgress('VERIFYING', 100, 'Integridade SHA-256 do agente confirmada com sucesso.');

      // Descompactação no diretório de staging
      emitProgress('STAGING', 0, 'Descompactando arquivos de atualizacao em pasta isolada...');
      fs.mkdirSync(extractedDir, { recursive: true });

      if (process.platform === 'win32') {
        const psExtract = `powershell -NoProfile -Command "Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${extractedDir}' -Force"`;
        execSync(psExtract, { stdio: 'ignore' });
      } else {
        execSync(`unzip -o "${zipPath}" -d "${extractedDir}"`, { stdio: 'ignore' });
      }

      // Validação de integridade da estrutura recebida
      const distCandidate1 = path.join(extractedDir, 'dist', 'agent', 'src', 'index.js');
      const distCandidate2 = path.join(extractedDir, 'dist', 'index.js');
      const distCandidate3 = path.join(extractedDir, 'agent', 'dist', 'index.js');

      if (!fs.existsSync(distCandidate1) && !fs.existsSync(distCandidate2) && !fs.existsSync(distCandidate3)) {
        throw new Error('O pacote descompactado nao contem a estrutura de inicializacao esperada do Voron.');
      }

      // Download opcional do VoronTray.exe quando solicitado / disponível
      const hasTrayPayload = Boolean(cmd.trayDownloadUrl && cmd.trayDownloadUrl.trim());
      if (hasTrayPayload) {
        const rawTrayUrl = cmd.trayDownloadUrl!.trim();
        const trayUrl = rawTrayUrl.startsWith('http')
          ? rawTrayUrl
          : `${baseUrl}${rawTrayUrl.startsWith('/') ? '' : '/'}${rawTrayUrl}`;
        const trayDestPath = path.join(extractedDir, 'VoronTray.exe');

        emitProgress(
          'DOWNLOADING',
          0,
          `Baixando VoronTray${cmd.trayVersion ? ` v${cmd.trayVersion}` : ''}...`
        );

        await this.downloadWithHashVerification(
          trayUrl,
          trayDestPath,
          cmd.traySha256 || '',
          options,
          baseUrl,
          (percent) => {
            emitProgress(
              'DOWNLOADING',
              percent,
              `Baixando VoronTray${cmd.trayVersion ? ` v${cmd.trayVersion}` : ''} (${percent}%)...`
            );
          }
        );

        emitProgress('VERIFYING', 100, 'Integridade SHA-256 do VoronTray confirmada.');
      }

      // Grava metadados da atualização para o worker PowerShell registrar em logs/update-status.json
      const meta = {
        targetVersion: cmd.targetVersion,
        previousVersion: options.currentVersion,
        trayVersion: hasTrayPayload ? cmd.trayVersion : undefined,
        traySha256: hasTrayPayload ? cmd.traySha256 : undefined,
        source: cmd.correlationId.startsWith('sched_') ? 'auto-update' : 'admin-remote',
        preparedAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(stagingRoot, 'update-meta.json'), JSON.stringify(meta, null, 2), 'utf-8');

      emitProgress('APPLYING', 100, 'Disparando worker desacoplado. O agente sera reiniciado em instantes...');

      // Dispara o script desacoplado update-worker.ps1
      this.launchDetachedWorker(baseDir);
    } catch (err: any) {
      console.error('[ERRO] Falha critica na atualizacao:', err.message);
      this.writeUpdateStatusPatch({
        lastUpdateResult: 'failed',
        lastCheckedAt: new Date().toISOString(),
      });
      emitProgress('FAILED', 0, undefined, err.message);
      throw err;
    }
  }

  // Faz download via stream calculando hash simultaneamente (com suporte a redirects e proteção de headers)
  private static downloadWithHashVerification(
    urlStr: string,
    destPath: string,
    expectedSha256: string,
    options: UpdaterOptions,
    gatewayBaseUrl: string,
    onProgressPercent: (percent: number) => void,
    redirectsLeft: number = 5
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(urlStr);
      const client = parsedUrl.protocol === 'https:' ? https : http;

      // Só envia credenciais do agente quando o host coincide com o gateway Voron
      const headers: Record<string, string> = {};
      try {
        const gatewayHost = new URL(gatewayBaseUrl).host.toLowerCase();
        if (parsedUrl.host.toLowerCase() === gatewayHost) {
          headers['x-company-id'] = options.companyId;
          headers['x-agent-token'] = options.agentToken;
        }
      } catch {
        // se gatewayBaseUrl for inválido, não vaza headers
      }

      const req = client.get(
        urlStr,
        { headers },
        (res) => {
          // Suporte a redirects (301/302/303/307/308) para Supabase Storage / GitHub Releases
          if (
            res.statusCode &&
            [301, 302, 303, 307, 308].includes(res.statusCode) &&
            res.headers.location
          ) {
            res.resume();
            if (redirectsLeft <= 0) {
              return reject(new Error('Excedido numero maximo de redirecionamentos no download.'));
            }
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            return this.downloadWithHashVerification(
              nextUrl,
              destPath,
              expectedSha256,
              options,
              gatewayBaseUrl,
              onProgressPercent,
              redirectsLeft - 1
            )
              .then(resolve)
              .catch(reject);
          }

          if (res.statusCode !== 200) {
            res.resume();
            return reject(new Error(`Servidor respondeu com status ${res.statusCode} ao solicitar download.`));
          }

          const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
          let receivedBytes = 0;
          let lastReportedPercent = -1;

          const fileStream = fs.createWriteStream(destPath);
          const hash = crypto.createHash('sha256');

          res.on('data', (chunk) => {
            receivedBytes += chunk.length;
            hash.update(chunk);

            if (totalBytes > 0) {
              const currentPercent = Math.min(100, Math.floor((receivedBytes / totalBytes) * 100));
              if (currentPercent !== lastReportedPercent && currentPercent % 10 === 0) {
                lastReportedPercent = currentPercent;
                onProgressPercent(currentPercent);
              }
            }
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            fileStream.close();
            const calculatedSha256 = hash.digest('hex');

            // Se o hash esperado foi fornecido, valida correspondência
            if (expectedSha256 && expectedSha256.trim()) {
              if (calculatedSha256.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
                try { fs.unlinkSync(destPath); } catch {}
                return reject(
                  new Error(
                    `Incompatibilidade de hash SHA-256! Esperado: ${expectedSha256}, Calculado: ${calculatedSha256}`
                  )
                );
              }
            }

            resolve();
          });

          fileStream.on('error', (err) => {
            try { fs.unlinkSync(destPath); } catch {}
            reject(err);
          });
        }
      );

      req.on('error', reject);
    });
  }

  // Lança o worker PowerShell em processo isolado e encerra o processo Node.js atual
  private static launchDetachedWorker(baseDir: string): void {
    const workerCandidates = [
      path.resolve(baseDir, 'scripts', 'update-worker.ps1'),
      path.resolve(process.cwd(), 'scripts', 'update-worker.ps1'),
      path.resolve(process.cwd(), 'agent', 'scripts', 'update-worker.ps1'),
      path.resolve(baseDir, 'updates', 'staging', 'extracted', 'scripts', 'update-worker.ps1'),
    ];

    let workerScript = workerCandidates.find((p) => fs.existsSync(p));

    if (!workerScript) {
      console.warn('[Updater] update-worker.ps1 nao encontrado nos caminhos padrao. Usando script de fallback.');
      workerScript = path.resolve(baseDir, 'updates', 'worker.ps1');
      const template = path.resolve(__dirname, '..', '..', 'scripts', 'update-worker.ps1');
      if (fs.existsSync(template)) {
        fs.copyFileSync(template, workerScript);
      }
    }

    console.log(`[Updater] Disparando worker desacoplado: ${workerScript} (BaseDir: ${baseDir})`);

    if (process.platform === 'win32' && workerScript && fs.existsSync(workerScript)) {
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          workerScript,
          '-BaseDir',
          baseDir,
        ],
        {
          cwd: baseDir,
          detached: true,
          stdio: 'ignore',
        }
      );
      child.unref();
    }

    console.log('[Updater] Encerrando processo atual do Voron - Agente Local para liberacao atomica de arquivos...');
    setTimeout(() => {
      process.exit(0);
    }, 1500);
  }
}
