import os
import sys
import time
import json
import re
import socket
import shutil
import urllib.request
import subprocess
import threading
import datetime
from PIL import Image, ImageTk, ImageDraw
import pystray
from pystray import MenuItem as item, Menu
import tkinter as tk
from tkinter import ttk, filedialog, messagebox

try:
    import psutil
except Exception:
    psutil = None

# ==============================================================================
# RESOLUÇÃO DE DIRETÓRIOS E LOGS DO TRAY
# ==============================================================================

def get_base_dirs():
    if getattr(sys, 'frozen', False):
        exe_dir = os.path.dirname(sys.executable)
    else:
        exe_dir = os.path.dirname(os.path.abspath(__file__))

    candidates = [
        exe_dir,
        os.path.join(exe_dir, 'agent'),
        os.path.join(exe_dir, '..'),
        os.path.join(exe_dir, '..', 'agent'),
    ]
    agent_dir = exe_dir
    for c in candidates:
        norm = os.path.abspath(c)
        if os.path.exists(os.path.join(norm, 'voron.config.json')) or os.path.exists(os.path.join(norm, 'voron.config.example.json')) or os.path.exists(os.path.join(norm, 'Voron-Agent-Service.xml')) or os.path.exists(os.path.join(norm, 'AI-DB-Agent-Service.xml')):
            agent_dir = norm
            break

    return exe_dir, agent_dir

EXE_DIR, AGENT_DIR = get_base_dirs()
LOGS_DIR = os.path.join(AGENT_DIR, "logs")
os.makedirs(LOGS_DIR, exist_ok=True)

TRAY_LOG_PATH = os.path.join(LOGS_DIR, "tray.log")
try:
    _tray_log = open(TRAY_LOG_PATH, "a", encoding="utf-8")
    if sys.stdout is None:
        sys.stdout = _tray_log
    if sys.stderr is None:
        sys.stderr = _tray_log
except Exception:
    pass

TRAY_APP_VERSION = "3.2.0"

SERVICE_NAMES = ("VoronAgentService", "Voron-Agent-Service", "AIDBAgentService")
_voron_service_exe = os.path.join(AGENT_DIR, "Voron-Agent-Service.exe")
_legacy_service_exe = os.path.join(AGENT_DIR, "AI-DB-Agent-Service.exe")
SERVICE_EXE = _voron_service_exe if os.path.exists(_voron_service_exe) or not os.path.exists(_legacy_service_exe) else _legacy_service_exe

UPDATE_STATUS_PATH = os.path.join(LOGS_DIR, "update-status.json")
UPDATE_LOG_PATH = os.path.join(LOGS_DIR, "update.log")
PENDING_TRAY_DIR = os.path.join(AGENT_DIR, "updates", "pending")
PENDING_TRAY_EXE = os.path.join(PENDING_TRAY_DIR, "VoronTray.exe")
PENDING_TRAY_META = os.path.join(PENDING_TRAY_DIR, "tray-meta.json")

def format_iso_to_br(iso_str):
    if not iso_str or not isinstance(iso_str, str):
        return None
    try:
        clean = iso_str.strip()
        if clean.endswith("Z"):
            clean = clean[:-1] + "+00:00"
        dt = datetime.datetime.fromisoformat(clean)
        if dt.tzinfo is not None:
            dt = dt.astimezone()
        return dt.strftime("%d/%m/%Y %H:%M")
    except Exception:
        return None

def read_update_status_file():
    if not os.path.exists(UPDATE_STATUS_PATH):
        return {}
    try:
        with open(UPDATE_STATUS_PATH, "r", encoding="utf-8-sig") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}

def write_update_status_patch(patch):
    try:
        os.makedirs(LOGS_DIR, exist_ok=True)
        current = read_update_status_file()
        current.update(patch)
        tmp_path = UPDATE_STATUS_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, UPDATE_STATUS_PATH)
    except Exception as e:
        log_tray(f"Aviso ao atualizar update-status.json: {e}")

def resolve_installed_agent_version():
    candidates = [
        os.path.join(AGENT_DIR, "package.json"),
        os.path.join(EXE_DIR, "package.json"),
        os.path.join(AGENT_DIR, "..", "agent", "package.json"),
    ]
    for pkg_path in candidates:
        norm = os.path.abspath(pkg_path)
        if os.path.exists(norm):
            try:
                with open(norm, "r", encoding="utf-8") as f:
                    pkg = json.load(f)
                if pkg.get("name") == "@ai-db/agent" and isinstance(pkg.get("version"), str) and pkg.get("version").strip():
                    return pkg["version"].strip()
            except Exception:
                pass

    status = read_update_status_file()
    if isinstance(status.get("agentVersion"), str) and status["agentVersion"].strip():
        return status["agentVersion"].strip()

    cfg_path = get_config_json_path()
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                cfg = json.load(f)
            if isinstance(cfg.get("version"), str) and cfg["version"].strip():
                return cfg["version"].strip()
        except Exception:
            pass

    return TRAY_APP_VERSION

