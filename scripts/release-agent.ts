import fs from 'fs';
import path from 'path';
import { execFileSync, execSync } from 'child_process';

const ROOT_DIR = process.cwd();
const SEMVER_3_REGEX = /^\d+\.\d+\.\d+$/;

interface ParsedArgs {
  target?: string;
  noInstaller: boolean;
  mandatory: boolean;
  dryRun: boolean;
  note?: string;
}

function printUsage(currentVersion: string): void {
  console.log(`
Uso:
  npm run release:agent -- <patch|minor|major|current|X.Y.Z> [opcoes]

Exemplos:
  npm run release:agent -- patch              # ${currentVersion} -> incrementa PATCH
  npm run release:agent -- minor              # ${currentVersion} -> incrementa MINOR
  npm run release:agent -- major              # ${currentVersion} -> incrementa MAJOR
  npm run release:agent -- 2.1.0              # define versao exata (3 digitos)
  npm run release:agent -- current            # recompila zip e instalador na versao atual (${currentVersion})

Opcoes:
  --no-installer   Gera apenas voron-agent-latest.zip e version.json (pula Inno Setup)
  --mandatory      Marca isMandatory=true no version.json
  --note "..."     Adiciona uma nota no changelog do version.json
  --dry-run        Mostra o que seria alterado/executado sem gravar arquivos
`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const result: ParsedArgs = {
    noInstaller: false,
    mandatory: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-installer') {
      result.noInstaller = true;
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
      result.target = '--help';
    } else if (!arg.startsWith('-') && !result.target) {
      result.target = arg;
    } else {
      throw new Error(`Argumento desconhecido ou duplicado: ${arg}`);
    }
  }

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

async function main(): Promise<void> {
  const rootPkgPath = path.join(ROOT_DIR, 'package.json');
  const agentPkgPath = path.join(ROOT_DIR, 'agent', 'package.json');
  const issPath = path.join(ROOT_DIR, 'agent', 'installer.iss');
  const exampleCfgPath = path.join(ROOT_DIR, 'agent', 'voron.config.example.json');
  const configTsPath = path.join(ROOT_DIR, 'agent', 'src', 'config.ts');
  const indexTsPath = path.join(ROOT_DIR, 'agent', 'src', 'index.ts');

  const agentPkg = JSON.parse(fs.readFileSync(agentPkgPath, 'utf-8'));
  const currentVersion: string = agentPkg.version || '2.0.0';

  const args = parseArgs(process.argv.slice(2));
  if (!args.target || args.target === '--help') {
    printUsage(currentVersion);
    process.exit(args.target === '--help' ? 0 : 1);
  }

  const nextVersion = computeNextVersion(currentVersion, args.target);

  console.log('====================================================');
  console.log('RELEASE UNIFICADA - VORON AGENTE LOCAL');
  console.log('====================================================');
  console.log(`Versao atual : v${currentVersion}`);
  console.log(`Nova versao  : v${nextVersion}`);
  console.log(`Instalador   : ${args.noInstaller ? 'ignorado (--no-installer)' : 'compilar via Inno Setup'}`);
  if (args.mandatory) console.log('Obrigatoria  : sim (--mandatory)');
  if (args.note) console.log(`Nota         : ${args.note}`);
  if (args.dryRun) console.log('Modo         : DRY-RUN (nenhum arquivo sera alterado)');
  console.log('----------------------------------------------------');

  // 1. Sincroniza versao nos arquivos do projeto
  console.log('[1/3] Sincronizando versao nos arquivos do agente...');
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

  if (args.dryRun) {
    console.log('[DRY-RUN] Arquivos verificados com sucesso.');
    console.log('[DRY-RUN] Executaria: npm run package:agent');
    if (!args.noInstaller) {
      const iscc = findInnoSetupCompiler();
      console.log(`[DRY-RUN] Executaria: ${iscc || 'ISCC.exe'} agent/installer.iss`);
    }
    return;
  }

  // 2. Compila e empacota voron-agent-latest.zip + version.json
  console.log('[2/3] Compilando agente e gerando pacote de auto-update...');
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (args.mandatory) env.VORON_RELEASE_MANDATORY = 'true';
  if (args.note) env.VORON_RELEASE_NOTE = args.note;

  execSync('npm run package:agent', { stdio: 'inherit', cwd: ROOT_DIR, env });

  // 3. Compila instalador Inno Setup (.exe)
  let installerPath: string | null = null;
  if (!args.noInstaller) {
    console.log('[3/3] Compilando instalador Windows (Inno Setup)...');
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
    }
  } else {
    console.log('[3/3] Compilacao do instalador ignorada (--no-installer).');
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
