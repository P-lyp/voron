import fs from 'fs';
import path from 'path';

export interface VoronConfig {
  version: string;
  gateway: {
    url: string;
    companyId: string;
    agentToken: string;
  };
  database: {
    host: string;
    port: number;
    path: string;
    user: string;
    password: string;
    charset?: string;
  };
  service: {
    autoUpdate: boolean;
    lockPort: number;
    logLevel?: string;
  };
}

export const DEFAULT_CONFIG: VoronConfig = {
  version: '3.3.1',
  gateway: {
    url: 'wss://voronapi.onrender.com/agent-tunnel',
    companyId: 'empresa-piloto-001',
    agentToken: 'token-secreto-agente-001',
  },
  database: {
    host: '127.0.0.1',
    port: 3050,
    path: 'D:\\TGA\\Dados\\R3\\TGA.FDB',
    user: 'SYSDBA',
    password: 'masterkey',
    charset: 'WIN1252',
  },
  service: {
    autoUpdate: true,
    lockPort: 3059,
    logLevel: 'info',
  },
};

function getCandidateDirs(): string[] {
  const dirs = [
    process.cwd(),
    path.join(process.cwd(), 'agent'),
    path.dirname(process.execPath),
    __dirname,
    path.join(__dirname, '..'),
    path.join(__dirname, '..', '..'),
    path.join(__dirname, '..', '..', '..'),
    'C:\\Voron-Agente',
  ];
  return Array.from(new Set(dirs.map((d) => path.resolve(d))));
}

export function findConfigFile(filename: string = 'voron.config.json'): string | null {
  for (const dir of getCandidateDirs()) {
    const candidate = path.join(dir, filename);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function normalizeGatewayUrl(url: string): string {
  const trimmed = url.trim();
  const isLocal = ['localhost', '127.0.0.1', '0.0.0.0'].some((h) => trimmed.includes(h));

  if (trimmed.startsWith('ws://') && !isLocal) {
    return 'wss://' + trimmed.slice(5);
  }
  if (trimmed.startsWith('wss://') && isLocal) {
    return 'ws://' + trimmed.slice(6);
  }
  return trimmed;
}

export function loadVoronConfig(): VoronConfig {
  let config: VoronConfig | null = null;
  const configPath = findConfigFile('voron.config.json');

  if (configPath) {
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      config = JSON.parse(raw);
    } catch (err: any) {
      console.error(`[Config] Erro ao ler ${configPath}: ${err.message}.`);
    }
  }

  // Fallback padrão se arquivo não existir
  if (!config) {
    config = { ...DEFAULT_CONFIG };
    try {
      const defaultPath = path.join(process.cwd(), 'voron.config.json');
      fs.writeFileSync(defaultPath, JSON.stringify(config, null, 2), 'utf-8');
    } catch {
      // Ignora erro de gravação se diretório for somente leitura
    }
  }

  // Garante versão semântica 1.0.0 como string
  if (!config.version || typeof config.version !== 'string' || !config.version.includes('.')) {
    config.version = '3.3.1';
  }

  // Normalização do Gateway
  if (config.gateway?.url) {
    config.gateway.url = normalizeGatewayUrl(config.gateway.url);
  }

  // Overrides via variáveis de ambiente explícitas (para ambientes CI/Docker)
  if (process.env.CLOUD_GATEWAY_URL) config.gateway.url = normalizeGatewayUrl(process.env.CLOUD_GATEWAY_URL);
  if (process.env.COMPANY_ID) config.gateway.companyId = process.env.COMPANY_ID;
  if (process.env.AGENT_TOKEN) config.gateway.agentToken = process.env.AGENT_TOKEN;
  if (process.env.FIREBIRD_HOST) config.database.host = process.env.FIREBIRD_HOST;
  if (process.env.FIREBIRD_PORT) config.database.port = Number(process.env.FIREBIRD_PORT);
  if (process.env.FIREBIRD_DATABASE) config.database.path = process.env.FIREBIRD_DATABASE;
  if (process.env.FIREBIRD_USER) config.database.user = process.env.FIREBIRD_USER;
  if (process.env.FIREBIRD_PASSWORD) config.database.password = process.env.FIREBIRD_PASSWORD;

  // Injeção de variáveis de ambiente para subprocessos filhos
  process.env.AGENT_VERSION = config.version;
  process.env.CLOUD_GATEWAY_URL = config.gateway.url;
  process.env.COMPANY_ID = config.gateway.companyId;
  process.env.AGENT_TOKEN = config.gateway.agentToken;
  process.env.FIREBIRD_HOST = config.database.host;
  process.env.FIREBIRD_PORT = String(config.database.port);
  process.env.FIREBIRD_DATABASE = config.database.path;
  process.env.FIREBIRD_USER = config.database.user;
  process.env.FIREBIRD_PASSWORD = config.database.password;
  process.env.FIREBIRD_CHARSET = config.database.charset || 'WIN1252';
  process.env.AGENT_LOCK_PORT = String(config.service.lockPort);
  process.env.AUTO_UPDATE = String(config.service.autoUpdate);

  return config;
}