def read_last_success_from_update_log():
    if not os.path.exists(UPDATE_LOG_PATH):
        return None
    try:
        last_ts = None
        with open(UPDATE_LOG_PATH, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                if "[SUCESSO] ATUALIZACAO CONCLUIDA" in line:
                    m = re.match(r"^\[(\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2})(?::\d{2})?\]", line.strip())
                    if m:
                        last_ts = m.group(1)
        return last_ts
    except Exception:
        return None

def load_update_status_summary():
    status = read_update_status_file()
    agent_version = resolve_installed_agent_version()

    last_updated_display = format_iso_to_br(status.get("lastUpdatedAt"))
    if not last_updated_display:
        last_updated_display = read_last_success_from_update_log()
    if not last_updated_display:
        last_updated_display = "Instalação inicial"

    last_checked_display = format_iso_to_br(status.get("lastCheckedAt")) or "Aguardando..."

    last_result = status.get("lastUpdateResult")
    if last_result == "rollback":
        update_state_text = "Rollback"
    elif status.get("hasUpdate") and status.get("latestAvailable"):
        update_state_text = f"Nova v{status['latestAvailable']}"
    elif status.get("trayHasUpdate") and status.get("latestTrayAvailable"):
        update_state_text = f"Tray v{status['latestTrayAvailable']}"
    elif last_result == "failed":
        update_state_text = "Falha"
    elif status.get("lastCheckedAt"):
        update_state_text = "Atualizado"
    else:
        update_state_text = "Pendente"

    return {
        "agent_version": agent_version,
        "tray_version": TRAY_APP_VERSION,
        "last_updated_display": last_updated_display,
        "last_checked_display": last_checked_display,
        "update_state_text": update_state_text,
        "last_update_result": last_result,
        "has_update": bool(status.get("hasUpdate") or status.get("trayHasUpdate")),
    }

def sync_tray_version_to_status_file():
    try:
        current = read_update_status_file()
        patch = {"trayVersion": TRAY_APP_VERSION}
        if not current.get("agentVersion"):
            patch["agentVersion"] = resolve_installed_agent_version()
        write_update_status_patch(patch)
    except Exception as e:
        log_tray(f"Aviso ao sincronizar versão do Tray: {e}")

def log_tray(msg):
    try:
        timestamp = time.strftime('%d/%m/%Y %H:%M:%S')
        with open(TRAY_LOG_PATH, "a", encoding="utf-8") as f:
            f.write(f"[{timestamp}] {msg}\n")
            f.flush()
    except Exception:
        pass

def handle_exception(exc_type, exc_value, exc_tb):
    import traceback
    err = "".join(traceback.format_exception(exc_type, exc_value, exc_tb))
    log_tray(f"CRITICAL UNHANDLED EXCEPTION:\n{err}")

sys.excepthook = handle_exception

# ==============================================================================
# LOCALIZAÇÃO DE EXECUTÁVEIS E RECURSOS VISUAIS
# ==============================================================================

def find_node_executable():
    node_path = shutil.which("node")
    if node_path and os.path.exists(node_path):
        return node_path

    defaults = [
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
        os.path.expandvars(r"%APPDATA%\npm\node.exe"),
        os.path.expandvars(r"%LOCALAPPDATA%\Programs\node\node.exe"),
    ]
    for d in defaults:
        if os.path.exists(d):
            return d

    return "node"

_ICON_CACHE = {}

def get_asset_path(filename):
    if getattr(sys, 'frozen', False) and hasattr(sys, '_MEIPASS'):
        bundle_path = os.path.join(sys._MEIPASS, 'assets', filename)
        if os.path.exists(bundle_path):
            return bundle_path

    candidates = [
        os.path.join(AGENT_DIR, "assets", filename),
        os.path.join(EXE_DIR, "assets", filename),
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", filename),
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", filename),
        os.path.join(AGENT_DIR, filename),
        os.path.join(EXE_DIR, filename),
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None

def create_fallback_voron_icon(color="green"):
    image = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
    dc = ImageDraw.Draw(image)
    dc.rounded_rectangle((2, 2, 61, 61), radius=15, fill="#0f172a", outline="#334155", width=2)
    dc.ellipse((14, 12, 48, 52), fill="#6366f1")
    dc.polygon([(40, 20), (54, 25), (42, 33)], fill="#6366f1")
    dc.ellipse((28, 18, 33, 23), fill="#ffffff")

    badge_colors = {
        "green": "#10b981",
        "yellow": "#f59e0b",
        "red": "#ef4444",
        "gray": "#64748b"
    }
    b_fill = badge_colors.get(color, "#10b981")
    dc.ellipse((38, 38, 62, 62), fill=b_fill, outline="#0f172a", width=2)
    return image

def get_tray_icon(color="green"):
    global _ICON_CACHE
    if color in _ICON_CACHE:
        return _ICON_CACHE[color]

    icon_filenames = {
        "green": ["voron_tray_online_64.png", "voron_tray_online.png"],
        "yellow": ["voron_tray_warning_64.png", "voron_tray_warning.png"],
        "red": ["voron_tray_offline_64.png", "voron_tray_offline.png"],
        "gray": ["voron_tray_offline_64.png", "voron_tray_offline.png"],
    }

    files = icon_filenames.get(color, icon_filenames["green"])
    for f in files:
        p = get_asset_path(f)
        if p and os.path.exists(p):
            try:
                img = Image.open(p).convert("RGBA")
                _ICON_CACHE[color] = img
                return img
            except Exception as e:
                log_tray(f"Erro ao carregar ícone {p}: {e}")

    img = create_fallback_voron_icon(color)
    _ICON_CACHE[color] = img
    return img

# ==============================================================================
# CONFIGURAÇÃO ESTRUTURADA (VORON.CONFIG.JSON) DO AGENTE
# ==============================================================================

def get_config_json_path():
    candidates = [
        os.path.join(AGENT_DIR, 'voron.config.json'),
        os.path.join(EXE_DIR, 'voron.config.json'),
        r"C:\Voron-Agente\voron.config.json"
    ]
    for p in candidates:
        norm = os.path.abspath(p)
        if os.path.exists(norm):
            return norm
    return os.path.abspath(candidates[0])

def load_agent_env():
    json_path = get_config_json_path()
    if os.path.exists(json_path):
        try:
            with open(json_path, 'r', encoding='utf-8') as f:
                data = json.load(f)
                gw = data.get("gateway", {})
                db = data.get("database", {})
                config = {
                    "FIREBIRD_HOST": str(db.get("host", "127.0.0.1")),
                    "FIREBIRD_PORT": str(db.get("port", "3050")),
                    "FIREBIRD_DATABASE": str(db.get("path", r"D:\TGA\Dados\R3\TGA.FDB")),
                    "FIREBIRD_USER": str(db.get("user", "SYSDBA")),
                    "FIREBIRD_PASSWORD": str(db.get("password", "masterkey")),
                    "COMPANY_ID": str(gw.get("companyId", "empresa-piloto-001")),
                    "AGENT_TOKEN": str(gw.get("agentToken", "token-secreto-agente-001")),
                    "CLOUD_GATEWAY_URL": str(gw.get("url", "wss://voronapi.onrender.com/agent-tunnel")),
                    "AGENT_VERSION": str(data.get("version", "2.0.0")),
                }
                gw_url = config.get("CLOUD_GATEWAY_URL", "")
                if gw_url.startswith("ws://") and not any(h in gw_url for h in ["localhost", "127.0.0.1"]):
                    config["CLOUD_GATEWAY_URL"] = "wss://" + gw_url[5:]
                elif gw_url.startswith("wss://") and any(h in gw_url for h in ["localhost", "127.0.0.1"]):
                    config["CLOUD_GATEWAY_URL"] = "ws://" + gw_url[6:]
                return config
        except Exception as e:
            log_tray(f"Erro ao ler voron.config.json: {e}")

    # Padrão inicial com versão 2.0.0
    config = {
        "FIREBIRD_HOST": "127.0.0.1",
        "FIREBIRD_PORT": "3050",
        "FIREBIRD_DATABASE": r"D:\TGA\Dados\R3\TGA.FDB",
        "FIREBIRD_USER": "SYSDBA",
        "FIREBIRD_PASSWORD": "masterkey",
        "COMPANY_ID": "empresa-piloto-001",
        "AGENT_TOKEN": "token-secreto-agente-001",
        "CLOUD_GATEWAY_URL": "wss://voronapi.onrender.com/agent-tunnel",
        "AGENT_VERSION": "2.0.0",
    }
    save_agent_env(config)
    return config

def save_agent_env(config):
    json_path = get_config_json_path()
    structured = {
        "$schema": "./voron.config.schema.json",
        "version": resolve_installed_agent_version(),
        "gateway": {
            "url": config.get("CLOUD_GATEWAY_URL", "wss://voronapi.onrender.com/agent-tunnel"),
            "companyId": config.get("COMPANY_ID", "empresa-piloto-001"),
            "agentToken": config.get("AGENT_TOKEN", "token-secreto-agente-001")
        },
        "database": {
            "host": config.get("FIREBIRD_HOST", "127.0.0.1"),
            "port": int(config.get("FIREBIRD_PORT", 3050)) if str(config.get("FIREBIRD_PORT", 3050)).isdigit() else 3050,
            "path": config.get("FIREBIRD_DATABASE", ""),
            "user": config.get("FIREBIRD_USER", "SYSDBA"),
            "password": config.get("FIREBIRD_PASSWORD", "masterkey"),
            "charset": "WIN1252"
        },
        "service": {
            "autoUpdate": True,
            "lockPort": 3059,
            "logLevel": "info"
        }
    }
    try:
        os.makedirs(os.path.dirname(os.path.abspath(json_path)), exist_ok=True)
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(structured, f, indent=2, ensure_ascii=False)
        log_tray(f"Configurações salvas em {json_path}")
    except Exception as e:
        log_tray(f"Erro ao salvar voron.config.json: {e}")

# ==============================================================================
# CONTROLADOR DO AGENTE E SERVIÇO EM SEGUNDO PLANO
# ==============================================================================

def get_lock_port_pid(port=3059):
    """Detecta o PID do processo que mantém a porta de lock da instância única."""
    if psutil:
        try:
            for conn in psutil.net_connections(kind='tcp'):
                if conn.laddr.port == port and conn.status == 'LISTEN':
                    return conn.pid
        except Exception:
            pass

    try:
        res = subprocess.run(
            ["netstat", "-ano", "-p", "tcp"],
            capture_output=True,
            text=True,
            creationflags=subprocess.CREATE_NO_WINDOW
        )
        if res.returncode == 0:
            for line in res.stdout.splitlines():
                if f":{port}" in line and "LISTENING" in line:
                    parts = line.strip().split()
                    if parts and parts[-1].isdigit():
                        return int(parts[-1])
    except Exception:
        pass
    return None

class AgentController:
    def __init__(self):
        self.status_text = "Iniciando..."
        self.status_badge = "yellow"
        self.is_connected = False
        self.is_backend_reachable = False
        self.is_process_running = False
        self.is_paused = False
        self.backend_url = "https://voronapi.onrender.com"
        self.gateway_latency_ms = None
        self.firebird_status = "Não verificado"
        self.firebird_sales_count = None
        self.firebird_last_sale = None
        self.start_time = time.time()
        self.local_proc = None
        self._log_file_handle = None
        self.version = resolve_installed_agent_version()
        self.update_info = load_update_status_summary()
        self._lock = threading.Lock()

    def run_command(self, cmd_args):
        try:
            res = subprocess.run(
                cmd_args,
                cwd=AGENT_DIR,
                capture_output=True,
                text=True,
                creationflags=subprocess.CREATE_NO_WINDOW
            )
            return res.returncode == 0, res.stdout, res.stderr
        except Exception as e:
            return False, "", str(e)

    def resolve_windows_service(self):
        for svc_name in SERVICE_NAMES:
            try:
                ok, out, _ = self.run_command(["sc.exe", "query", svc_name])
                if ok and "RUNNING" in out:
                    return svc_name, True, True
                elif ok and ("STOP" in out or "PAUSED" in out):
                    return svc_name, True, False
            except Exception:
                pass
        return SERVICE_NAMES[0], False, False

    def is_windows_service_active(self):
        _, installed, running = self.resolve_windows_service()
        return installed, running

    def get_service_pid(self):
        svc_name, installed, _ = self.resolve_windows_service()
        if not installed:
            return None
        try:
            ok, out, _ = self.run_command(["sc.exe", "queryex", svc_name])
            if ok:
                m = re.search(r"PID\s*:\s*(\d+)", out)
                if m and int(m.group(1)) > 0:
                    return int(m.group(1))
        except Exception:
            pass
        return None

    def kill_stray_agent_processes(self):
        # Se o serviço do Windows estiver ativo, não finalizamos seus processos filhos
        _, is_svc_running = self.is_windows_service_active()
        if is_svc_running:
            return

        try:
            ps_cmd = (
                "Get-WmiObject Win32_Process -Filter \"Name = 'node.exe'\" -ErrorAction SilentlyContinue | "
                "Where-Object { $_.CommandLine -like '*dist*agent*index.js*' -or $_.CommandLine -like '*src*index.ts*' } | "
                "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
            )
            subprocess.run(["powershell", "-NoProfile", "-Command", ps_cmd], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
        except Exception as e:
            log_tray(f"Aviso ao limpar processos órfãos: {e}")

    def start_local_process(self):
        with self._lock:
            if self.is_paused:
                log_tray("Início do processo cancelado: Agente está pausado pelo usuário.")
                return False

            svc_name, _, is_svc_running = self.resolve_windows_service()
            if is_svc_running:
                log_tray(f"Serviço do Windows ({svc_name}) já está em execução. Processo local não é necessário.")
                return True

            if self.local_proc and self.local_proc.poll() is None:
                return True

            self.kill_stray_agent_processes()
            node_bin = find_node_executable()

            script_candidates = [
                os.path.join(AGENT_DIR, "dist", "agent", "src", "index.js"),
                os.path.join(AGENT_DIR, "dist", "src", "index.js"),
                os.path.join(AGENT_DIR, "dist", "index.js"),
            ]
            target_script = None
            for cand in script_candidates:
                if os.path.exists(cand):
                    target_script = cand
                    break

            script_ts = os.path.join(AGENT_DIR, "src", "index.ts")
            if target_script:
                cmd = [node_bin, target_script]
            elif os.path.exists(script_ts):
                cmd = ["npx", "tsx", script_ts]
            else:
                log_tray(f"Erro: nenhum script encontrado em {script_candidates}")
                return False

            log_path = os.path.join(LOGS_DIR, "agent.log")
            try:
                if self._log_file_handle:
                    try:
                        self._log_file_handle.close()
                    except Exception:
                        pass

                self._log_file_handle = open(log_path, "a", encoding="utf-8")
                self._log_file_handle.write(f"\n--- Sessão do Voron Agente ({time.strftime('%d/%m/%Y %H:%M:%S')}) ---\n")
                self._log_file_handle.flush()

                env = os.environ.copy()
                cfg = load_agent_env()
                env.update(cfg)

                self.local_proc = subprocess.Popen(
                    cmd,
                    cwd=AGENT_DIR,
                    stdout=self._log_file_handle,
                    stderr=subprocess.STDOUT,
                    env=env,
                    creationflags=subprocess.CREATE_NO_WINDOW
                )
                self.start_time = time.time()
                log_tray(f"Agente iniciado com sucesso (PID: {self.local_proc.pid})")
                return True
            except Exception as e:
                log_tray(f"Falha ao iniciar processo do agente: {e}")
                return False

    def stop_local_process(self):
        with self._lock:
            if self.local_proc and self.local_proc.poll() is None:
                log_tray(f"Encerrando processo local do agente (PID: {self.local_proc.pid})...")
                try:
                    self.local_proc.terminate()
                    self.local_proc.wait(timeout=3)
                except Exception:
                    try:
                        self.local_proc.kill()
                    except Exception:
                        pass
            self.local_proc = None
            self.kill_stray_agent_processes()
            if self._log_file_handle:
                try:
                    self._log_file_handle.close()
                except Exception:
                    pass
                self._log_file_handle = None

    def restart_process(self):
        svc_name, is_svc_installed, is_svc_running = self.resolve_windows_service()
        if is_svc_running:
            if os.path.exists(SERVICE_EXE) and svc_name == SERVICE_NAMES[0]:
                self.run_command([SERVICE_EXE, "restart"])
            else:
                self.run_command(["sc.exe", "stop", svc_name])
                time.sleep(2)
                self.run_command(["sc.exe", "start", svc_name])
        else:
            self.stop_local_process()
            time.sleep(1)
            self.start_local_process()

    def pause_agent(self):
        self.is_paused = True
        svc_name, is_svc_installed, is_svc_running = self.resolve_windows_service()
        if is_svc_running:
            self.run_command(["sc.exe", "stop", svc_name])
        self.stop_local_process()
        self.status_text = "Agente Pausado"
        self.status_badge = "gray"

    def resume_agent(self):
        self.is_paused = False
        svc_name, is_svc_installed, _ = self.resolve_windows_service()
        if is_svc_installed:
            if os.path.exists(SERVICE_EXE) and svc_name == SERVICE_NAMES[0]:
                self.run_command([SERVICE_EXE, "start"])
            else:
                self.run_command(["sc.exe", "start", svc_name])
        else:
            self.start_local_process()

    def check_backend_online(self):
        config = load_agent_env()
        company_id = config.get("COMPANY_ID", "empresa-piloto-001")
        gateway_url = config.get("CLOUD_GATEWAY_URL", "wss://voronapi.onrender.com/agent-tunnel").strip()

        if gateway_url.startswith("ws://") and not any(h in gateway_url for h in ["localhost", "127.0.0.1"]):
            gateway_url = "wss://" + gateway_url[5:]
        elif gateway_url.startswith("wss://") and any(h in gateway_url for h in ["localhost", "127.0.0.1"]):
            gateway_url = "ws://" + gateway_url[6:]

        http_url = gateway_url.replace("wss://", "https://").replace("ws://", "http://")
        if "/agent-tunnel" in http_url:
            base_url = http_url.split("/agent-tunnel")[0]
        else:
            base_url = "http://localhost:3001" if "localhost" in gateway_url or "127.0.0.1" in gateway_url else "https://voronapi.onrender.com"

        status_url = f"{base_url}/api/status?companyId={company_id}"

        backend_reachable = False
        tunnel_online = False
        latency = None
        t0 = time.time()
        try:
            req = urllib.request.Request(status_url, headers={'User-Agent': 'VoronTray/1.0'})
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                latency = int((time.time() - t0) * 1000)
                if resp.status == 200:
                    backend_reachable = True
                    data = json.loads(resp.read().decode('utf-8'))
                    tunnel_online = bool(data.get("serverLocalOnline"))
        except Exception:
            backend_reachable = False

        return tunnel_online, backend_reachable, base_url, latency

    def test_firebird_connection(self):
        cfg = load_agent_env()
        db_path = cfg.get("FIREBIRD_DATABASE", r"D:\TGA\Dados\R3\TGA.FDB")
        host = cfg.get("FIREBIRD_HOST", "127.0.0.1")
        port = cfg.get("FIREBIRD_PORT", "3050")
        user = cfg.get("FIREBIRD_USER", "SYSDBA")
        password = cfg.get("FIREBIRD_PASSWORD", "masterkey")

        try:
            from firebird.driver import connect
            dsn = f"{host}/{port}:{db_path.replace(chr(92), '/')}"
            with connect(dsn, user=user, password=password) as con:
                cur = con.cursor()
                try:
                    cur.execute("SELECT COUNT(*), MAX(DATAEMISSAO) FROM TMOV WHERE STATUS <> 'C'")
                    row = cur.fetchone()
                    count = row[0] if row else 0
                    last_dt = row[1].strftime('%d/%m/%Y') if (row and row[1]) else 'N/A'
                    self.firebird_status = "Online (TMOV)"
                    self.firebird_sales_count = count
                    self.firebird_last_sale = last_dt
                    return True, f"Conexão OK! {count:,} vendas registradas. Última: {last_dt}."
                except Exception:
                    cur.execute("SELECT 1 FROM RDB$DATABASE")
                    self.firebird_status = "Online (Geral)"
                    self.firebird_sales_count = None
                    self.firebird_last_sale = None
                    return True, "Conexão Firebird OK (Banco acessível)."
        except Exception as e:
            self.firebird_status = "Erro de Conexão"
            return False, f"Falha ao conectar no Firebird:\n{e}"

    def update_health_cycle(self):
        self.update_info = load_update_status_summary()
        self.version = self.update_info.get("agent_version", self.version)

        if self.is_paused:
            self.status_text = "Agente Pausado"
            self.status_badge = "gray"
            return

        svc_name, is_svc_installed, is_svc_running = self.resolve_windows_service()
        is_proc_alive = (self.local_proc is not None and self.local_proc.poll() is None)
        lock_pid = get_lock_port_pid(3059)
        self.is_process_running = is_svc_running or is_proc_alive or (lock_pid is not None)

        if not self.is_process_running and not self.is_paused:
            if is_svc_installed:
                if os.path.exists(SERVICE_EXE) and svc_name == SERVICE_NAMES[0]:
                    self.run_command([SERVICE_EXE, "start"])
                else:
                    self.run_command(["sc.exe", "start", svc_name])
                time.sleep(1)
                _, is_svc_running = self.is_windows_service_active()
                self.is_process_running = is_svc_running

            if not self.is_process_running:
                self.start_local_process()
                is_proc_alive = (self.local_proc is not None and self.local_proc.poll() is None)
                self.is_process_running = is_proc_alive

        tunnel_online, backend_reachable, base_url, latency = self.check_backend_online()
        self.is_connected = tunnel_online
        self.is_backend_reachable = backend_reachable
        self.backend_url = base_url
        self.gateway_latency_ms = latency

        # Se o túnel estiver conectado, o agente está indubitavelmente operando
        if self.is_connected:
            self.is_process_running = True
            self.status_text = "Online (Túnel Conectado)"
            self.status_badge = "green"
        elif not self.is_process_running:
            self.status_text = "Agente Parado"
            self.status_badge = "red"
        elif not backend_reachable:
            self.status_text = "Backend Offline"
            self.status_badge = "yellow"
        else:
            self.status_text = "Conectando Túnel..."
            self.status_badge = "yellow"

    def get_agent_process_info(self):
        """
        Retorna (status_display, pid_display, uptime_display, is_active).
        Status pode ser:
        - 'Pausado'
        - 'Ativo (Serviço)'
        - 'Ativo (Local)'
        - 'Ativo'
        - 'Parado'
        """
        if self.is_paused:
            return "Pausado", "--", "Inativo", False

        # 1. Processo local direto (modo desktop)
        if self.local_proc and self.local_proc.poll() is None:
            return "Ativo (Local)", str(self.local_proc.pid), self.get_uptime_str(), True

        # 2. Processo Node na porta de lock 3059
        lock_pid = get_lock_port_pid(3059)
        _, svc_running = self.is_windows_service_active()

        if lock_pid:
            uptime_str = self.get_uptime_str()
            if psutil:
                try:
                    p = psutil.Process(lock_pid)
                    c_time = p.create_time()
                    elapsed = int(time.time() - c_time)
                    hrs = elapsed // 3600
                    mins = (elapsed % 3600) // 60
                    secs = elapsed % 60
                    uptime_str = f"{hrs:02d}h {mins:02d}m {secs:02d}s"
                except Exception:
                    pass

            mode = "Ativo (Serviço)" if svc_running else "Ativo"
            return mode, str(lock_pid), uptime_str, True

        # 3. Serviço do Windows em execução
        if svc_running:
            svc_pid = self.get_service_pid()
            pid_str = str(svc_pid) if svc_pid else "--"
            return "Ativo (Serviço)", pid_str, self.get_uptime_str(), True

        # 4. Failsafe: Túnel WebSocket conectado
        if self.is_connected:
            return "Ativo", "--", self.get_uptime_str(), True

        return "Parado", "--", "Inativo", False

    def get_uptime_str(self):
        if not self.is_process_running or self.is_paused:
            return "Inativo"
        elapsed = int(time.time() - self.start_time)
        hrs = elapsed // 3600
        mins = (elapsed % 3600) // 60
        secs = elapsed % 60
        return f"{hrs:02d}h {mins:02d}m {secs:02d}s"

# ==============================================================================
# INTERFACE GRÁFICA UNIFICADA VORON (APPLE HIG & MATERIAL 3 DESIGN)
# ==============================================================================

# Tokens de Cores Modernos
C_BG_APP = "#0a0e17"        # Fundo Obsidian profundo
C_SURFACE = "#111827"       # Superfície de cartões elevados
C_SURFACE_HOVER = "#1f293d" # Hover em superfícies
C_SURFACE_INPUT = "#0f172a" # Inputs e campos de texto
C_BORDER = "#1f2937"        # Borda sutil de contenção
C_BORDER_FOCUS = "#38bdf8"  # Borda de foco vibrante
C_TEXT_MAIN = "#f8fafc"     # Texto primário de alto contraste
C_TEXT_MUTED = "#94a3b8"    # Texto secundário suave
C_ACCENT = "#6366f1"        # Roxo/Índigo assinatura Voron
C_ACCENT_HOVER = "#4f46e5"  # Hover do botão de ação
C_GREEN = "#10b981"         # Verde Status Online
C_AMBER = "#f59e0b"         # Amarelo Aviso/Conectando
C_RED = "#ef4444"           # Vermelho Erro/Offline
C_GRAY = "#64748b"          # Cinza Neutro / Pausado

class VoronMainWindow(tk.Tk):
    def __init__(self, controller: AgentController, start_hidden=True, on_hide_callback=None, on_quit_callback=None):
        super().__init__()
        if start_hidden:
            self.withdraw()
        self.controller = controller
        self.on_hide_callback = on_hide_callback
        self.on_quit_callback = on_quit_callback

        self.title("Voron - Painel do Agente Local")
        self.geometry("860x640")
        self.minsize(780, 580)
        self.configure(bg=C_BG_APP)

        # Intercepta o clique no 'X' para minimizar na bandeja
        self.protocol("WM_DELETE_WINDOW", self.hide_to_tray)

        self._setup_window_icons()
        self._setup_styles()
        self._build_header()
        self._build_tabs()

        # Inicia loops de atualização da UI
        self.after(1000, self._ui_health_poll)
        self.after(500, self._ui_logs_poll)

    def _setup_window_icons(self):
        ico = get_asset_path("voron_tray.ico")
        if ico and os.path.exists(ico):
            try:
                self.iconbitmap(default=ico)
            except Exception:
                pass

        png = get_asset_path("voron_tray_online.png") or get_asset_path("voron_tray.png")
        if png and os.path.exists(png):
            try:
                img = Image.open(png).resize((64, 64), Image.Resampling.LANCZOS)
                self._photo_icon = ImageTk.PhotoImage(img)
                self.iconphoto(False, self._photo_icon)
            except Exception:
                pass

    def _setup_styles(self):
        self.style = ttk.Style(self)
        try:
            self.style.theme_use('clam')
        except Exception:
            pass

        self.style.configure(".", background=C_BG_APP, foreground=C_TEXT_MAIN, font=('Segoe UI', 9))
        self.style.configure("TFrame", background=C_BG_APP)
        self.style.configure("TLabel", background=C_BG_APP, foreground=C_TEXT_MAIN, font=('Segoe UI', 9))

    def _build_header(self):
        # Header translúcido com estilo Apple HIG
        header = tk.Frame(self, bg=C_SURFACE, height=72, highlightthickness=1, highlightbackground=C_BORDER)
        header.pack(fill=tk.X, side=tk.TOP)
        header.pack_propagate(False)

        left_box = tk.Frame(header, bg=C_SURFACE)
        left_box.pack(side=tk.LEFT, padx=16, pady=12)

        # Ícone do Corvo Voron (Squircle)
        png = get_asset_path("voron_tray_online_64.png") or get_asset_path("voron_tray.png")
        if png and os.path.exists(png):
            try:
                h_img = Image.open(png).resize((44, 44), Image.Resampling.LANCZOS)
                self._hdr_logo = ImageTk.PhotoImage(h_img)
                lbl_icon = tk.Label(left_box, image=self._hdr_logo, bg=C_SURFACE)
                lbl_icon.pack(side=tk.LEFT, padx=(0, 12))
            except Exception:
                pass

        title_box = tk.Frame(left_box, bg=C_SURFACE)
        title_box.pack(side=tk.LEFT)
        tk.Label(title_box, text="VORON", font=('Segoe UI', 13, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(anchor='w')
        self.lbl_hdr_subtitle = tk.Label(
            title_box,
            text=f"Agente v{self.controller.version} • Tray v{TRAY_APP_VERSION}",
            font=('Segoe UI', 8),
            fg=C_TEXT_MUTED,
            bg=C_SURFACE
        )
        self.lbl_hdr_subtitle.pack(anchor='w')

        # Lado Direito: Status Pill + Botão de Pausar/Iniciar
        right_box = tk.Frame(header, bg=C_SURFACE)
        right_box.pack(side=tk.RIGHT, padx=16, pady=12)

        # Badge dinâmico de status
        self.status_pill_frame = tk.Frame(right_box, bg="#1e293b", padx=12, pady=6, highlightthickness=1, highlightbackground=C_BORDER)
        self.status_pill_frame.pack(side=tk.LEFT, padx=(0, 12))

        self.lbl_status_dot = tk.Label(self.status_pill_frame, text="●", font=('Segoe UI', 10, 'bold'), fg=C_AMBER, bg="#1e293b")
        self.lbl_status_dot.pack(side=tk.LEFT, padx=(0, 6))

        self.lbl_status_text = tk.Label(self.status_pill_frame, text="Iniciando...", font=('Segoe UI', 9, 'bold'), fg=C_TEXT_MAIN, bg="#1e293b")
        self.lbl_status_text.pack(side=tk.LEFT)

        # Botão de Ação Rápida (Pausar / Iniciar Agente - Área de toque >= 44px)
        self.btn_pause_toggle = tk.Button(
            right_box,
            text="⏸ Pausar Agente",
            font=('Segoe UI', 9, 'bold'),
            fg=C_TEXT_MAIN,
            bg="#1e293b",
            activebackground=C_SURFACE_HOVER,
            activeforeground=C_TEXT_MAIN,
            relief=tk.FLAT,
            padx=14,
            pady=8,
            cursor="hand2",
            command=self._toggle_pause
        )
        self.btn_pause_toggle.pack(side=tk.LEFT)

    def _build_tabs(self):
        # Barra de Navegação Segmentada (Apple HIG Tabs)
        nav_frame = tk.Frame(self, bg=C_BG_APP, height=52)
        nav_frame.pack(fill=tk.X, padx=16, pady=(12, 4))

        self.current_tab = "dashboard"
        self.tab_buttons = {}

        tabs = [
            ("dashboard", "📊 Dashboard & Saúde"),
            ("logs", "📜 Logs & Consultas"),
            ("config", "⚙️ Configurações"),
        ]

        for tab_id, tab_label in tabs:
            btn = tk.Button(
                nav_frame,
                text=tab_label,
                font=('Segoe UI', 9, 'bold'),
                fg=C_TEXT_MUTED,
                bg=C_BG_APP,
                activebackground=C_SURFACE,
                activeforeground=C_TEXT_MAIN,
                relief=tk.FLAT,
                padx=16,
                pady=10,
                cursor="hand2",
                command=lambda t=tab_id: self._switch_tab(t)
            )
            btn.pack(side=tk.LEFT, padx=(0, 8))
            self.tab_buttons[tab_id] = btn

        # Container Principal de Conteúdo
        self.content_container = tk.Frame(self, bg=C_BG_APP)
        self.content_container.pack(fill=tk.BOTH, expand=True, padx=16, pady=(4, 16))

        # Páginas
        self.page_dashboard = tk.Frame(self.content_container, bg=C_BG_APP)
        self.page_logs = tk.Frame(self.content_container, bg=C_BG_APP)
        self.page_config = tk.Frame(self.content_container, bg=C_BG_APP)

        self._build_dashboard_tab()
        self._build_logs_tab()
        self._build_config_tab()

        self._switch_tab("dashboard")

    def _switch_tab(self, tab_id):
        self.current_tab = tab_id
        for tid, btn in self.tab_buttons.items():
            if tid == tab_id:
                btn.configure(bg=C_SURFACE, fg=C_TEXT_MAIN, highlightthickness=1, highlightbackground=C_BORDER)
            else:
                btn.configure(bg=C_BG_APP, fg=C_TEXT_MUTED, highlightthickness=0)

        self.page_dashboard.pack_forget()
        self.page_logs.pack_forget()
        self.page_config.pack_forget()

        if tab_id == "dashboard":
            self.page_dashboard.pack(fill=tk.BOTH, expand=True)
        elif tab_id == "logs":
            self.page_logs.pack(fill=tk.BOTH, expand=True)
        elif tab_id == "config":
            self.page_config.pack(fill=tk.BOTH, expand=True)

    # --------------------------------------------------------------------------
    # TAB 1: DASHBOARD & SAÚDE
    # --------------------------------------------------------------------------
    def _build_dashboard_tab(self):
        # Grade com 3 Cards de Métricas
        cards_grid = tk.Frame(self.page_dashboard, bg=C_BG_APP)
        cards_grid.pack(fill=tk.X, pady=(6, 12))
        cards_grid.columnconfigure(0, weight=1)
        cards_grid.columnconfigure(1, weight=1)
        cards_grid.columnconfigure(2, weight=1)

        # Card 1: Túnel WebSocket
        self.card_tunnel = self._create_metric_card(
            cards_grid,
            col=0,
            icon="🌐",
            title="Gateway WebSocket",
            lines=[
                ("Status:", "Conectando...", "card_tunnel_status"),
                ("Endpoint:", "wss://voron...", "card_tunnel_url"),
                ("Latência:", "-- ms", "card_tunnel_latency"),
            ]
        )

        # Card 2: Banco Firebird
        self.card_firebird = self._create_metric_card(
            cards_grid,
            col=1,
            icon="🗄️",
            title="Banco Firebird",
            lines=[
                ("Status:", "Não verificado", "card_fb_status"),
                ("Vendas TMOV:", "--", "card_fb_sales"),
                ("Última Venda:", "--", "card_fb_last"),
            ]
        )

        # Card 3: Agente em Segundo Plano
        self.card_agent = self._create_metric_card(
            cards_grid,
            col=2,
            icon="⚡",
            title="Agente Local",
            lines=[
                ("Execução:", "Supervisionado", "card_ag_mode"),
                ("Versão / PID:", f"v{self.controller.version} • --", "card_ag_pid"),
                ("Uptime:", "00h 00m", "card_ag_uptime"),
                ("Última Atualiz.:", self.controller.update_info.get("last_updated_display", "--"), "card_ag_last_update"),
                ("Última Verif.:", self.controller.update_info.get("last_checked_display", "--"), "card_ag_last_check"),
            ]
        )

        # Seção Central de Ação e Diagnóstico
        diag_box = tk.Frame(self.page_dashboard, bg=C_SURFACE, highlightthickness=1, highlightbackground=C_BORDER, padx=20, pady=16)
        diag_box.pack(fill=tk.X, pady=(0, 12))

        tk.Label(diag_box, text="Diagnóstico de Integridade e Sincronização", font=('Segoe UI', 11, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(anchor='w')
        tk.Label(
            diag_box,
            text="Verifique simultaneamente a comunicação com o gateway na nuvem/local e a conexão ODBC/Driver com o ERP Firebird.",
            font=('Segoe UI', 8),
            fg=C_TEXT_MUTED,
            bg=C_SURFACE
        ).pack(anchor='w', pady=(2, 12))

        diag_actions = tk.Frame(diag_box, bg=C_SURFACE)
        diag_actions.pack(fill=tk.X)

        self.btn_run_diagnostic = tk.Button(
            diag_actions,
            text="🔄 Testar Todas as Conexões Agora",
            font=('Segoe UI', 9, 'bold'),
            fg="#34d399",
            bg="#064e3b",
            activebackground="#065f46",
            activeforeground="#a7f3d0",
            relief=tk.FLAT,
            padx=16,
            pady=10,
            cursor="hand2",
            command=self._run_full_diagnostic
        )
        self.btn_run_diagnostic.pack(side=tk.LEFT)

        self.lbl_diag_feedback = tk.Label(diag_actions, text="Pronto para teste.", font=('Segoe UI', 8, 'italic'), fg=C_TEXT_MUTED, bg=C_SURFACE)
        self.lbl_diag_feedback.pack(side=tk.LEFT, padx=16)

        # Card Informativo de Dicas / Boas Práticas
        tips_card = tk.Frame(self.page_dashboard, bg=C_SURFACE, highlightthickness=1, highlightbackground=C_BORDER, padx=20, pady=16)
        tips_card.pack(fill=tk.BOTH, expand=True)

        tk.Label(tips_card, text="💡 Dicas de Operação Contínua (24/7)", font=('Segoe UI', 10, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(anchor='w')
        tips_text = (
            "• Minimização Inteligente: Ao clicar no 'X', este painel fecha silenciosamente para a bandeja do sistema.\n"
            "• Reconexão Resiliente: O túnel WebSocket possui reconexão exponencial automática com fallbacks TLS.\n"
            "• Configurações a Quente: Modificações salvas na aba de Configurações aplicam reinício automático sem travar o Windows."
        )
        tk.Label(tips_card, text=tips_text, font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, justify=tk.LEFT).pack(anchor='w', pady=(6, 0))

    def _create_metric_card(self, parent, col, icon, title, lines):
        card = tk.Frame(parent, bg=C_SURFACE, highlightthickness=1, highlightbackground=C_BORDER, padx=14, pady=12)
        card.grid(row=0, column=col, sticky="nsew", padx=4)

        hdr = tk.Frame(card, bg=C_SURFACE)
        hdr.pack(fill=tk.X, pady=(0, 8))
        tk.Label(hdr, text=f"{icon}  {title}", font=('Segoe UI', 9, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(side=tk.LEFT)

        if not hasattr(self, '_metric_labels'):
            self._metric_labels = {}

        for lbl_name, default_val, key in lines:
            row = tk.Frame(card, bg=C_SURFACE)
            row.pack(fill=tk.X, pady=2)
            tk.Label(row, text=lbl_name, font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE).pack(side=tk.LEFT)
            val_lbl = tk.Label(row, text=default_val, font=('Segoe UI', 8, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE)
            val_lbl.pack(side=tk.RIGHT)
            self._metric_labels[key] = val_lbl

        return card

    # --------------------------------------------------------------------------
    # TAB 2: LOGS & FEED DE CONSULTAS
    # --------------------------------------------------------------------------
    def _build_logs_tab(self):
        # Barra de Ferramentas dos Logs
        toolbar = tk.Frame(self.page_logs, bg=C_BG_APP)
        toolbar.pack(fill=tk.X, pady=(4, 8))

        # Campo de Busca com padding ergonômico
        search_box = tk.Frame(toolbar, bg=C_SURFACE_INPUT, highlightthickness=1, highlightbackground=C_BORDER)
        search_box.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 8))

        tk.Label(search_box, text=" 🔍 ", font=('Segoe UI', 9), fg=C_TEXT_MUTED, bg=C_SURFACE_INPUT).pack(side=tk.LEFT)
        self.var_log_search = tk.StringVar()
        self.var_log_search.trace_add("write", lambda *args: self._filter_logs())
        self.ent_log_search = tk.Entry(
            search_box,
            textvariable=self.var_log_search,
            bg=C_SURFACE_INPUT,
            fg=C_TEXT_MAIN,
            insertbackground=C_TEXT_MAIN,
            relief=tk.FLAT,
            font=('Segoe UI', 9)
        )
        self.ent_log_search.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 6), pady=6)

        btn_clear_search = tk.Button(
            search_box,
            text="✕",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MUTED,
            bg=C_SURFACE_INPUT,
            activeforeground=C_TEXT_MAIN,
            activebackground=C_SURFACE_INPUT,
            relief=tk.FLAT,
            cursor="hand2",
            command=lambda: self.var_log_search.set("")
        )
        btn_clear_search.pack(side=tk.RIGHT, padx=4)

        # Botão Limpar Visualização
        btn_clear_view = tk.Button(
            toolbar,
            text="Limpar",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MAIN,
            bg=C_SURFACE,
            activebackground=C_SURFACE_HOVER,
            relief=tk.FLAT,
            padx=12,
            pady=6,
            cursor="hand2",
            command=self._clear_logs_view
        )
        btn_clear_view.pack(side=tk.LEFT, padx=4)

        # Botão Copiar Logs
        btn_copy = tk.Button(
            toolbar,
            text="Copiar",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MAIN,
            bg=C_SURFACE,
            activebackground=C_SURFACE_HOVER,
            relief=tk.FLAT,
            padx=12,
            pady=6,
            cursor="hand2",
            command=self._copy_logs_to_clipboard
        )
        btn_copy.pack(side=tk.LEFT, padx=4)

        # Botão Bloco de Notas
        btn_notepad = tk.Button(
            toolbar,
            text="Abrir Arquivo",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MAIN,
            bg=C_SURFACE,
            activebackground=C_SURFACE_HOVER,
            relief=tk.FLAT,
            padx=12,
            pady=6,
            cursor="hand2",
            command=self._open_logs_in_notepad
        )
        btn_notepad.pack(side=tk.LEFT, padx=4)

        # Toggle Auto-scroll
        self.var_autoscroll = tk.BooleanVar(value=True)
        chk_scroll = tk.Checkbutton(
            toolbar,
            text="Auto-rolar",
            variable=self.var_autoscroll,
            font=('Segoe UI', 8),
            fg=C_TEXT_MUTED,
            bg=C_BG_APP,
            selectcolor=C_SURFACE,
            activebackground=C_BG_APP,
            activeforeground=C_TEXT_MAIN
        )
        chk_scroll.pack(side=tk.RIGHT, padx=6)

        # Console de Logs com Tags Coloridas
        console_frame = tk.Frame(self.page_logs, bg="#070b12", highlightthickness=1, highlightbackground=C_BORDER)
        console_frame.pack(fill=tk.BOTH, expand=True)

        self.txt_logs = tk.Text(
            console_frame,
            bg="#070b12",
            fg="#e2e8f0",
            font=('Consolas', 9),
            relief=tk.FLAT,
            wrap=tk.WORD,
            insertbackground="#e2e8f0"
        )
        scroll_y = tk.Scrollbar(console_frame, orient=tk.VERTICAL, command=self.txt_logs.yview)
        self.txt_logs.configure(yscrollcommand=scroll_y.set)

        scroll_y.pack(side=tk.RIGHT, fill=tk.Y)
        self.txt_logs.pack(side=tk.LEFT, fill=tk.BOTH, expand=True, padx=6, pady=6)

        # Configurar tags de coloração de log
        self.txt_logs.tag_configure("ERROR", foreground="#ef4444")
        self.txt_logs.tag_configure("WARN", foreground="#f59e0b")
        self.txt_logs.tag_configure("QUERY", foreground="#38bdf8")
        self.txt_logs.tag_configure("SUCCESS", foreground="#10b981")
        self.txt_logs.tag_configure("TIMESTAMP", foreground="#64748b")

        self._log_file_pos = 0

    # --------------------------------------------------------------------------
    # TAB 3: CONFIGURAÇÕES
    # --------------------------------------------------------------------------
    def _build_config_tab(self):
        # Formulário dentro de um frame scrollável ou com grid organizado
        cfg_container = tk.Frame(self.page_config, bg=C_BG_APP)
        cfg_container.pack(fill=tk.BOTH, expand=True)

        self.cfg_data = load_agent_env()

        # Banner de Presets Rápidos
        preset_box = tk.Frame(cfg_container, bg=C_SURFACE, highlightthickness=1, highlightbackground=C_BORDER, padx=14, pady=10)
        preset_box.pack(fill=tk.X, pady=(4, 10))

        tk.Label(preset_box, text="Alternador Rápido de Ambiente (1-Clique):", font=('Segoe UI', 9, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(side=tk.LEFT, padx=(0, 12))

        btn_preset_cloud = tk.Button(
            preset_box,
            text="☁️ Nuvem (Render)",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MAIN,
            bg="#1e293b",
            activebackground=C_SURFACE_HOVER,
            relief=tk.FLAT,
            padx=12,
            pady=6,
            cursor="hand2",
            command=lambda: self.var_cfg_gateway.set("wss://voronapi.onrender.com/agent-tunnel")
        )
        btn_preset_cloud.pack(side=tk.LEFT, padx=4)

        btn_preset_local = tk.Button(
            preset_box,
            text="💻 Localhost (3001)",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MAIN,
            bg="#1e293b",
            activebackground=C_SURFACE_HOVER,
            relief=tk.FLAT,
            padx=12,
            pady=6,
            cursor="hand2",
            command=lambda: self.var_cfg_gateway.set("ws://localhost:3001/agent-tunnel")
        )
        btn_preset_local.pack(side=tk.LEFT, padx=4)

        # Seção 1: Banco Firebird
        fb_section = tk.Frame(cfg_container, bg=C_SURFACE, highlightthickness=1, highlightbackground=C_BORDER, padx=16, pady=12)
        fb_section.pack(fill=tk.X, pady=(0, 10))

        tk.Label(fb_section, text="Banco de Dados Firebird (ERP TGA)", font=('Segoe UI', 10, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(anchor='w', pady=(0, 8))

        # Caminho do banco
        p_row = tk.Frame(fb_section, bg=C_SURFACE)
        p_row.pack(fill=tk.X, pady=3)
        tk.Label(p_row, text="Caminho (.FDB / .TGA):", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, width=22, anchor='w').pack(side=tk.LEFT)
        self.var_cfg_dbpath = tk.StringVar(value=self.cfg_data.get("FIREBIRD_DATABASE", ""))
        ent_dbpath = tk.Entry(p_row, textvariable=self.var_cfg_dbpath, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8))
        ent_dbpath.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 8), pady=4)
        btn_browse = tk.Button(p_row, text="Procurar...", font=('Segoe UI', 8), fg=C_TEXT_MAIN, bg="#1e293b", relief=tk.FLAT, padx=10, pady=4, cursor="hand2", command=self._browse_database_file)
        btn_browse.pack(side=tk.RIGHT)

        # Host e Porta
        hp_row = tk.Frame(fb_section, bg=C_SURFACE)
        hp_row.pack(fill=tk.X, pady=3)
        tk.Label(hp_row, text="Host / IP:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, width=22, anchor='w').pack(side=tk.LEFT)
        self.var_cfg_host = tk.StringVar(value=self.cfg_data.get("FIREBIRD_HOST", "127.0.0.1"))
        tk.Entry(hp_row, textvariable=self.var_cfg_host, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8), width=18).pack(side=tk.LEFT, pady=4)

        tk.Label(hp_row, text="Porta:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, padx=12).pack(side=tk.LEFT)
        self.var_cfg_port = tk.StringVar(value=self.cfg_data.get("FIREBIRD_PORT", "3050"))
        tk.Entry(hp_row, textvariable=self.var_cfg_port, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8), width=8).pack(side=tk.LEFT, pady=4)

        # Usuário e Senha
        up_row = tk.Frame(fb_section, bg=C_SURFACE)
        up_row.pack(fill=tk.X, pady=3)
        tk.Label(up_row, text="Usuário:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, width=22, anchor='w').pack(side=tk.LEFT)
        self.var_cfg_user = tk.StringVar(value=self.cfg_data.get("FIREBIRD_USER", "SYSDBA"))
        tk.Entry(up_row, textvariable=self.var_cfg_user, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8), width=18).pack(side=tk.LEFT, pady=4)

        tk.Label(up_row, text="Senha:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, padx=12).pack(side=tk.LEFT)
        self.var_cfg_pass = tk.StringVar(value=self.cfg_data.get("FIREBIRD_PASSWORD", "masterkey"))
        self.ent_cfg_pass = tk.Entry(up_row, textvariable=self.var_cfg_pass, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8), width=16, show="*")
        self.ent_cfg_pass.pack(side=tk.LEFT, pady=4)

        self.var_show_pass = tk.BooleanVar(value=False)
        chk_show = tk.Checkbutton(
            up_row,
            text="Exibir",
            variable=self.var_show_pass,
            font=('Segoe UI', 8),
            fg=C_TEXT_MUTED,
            bg=C_SURFACE,
            selectcolor=C_SURFACE_INPUT,
            activebackground=C_SURFACE,
            activeforeground=C_TEXT_MAIN,
            command=self._toggle_show_pass
        )
        chk_show.pack(side=tk.LEFT, padx=8)

        # Botão Testar Banco Inline
        fb_actions = tk.Frame(fb_section, bg=C_SURFACE)
        fb_actions.pack(fill=tk.X, pady=(6, 0))
        btn_test_fb = tk.Button(
            fb_actions,
            text="Testar Conexão Firebird",
            font=('Segoe UI', 8, 'bold'),
            fg=C_TEXT_MAIN,
            bg="#1e293b",
            activebackground=C_SURFACE_HOVER,
            relief=tk.FLAT,
            padx=12,
            pady=6,
            cursor="hand2",
            command=self._test_firebird_inline
        )
        btn_test_fb.pack(side=tk.LEFT)
        self.lbl_fb_test_res = tk.Label(fb_actions, text="", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE)
        self.lbl_fb_test_res.pack(side=tk.LEFT, padx=12)

        # Seção 2: Nuvem & Gateway
        cloud_section = tk.Frame(cfg_container, bg=C_SURFACE, highlightthickness=1, highlightbackground=C_BORDER, padx=16, pady=12)
        cloud_section.pack(fill=tk.X, pady=(0, 10))

        tk.Label(cloud_section, text="Conexão com Gateway & Identificação", font=('Segoe UI', 10, 'bold'), fg=C_TEXT_MAIN, bg=C_SURFACE).pack(anchor='w', pady=(0, 8))

        gw_row = tk.Frame(cloud_section, bg=C_SURFACE)
        gw_row.pack(fill=tk.X, pady=3)
        tk.Label(gw_row, text="URL do Gateway:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, width=22, anchor='w').pack(side=tk.LEFT)
        self.var_cfg_gateway = tk.StringVar(value=self.cfg_data.get("CLOUD_GATEWAY_URL", "wss://voronapi.onrender.com/agent-tunnel"))
        tk.Entry(gw_row, textvariable=self.var_cfg_gateway, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8)).pack(side=tk.LEFT, fill=tk.X, expand=True, pady=4)

        comp_row = tk.Frame(cloud_section, bg=C_SURFACE)
        comp_row.pack(fill=tk.X, pady=3)
        tk.Label(comp_row, text="ID da Empresa:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, width=22, anchor='w').pack(side=tk.LEFT)
        self.var_cfg_company = tk.StringVar(value=self.cfg_data.get("COMPANY_ID", "empresa-piloto-001"))
        tk.Entry(comp_row, textvariable=self.var_cfg_company, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8), width=32).pack(side=tk.LEFT, pady=4)

        tok_row = tk.Frame(cloud_section, bg=C_SURFACE)
        tok_row.pack(fill=tk.X, pady=3)
        tk.Label(tok_row, text="Token do Agente:", font=('Segoe UI', 8), fg=C_TEXT_MUTED, bg=C_SURFACE, width=22, anchor='w').pack(side=tk.LEFT)
        self.var_cfg_token = tk.StringVar(value=self.cfg_data.get("AGENT_TOKEN", "token-secreto-agente-001"))
        tk.Entry(tok_row, textvariable=self.var_cfg_token, bg=C_SURFACE_INPUT, fg=C_TEXT_MAIN, insertbackground=C_TEXT_MAIN, relief=tk.FLAT, font=('Segoe UI', 8), width=32).pack(side=tk.LEFT, pady=4)

        # Rodapé de Ações de Configuração (Salvar e Reiniciar)
        cfg_footer = tk.Frame(cfg_container, bg=C_BG_APP)
        cfg_footer.pack(fill=tk.X, pady=6)

        self.btn_save_settings = tk.Button(
            cfg_footer,
            text="💾 Salvar Configurações e Reiniciar Agente",
            font=('Segoe UI', 9, 'bold'),
            fg="#ffffff",
            bg=C_GREEN,
            activebackground="#059669",
            activeforeground="#ffffff",
            relief=tk.FLAT,
            padx=18,
            pady=10,
            cursor="hand2",
            command=self._save_and_restart
        )
        self.btn_save_settings.pack(side=tk.RIGHT)

        self.lbl_save_status = tk.Label(cfg_footer, text="", font=('Segoe UI', 8, 'italic'), fg=C_TEXT_MUTED, bg=C_BG_APP)
        self.lbl_save_status.pack(side=tk.RIGHT, padx=16)

    def _toggle_show_pass(self):
        if self.var_show_pass.get():
            self.ent_cfg_pass.configure(show="")
        else:
            self.ent_cfg_pass.configure(show="*")

    def _browse_database_file(self):
        curr = self.var_cfg_dbpath.get()
        init_dir = os.path.dirname(curr) if curr and os.path.exists(os.path.dirname(curr)) else "C:\\"
        f = filedialog.askopenfilename(
            title="Selecione o arquivo do banco de dados Firebird",
            initialdir=init_dir,
            filetypes=[
                ("Bancos Firebird / TGA", "*.fdb;*.tga;*.gdb"),
                ("Firebird Database (*.fdb)", "*.fdb"),
                ("TGA Database (*.tga)", "*.tga"),
                ("Todos os arquivos (*.*)", "*.*")
            ]
        )
        if f:
            self.var_cfg_dbpath.set(os.path.normpath(f))

    def _test_firebird_inline(self):
        self.lbl_fb_test_res.configure(text="Testando conexão...", fg=C_AMBER)

        def worker():
            cfg = {
                "FIREBIRD_HOST": self.var_cfg_host.get().strip(),
                "FIREBIRD_PORT": self.var_cfg_port.get().strip(),
                "FIREBIRD_DATABASE": self.var_cfg_dbpath.get().strip(),
                "FIREBIRD_USER": self.var_cfg_user.get().strip(),
                "FIREBIRD_PASSWORD": self.var_cfg_pass.get().strip(),
            }
            try:
                from firebird.driver import connect
                dsn = f"{cfg['FIREBIRD_HOST']}/{cfg['FIREBIRD_PORT']}:{cfg['FIREBIRD_DATABASE'].replace(chr(92), '/')}"
                with connect(dsn, user=cfg['FIREBIRD_USER'], password=cfg['FIREBIRD_PASSWORD']) as con:
                    cur = con.cursor()
                    cur.execute("SELECT 1 FROM RDB$DATABASE")
                    self.after(0, lambda: self.lbl_fb_test_res.configure(text="✓ Conexão Firebird estabelecida com sucesso!", fg=C_GREEN))
            except Exception as e:
                err = str(e)
                self.after(0, lambda: self.lbl_fb_test_res.configure(text=f"✗ Falha: {err[:60]}...", fg=C_RED))

        threading.Thread(target=worker, daemon=True).start()

    def _save_and_restart(self):
        new_cfg = {
            "FIREBIRD_HOST": self.var_cfg_host.get().strip(),
            "FIREBIRD_PORT": self.var_cfg_port.get().strip(),
            "FIREBIRD_DATABASE": self.var_cfg_dbpath.get().strip(),
            "FIREBIRD_USER": self.var_cfg_user.get().strip(),
            "FIREBIRD_PASSWORD": self.var_cfg_pass.get().strip(),
            "COMPANY_ID": self.var_cfg_company.get().strip(),
            "AGENT_TOKEN": self.var_cfg_token.get().strip(),
            "CLOUD_GATEWAY_URL": self.var_cfg_gateway.get().strip(),
        }

        # Auto-correção de protocolo ws/wss
        gw = new_cfg["CLOUD_GATEWAY_URL"]
        if gw.startswith("ws://") and not any(h in gw for h in ["localhost", "127.0.0.1"]):
            new_cfg["CLOUD_GATEWAY_URL"] = "wss://" + gw[5:]
            self.var_cfg_gateway.set(new_cfg["CLOUD_GATEWAY_URL"])
        elif gw.startswith("wss://") and any(h in gw for h in ["localhost", "127.0.0.1"]):
            new_cfg["CLOUD_GATEWAY_URL"] = "ws://" + gw[6:]
            self.var_cfg_gateway.set(new_cfg["CLOUD_GATEWAY_URL"])

        save_agent_env(new_cfg)
        self.lbl_save_status.configure(text="Configurações salvas. Reiniciando agente...", fg=C_AMBER)

        def worker():
            self.controller.restart_process()
            time.sleep(2)
            self.controller.update_health_cycle()
            self.after(0, lambda: self.lbl_save_status.configure(text="✓ Agente reiniciado e operando com novas configurações!", fg=C_GREEN))

        threading.Thread(target=worker, daemon=True).start()

    # --------------------------------------------------------------------------
    # CONTROLES GERAIS E ATUALIZAÇÃO ASSÍNCRONA
    # --------------------------------------------------------------------------
    def _toggle_pause(self):
        if self.controller.is_paused:
            self.controller.resume_agent()
            self.btn_pause_toggle.configure(text="⏸ Pausar Agente")
        else:
            self.controller.pause_agent()
            self.btn_pause_toggle.configure(text="▶️ Iniciar Agente")
        self._update_ui_state()

    def _run_full_diagnostic(self):
        self.btn_run_diagnostic.configure(state=tk.DISABLED, text="Testando conexões...")
        self.lbl_diag_feedback.configure(text="Executando testes em paralelo...", fg=C_AMBER)

        def worker():
            self.controller.update_health_cycle()
            ok_fb, msg_fb = self.controller.test_firebird_connection()
            def done():
                self.btn_run_diagnostic.configure(state=tk.NORMAL, text="🔄 Testar Todas as Conexões Agora")
                status_sum = "✓ Conexões verificadas com sucesso!" if (self.controller.is_connected and ok_fb) else "⚠️ Alertas encontrados no diagnóstico."
                self.lbl_diag_feedback.configure(text=status_sum, fg=C_GREEN if (self.controller.is_connected and ok_fb) else C_AMBER)
                self._update_ui_state()
            self.after(0, done)

        threading.Thread(target=worker, daemon=True).start()

    def _ui_health_poll(self):
        self._update_ui_state()
        self.after(2500, self._ui_health_poll)

    def _update_ui_state(self):
        # Atualiza Status Pill do Header
        color_map = {
            "green": (C_GREEN, "Online (Túnel Conectado)"),
            "yellow": (C_AMBER, self.controller.status_text),
            "red": (C_RED, "Desconectado"),
            "gray": (C_GRAY, "Agente Pausado"),
        }
        badge_color, badge_text = color_map.get(self.controller.status_badge, (C_AMBER, self.controller.status_text))
        self.lbl_status_dot.configure(fg=badge_color)
        self.lbl_status_text.configure(text=badge_text)

        # Atualiza Botão de Pausar / Iniciar
        if self.controller.is_paused:
            self.btn_pause_toggle.configure(text="▶️ Iniciar Agente")
        else:
            self.btn_pause_toggle.configure(text="⏸ Pausar Agente")

        # Atualiza Cards de Métricas
        if hasattr(self, '_metric_labels'):
            # Card Tunnel
            t_status = "Online (Conectado)" if self.controller.is_connected else "Conectando..." if self.controller.is_backend_reachable else "Offline"
            self._metric_labels["card_tunnel_status"].configure(text=t_status, fg=C_GREEN if self.controller.is_connected else C_AMBER)
            short_url = self.controller.backend_url.replace("https://", "").replace("http://", "")
            self._metric_labels["card_tunnel_url"].configure(text=short_url[:22])
            lat = f"{self.controller.gateway_latency_ms} ms" if self.controller.gateway_latency_ms else "-- ms"
            self._metric_labels["card_tunnel_latency"].configure(text=lat)

            # Card Firebird
            fb_stat = self.controller.firebird_status
            self._metric_labels["card_fb_status"].configure(text=fb_stat, fg=C_GREEN if "Online" in fb_stat else C_AMBER)
            sales = f"{self.controller.firebird_sales_count:,}" if self.controller.firebird_sales_count is not None else "--"
            self._metric_labels["card_fb_sales"].configure(text=sales)
            self._metric_labels["card_fb_last"].configure(text=str(self.controller.firebird_last_sale or "--"))

            # Card Agente
            mode_str, pid_str, uptime_str, is_act = self.controller.get_agent_process_info()
            self._metric_labels["card_ag_mode"].configure(
                text=mode_str,
                fg=C_GREEN if is_act else C_AMBER if mode_str == "Pausado" else C_RED
            )
            self._metric_labels["card_ag_uptime"].configure(text=uptime_str)
            self._metric_labels["card_ag_pid"].configure(text=f"v{self.controller.version} • PID {pid_str}")

            upd = self.controller.update_info or {}
            last_upd = upd.get("last_updated_display", "Instalação inicial")
            last_chk = upd.get("last_checked_display", "Aguardando...")
            state_txt = upd.get("update_state_text", "Pendente")
            upd_color = C_AMBER if upd.get("has_update") else C_RED if upd.get("last_update_result") in ("rollback", "failed") else C_TEXT_MAIN

            if "card_ag_last_update" in self._metric_labels:
                self._metric_labels["card_ag_last_update"].configure(
                    text=last_upd,
                    fg=C_GREEN if upd.get("last_update_result") == "success" else upd_color
                )
            if "card_ag_last_check" in self._metric_labels:
                self._metric_labels["card_ag_last_check"].configure(
                    text=f"{last_chk} • {state_txt}",
                    fg=C_AMBER if upd.get("has_update") else C_TEXT_MUTED
                )
            if hasattr(self, "lbl_hdr_subtitle"):
                self.lbl_hdr_subtitle.configure(text=f"Agente v{self.controller.version} • Tray v{TRAY_APP_VERSION}")

    def _ui_logs_poll(self):
        log_path = os.path.join(LOGS_DIR, "agent.log")
        if os.path.exists(log_path):
            try:
                with open(log_path, 'r', encoding='utf-8', errors='replace') as f:
                    f.seek(self._log_file_pos)
                    lines = f.readlines()
                    self._log_file_pos = f.tell()

                    if lines:
                        self.txt_logs.configure(state=tk.NORMAL)
                        for line in lines:
                            tags = []
                            if "ERROR" in line or "Error" in line:
                                tags.append("ERROR")
                            elif "WARN" in line or "Warning" in line:
                                tags.append("WARN")
                            elif "QUERY" in line or "SELECT" in line:
                                tags.append("QUERY")
                            elif "Online" in line or "conectado" in line.lower():
                                tags.append("SUCCESS")

                            self.txt_logs.insert(tk.END, line, tuple(tags))

                        if self.var_autoscroll.get():
                            self.txt_logs.see(tk.END)
                        self.txt_logs.configure(state=tk.DISABLED)
            except Exception:
                pass

        self.after(1000, self._ui_logs_poll)

    def _filter_logs(self):
        query = self.var_log_search.get().strip().lower()
        self.txt_logs.tag_remove("HIGHLIGHT", "1.0", tk.END)
        if not query:
            return

        self.txt_logs.tag_configure("HIGHLIGHT", background="#3b82f6", foreground="#ffffff")
        start = "1.0"
        while True:
            pos = self.txt_logs.search(query, start, stopindex=tk.END, nocase=True)
            if not pos:
                break
            end = f"{pos}+{len(query)}c"
            self.txt_logs.tag_add("HIGHLIGHT", pos, end)
            start = end

    def _clear_logs_view(self):
        self.txt_logs.configure(state=tk.NORMAL)
        self.txt_logs.delete("1.0", tk.END)
        self.txt_logs.configure(state=tk.DISABLED)

    def _copy_logs_to_clipboard(self):
        content = self.txt_logs.get("1.0", tk.END)
        self.clipboard_clear()
        self.clipboard_append(content)
        messagebox.showinfo("Voron Logs", "Logs copiados para a área de transferência.")

    def _open_logs_in_notepad(self):
        log_path = os.path.join(LOGS_DIR, "agent.log")
        if not os.path.exists(log_path):
            with open(log_path, 'w', encoding='utf-8') as f:
                f.write("Log do Voron Agente iniciado.\n")
        subprocess.Popen(["notepad.exe", log_path])

    def hide_to_tray(self):
        self.withdraw()
        if self.on_hide_callback:
            self.on_hide_callback()

    def show_from_tray(self):
        self.deiconify()
        try:
            self.state('normal')
        except Exception:
            pass
        self.lift()
        self.focus_force()

# ==============================================================================
# INTEGRAÇÃO COM TRAY E CICLO PRINCIPAL
# ==============================================================================

TRAY_IPC_PORT = 3058

class UnifiedVoronApp:
    def __init__(self):
        self.controller = AgentController()
        self.icon = None
        self._stop_event = threading.Event()
        self.window = None
        self._ipc_sock = None
        self._tray_only_exit = False
        self._tray_swap_started = False

    def _build_tray_menu(self):
        return Menu(
            item(lambda text: f"Voron v{self.controller.version}: {self.controller.status_text}", lambda: None, enabled=False),
            item(lambda text: f"Atualizado: {self.controller.update_info.get('last_updated_display', 'Instalação inicial')}", lambda: None, enabled=False),
            Menu.SEPARATOR,
            item("Abrir Painel do Voron", self.show_window, default=True),
            Menu.SEPARATOR,
            item("Pausar Agente", self.toggle_pause, visible=lambda item: not self.controller.is_paused),
            item("Iniciar Agente", self.toggle_pause, visible=lambda item: self.controller.is_paused),
            item("Reiniciar Agente", self.restart_agent),
            Menu.SEPARATOR,
            item("Sair do Voron", self.quit_app)
        )

    def show_window(self, icon=None, item=None):
        if self.window:
            self.window.after(0, self.window.show_from_tray)

    def toggle_pause(self, icon=None, item=None):
        if self.controller.is_paused:
            self.controller.resume_agent()
        else:
            self.controller.pause_agent()
        self.update_tray_icon()

    def restart_agent(self, icon=None, item=None):
        def worker():
            self.controller.restart_process()
            self.controller.update_health_cycle()
            self.update_tray_icon()
        threading.Thread(target=worker, daemon=True).start()

    def update_tray_icon(self):
        if self.icon:
            try:
                badge = self.controller.status_badge
                self.icon.icon = get_tray_icon(badge)
                last_upd = self.controller.update_info.get("last_updated_display", "Instalação inicial")
                title = f"Voron v{self.controller.version} — {self.controller.status_text}\nAtualizado: {last_upd}"
                self.icon.title = title[:127]
            except Exception:
                pass

    def _check_pending_tray_update(self):
        if self._tray_swap_started or not getattr(sys, "frozen", False):
            return
        try:
            if os.path.exists(PENDING_TRAY_EXE):
                age_sec = time.time() - os.path.getmtime(PENDING_TRAY_EXE)
                size_bytes = os.path.getsize(PENDING_TRAY_EXE)
                if age_sec > 2.0 and size_bytes > 1024 * 1024:
                    log_tray("Detectado VoronTray.exe pendente em updates/pending. Iniciando self-update seguro...")
                    self._schedule_pending_tray_swap()
        except Exception as e:
            log_tray(f"Aviso ao verificar update pendente do Tray: {e}")

    def _schedule_pending_tray_swap(self):
        if self._tray_swap_started:
            return
        if not getattr(sys, "frozen", False):
            log_tray("Self-update do Tray ignorado (execucao nao-compilada).")
            return
        if not os.path.exists(PENDING_TRAY_EXE):
            log_tray("Self-update do Tray cancelado: updates/pending/VoronTray.exe nao encontrado.")
            return

        self._tray_swap_started = True
        current_pid = os.getpid()
        target_exe = os.path.abspath(sys.executable)
        swap_script = os.path.join(PENDING_TRAY_DIR, "swap-tray.ps1")

        ps_content = f"""
$ErrorActionPreference = 'SilentlyContinue'
$oldPid = {current_pid}
$pendingExe = '{PENDING_TRAY_EXE.replace("'", "''")}'
$targetExe = '{target_exe.replace("'", "''")}'
$baseDir = '{AGENT_DIR.replace("'", "''")}'
$metaPath = '{PENDING_TRAY_META.replace("'", "''")}'
$statusPath = '{UPDATE_STATUS_PATH.replace("'", "''")}'
$pendingDir = '{PENDING_TRAY_DIR.replace("'", "''")}'

for ($i = 0; $i -lt 30; $i++) {{
    if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {{ break }}
    Start-Sleep -Milliseconds 500
}}
Start-Sleep -Milliseconds 500

if (Test-Path $pendingExe) {{
    if (Test-Path $targetExe) {{
        Copy-Item -Path $targetExe -Destination "$targetExe.bak" -Force -ErrorAction SilentlyContinue
    }}
    Move-Item -Path $pendingExe -Destination $targetExe -Force

    $existing = @{{}}
    if (Test-Path $statusPath) {{
        try {{
            $obj = (Get-Content -Path $statusPath -Raw -Encoding UTF8) | ConvertFrom-Json
            foreach ($prop in $obj.PSObject.Properties) {{ $existing[$prop.Name] = $prop.Value }}
        }} catch {{}}
    }}
    if (Test-Path $metaPath) {{
        try {{
            $meta = (Get-Content -Path $metaPath -Raw -Encoding UTF8) | ConvertFrom-Json
            if ($meta.trayVersion) {{ $existing['trayVersion'] = [string]$meta.trayVersion }}
            if ($meta.traySha256) {{ $existing['traySha256'] = [string]$meta.traySha256 }}
            $existing['lastUpdatedAt'] = (Get-Date).ToUniversalTime().ToString('o')
            $existing['lastUpdateResult'] = 'success'
        }} catch {{}}
    }}
    try {{
        $json = $existing | ConvertTo-Json -Depth 5
        $tmpFile = "$statusPath.tmp"
        [System.IO.File]::WriteAllText($tmpFile, $json, [System.Text.UTF8Encoding]::new($false))
        Move-Item -Path $tmpFile -Destination $statusPath -Force
    }} catch {{}}
}}

if (Test-Path $targetExe) {{
    Start-Process -FilePath $targetExe -ArgumentList '--tray' -WorkingDirectory $baseDir
}}
Start-Sleep -Seconds 2
Remove-Item -Path $pendingDir -Recurse -Force -ErrorAction SilentlyContinue
"""
        try:
            os.makedirs(PENDING_TRAY_DIR, exist_ok=True)
            with open(swap_script, "w", encoding="utf-8") as f:
                f.write(ps_content)

            subprocess.Popen(
                ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", swap_script],
                cwd=AGENT_DIR,
                creationflags=subprocess.CREATE_NO_WINDOW
            )
            log_tray("Script swap-tray.ps1 disparado na sessao do usuario. Fechando apenas o VoronTray...")
            self.quit_tray_only()
        except Exception as e:
            self._tray_swap_started = False
            log_tray(f"Erro ao agendar self-update do Tray: {e}")

    def background_health_loop(self):
        while not self._stop_event.is_set():
            try:
                self.controller.update_health_cycle()
                self.update_tray_icon()
                self._check_pending_tray_update()
            except Exception as e:
                log_tray(f"Erro no ciclo de saúde: {e}")
            time.sleep(3)

    def _ipc_listener_loop(self):
        while not self._stop_event.is_set() and self._ipc_sock:
            try:
                conn, _ = self._ipc_sock.accept()
                with conn:
                    data = conn.recv(128).decode('utf-8', errors='ignore').strip()
                    if "SHOW" in data:
                        self.show_window()
                    elif "APPLY_TRAY_UPDATE" in data:
                        log_tray("Comando APPLY_TRAY_UPDATE recebido via IPC.")
                        if getattr(sys, "frozen", False) and os.path.exists(PENDING_TRAY_EXE):
                            try:
                                conn.sendall(b"OK\n")
                            except Exception:
                                pass
                            threading.Thread(target=self._schedule_pending_tray_swap, daemon=True).start()
                        else:
                            try:
                                conn.sendall(b"IGNORED\n")
                            except Exception:
                                pass
            except Exception:
                if self._stop_event.is_set():
                    break

    def quit_tray_only(self):
        log_tray("Encerrando somente a interface VoronTray (mantendo o Agente Node ativo)...")
        self._tray_only_exit = True
        self._stop_event.set()

        if self._ipc_sock:
            try:
                self._ipc_sock.close()
            except Exception:
                pass
            self._ipc_sock = None

        if self.icon:
            try:
                self.icon.stop()
            except Exception:
                pass

        if self.window:
            try:
                self.window.after(0, self.window.destroy)
            except Exception:
                pass

    def quit_app(self, icon=None, item=None):
        if self._tray_only_exit:
            self._stop_event.set()
            if self._ipc_sock:
                try:
                    self._ipc_sock.close()
                except Exception:
                    pass
                self._ipc_sock = None
            return

        log_tray("Encerrando aplicativo unificado do Voron...")
        self._stop_event.set()
        self.controller.stop_local_process()

        if self._ipc_sock:
            try:
                self._ipc_sock.close()
            except Exception:
                pass
            self._ipc_sock = None

        if self.icon:
            try:
                self.icon.stop()
            except Exception:
                pass

        if self.window:
            try:
                self.window.after(0, self.window.destroy)
            except Exception:
                pass

    def run(self):
        args = [a.lower() for a in sys.argv[1:]]
        is_explicit_show = any(a in ("--show", "--open", "/show", "/open") for a in args)
        is_autostart = any(a in ("--tray", "--minimized", "--hidden", "--autostart", "/tray", "/minimized") for a in args)
        start_hidden = not is_explicit_show

        # Controle de Instância Única da Bandeja (IPC local porta 3058)
        self._ipc_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            self._ipc_sock.bind(("127.0.0.1", TRAY_IPC_PORT))
            self._ipc_sock.listen(5)
        except OSError:
            # Já existe outra instância do VoronTray ativa na bandeja
            if not is_autostart:
                try:
                    with socket.create_connection(("127.0.0.1", TRAY_IPC_PORT), timeout=1.5) as client:
                        client.sendall(b"SHOW")
                except Exception:
                    pass
            log_tray("VoronTray já está em execução na bandeja. Instância secundária encerrada.")
            return

        log_tray(f"Inicializando UnifiedVoronApp v{TRAY_APP_VERSION} (start_hidden={start_hidden})...")
        sync_tray_version_to_status_file()
        self.controller.kill_stray_agent_processes()
        self.controller.start_local_process()
        self.controller.update_health_cycle()

        # Criação da Janela Tkinter na Thread Principal (oculta na bandeja por padrão)
        self.window = VoronMainWindow(
            controller=self.controller,
            start_hidden=start_hidden,
            on_hide_callback=None,
            on_quit_callback=self.quit_app
        )

        # Inicialização do Ícone na Bandeja via run_detached
        initial_title = f"Voron v{self.controller.version} — {self.controller.status_text}\nAtualizado: {self.controller.update_info.get('last_updated_display', 'Instalação inicial')}"
        self.icon = pystray.Icon(
            "voron_agent",
            get_tray_icon(self.controller.status_badge),
            title=initial_title[:127],
            menu=self._build_tray_menu()
        )
        self.icon.run_detached()

        # Inicia Thread de escuta IPC para reabertura da janela
        ipc_thread = threading.Thread(target=self._ipc_listener_loop, daemon=True)
        ipc_thread.start()

        # Inicia Thread de monitoramento de saúde em segundo plano
        health_thread = threading.Thread(target=self.background_health_loop, daemon=True)
        health_thread.start()

        # Loop Principal da Interface Gráfica
        try:
            self.window.mainloop()
        except KeyboardInterrupt:
            self.quit_app()
        except Exception as e:
            log_tray(f"Erro fatal no mainloop do Tkinter: {e}")
        finally:
            self.quit_app()

if __name__ == "__main__":
    try:
        app = UnifiedVoronApp()
        app.run()
    except Exception as e:
        log_tray(f"Erro crítico ao executar VoronTray: {e}")
