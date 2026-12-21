import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync, execSync } from 'child_process';

const ROOT_DIR = process.cwd();
const SEMVER_3_REGEX = /^\d+\.\d+\.\d+$/;
const SUPABASE_BUCKET = 'agent-releases';

interface ParsedArgs {
  target: string;
  showHelp: boolean;
  noInstaller: boolean;
  withInstaller: boolean;
  withTray: boolean;
  noTray: boolean;
  uploadInstaller: boolean;
  skipUpload: boolean;
  mandatory: boolean;
  dryRun: boolean;
  note?: string;
}

function loadDotEnvFile(filePath: string): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return vars;
  const raw = fs.readFileSync(filePath, 'utf-8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function getEnvVar(name: string, fallbackEnv: Record<string, string>): string | undefined {
  return process.env[name]?.trim() || fallbackEnv[name]?.trim() || undefined;
}

function calculateSha256(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function collectFilesRecursively(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

// Calcula hash determinístico de agent/tray-app/{tray_app.py,VoronTray.spec} + agent/assets/*
// Ignora a linha TRAY_APP_VERSION = "..." para não gerar falso positivo quando só a versão muda.
function computeTraySourceHash(): string {
  const hash = crypto.createHash('sha256');
  const explicitFiles = [
    path.join(ROOT_DIR, 'agent', 'tray-app', 'tray_app.py'),
    path.join(ROOT_DIR, 'agent', 'tray-app', 'VoronTray.spec'),
  ];
  const assetFiles = collectFilesRecursively(path.join(ROOT_DIR, 'agent', 'assets'));
  const allFiles = [...explicitFiles.filter((f) => fs.existsSync(f)), ...assetFiles]
    .map((f) => ({ full: f, rel: path.relative(ROOT_DIR, f).replace(/\\/g, '/') }))
    .sort((a, b) => a.rel.localeCompare(b.rel));

  for (const file of allFiles) {
    hash.update(`FILE:${file.rel}\n`);
    if (file.rel === 'agent/tray-app/tray_app.py') {
      const normalized = fs
        .readFileSync(file.full, 'utf-8')
        .replace(/\r\n/g, '\n')
        .replace(/^TRAY_APP_VERSION = "[^"]*"/m, 'TRAY_APP_VERSION = "__IGNORED__"');
      hash.update(normalized);
    } else {
      hash.update(fs.readFileSync(file.full));
    }
    hash.update('\nENDFILE\n');
  }

  return hash.digest('hex');
}

function readExistingManifest(): Record<string, any> {
  const manifestPath = path.join(ROOT_DIR, 'backend', 'releases', 'version.json');
  if (!fs.existsSync(manifestPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) || {};
  } catch {
    return {};
  }
}

function printUsage(currentVersion: string): void {
  console.log(`
Uso (atalhos recomendados):
  npm run release           # patch automatico (detecta se o Tray mudou; gera instalador só se Tray mudou)
  npm run release:minor     # minor automatico + instalador
  npm run release:major     # major automatico + instalador
  npm run release:node      # forca somente Agente Node (~124 KB, sem Tray e sem instalador)
  npm run release:tray      # forca Agente Node + VoronTray + instalador

Uso avancado:
  npm run release:agent -- [patch|minor|major|current|X.Y.Z] [opcoes]

Opcoes:
  --with-tray        Forca recompilar agent/VoronTray.exe e subir no Supabase Storage (${SUPABASE_BUCKET})
  --no-tray          Ignora deteccao automatica e nao recompila/sobe o VoronTray
  --with-installer   Forca recompilar o instalador Inno Setup (e subir se houver credenciais)
  --no-installer     Pula compilacao do instalador Inno Setup
  --upload-installer Exige upload do instalador Setup-Voron-Agente-vX.Y.Z.exe para o Supabase Storage
  --skip-upload      Compila localmente sem enviar binarios ao Supabase Storage
  --mandatory        Marca isMandatory=true no version.json
  --note "..."       Adiciona uma nota no changelog do version.json
  --dry-run          Mostra o que seria decidido/executado sem gravar arquivos

Versao atual detectada: v${currentVersion}
`);
}

function parseArgs(argv: string[]): ParsedArgs {
  let target: string | undefined;
  let showHelp = false;
  const result: ParsedArgs = {
    target: 'patch',
    showHelp: false,
    noInstaller: false,
    withInstaller: false,
    withTray: false,
    noTray: false,
    uploadInstaller: false,
    skipUpload: false,
    mandatory: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-installer') {
      result.noInstaller = true;
    } else if (arg === '--with-installer') {
      result.withInstaller = true;
    } else if (arg === '--with-tray') {
      result.withTray = true;
    } else if (arg === '--no-tray') {
      result.noTray = true;
    } else if (arg === '--upload-installer') {
      result.uploadInstaller = true;
    } else if (arg === '--skip-upload') {
      result.skipUpload = true;
    } else if (arg === '--mandatory') {
      result.mandatory = true;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg.startsWith('--note=')) {
      result.note = arg.slice('--note='.length);
    } else if (arg === '--note') {
      result.note = argv[i + 1];
      i++;
    } else if (arg === '-h' || arg === '--help') {
      showHelp = true;
    } else if (!arg.startsWith('-') && !target) {
      target = arg;
    } else {
      throw new Error(`Argumento desconhecido ou duplicado: ${arg}`);
    }
  }

  if (result.withTray && result.noTray) {
    throw new Error('Nao use --with-tray e --no-tray ao mesmo tempo.');
  }
  if (result.withInstaller && result.noInstaller) {
    throw new Error('Nao use --with-installer e --no-installer ao mesmo tempo.');
  }

  result.target = target || 'patch';
  result.showHelp = showHelp;
  return result;
}

function computeNextVersion(current: string, target: string): string {
  if (!SEMVER_3_REGEX.test(current)) {
    throw new Error(`Versao atual invalida em agent/package.json: "${current}". Esperado formato X.Y.Z.`);
  }

  if (target === 'current') {
    return current;
  }

  const [maj, min, pat] = current.split('.').map(Number);

  if (target === 'patch') return `${maj}.${min}.${pat + 1}`;
  if (target === 'minor') return `${maj}.${min + 1}.0`;
  if (target === 'major') return `${maj + 1}.0.0`;

  if (!SEMVER_3_REGEX.test(target)) {
    throw new Error(
      `Versao invalida: "${target}". Use patch, minor, major, current ou o formato de 3 digitos X.Y.Z (ex: 2.1.0).`
    );
  }

  return target;
}

function updateJsonVersion(filePath: string, nextVersion: string, dryRun: boolean): void {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const parsed = JSON.parse(raw);
  parsed.version = nextVersion;
  if (!dryRun) {
    const trailingNewline = raw.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2) + trailingNewline, 'utf-8');
  }
}

