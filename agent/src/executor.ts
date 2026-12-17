import { spawn } from 'child_process';
import path from 'path';
import { QueryRequestEnvelope, QueryResponseEnvelope } from '@ai-db/shared';

import fs from 'fs';

function resolveBridgeScript(): string {
  const candidates = [
    path.resolve(process.cwd(), 'src/db-bridge.py'),
    path.resolve(process.cwd(), 'agent/src/db-bridge.py'),
    path.resolve(__dirname, '../../src/db-bridge.py'),
    path.resolve(__dirname, '../src/db-bridge.py'),
    path.resolve(__dirname, 'db-bridge.py'),
  ];

  let bestCandidate = path.resolve(__dirname, 'db-bridge.py');
  let latestMtime = 0;

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        const stats = fs.statSync(c);
        if (stats.mtimeMs > latestMtime) {
          latestMtime = stats.mtimeMs;
          bestCandidate = c;
        }
      } catch {}
    }
  }

  console.log(`[Executor] Utilizando script Python: ${bestCandidate}`);
  return bestCandidate;
}

let _cachedPythonBin: string | null = null;

function resolvePythonExecutable(): string {
  if (_cachedPythonBin && (_cachedPythonBin === 'python' || fs.existsSync(_cachedPythonBin))) {
    return _cachedPythonBin;
  }

  // 1. Variável de ambiente explícita
  if (process.env.PYTHON_PATH && fs.existsSync(process.env.PYTHON_PATH)) {
    console.log(`[Executor] Utilizando interpretador Python configurado via PYTHON_PATH: ${process.env.PYTHON_PATH}`);
    _cachedPythonBin = process.env.PYTHON_PATH;
    return _cachedPythonBin;
  }
  if (process.env.PYTHON_EXECUTABLE && fs.existsSync(process.env.PYTHON_EXECUTABLE)) {
    console.log(`[Executor] Utilizando interpretador Python configurado via PYTHON_EXECUTABLE: ${process.env.PYTHON_EXECUTABLE}`);
    _cachedPythonBin = process.env.PYTHON_EXECUTABLE;
    return _cachedPythonBin;
  }

  // 2. Busca nas configurações JSON voron.config.json
  const configCandidates = [
    path.resolve(process.cwd(), 'voron.config.json'),
    path.resolve(process.cwd(), '../voron.config.json'),
    path.resolve(__dirname, 'voron.config.json'),
    path.resolve(__dirname, '../voron.config.json'),
    'C:\\Voron-Agente\\voron.config.json',
  ];
  for (const cfgPath of configCandidates) {
    if (fs.existsSync(cfgPath)) {
      try {
        const raw = fs.readFileSync(cfgPath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed.pythonPath && fs.existsSync(parsed.pythonPath)) {
          console.log(`[Executor] Interpretador Python resolvido do voron.config.json: ${parsed.pythonPath}`);
          _cachedPythonBin = parsed.pythonPath;
          return parsed.pythonPath;
        }
      } catch {}
    }
  }

  // 3. Candidatos automáticos no Windows
  const candidates: string[] = [];

  // Se LOCALAPPDATA estiver definido (processo de usuário comum)
  if (process.env.LOCALAPPDATA) {
    for (const ver of ['Python313', 'Python312', 'Python311', 'Python310']) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python', ver, 'python.exe'));
    }
  }

  // Se estiver rodando como serviço (LocalSystem), vasculhar perfis em C:\Users
  const systemDrive = process.env.SystemDrive || 'C:';
  const usersDir = path.join(systemDrive, 'Users');
  if (fs.existsSync(usersDir)) {
    try {
      const userFolders = fs.readdirSync(usersDir);
      for (const u of userFolders) {
        if (u === 'Public' || u === 'Default' || u === 'All Users') continue;
        const pythonBasePath = path.join(usersDir, u, 'AppData', 'Local', 'Programs', 'Python');
        if (fs.existsSync(pythonBasePath)) {
          const pyVersions = fs.readdirSync(pythonBasePath);
          for (const ver of pyVersions) {
            candidates.push(path.join(pythonBasePath, ver, 'python.exe'));
          }
        }
      }
    } catch {}
  }

  // Program Files (instalado para todos os usuários)
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  for (const ver of ['Python313', 'Python312', 'Python311', 'Python310']) {
    candidates.push(path.join(progFiles, ver, 'python.exe'));
    candidates.push(path.join(progFiles, 'Python', ver, 'python.exe'));
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      console.log(`[Executor] Interpretador Python resolvido dinamicamente: ${c}`);
      _cachedPythonBin = c;
      return _cachedPythonBin;
    }
  }

  _cachedPythonBin = 'python';
  return _cachedPythonBin;
}

