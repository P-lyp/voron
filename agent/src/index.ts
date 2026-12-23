import fs from 'fs';
import net from 'net';
import path from 'path';
import { loadVoronConfig } from './config.js';
import { AgentTunnel } from './tunnel.js';
import { AgentUpdater } from './updater.js';

function resolveInstalledAgentVersion(configVersion?: string): string {
  const candidates = [
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '..', '..'),
    path.resolve(__dirname, '..', '..', '..'),
    path.join(process.cwd(), 'agent'),
    process.cwd(),
    path.dirname(process.execPath),
    'C:\\Voron-Agente',
  ];

  for (const dir of candidates) {
    const pkgPath = path.join(dir, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      if (pkg?.name === '@ai-db/agent' && typeof pkg?.version === 'string' && pkg.version.trim()) {
        return pkg.version.trim();
      }
    } catch {
      // Ignora package.json ilegível e continua buscando
    }
  }

  return configVersion || process.env.AGENT_VERSION || '3.3.2';
}

const config = loadVoronConfig();
const AGENT_VERSION = resolveInstalledAgentVersion(config.version);
process.env.AGENT_VERSION = AGENT_VERSION;

// Trava de Instância Única: garante que jamais haverá dois processos do agente competindo pela mesma empresa
const LOCK_PORT = config.service.lockPort;
const lockServer = net.createServer();

lockServer.on('error', (err: any) => {
  if (err.code === 'EADDRINUSE') {
    console.warn(`\n[SINGLE INSTANCE] Ja existe outra instancia do Voron - Agente Local ativa nesta maquina (porta ${LOCK_PORT} em uso).`);
    console.warn('Encerrando processo duplicado para evitar desconexoes em loop.');
    process.exit(0);
  } else {
    console.error('[ERRO] Falha no socket de trava de instancia:', err.message);
  }
});

const companyId = config.gateway.companyId;
const agentToken = config.gateway.agentToken;
const gatewayUrl = config.gateway.url;

console.log('==================================================');
console.log('VORON - AGENTE LOCAL (FIREBIRD 5.0)');
console.log('==================================================');
console.log(`Empresa ID: ${companyId}`);
console.log(`Versao: v${AGENT_VERSION}`);
console.log(`Gateway Nuvem: ${gatewayUrl}`);

const tunnel = new AgentTunnel({
  gatewayUrl,
  companyId,
  agentToken,
  agentVersion: AGENT_VERSION,
  getTelemetry: () => {
    const status = AgentUpdater.readUpdateStatus();
    return {
      trayVersion: status.trayVersion,
      lastUpdatedAt: status.lastUpdatedAt,
    };
  },
});

async function runUpdateCheck(): Promise<void> {
  try {
    console.log('[Voron Updater] Verificando integridade e atualizacoes com a nuvem...');
    const localStatus = AgentUpdater.readUpdateStatus();
    const trayExePath = path.join(AgentUpdater.resolveAgentBaseDir(), 'VoronTray.exe');
    const localTraySha256 = AgentUpdater.computeFileSha256(trayExePath);

    const updateInfo = await AgentUpdater.checkUpdate({
      gatewayUrl,
      companyId,
      agentToken,
      currentVersion: AGENT_VERSION,
      currentTrayVersion: localStatus.trayVersion,
      currentTraySha256: localTraySha256,
    });

    AgentUpdater.recordUpdateCheck(updateInfo);

    if (updateInfo && (updateInfo.hasUpdate || updateInfo.trayHasUpdate)) {
      console.log(
        `[Voron Updater] Atualizacao disponivel: Agente v${updateInfo.latest} (instalado: v${AGENT_VERSION})` +
          (updateInfo.trayHasUpdate && updateInfo.tray ? ` | VoronTray v${updateInfo.tray.version}` : '')
      );
      if (updateInfo.changelog && updateInfo.changelog.length > 0) {
        console.log(`Novidades: \n  - ${updateInfo.changelog.join('\n  - ')}`);
      }

      const autoUpdateEnabled = process.env.AUTO_UPDATE !== 'false';
      if (autoUpdateEnabled || updateInfo.isMandatory) {
        const includeTray = Boolean(updateInfo.trayHasUpdate && updateInfo.tray?.downloadUrl);
        console.log(
          `[Voron Updater] Disparando atualizacao automatica programada${includeTray ? ' (incluindo VoronTray)' : ''}...`
        );
        await AgentUpdater.executeUpdate(
          {
            correlationId: `sched_${Date.now()}`,
            type: 'AGENT_UPDATE_COMMAND',
            targetVersion: updateInfo.latest,
            downloadUrl: updateInfo.downloadUrl || '/api/agent/update/download',
            sha256: updateInfo.sha256 || '',
            includeTray,
            trayVersion: includeTray ? updateInfo.tray?.version : undefined,
            trayDownloadUrl: includeTray ? updateInfo.tray?.downloadUrl : undefined,
            traySha256: includeTray ? updateInfo.tray?.sha256 : undefined,
          },
          {
            gatewayUrl,
            companyId,
            agentToken,
            currentVersion: AGENT_VERSION,
            currentTrayVersion: localStatus.trayVersion,
            currentTraySha256: localTraySha256,
          },
          (progress) => {
            console.log(`[Progresso de Atualizacao] ${progress.stage} (${progress.percent ?? 0}%) | ${progress.message ?? ''}`);
          }
        );
      }
    } else {
      console.log('[Voron Updater] Voron - Agente Local ja esta na versao mais recente.');
    }
  } catch (err: any) {
    console.warn(`[Voron Updater] Falha na checagem periodica: ${err.message}`);
  }
}

lockServer.listen(LOCK_PORT, '127.0.0.1', () => {
  console.log(`Trava de instancia unica ativada (porta local ${LOCK_PORT}).`);
  tunnel.start();

  // Checagem inicial 12 segundos após o início e periódica a cada 4 horas
  setTimeout(runUpdateCheck, 12000);
  setInterval(runUpdateCheck, 4 * 60 * 60 * 1000);
});

process.on('SIGINT', () => {
  console.log('\nEncerrando Voron - Agente Local com seguranca...');
  try { lockServer.close(); } catch {}
  tunnel.stop();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nEncerrando Voron - Agente Local com seguranca...');
  try { lockServer.close(); } catch {}
  tunnel.stop();
  process.exit(0);
});