function replaceOrThrow(
  filePath: string,
  replacements: Array<{ pattern: RegExp; replacement: string; label: string }>,
  dryRun: boolean
): void {
  let content = fs.readFileSync(filePath, 'utf-8');

  for (const { pattern, replacement, label } of replacements) {
    if (!pattern.test(content)) {
      throw new Error(`Padrao esperado nao encontrado (${label}) em ${path.relative(ROOT_DIR, filePath)}.`);
    }
    content = content.replace(pattern, replacement);
  }

  if (!dryRun) {
    fs.writeFileSync(filePath, content, 'utf-8');
  }
}

function findInnoSetupCompiler(): string | null {
  const candidates = [
    process.env.ISCC_PATH,
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    const cmd = process.platform === 'win32' ? 'where iscc' : 'which iscc';
    const found = execSync(cmd, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)[0]
      ?.trim();
    if (found && fs.existsSync(found)) {
      return found;
    }
  } catch {
    // ISCC nao encontrado no PATH
  }

  return null;
}

async function resolveSupabaseUploadAuth(backendEnv: Record<string, string>): Promise<{
  supabaseUrl: string;
  bearerToken?: string;
  apiKey: string;
}> {
  const supabaseUrl = (getEnvVar('SUPABASE_URL', backendEnv) || 'https://lxucntgxipmpjjdlkgmi.supabase.co').replace(/\/+$/, '');
  const publishableOrAnonKey =
    getEnvVar('SUPABASE_PUBLISHABLE_KEY', backendEnv) ||
    getEnvVar('SUPABASE_ANON_KEY', backendEnv);
  const secretOrServiceKey =
    getEnvVar('SUPABASE_SECRET_KEY', backendEnv) ||
    getEnvVar('SUPABASE_SERVICE_ROLE_KEY', backendEnv);

  if (secretOrServiceKey) {
    // Chaves modernas sb_secret_ nao sao JWT e devem ser enviadas apenas no header apikey
    const isModernSecretKey = secretOrServiceKey.startsWith('sb_secret_');
    return {
      supabaseUrl,
      bearerToken: isModernSecretKey ? undefined : secretOrServiceKey,
      apiKey: secretOrServiceKey,
    };
  }

  const adminEmail = getEnvVar('VORON_ADMIN_EMAIL', backendEnv);
  const adminPassword = getEnvVar('VORON_ADMIN_PASSWORD', backendEnv);

  if (adminEmail && adminPassword && publishableOrAnonKey) {
    const loginRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: publishableOrAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: adminEmail,
        password: adminPassword,
      }),
    });

    if (!loginRes.ok) {
      const errBody = await loginRes.text().catch(() => '');
      throw new Error(`Falha ao autenticar VORON_ADMIN_EMAIL no Supabase Auth (HTTP ${loginRes.status}): ${errBody}`);
    }

    const loginData = (await loginRes.json()) as { access_token?: string };
    if (!loginData.access_token) {
      throw new Error('Supabase Auth nao retornou access_token para o upload.');
    }

    return {
      supabaseUrl,
      bearerToken: loginData.access_token,
      apiKey: publishableOrAnonKey,
    };
  }

  throw new Error(
    `Credenciais de upload para o Supabase Storage nao encontradas.\n` +
      `Configure em backend/.env uma das opcoes abaixo antes de publicar o Tray/instalador:\n` +
      `  1) SUPABASE_SECRET_KEY=<sb_secret_...>\n` +
      `  2) SUPABASE_SERVICE_ROLE_KEY=<service_role_key_legada>\n` +
      `  3) VORON_ADMIN_EMAIL=<email_admin> e VORON_ADMIN_PASSWORD=<senha_admin>\n` +
      `(Ou use --skip-upload apenas para compilar localmente sem publicar.)`
  );
}