const BRIDGE_SCRIPT = resolveBridgeScript();

export async function executeTool(request: QueryRequestEnvelope): Promise<QueryResponseEnvelope> {
  const startTime = Date.now();
  const pythonBin = resolvePythonExecutable();
  const timeoutMs = Math.min(Math.max(Number(request.timeoutMs) || 15000, 2000), 30000);
  
  return new Promise((resolve) => {
    let settled = false;
    const finish = (response: QueryResponseEnvelope) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve(response);
    };

    const pythonProcess = spawn(pythonBin, [BRIDGE_SCRIPT], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    });

    const killTimer = setTimeout(() => {
      const elapsed = Date.now() - startTime;
      try {
        pythonProcess.kill();
      } catch {}
      setTimeout(() => {
        try {
          if (!pythonProcess.killed) {
            pythonProcess.kill('SIGKILL');
          }
        } catch {}
      }, 500);
      finish({
        correlationId: request.correlationId,
        type: 'QUERY_RESPONSE',
        success: false,
        executionTimeMs: elapsed,
        error: `Tempo limite esgotado (${timeoutMs}ms) ao executar consulta no Firebird.`,
      });
    }, timeoutMs);

    let stdoutData = '';
    let stderrData = '';

    pythonProcess.stdout.on('data', (chunk) => {
      stdoutData += chunk.toString('utf-8');
    });

    pythonProcess.stderr.on('data', (chunk) => {
      stderrData += chunk.toString('utf-8');
    });

    pythonProcess.on('close', (code) => {
      const elapsed = Date.now() - startTime;
      if (code !== 0 || !stdoutData.trim()) {
        finish({
          correlationId: request.correlationId,
          type: 'QUERY_RESPONSE',
          success: false,
          executionTimeMs: elapsed,
          error: stderrData || `Falha na execução do processo Firebird (código: ${code})`,
        });
        return;
      }

      try {
        const parsed = JSON.parse(stdoutData.trim());
        const errMsg = parsed.error || (parsed.success === false ? parsed.message : undefined);
        finish({
          correlationId: request.correlationId,
          type: 'QUERY_RESPONSE',
          success: parsed.success ?? true,
          executionTimeMs: parsed.executionTimeMs || elapsed,
          data: parsed.data ?? parsed,
          error: errMsg,
          code: parsed.code,
          existingClient: parsed.existingClient,
        } as any);
      } catch (err: any) {
        finish({
          correlationId: request.correlationId,
          type: 'QUERY_RESPONSE',
          success: false,
          executionTimeMs: elapsed,
          error: `Erro ao decodificar JSON do Firebird: ${err.message}. Saída: ${stdoutData}`,
        });
      }
    });

    pythonProcess.on('error', (err) => {
      finish({
        correlationId: request.correlationId,
        type: 'QUERY_RESPONSE',
        success: false,
        executionTimeMs: Date.now() - startTime,
        error: `Falha ao iniciar processo Python: ${err.message}`,
      });
    });

    // Envia o envelope JSON via stdin incluindo timeoutMs para enforcement no Firebird
    const inputPayload = JSON.stringify({
      toolName: request.toolName,
      params: request.params || {},
      timeoutMs,
    });

    pythonProcess.stdin.write(inputPayload, 'utf-8');
    pythonProcess.stdin.end();
  });
}