async function uploadToSupabaseStorage(
  localFilePath: string,
  remoteObjectName: string,
  auth: { supabaseUrl: string; bearerToken?: string; apiKey: string }
): Promise<string> {
  const fileBuffer = fs.readFileSync(localFilePath);
  const uploadUrl = `${auth.supabaseUrl}/storage/v1/object/${SUPABASE_BUCKET}/${remoteObjectName}`;

  const headers: Record<string, string> = {
    apikey: auth.apiKey,
    'Content-Type': 'application/octet-stream',
    'x-upsert': 'true',
    'cache-control': '3600',
  };
  if (auth.bearerToken) {
    headers.Authorization = `Bearer ${auth.bearerToken}`;
  }

  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers,
    body: fileBuffer,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Falha no upload de ${remoteObjectName} para Supabase Storage (HTTP ${res.status}): ${errText}`);
  }

  return `${auth.supabaseUrl}/storage/v1/object/public/${SUPABASE_BUCKET}/${remoteObjectName}`;
}

async function cleanupOldTrayBinariesInStorage(
  keepObjectName: string,
  auth: { supabaseUrl: string; bearerToken?: string; apiKey: string }
): Promise<void> {
  const baseHeaders: Record<string, string> = {
    apikey: auth.apiKey,
    'Content-Type': 'application/json',
  };
  if (auth.bearerToken) {
    baseHeaders.Authorization = `Bearer ${auth.bearerToken}`;
  }

  try {
    const listRes = await fetch(`${auth.supabaseUrl}/storage/v1/object/list/${SUPABASE_BUCKET}`, {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({
        prefix: '',
        limit: 100,
      }),
    });

    if (!listRes.ok) {
      const errText = await listRes.text().catch(() => '');
      console.warn(`[Aviso] Nao foi possivel listar arquivos antigos do Tray no Storage (HTTP ${listRes.status}): ${errText}`);
      return;
    }

    const objects = (await listRes.json()) as Array<{ name?: string }>;
    const toDelete = (Array.isArray(objects) ? objects : [])
      .map((obj) => obj?.name || '')
      .filter((name) => name.startsWith('VoronTray-') && name.endsWith('.exe') && name !== keepObjectName);

    if (toDelete.length === 0) {
      return;
    }

    const delRes = await fetch(`${auth.supabaseUrl}/storage/v1/object/${SUPABASE_BUCKET}`, {
      method: 'DELETE',
      headers: baseHeaders,
      body: JSON.stringify({ prefixes: toDelete }),
    });

    if (!delRes.ok) {
      const errText = await delRes.text().catch(() => '');
      console.warn(`[Aviso] Falha ao remover versoes antigas do Tray no Storage (HTTP ${delRes.status}): ${errText}`);
      return;
    }

    console.log(`Limpeza Storage: removido(s) ${toDelete.join(', ')}`);
  } catch (err: any) {
    console.warn(`[Aviso] Erro ao limpar versoes antigas do Tray no Storage: ${err?.message || err}`);
  }
}

async function main(): Promise<void> {
  const rootPkgPath = path.join(ROOT_DIR, 'package.json');
  const agentPkgPath = path.join(ROOT_DIR, 'agent', 'package.json');
  const issPath = path.join(ROOT_DIR, 'agent', 'installer.iss');
  const exampleCfgPath = path.join(ROOT_DIR, 'agent', 'voron.config.example.json');
  const configTsPath = path.join(ROOT_DIR, 'agent', 'src', 'config.ts');
  const indexTsPath = path.join(ROOT_DIR, 'agent', 'src', 'index.ts');
  const trayPyPath = path.join(ROOT_DIR, 'agent', 'tray-app', 'tray_app.py');
  const traySpecPath = path.join(ROOT_DIR, 'agent', 'tray-app', 'VoronTray.spec');
  const trayExePath = path.join(ROOT_DIR, 'agent', 'VoronTray.exe');
  const rootEnv = loadDotEnvFile(path.join(ROOT_DIR, '.env'));
  const backendEnv = {
    ...rootEnv,
    ...loadDotEnvFile(path.join(ROOT_DIR, 'backend', '.env')),
  };

  const agentPkg = JSON.parse(fs.readFileSync(agentPkgPath, 'utf-8'));
  const currentVersion: string = agentPkg.version || '2.0.0';

  const args = parseArgs(process.argv.slice(2));
  if (args.showHelp) {
    printUsage(currentVersion);
    process.exit(0);
  }

  const nextVersion = computeNextVersion(currentVersion, args.target);
  const existingManifest = readExistingManifest();
  const currentTraySourceHash = computeTraySourceHash();

  // 1. Detecção automática do VoronTray
  let shouldBuildTray = false;
  let trayReason = '';
  if (args.withTray) {
    shouldBuildTray = true;
    trayReason = 'forcado via --with-tray';
  } else if (args.noTray) {
    shouldBuildTray = false;
    trayReason = 'ignorado via --no-tray';
  } else if (!existingManifest?.tray?.downloadUrl) {
    shouldBuildTray = true;
    trayReason = 'primeira publicacao do Tray';
  } else if (existingManifest?.tray?.sourceHash !== currentTraySourceHash) {
    shouldBuildTray = true;
    trayReason = 'alteracoes detectadas em agent/tray-app ou agent/assets';
  } else {
    shouldBuildTray = false;
    trayReason = 'sem alteracoes no Tray';
  }

  // 2. Política Opção A para o Instalador
  let shouldBuildInstaller = false;
  let installerReason = '';
  if (args.withInstaller) {
    shouldBuildInstaller = true;
    installerReason = 'forcado via --with-installer';
  } else if (args.noInstaller) {
    shouldBuildInstaller = false;
    installerReason = 'ignorado via --no-installer';
  } else if (shouldBuildTray) {
    shouldBuildInstaller = true;
    installerReason = 'VoronTray incluido nesta release';
  } else if (args.target === 'minor' || args.target === 'major') {
    shouldBuildInstaller = true;
    installerReason = `release ${args.target}`;
  } else if (!existingManifest?.installerUrl) {
    shouldBuildInstaller = true;
    installerReason = 'nenhum instalador publicado ainda';
  } else {
    shouldBuildInstaller = false;
    installerReason = 'patch somente Node — instalador pulado';
  }

  const needsMandatoryUpload = !args.skipUpload && (shouldBuildTray || args.uploadInstaller);
  const shouldTryInstallerUpload = !args.skipUpload && shouldBuildInstaller;

  console.log('====================================================');
  console.log('RELEASE UNIFICADA - VORON AGENTE LOCAL');
  console.log('====================================================');
  console.log(`Versao atual     : v${currentVersion}`);
  console.log(`Nova versao      : v${nextVersion} (${args.target})`);
  console.log(`Incluir Tray     : ${shouldBuildTray ? 'sim' : 'nao'} (${trayReason})`);
  console.log(`Instalador       : ${shouldBuildInstaller ? 'sim' : 'nao'} (${installerReason})`);
  console.log(`Upload Storage   : ${args.skipUpload ? 'ignorado (--skip-upload)' : shouldBuildTray || shouldBuildInstaller ? `sim (bucket ${SUPABASE_BUCKET})` : 'nao necessario'}`);
  if (args.mandatory) console.log('Obrigatoria      : sim (--mandatory)');
  if (args.note) console.log(`Nota             : ${args.note}`);
  if (args.dryRun) console.log('Modo             : DRY-RUN (nenhum arquivo sera alterado)');
  console.log('----------------------------------------------------');

  // 3. Valida credenciais antecipadamente se houver upload obrigatorio/desejado (exceto dry-run)
  let uploadAuth: { supabaseUrl: string; bearerToken?: string; apiKey: string } | null = null;
  if (!args.dryRun && !args.skipUpload && (needsMandatoryUpload || shouldTryInstallerUpload)) {
    try {
      uploadAuth = await resolveSupabaseUploadAuth(backendEnv);
    } catch (err: any) {
      if (needsMandatoryUpload) {
        throw err;
      }
      console.warn(`[Aviso] Upload automatico do instalador pulado (sem credenciais no backend/.env): ${err?.message || err}`);
    }
  }

  // 4. Sincroniza versao nos arquivos do projeto
  console.log('[1/4] Sincronizando versao nos arquivos do agente...');
  updateJsonVersion(rootPkgPath, nextVersion, args.dryRun);
  updateJsonVersion(agentPkgPath, nextVersion, args.dryRun);
  updateJsonVersion(exampleCfgPath, nextVersion, args.dryRun);

  replaceOrThrow(
    issPath,
    [
      {
        pattern: /^#define MyAppVersion "[^"]+"/m,
        replacement: `#define MyAppVersion "${nextVersion}"`,
        label: 'MyAppVersion',
      },
    ],
    args.dryRun
  );

  replaceOrThrow(
    configTsPath,
    [
      {
        pattern: /(export const DEFAULT_CONFIG:\s*VoronConfig\s*=\s*\{\s*version:\s*')[^']+(')/,
        replacement: `$1${nextVersion}$2`,
        label: 'DEFAULT_CONFIG.version',
      },
      {
        pattern: /(config\.version\s*=\s*')[^']+(')/,
        replacement: `$1${nextVersion}$2`,
        label: 'fallback config.version',
      },
    ],
    args.dryRun
  );

  replaceOrThrow(
    indexTsPath,
    [
      {
        pattern: /(return configVersion \|\| process\.env\.AGENT_VERSION \|\| ')[^']+(')/,
        replacement: `$1${nextVersion}$2`,
        label: 'resolveInstalledAgentVersion fallback',
      },
    ],
    args.dryRun
  );

  if (shouldBuildTray) {
    replaceOrThrow(
      trayPyPath,
      [
        {
          pattern: /^TRAY_APP_VERSION = "[^"]+"/m,
          replacement: `TRAY_APP_VERSION = "${nextVersion}"`,
          label: 'TRAY_APP_VERSION',
        },
      ],
      args.dryRun
    );
  }

  if (args.dryRun) {
    console.log('[DRY-RUN] Arquivos verificados com sucesso.');
    if (shouldBuildTray) {
      console.log('[DRY-RUN] Executaria: python -m PyInstaller --noconfirm --clean --distpath agent/tray-app/dist --workpath agent/tray-app/build agent/tray-app/VoronTray.spec');
      if (!args.skipUpload) {
        console.log(`[DRY-RUN] Faria upload apenas de VoronTray-v${nextVersion}.exe para Supabase Storage (${SUPABASE_BUCKET}) e removeria versoes antigas VoronTray-*.exe.`);
      }
    }
    console.log('[DRY-RUN] Executaria: npm run package:agent');
    if (shouldBuildInstaller) {
      const iscc = findInnoSetupCompiler();
      console.log(`[DRY-RUN] Executaria: ${iscc || 'ISCC.exe'} agent/installer.iss`);
      if (!args.skipUpload) {
        console.log(`[DRY-RUN] Faria upload automatico de Setup-Voron-Agente-latest.exe para Supabase Storage (${SUPABASE_BUCKET}).`);
      }
    }
    return;
  }

  // 5. Recompila e (opcionalmente) publica VoronTray.exe
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (args.mandatory) env.VORON_RELEASE_MANDATORY = 'true';
  if (args.note) env.VORON_RELEASE_NOTE = args.note;

  if (shouldBuildTray) {
    console.log('[2/4] Compilando VoronTray.exe via PyInstaller...');
    const trayBuildDist = path.join(ROOT_DIR, 'agent', 'tray-app', 'dist');
    const builtTrayExe = path.join(trayBuildDist, 'VoronTray.exe');
    execFileSync(
      'python',
      [
        '-m',
        'PyInstaller',
        '--noconfirm',
        '--clean',
        '--distpath',
        path.join('agent', 'tray-app', 'dist'),
        '--workpath',
        path.join('agent', 'tray-app', 'build'),
        traySpecPath,
      ],
      { stdio: 'inherit', cwd: ROOT_DIR }
    );

    if (!fs.existsSync(builtTrayExe)) {
      throw new Error(`VoronTray.exe nao encontrado em ${builtTrayExe} apos PyInstaller.`);
    }

    // Tenta atualizar agent/VoronTray.exe (caso nao esteja aberto em execucao)
    let traySourceForUpload = builtTrayExe;
    try {
      fs.copyFileSync(builtTrayExe, trayExePath);
      traySourceForUpload = trayExePath;
    } catch (err: any) {
      console.warn(
        `[Aviso] Nao foi possivel sobrescrever agent/VoronTray.exe (feche o VoronTray se quiser atualizar a copia local): ${err?.message || err}`
      );
      console.warn(`[Aviso] Usando binario recem-compilado em ${path.relative(ROOT_DIR, builtTrayExe)} para upload.`);
    }

    const traySha256 = calculateSha256(traySourceForUpload);
    const traySizeBytes = fs.statSync(traySourceForUpload).size;

    if (!args.skipUpload && uploadAuth) {
      const versionedName = `VoronTray-v${nextVersion}.exe`;
      console.log(`Enviando ${versionedName} (${(traySizeBytes / (1024 * 1024)).toFixed(2)} MB) para Supabase Storage...`);
      const versionedUrl = await uploadToSupabaseStorage(
        traySourceForUpload,
        versionedName,
        uploadAuth
      );
      console.log(`VoronTray publicado em: ${versionedUrl}`);
      await cleanupOldTrayBinariesInStorage(versionedName, uploadAuth);

      env.VORON_TRAY_META_JSON = JSON.stringify({
        version: nextVersion,
        sha256: traySha256,
        sizeBytes: traySizeBytes,
        downloadUrl: versionedUrl,
        releaseDate: new Date().toISOString(),
        sourceHash: currentTraySourceHash,
      });
    } else {
      console.log(`Upload do VoronTray ignorado (--skip-upload). SHA-256 local: ${traySha256}`);
    }
  } else {
    console.log(`[2/4] Compilacao do VoronTray pulada (${trayReason}).`);
  }

  // 6. Compila e empacota voron-agent-latest.zip + version.json
  console.log('[3/4] Compilando agente Node e gerando pacote de auto-update...');
  execSync('npm run package:agent', { stdio: 'inherit', cwd: ROOT_DIR, env });

  // 7. Compila instalador Inno Setup (.exe) e faz upload automatico quando ha credenciais
  let installerPath: string | null = null;
  if (shouldBuildInstaller) {
    console.log('[4/4] Compilando instalador Windows (Inno Setup)...');
    const isccPath = findInnoSetupCompiler();
    if (!isccPath) {
      throw new Error(
        'Inno Setup (ISCC.exe) nao encontrado. Instale o Inno Setup 6 ou rode com --no-installer.'
      );
    }

    execFileSync(isccPath, [issPath], { stdio: 'inherit', cwd: ROOT_DIR });
    const expectedInstaller = path.join(ROOT_DIR, 'releases', `Setup-Voron-Agente-v${nextVersion}.exe`);
    if (fs.existsSync(expectedInstaller)) {
      installerPath = expectedInstaller;
      if (!args.skipUpload && uploadAuth) {
        const sizeMb = (fs.statSync(installerPath).size / (1024 * 1024)).toFixed(2);
        console.log(`Enviando instalador (${sizeMb} MB) para Supabase Storage...`);
        const installerUrl = await uploadToSupabaseStorage(
          installerPath,
          'Setup-Voron-Agente-latest.exe',
          uploadAuth
        );
        console.log(`Instalador publicado em: ${installerUrl}`);
        // Atualiza installerUrl no version.json de releases e backend/releases
        for (const p of [
          path.join(ROOT_DIR, 'releases', 'version.json'),
          path.join(ROOT_DIR, 'backend', 'releases', 'version.json'),
        ]) {
          if (fs.existsSync(p)) {
            const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
            parsed.installerUrl = installerUrl;
            fs.writeFileSync(p, JSON.stringify(parsed, null, 2), 'utf-8');
          }
        }
      }
    }
  } else {
    console.log(`[4/4] Compilacao do instalador pulada (${installerReason}).`);
  }

  console.log('====================================================');
  console.log(`RELEASE v${nextVersion} CONCLUIDA!`);
  console.log(`Auto-update : releases/voron-agent-latest.zip + backend/releases/voron-agent-latest.zip`);
  if (installerPath) {
    const sizeMb = (fs.statSync(installerPath).size / (1024 * 1024)).toFixed(2);
    console.log(`Instalador  : ${path.relative(ROOT_DIR, installerPath)} (${sizeMb} MB)`);
  }
  console.log('Proximo passo: revisar alteracoes, commitar e dar push na raiz para publicar no Render.');
  console.log('====================================================');
}

main().catch((err) => {
  console.error('[Release] Erro:', err instanceof Error ? err.message : err);
  process.exit(1);
});
