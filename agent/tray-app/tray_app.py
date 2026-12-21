import os
import sys
import time
import json
import re
import socket
import shutil
import ctypes
import urllib.request
import urllib.parse
import subprocess
import threading
import datetime
from PIL import Image, ImageTk, ImageDraw
import pystray
from pystray import MenuItem as item, Menu
import tkinter as tk
from tkinter import filedialog, messagebox
import customtkinter as ctk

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

TRAY_APP_VERSION = "3.3.1"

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
    has_any_update = bool(status.get("hasUpdate") or status.get("trayHasUpdate"))
    if last_result == "rollback":
        update_state_text = "Rollback"
    elif status.get("hasUpdate") and status.get("latestAvailable"):
        update_state_text = f"Nova v{status['latestAvailable']}"
    elif status.get("trayHasUpdate") and status.get("latestTrayAvailable"):
        update_state_text = f"Tray v{status['latestTrayAvailable']}"
    elif last_result == "failed" and has_any_update:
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
        "has_update": has_any_update,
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

    def check_remote_update_now(self):
        """Consulta manualmente o servidor por atualizacoes do Agente Node e VoronTray."""
        cfg = load_agent_env()
        gateway_url = cfg.get("CLOUD_GATEWAY_URL", "wss://voronapi.onrender.com/agent-tunnel").strip()
        company_id = cfg.get("COMPANY_ID", "empresa-piloto-001")
        agent_token = cfg.get("AGENT_TOKEN", "")

        if gateway_url.startswith("ws://") and not any(h in gateway_url for h in ["localhost", "127.0.0.1"]):
            gateway_url = "wss://" + gateway_url[5:]
        elif gateway_url.startswith("wss://") and any(h in gateway_url for h in ["localhost", "127.0.0.1"]):
            gateway_url = "ws://" + gateway_url[6:]

        http_url = gateway_url.replace("wss://", "https://").replace("ws://", "http://")
        base_url = http_url.split("/agent-tunnel")[0] if "/agent-tunnel" in http_url else self.backend_url

        current_ver = resolve_installed_agent_version()
        params = urllib.parse.urlencode({
            "current": current_ver,
            "trayCurrent": TRAY_APP_VERSION,
        })
        target_url = f"{base_url}/api/agent/update/version?{params}"

        try:
            req = urllib.request.Request(
                target_url,
                headers={
                    "User-Agent": f"VoronTray/{TRAY_APP_VERSION}",
                    "x-company-id": company_id,
                    "x-agent-token": agent_token,
                    "x-agent-version": current_ver,
                    "x-tray-version": TRAY_APP_VERSION,
                },
            )
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            latest = str(data.get("latest") or current_ver)
            has_update = bool(data.get("hasUpdate"))
            tray_has_update = bool(data.get("trayHasUpdate"))
            tray_info = data.get("tray") or {}
            now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")

            patch = {
                "lastCheckedAt": now_iso,
                "latestAvailable": latest,
                "hasUpdate": has_update,
                "trayHasUpdate": tray_has_update,
                "agentVersion": current_ver,
            }
            if tray_info.get("version"):
                patch["latestTrayAvailable"] = str(tray_info["version"])
            # Limpa resultado "failed" obsoleto se o agente ja esta atualizado
            if not has_update and not tray_has_update and read_update_status_file().get("lastUpdateResult") == "failed":
                patch["lastUpdateResult"] = None
            write_update_status_patch(patch)
            self.update_info = load_update_status_summary()
            self.version = self.update_info.get("agent_version", current_ver)

            if has_update or tray_has_update:
                parts = []
                if has_update:
                    parts.append(f"Agente v{latest}")
                if tray_has_update and tray_info.get("version"):
                    parts.append(f"Tray v{tray_info['version']}")
                return True, f"Nova versao disponivel ({', '.join(parts)}) — sera aplicada pelo agente."
            return True, f"Atualizado na ultima versao (v{current_ver})."
        except Exception as e:
            return False, f"Nao foi possivel verificar agora: {e}"

# ==============================================================================
# INTERFACE GRÁFICA UNIFICADA VORON (CUSTOMTKINTER — OBSIDIAN EMERALD)
# ==============================================================================

ctk.set_appearance_mode("dark")
ctk.set_default_color_theme("green")

# Paleta Oficial Voron Obsidian Emerald
C_BG_APP = "#090e0d"        # Fundo principal escuro com leve tom esmeralda
C_SURFACE = "#111917"       # Cartões e superfícies elevadas
C_SURFACE_ALT = "#16221f"   # Botões secundários e superfícies tonais
C_SURFACE_HOVER = "#1e2f2b" # Hover sutil em superfícies
C_INPUT_BG = "#0c1311"      # Fundo dos campos de entrada
C_BORDER = "#1e2d28"        # Contorno discreto de superfícies
C_INPUT_BORDER = "#273b35"  # Borda nítida de inputs
C_CONSOLE_BG = "#070c0b"    # Fundo do console de logs

C_TEXT_MAIN = "#f1f5f4"     # Texto primário
C_TEXT_MUTED = "#8ea39c"    # Texto secundário
C_TEXT_DIM = "#61756e"      # Notas discretas de rodapé

C_ACCENT = "#059669"        # Ação primária Voron (Esmeralda)
C_ACCENT_HOVER = "#047857"  # Hover da ação primária

C_GREEN = "#10b981"
C_GREEN_SOFT = "#0b281f"
C_GREEN_TEXT = "#34d399"

C_AMBER = "#f59e0b"
C_AMBER_SOFT = "#2a1f0a"
C_AMBER_TEXT = "#fbbf24"

C_RED = "#ef4444"
C_RED_SOFT = "#2c1215"
C_RED_TEXT = "#f87171"

C_GRAY = "#64748b"
C_GRAY_SOFT = "#1a2224"

FONT_FAMILY = "Segoe UI"


def enable_windows_dark_titlebar(window):
    """Ativa barra de título escura nativa no Windows 10/11 via DWM API."""
    if sys.platform != "win32":
        return
    try:
        window.update_idletasks()
        hwnd = ctypes.windll.user32.GetParent(window.winfo_id())
        if not hwnd:
            hwnd = window.winfo_id()
        value = ctypes.c_int(1)
        for attr in (20, 19):
            res = ctypes.windll.dwmapi.DwmSetWindowAttribute(
                hwnd, attr, ctypes.byref(value), ctypes.sizeof(value)
            )
            if res == 0:
                break
    except Exception:
        pass


def load_rounded_logo_pil(size=40):
    """Carrega a logo oficial com máscara squircle anti-aliased (sem quadrado branco duro)."""
    png = get_asset_path("voron_tray_online_64.png") or get_asset_path("voron_tray.png")
    if png and os.path.exists(png):
        try:
            scale = 4
            hi = size * scale
            raw = Image.open(png).convert("RGBA").resize((hi, hi), Image.Resampling.LANCZOS)
            mask = Image.new("L", (hi, hi), 0)
            draw = ImageDraw.Draw(mask)
            draw.rounded_rectangle((0, 0, hi - 1, hi - 1), radius=int(hi * 0.26), fill=255)
            out = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
            out.paste(raw, (0, 0), mask)
            return out.resize((size, size), Image.Resampling.LANCZOS)
        except Exception as e:
            log_tray(f"Aviso ao carregar logo arredondada: {e}")
    return create_fallback_voron_icon("green").resize((size, size), Image.Resampling.LANCZOS)


class VoronMainWindow(ctk.CTk):
    def __init__(self, controller: AgentController, start_hidden=True, on_hide_callback=None, on_quit_callback=None):
        super().__init__()
        if start_hidden:
            self.withdraw()

        self.controller = controller
        self.on_hide_callback = on_hide_callback
        self.on_quit_callback = on_quit_callback

        self.title("Voron — Agente Local")
        self.geometry("880x670")
        self.minsize(820, 630)
        self.configure(fg_color=C_BG_APP)

        # Intercepta clique no 'X' para minimizar silenciosamente na bandeja
        self.protocol("WM_DELETE_WINDOW", self.hide_to_tray)

        self._setup_window_icons()
        self._build_header()
        self._build_navigation_and_pages()
        self._apply_dark_titlebar()

        # Loops de atualização da interface
        self.after(900, self._ui_health_poll)
        self.after(600, self._ui_logs_poll)

    def _apply_dark_titlebar(self):
        enable_windows_dark_titlebar(self)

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

    # --------------------------------------------------------------------------
    # CABEÇALHO UNIFICADO
    # --------------------------------------------------------------------------
    def _build_header(self):
        header = ctk.CTkFrame(self, fg_color=C_SURFACE, corner_radius=0, height=72)
        header.pack(fill="x", side="top")
        header.pack_propagate(False)

        inner = ctk.CTkFrame(header, fg_color="transparent")
        inner.pack(fill="both", expand=True, padx=20, pady=12)

        # Esquerda: Logo squircle + Título + Versões
        left_box = ctk.CTkFrame(inner, fg_color="transparent")
        left_box.pack(side="left")

        logo_pil = load_rounded_logo_pil(40)
        self._hdr_logo = ctk.CTkImage(light_image=logo_pil, dark_image=logo_pil, size=(40, 40))
        ctk.CTkLabel(left_box, image=self._hdr_logo, text="").pack(side="left", padx=(0, 12))

        title_box = ctk.CTkFrame(left_box, fg_color="transparent")
        title_box.pack(side="left")
        ctk.CTkLabel(
            title_box,
            text="VORON",
            font=(FONT_FAMILY, 16, "bold"),
            text_color=C_TEXT_MAIN,
            height=20,
        ).pack(anchor="w")
        self.lbl_hdr_subtitle = ctk.CTkLabel(
            title_box,
            text=f"Agente v{self.controller.version}  •  Tray v{TRAY_APP_VERSION}",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_MUTED,
            height=16,
        )
        self.lbl_hdr_subtitle.pack(anchor="w", pady=(1, 0))

        # Direita: Status Pill + Reiniciar + Pausar/Iniciar
        right_box = ctk.CTkFrame(inner, fg_color="transparent")
        right_box.pack(side="right")

        self.status_pill_frame = ctk.CTkFrame(
            right_box,
            fg_color=C_AMBER_SOFT,
            corner_radius=999,
            height=34,
        )
        self.status_pill_frame.pack(side="left", padx=(0, 10))

        self.lbl_status_dot = ctk.CTkLabel(
            self.status_pill_frame,
            text="●",
            font=(FONT_FAMILY, 11, "bold"),
            text_color=C_AMBER,
            height=20,
        )
        self.lbl_status_dot.pack(side="left", padx=(12, 6), pady=6)

        self.lbl_status_text = ctk.CTkLabel(
            self.status_pill_frame,
            text="Iniciando...",
            font=(FONT_FAMILY, 12, "bold"),
            text_color=C_AMBER_TEXT,
            height=20,
        )
        self.lbl_status_text.pack(side="left", padx=(0, 14), pady=6)

        self.btn_restart = ctk.CTkButton(
            right_box,
            text="Reiniciar",
            width=86,
            height=36,
            corner_radius=10,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12, "bold"),
            command=self._restart_agent_ui,
        )
        self.btn_restart.pack(side="left", padx=(0, 8))

        self.btn_pause_toggle = ctk.CTkButton(
            right_box,
            text="Pausar",
            width=86,
            height=36,
            corner_radius=10,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            border_width=1,
            border_color=C_INPUT_BORDER,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12, "bold"),
            command=self._toggle_pause,
        )
        self.btn_pause_toggle.pack(side="left")

        # Separação sutil inferior por tom (1px apenas no header para ancorar o conteúdo)
        ctk.CTkFrame(self, fg_color=C_BORDER, height=1, corner_radius=0).pack(fill="x", side="top")

    # --------------------------------------------------------------------------
    # NAVEGAÇÃO SEGMENTADA E PÁGINAS
    # --------------------------------------------------------------------------
    def _build_navigation_and_pages(self):
        nav_wrap = ctk.CTkFrame(self, fg_color="transparent")
        nav_wrap.pack(fill="x", padx=20, pady=(14, 10))

        self.segmented_nav = ctk.CTkSegmentedButton(
            nav_wrap,
            values=["Visão Geral", "Logs", "Configurações"],
            height=38,
            corner_radius=10,
            font=(FONT_FAMILY, 12, "bold"),
            fg_color=C_SURFACE,
            selected_color=C_ACCENT,
            selected_hover_color=C_ACCENT_HOVER,
            unselected_color=C_SURFACE,
            unselected_hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MAIN,
            border_width=3,
            command=self._switch_tab,
        )
        self.segmented_nav.pack(side="left")

        self.content_container = ctk.CTkFrame(self, fg_color="transparent")
        self.content_container.pack(fill="both", expand=True, padx=20, pady=(0, 14))

        self.pages = {
            "Visão Geral": ctk.CTkFrame(self.content_container, fg_color="transparent"),
            "Logs": ctk.CTkFrame(self.content_container, fg_color="transparent"),
            "Configurações": ctk.CTkFrame(self.content_container, fg_color="transparent"),
        }

        self._build_dashboard_tab(self.pages["Visão Geral"])
        self._build_logs_tab(self.pages["Logs"])
        self._build_config_tab(self.pages["Configurações"])

        self.segmented_nav.set("Visão Geral")
        self._switch_tab("Visão Geral")

    def _switch_tab(self, tab_name):
        self.current_tab = tab_name
        for name, frame in self.pages.items():
            if name == tab_name:
                frame.pack(fill="both", expand=True)
            else:
                frame.pack_forget()

    # --------------------------------------------------------------------------
    # TAB 1: VISÃO GERAL (3 KPI CARDS + ATUALIZAÇÕES & DIAGNÓSTICO)
    # --------------------------------------------------------------------------
    def _build_dashboard_tab(self, parent):
        # Linha 1: 3 Cards KPI simétricos
        kpi_grid = ctk.CTkFrame(parent, fg_color="transparent")
        kpi_grid.pack(fill="x", pady=(4, 14))
        kpi_grid.columnconfigure(0, weight=1, uniform="kpi")
        kpi_grid.columnconfigure(1, weight=1, uniform="kpi")
        kpi_grid.columnconfigure(2, weight=1, uniform="kpi")

        self._kpi_widgets = {}
        self._create_kpi_card(
            kpi_grid,
            col=0,
            key_prefix="tunnel",
            title="Gateway WebSocket",
            default_value="Conectando",
            default_color=C_AMBER_TEXT,
            rows=[("Latência", "-- ms"), ("Endpoint", "voronapi.onrender.com")],
        )
        self._create_kpi_card(
            kpi_grid,
            col=1,
            key_prefix="fb",
            title="Banco Firebird",
            default_value="Não verificado",
            default_color=C_AMBER_TEXT,
            rows=[("Vendas TMOV", "--"), ("Última venda", "--")],
        )
        self._create_kpi_card(
            kpi_grid,
            col=2,
            key_prefix="ag",
            title="Agente Local",
            default_value=f"v{self.controller.version}",
            default_color=C_TEXT_MAIN,
            rows=[("Execução", "Supervisionado"), ("Uptime", "00h 00m 00s")],
        )

        # Linha 2: 2 Painéis simétricos (Atualizações Automáticas | Diagnóstico)
        lower_grid = ctk.CTkFrame(parent, fg_color="transparent")
        lower_grid.pack(fill="both", expand=True, pady=(0, 10))
        lower_grid.columnconfigure(0, weight=1, uniform="lower")
        lower_grid.columnconfigure(1, weight=1, uniform="lower")
        lower_grid.rowconfigure(0, weight=1)

        # Painel Esquerdo: Atualizações Automáticas
        upd_card = ctk.CTkFrame(lower_grid, fg_color=C_SURFACE, corner_radius=14)
        upd_card.grid(row=0, column=0, sticky="nsew", padx=(0, 7))

        ctk.CTkLabel(
            upd_card,
            text="Atualizações automáticas",
            font=(FONT_FAMILY, 14, "bold"),
            text_color=C_TEXT_MAIN,
        ).pack(anchor="w", padx=20, pady=(14, 2))
        ctk.CTkLabel(
            upd_card,
            text="Acompanhe a versão instalada e o histórico do auto-update.",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_MUTED,
        ).pack(anchor="w", padx=20, pady=(0, 10))

        upd_rows = ctk.CTkFrame(upd_card, fg_color="transparent")
        upd_rows.pack(fill="x", padx=20)

        self._upd_labels = {}
        upd_info = self.controller.update_info or {}
        for label_txt, default_val, key in [
            ("Versão do agente", f"v{self.controller.version}", "agent_ver"),
            ("Versão do VoronTray", f"v{TRAY_APP_VERSION}", "tray_ver"),
            ("Última atualização", upd_info.get("last_updated_display", "Instalação inicial"), "last_upd"),
            ("Última verificação", upd_info.get("last_checked_display", "Aguardando..."), "last_chk"),
        ]:
            row = ctk.CTkFrame(upd_rows, fg_color="transparent")
            row.pack(fill="x", pady=3)
            ctk.CTkLabel(row, text=label_txt, font=(FONT_FAMILY, 12), text_color=C_TEXT_MUTED).pack(side="left")
            val_lbl = ctk.CTkLabel(row, text=default_val, font=(FONT_FAMILY, 12, "bold"), text_color=C_TEXT_MAIN)
            val_lbl.pack(side="right")
            self._upd_labels[key] = val_lbl

        upd_footer = ctk.CTkFrame(upd_card, fg_color="transparent")
        upd_footer.pack(fill="x", side="bottom", padx=20, pady=(10, 14))

        self.btn_check_update = ctk.CTkButton(
            upd_footer,
            text="Verificar atualização agora",
            height=36,
            corner_radius=10,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            border_width=1,
            border_color=C_INPUT_BORDER,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12, "bold"),
            command=self._check_update_now_ui,
        )
        self.btn_check_update.pack(fill="x")

        self.lbl_update_feedback = ctk.CTkLabel(
            upd_footer,
            text="",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_MUTED,
            wraplength=360,
            justify="left",
            height=16,
        )
        self.lbl_update_feedback.pack(anchor="w", pady=(4, 0))

        # Painel Direito: Diagnóstico de Saúde
        diag_card = ctk.CTkFrame(lower_grid, fg_color=C_SURFACE, corner_radius=14)
        diag_card.grid(row=0, column=1, sticky="nsew", padx=(7, 0))

        ctk.CTkLabel(
            diag_card,
            text="Diagnóstico de conexões",
            font=(FONT_FAMILY, 14, "bold"),
            text_color=C_TEXT_MAIN,
        ).pack(anchor="w", padx=20, pady=(14, 2))
        ctk.CTkLabel(
            diag_card,
            text="Testa simultaneamente o túnel na nuvem e a leitura no Firebird.",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_MUTED,
        ).pack(anchor="w", padx=20, pady=(0, 10))

        self.diag_status_box = ctk.CTkFrame(diag_card, fg_color=C_INPUT_BG, corner_radius=10)
        self.diag_status_box.pack(fill="x", padx=20, pady=(0, 10))

        self.lbl_diag_feedback = ctk.CTkLabel(
            self.diag_status_box,
            text="Pronto para executar verificação completa.",
            font=(FONT_FAMILY, 12),
            text_color=C_TEXT_MUTED,
            wraplength=350,
            justify="left",
        )
        self.lbl_diag_feedback.pack(anchor="w", padx=14, pady=12)

        self.lbl_diag_detail = ctk.CTkLabel(
            diag_card,
            text="O diagnóstico consulta RDB$DATABASE ou TMOV em modo somente leitura, sem alterar dados do ERP.",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_DIM,
            wraplength=360,
            justify="left",
        )
        self.lbl_diag_detail.pack(anchor="w", padx=20)

        diag_footer = ctk.CTkFrame(diag_card, fg_color="transparent")
        diag_footer.pack(fill="x", side="bottom", padx=20, pady=(10, 14))

        self.btn_run_diagnostic = ctk.CTkButton(
            diag_footer,
            text="Testar todas as conexões",
            height=40,
            corner_radius=10,
            fg_color=C_ACCENT,
            hover_color=C_ACCENT_HOVER,
            text_color="#ffffff",
            font=(FONT_FAMILY, 12, "bold"),
            command=self._run_full_diagnostic,
        )
        self.btn_run_diagnostic.pack(fill="x")

        # Rodapé discreto (1 linha, sem caixa)
        ctk.CTkLabel(
            parent,
            text="Fechar no X minimiza para a bandeja do sistema  •  Reconexão automática com backoff ativo",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_DIM,
        ).pack(anchor="w", padx=4, pady=(2, 0))

    def _create_kpi_card(self, parent, col, key_prefix, title, default_value, default_color, rows):
        pad_l = 0 if col == 0 else 7
        pad_r = 0 if col == 2 else 7

        card = ctk.CTkFrame(parent, fg_color=C_SURFACE, corner_radius=14)
        card.grid(row=0, column=col, sticky="nsew", padx=(pad_l, pad_r))

        ctk.CTkLabel(
            card,
            text=title,
            font=(FONT_FAMILY, 12, "bold"),
            text_color=C_TEXT_MUTED,
        ).pack(anchor="w", padx=18, pady=(16, 4))

        hero_lbl = ctk.CTkLabel(
            card,
            text=default_value,
            font=(FONT_FAMILY, 20, "bold"),
            text_color=default_color,
        )
        hero_lbl.pack(anchor="w", padx=18, pady=(0, 12))
        self._kpi_widgets[f"{key_prefix}_hero"] = hero_lbl

        meta_frame = ctk.CTkFrame(card, fg_color="transparent")
        meta_frame.pack(fill="x", padx=18, pady=(0, 16))

        for idx, (lbl_name, default_val) in enumerate(rows):
            row = ctk.CTkFrame(meta_frame, fg_color="transparent")
            row.pack(fill="x", pady=2)
            ctk.CTkLabel(row, text=lbl_name, font=(FONT_FAMILY, 11), text_color=C_TEXT_DIM).pack(side="left")
            val_lbl = ctk.CTkLabel(row, text=default_val, font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MAIN)
            val_lbl.pack(side="right")
            self._kpi_widgets[f"{key_prefix}_r{idx}"] = val_lbl

    # --------------------------------------------------------------------------
    # TAB 2: LOGS & FEED DE CONSULTAS
    # --------------------------------------------------------------------------
    def _build_logs_tab(self, parent):
        toolbar = ctk.CTkFrame(parent, fg_color="transparent")
        toolbar.pack(fill="x", pady=(4, 10))

        self.var_log_search = tk.StringVar()
        self.var_log_search.trace_add("write", lambda *args: self._filter_logs())

        self.ent_log_search = ctk.CTkEntry(
            toolbar,
            textvariable=self.var_log_search,
            placeholder_text="Buscar nos logs...",
            height=36,
            corner_radius=10,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            placeholder_text_color=C_TEXT_DIM,
            font=(FONT_FAMILY, 12),
        )
        self.ent_log_search.pack(side="left", fill="x", expand=True, padx=(0, 6))

        ctk.CTkButton(
            toolbar,
            text="Limpar busca",
            width=86,
            height=36,
            corner_radius=10,
            fg_color=C_SURFACE,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MUTED,
            font=(FONT_FAMILY, 11, "bold"),
            command=lambda: self.var_log_search.set(""),
        ).pack(side="left", padx=(0, 6))

        for btn_txt, btn_cmd in [
            ("Limpar", self._clear_logs_view),
            ("Copiar", self._copy_logs_to_clipboard),
            ("Abrir arquivo", self._open_logs_in_notepad),
        ]:
            ctk.CTkButton(
                toolbar,
                text=btn_txt,
                width=74 if btn_txt != "Abrir arquivo" else 98,
                height=36,
                corner_radius=10,
                fg_color=C_SURFACE_ALT,
                hover_color=C_SURFACE_HOVER,
                text_color=C_TEXT_MAIN,
                font=(FONT_FAMILY, 12, "bold"),
                command=btn_cmd,
            ).pack(side="left", padx=(0, 6))

        self.var_autoscroll = tk.BooleanVar(value=True)
        ctk.CTkSwitch(
            toolbar,
            text="Auto-rolar",
            variable=self.var_autoscroll,
            font=(FONT_FAMILY, 12),
            text_color=C_TEXT_MUTED,
            progress_color=C_ACCENT,
            fg_color=C_SURFACE_HOVER,
            button_color=C_TEXT_MAIN,
        ).pack(side="right", padx=(6, 0))

        console_card = ctk.CTkFrame(parent, fg_color=C_CONSOLE_BG, corner_radius=12, border_width=1, border_color=C_BORDER)
        console_card.pack(fill="both", expand=True)
        console_card.grid_rowconfigure(0, weight=1)
        console_card.grid_columnconfigure(0, weight=1)

        self.txt_logs = tk.Text(
            console_card,
            bg=C_CONSOLE_BG,
            fg="#d5e2de",
            font=("Consolas", 10),
            relief=tk.FLAT,
            highlightthickness=0,
            borderwidth=0,
            wrap=tk.WORD,
            insertbackground=C_TEXT_MAIN,
            padx=12,
            pady=10,
        )
        self.txt_logs.grid(row=0, column=0, sticky="nsew", padx=(4, 0), pady=4)

        scroll_y = ctk.CTkScrollbar(console_card, command=self.txt_logs.yview, button_color=C_SURFACE_HOVER, button_hover_color=C_INPUT_BORDER)
        scroll_y.grid(row=0, column=1, sticky="ns", padx=(0, 4), pady=6)
        self.txt_logs.configure(yscrollcommand=scroll_y.set)

        self.txt_logs.tag_configure("ERROR", foreground=C_RED_TEXT)
        self.txt_logs.tag_configure("WARN", foreground=C_AMBER_TEXT)
        self.txt_logs.tag_configure("QUERY", foreground="#5eead4")
        self.txt_logs.tag_configure("SUCCESS", foreground=C_GREEN_TEXT)
        self.txt_logs.tag_configure("TIMESTAMP", foreground=C_TEXT_DIM)

        self._log_file_pos = 0

    # --------------------------------------------------------------------------
    # TAB 3: CONFIGURAÇÕES
    # --------------------------------------------------------------------------
    def _build_config_tab(self, parent):
        self.cfg_data = load_agent_env()

        scroll = ctk.CTkScrollableFrame(
            parent,
            fg_color="transparent",
            scrollbar_button_color=C_SURFACE_HOVER,
            scrollbar_button_hover_color=C_INPUT_BORDER,
        )
        scroll.pack(fill="both", expand=True)

        # Card 1: Banco Firebird
        fb_card = ctk.CTkFrame(scroll, fg_color=C_SURFACE, corner_radius=14)
        fb_card.pack(fill="x", pady=(4, 12))

        fb_hdr = ctk.CTkFrame(fb_card, fg_color="transparent")
        fb_hdr.pack(fill="x", padx=20, pady=(18, 12))
        ctk.CTkLabel(
            fb_hdr,
            text="Banco de dados Firebird (ERP TGA)",
            font=(FONT_FAMILY, 14, "bold"),
            text_color=C_TEXT_MAIN,
        ).pack(side="left")

        fb_body = ctk.CTkFrame(fb_card, fg_color="transparent")
        fb_body.pack(fill="x", padx=20, pady=(0, 16))

        # Caminho do banco
        ctk.CTkLabel(fb_body, text="Caminho do arquivo (.FDB / .TGA)", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).pack(anchor="w", pady=(0, 4))
        path_row = ctk.CTkFrame(fb_body, fg_color="transparent")
        path_row.pack(fill="x", pady=(0, 12))

        self.var_cfg_dbpath = tk.StringVar(value=self.cfg_data.get("FIREBIRD_DATABASE", ""))
        ctk.CTkEntry(
            path_row,
            textvariable=self.var_cfg_dbpath,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
        ).pack(side="left", fill="x", expand=True, padx=(0, 8))

        ctk.CTkButton(
            path_row,
            text="Procurar...",
            width=100,
            height=38,
            corner_radius=8,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12, "bold"),
            command=self._browse_database_file,
        ).pack(side="right")

        # Grid 2x2 alinhado (Host/Porta e Usuário/Senha)
        grid = ctk.CTkFrame(fb_body, fg_color="transparent")
        grid.pack(fill="x", pady=(0, 12))
        grid.columnconfigure(0, weight=3)
        grid.columnconfigure(1, weight=1)

        ctk.CTkLabel(grid, text="Host / IP", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).grid(row=0, column=0, sticky="w", padx=(0, 10), pady=(0, 4))
        ctk.CTkLabel(grid, text="Porta", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).grid(row=0, column=1, sticky="w", pady=(0, 4))

        self.var_cfg_host = tk.StringVar(value=self.cfg_data.get("FIREBIRD_HOST", "127.0.0.1"))
        ctk.CTkEntry(
            grid,
            textvariable=self.var_cfg_host,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
        ).grid(row=1, column=0, sticky="ew", padx=(0, 10), pady=(0, 10))

        self.var_cfg_port = tk.StringVar(value=self.cfg_data.get("FIREBIRD_PORT", "3050"))
        ctk.CTkEntry(
            grid,
            textvariable=self.var_cfg_port,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
        ).grid(row=1, column=1, sticky="ew", pady=(0, 10))

        ctk.CTkLabel(grid, text="Usuário", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).grid(row=2, column=0, sticky="w", padx=(0, 10), pady=(0, 4))
        ctk.CTkLabel(grid, text="Senha", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).grid(row=2, column=1, sticky="w", pady=(0, 4))

        self.var_cfg_user = tk.StringVar(value=self.cfg_data.get("FIREBIRD_USER", "SYSDBA"))
        ctk.CTkEntry(
            grid,
            textvariable=self.var_cfg_user,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
        ).grid(row=3, column=0, sticky="ew", padx=(0, 10))

        pass_wrap = ctk.CTkFrame(grid, fg_color="transparent")
        pass_wrap.grid(row=3, column=1, sticky="ew")

        self.var_cfg_pass = tk.StringVar(value=self.cfg_data.get("FIREBIRD_PASSWORD", "masterkey"))
        self.ent_cfg_pass = ctk.CTkEntry(
            pass_wrap,
            textvariable=self.var_cfg_pass,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
            show="•",
        )
        self.ent_cfg_pass.pack(side="left", fill="x", expand=True, padx=(0, 6))

        self._show_pass = False
        self.btn_toggle_pass = ctk.CTkButton(
            pass_wrap,
            text="Mostrar",
            width=66,
            height=38,
            corner_radius=8,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MUTED,
            font=(FONT_FAMILY, 11, "bold"),
            command=self._toggle_show_pass,
        )
        self.btn_toggle_pass.pack(side="right")

        fb_actions = ctk.CTkFrame(fb_body, fg_color="transparent")
        fb_actions.pack(fill="x", pady=(4, 0))
        ctk.CTkButton(
            fb_actions,
            text="Testar conexão Firebird",
            width=168,
            height=36,
            corner_radius=8,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            border_width=1,
            border_color=C_INPUT_BORDER,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12, "bold"),
            command=self._test_firebird_inline,
        ).pack(side="left")

        self.lbl_fb_test_res = ctk.CTkLabel(
            fb_actions,
            text="",
            font=(FONT_FAMILY, 11),
            text_color=C_TEXT_MUTED,
        )
        self.lbl_fb_test_res.pack(side="left", padx=12)

        # Card 2: Gateway & Identificação
        gw_card = ctk.CTkFrame(scroll, fg_color=C_SURFACE, corner_radius=14)
        gw_card.pack(fill="x", pady=(0, 10))

        ctk.CTkLabel(
            gw_card,
            text="Gateway & identificação da empresa",
            font=(FONT_FAMILY, 14, "bold"),
            text_color=C_TEXT_MAIN,
        ).pack(anchor="w", padx=20, pady=(18, 12))

        gw_body = ctk.CTkFrame(gw_card, fg_color="transparent")
        gw_body.pack(fill="x", padx=20, pady=(0, 18))

        gw_lbl_row = ctk.CTkFrame(gw_body, fg_color="transparent")
        gw_lbl_row.pack(fill="x", pady=(0, 4))
        ctk.CTkLabel(gw_lbl_row, text="URL do Gateway", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).pack(side="left")

        presets_right = ctk.CTkFrame(gw_lbl_row, fg_color="transparent")
        presets_right.pack(side="right")
        ctk.CTkLabel(presets_right, text="Atalho:", font=(FONT_FAMILY, 10), text_color=C_TEXT_DIM).pack(side="left", padx=(0, 6))
        ctk.CTkButton(
            presets_right,
            text="Nuvem",
            width=60,
            height=24,
            corner_radius=6,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MUTED,
            font=(FONT_FAMILY, 10, "bold"),
            command=lambda: self.var_cfg_gateway.set("wss://voronapi.onrender.com/agent-tunnel"),
        ).pack(side="left", padx=(0, 4))
        ctk.CTkButton(
            presets_right,
            text="Local",
            width=52,
            height=24,
            corner_radius=6,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MUTED,
            font=(FONT_FAMILY, 10, "bold"),
            command=lambda: self.var_cfg_gateway.set("ws://localhost:3001/agent-tunnel"),
        ).pack(side="left")

        self.var_cfg_gateway = tk.StringVar(value=self.cfg_data.get("CLOUD_GATEWAY_URL", "wss://voronapi.onrender.com/agent-tunnel"))
        ctk.CTkEntry(
            gw_body,
            textvariable=self.var_cfg_gateway,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
        ).pack(fill="x", pady=(0, 12))

        id_grid = ctk.CTkFrame(gw_body, fg_color="transparent")
        id_grid.pack(fill="x")
        id_grid.columnconfigure(0, weight=2)
        id_grid.columnconfigure(1, weight=3)

        ctk.CTkLabel(id_grid, text="ID da empresa", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).grid(row=0, column=0, sticky="w", padx=(0, 10), pady=(0, 4))
        ctk.CTkLabel(id_grid, text="Token do agente", font=(FONT_FAMILY, 11, "bold"), text_color=C_TEXT_MUTED).grid(row=0, column=1, sticky="w", pady=(0, 4))

        self.var_cfg_company = tk.StringVar(value=self.cfg_data.get("COMPANY_ID", "empresa-piloto-001"))
        ctk.CTkEntry(
            id_grid,
            textvariable=self.var_cfg_company,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
        ).grid(row=1, column=0, sticky="ew", padx=(0, 10))

        tok_wrap = ctk.CTkFrame(id_grid, fg_color="transparent")
        tok_wrap.grid(row=1, column=1, sticky="ew")

        self.var_cfg_token = tk.StringVar(value=self.cfg_data.get("AGENT_TOKEN", "token-secreto-agente-001"))
        self.ent_cfg_token = ctk.CTkEntry(
            tok_wrap,
            textvariable=self.var_cfg_token,
            height=38,
            corner_radius=8,
            fg_color=C_INPUT_BG,
            border_color=C_INPUT_BORDER,
            border_width=1,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 12),
            show="•",
        )
        self.ent_cfg_token.pack(side="left", fill="x", expand=True, padx=(0, 6))

        self._show_token = False
        self.btn_toggle_token = ctk.CTkButton(
            tok_wrap,
            text="Mostrar",
            width=66,
            height=38,
            corner_radius=8,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MUTED,
            font=(FONT_FAMILY, 11, "bold"),
            command=self._toggle_show_token,
        )
        self.btn_toggle_token.pack(side="left", padx=(0, 6))

        self.btn_copy_token = ctk.CTkButton(
            tok_wrap,
            text="Copiar",
            width=62,
            height=38,
            corner_radius=8,
            fg_color=C_SURFACE_ALT,
            hover_color=C_SURFACE_HOVER,
            text_color=C_TEXT_MAIN,
            font=(FONT_FAMILY, 11, "bold"),
            command=self._copy_token_clipboard,
        )
        self.btn_copy_token.pack(side="left")

        # Rodapé fixo fora do scroll
        cfg_footer = ctk.CTkFrame(parent, fg_color="transparent")
        cfg_footer.pack(fill="x", pady=(10, 0))

        self.lbl_save_status = ctk.CTkLabel(
            cfg_footer,
            text="",
            font=(FONT_FAMILY, 12),
            text_color=C_TEXT_MUTED,
        )
        self.lbl_save_status.pack(side="left")

        self.btn_save_settings = ctk.CTkButton(
            cfg_footer,
            text="Salvar e reiniciar agente",
            width=196,
            height=40,
            corner_radius=10,
            fg_color=C_ACCENT,
            hover_color=C_ACCENT_HOVER,
            text_color="#ffffff",
            font=(FONT_FAMILY, 12, "bold"),
            command=self._save_and_restart,
        )
        self.btn_save_settings.pack(side="right")

    # --------------------------------------------------------------------------
    # AÇÕES DA ABA CONFIGURAÇÕES
    # --------------------------------------------------------------------------
    def _toggle_show_pass(self):
        self._show_pass = not self._show_pass
        self.ent_cfg_pass.configure(show="" if self._show_pass else "•")
        self.btn_toggle_pass.configure(text="Ocultar" if self._show_pass else "Mostrar")

    def _toggle_show_token(self):
        self._show_token = not self._show_token
        self.ent_cfg_token.configure(show="" if self._show_token else "•")
        self.btn_toggle_token.configure(text="Ocultar" if self._show_token else "Mostrar")

    def _copy_token_clipboard(self):
        tok = self.var_cfg_token.get().strip()
        if not tok:
            return
        self.clipboard_clear()
        self.clipboard_append(tok)
        self.btn_copy_token.configure(text="Copiado", text_color=C_GREEN_TEXT)
        self.after(2000, lambda: self.btn_copy_token.configure(text="Copiar", text_color=C_TEXT_MAIN))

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
                ("Todos os arquivos (*.*)", "*.*"),
            ],
        )
        if f:
            self.var_cfg_dbpath.set(os.path.normpath(f))

    def _test_firebird_inline(self):
        self.lbl_fb_test_res.configure(text="Testando conexão...", text_color=C_AMBER_TEXT)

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
                    self.after(0, lambda: self.lbl_fb_test_res.configure(text="Conexão Firebird estabelecida com sucesso.", text_color=C_GREEN_TEXT))
            except Exception as e:
                err = str(e)
                self.after(0, lambda: self.lbl_fb_test_res.configure(text=f"Falha: {err[:70]}", text_color=C_RED_TEXT))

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

        gw = new_cfg["CLOUD_GATEWAY_URL"]
        if gw.startswith("ws://") and not any(h in gw for h in ["localhost", "127.0.0.1"]):
            new_cfg["CLOUD_GATEWAY_URL"] = "wss://" + gw[5:]
            self.var_cfg_gateway.set(new_cfg["CLOUD_GATEWAY_URL"])
        elif gw.startswith("wss://") and any(h in gw for h in ["localhost", "127.0.0.1"]):
            new_cfg["CLOUD_GATEWAY_URL"] = "ws://" + gw[6:]
            self.var_cfg_gateway.set(new_cfg["CLOUD_GATEWAY_URL"])

        save_agent_env(new_cfg)
        self.btn_save_settings.configure(state="disabled", text="Reiniciando...")
        self.lbl_save_status.configure(text="Configurações salvas. Reiniciando agente...", text_color=C_AMBER_TEXT)

        def worker():
            self.controller.restart_process()
            time.sleep(2)
            self.controller.update_health_cycle()
            def done():
                self.btn_save_settings.configure(state="normal", text="Salvar e reiniciar agente")
                self.lbl_save_status.configure(text="Configurações aplicadas e agente reiniciado.", text_color=C_GREEN_TEXT)
                self._update_ui_state()
            self.after(0, done)

        threading.Thread(target=worker, daemon=True).start()

    # --------------------------------------------------------------------------
    # CONTROLES GERAIS E ATUALIZAÇÃO ASSÍNCRONA
    # --------------------------------------------------------------------------
    def _toggle_pause(self):
        if self.controller.is_paused:
            self.controller.resume_agent()
        else:
            self.controller.pause_agent()
        self._update_ui_state()

    def _restart_agent_ui(self):
        self.btn_restart.configure(state="disabled", text="...")
        def worker():
            self.controller.restart_process()
            time.sleep(1.5)
            self.controller.update_health_cycle()
            def done():
                self.btn_restart.configure(state="normal", text="Reiniciar")
                self._update_ui_state()
            self.after(0, done)
        threading.Thread(target=worker, daemon=True).start()

    def _check_update_now_ui(self):
        self.btn_check_update.configure(state="disabled", text="Verificando...")
        self.lbl_update_feedback.configure(text="Consultando servidor de releases...", text_color=C_AMBER_TEXT)

        def worker():
            ok, msg = self.controller.check_remote_update_now()
            def done():
                self.btn_check_update.configure(state="normal", text="Verificar atualização agora")
                if ok:
                    has_new = bool((self.controller.update_info or {}).get("has_update"))
                    self.lbl_update_feedback.configure(text=msg, text_color=C_AMBER_TEXT if has_new else C_GREEN_TEXT)
                else:
                    self.lbl_update_feedback.configure(text=msg, text_color=C_RED_TEXT)
                self._update_ui_state()
            self.after(0, done)

        threading.Thread(target=worker, daemon=True).start()

    def _run_full_diagnostic(self):
        self.btn_run_diagnostic.configure(state="disabled", text="Testando conexões...")
        self.lbl_diag_feedback.configure(text="Executando verificação do túnel e do banco Firebird...", text_color=C_AMBER_TEXT)

        def worker():
            self.controller.update_health_cycle()
            ok_fb, msg_fb = self.controller.test_firebird_connection()
            def done():
                self.btn_run_diagnostic.configure(state="normal", text="Testar todas as conexões")
                if self.controller.is_connected and ok_fb:
                    lat = f" ({self.controller.gateway_latency_ms} ms)" if self.controller.gateway_latency_ms else ""
                    self.lbl_diag_feedback.configure(
                        text=f"Tudo operacional — Túnel online{lat}. {msg_fb}",
                        text_color=C_GREEN_TEXT,
                    )
                else:
                    gw_msg = "Túnel online" if self.controller.is_connected else f"Túnel: {self.controller.status_text}"
                    fb_short = msg_fb.replace("\n", " ")[:120]
                    self.lbl_diag_feedback.configure(
                        text=f"{gw_msg}  •  {fb_short}",
                        text_color=C_AMBER_TEXT,
                    )
                self._update_ui_state()
            self.after(0, done)

        threading.Thread(target=worker, daemon=True).start()

    def _ui_health_poll(self):
        self._update_ui_state()
        self.after(2500, self._ui_health_poll)

    def _update_ui_state(self):
        # Status pill no header
        badge_map = {
            "green": (C_GREEN_SOFT, C_GREEN, C_GREEN_TEXT, "Online — Túnel conectado"),
            "yellow": (C_AMBER_SOFT, C_AMBER, C_AMBER_TEXT, self.controller.status_text),
            "red": (C_RED_SOFT, C_RED, C_RED_TEXT, "Agente parado"),
            "gray": (C_GRAY_SOFT, C_GRAY, C_TEXT_MUTED, "Agente pausado"),
        }
        bg, dot_fg, txt_fg, txt = badge_map.get(
            self.controller.status_badge, (C_AMBER_SOFT, C_AMBER, C_AMBER_TEXT, self.controller.status_text)
        )
        self.status_pill_frame.configure(fg_color=bg)
        self.lbl_status_dot.configure(text_color=dot_fg)
        self.lbl_status_text.configure(text=txt, text_color=txt_fg)

        self.btn_pause_toggle.configure(text="Iniciar" if self.controller.is_paused else "Pausar")
        self.lbl_hdr_subtitle.configure(text=f"Agente v{self.controller.version}  •  Tray v{TRAY_APP_VERSION}")

        # KPIs
        if hasattr(self, "_kpi_widgets"):
            t_hero = "Conectado" if self.controller.is_connected else "Conectando" if self.controller.is_backend_reachable else "Offline"
            t_color = C_GREEN_TEXT if self.controller.is_connected else C_AMBER_TEXT if self.controller.is_backend_reachable else C_RED_TEXT
            self._kpi_widgets["tunnel_hero"].configure(text=t_hero, text_color=t_color)
            lat = f"{self.controller.gateway_latency_ms} ms" if self.controller.gateway_latency_ms is not None else "-- ms"
            short_url = self.controller.backend_url.replace("https://", "").replace("http://", "")
            self._kpi_widgets["tunnel_r0"].configure(text=lat)
            self._kpi_widgets["tunnel_r1"].configure(text=short_url[:26])

            fb_stat = self.controller.firebird_status
            fb_hero = "Online" if "Online" in fb_stat else "Erro" if "Erro" in fb_stat else "Não verificado"
            fb_color = C_GREEN_TEXT if "Online" in fb_stat else C_RED_TEXT if "Erro" in fb_stat else C_AMBER_TEXT
            self._kpi_widgets["fb_hero"].configure(text=fb_hero, text_color=fb_color)
            sales = f"{self.controller.firebird_sales_count:,}" if self.controller.firebird_sales_count is not None else "--"
            self._kpi_widgets["fb_r0"].configure(text=sales)
            self._kpi_widgets["fb_r1"].configure(text=str(self.controller.firebird_last_sale or "--"))

            mode_str, pid_str, uptime_str, is_act = self.controller.get_agent_process_info()
            self._kpi_widgets["ag_hero"].configure(
                text=f"v{self.controller.version}",
                text_color=C_TEXT_MAIN if is_act else C_AMBER_TEXT if mode_str == "Pausado" else C_RED_TEXT,
            )
            self._kpi_widgets["ag_r0"].configure(text=f"{mode_str} • PID {pid_str}")
            self._kpi_widgets["ag_r1"].configure(text=uptime_str)

        # Card de Atualizações
        if hasattr(self, "_upd_labels"):
            upd = self.controller.update_info or {}
            last_upd = upd.get("last_updated_display", "Instalação inicial")
            last_chk = upd.get("last_checked_display", "Aguardando...")
            state_txt = upd.get("update_state_text", "Pendente")

            last_res = upd.get("last_update_result")
            if last_res == "success" and last_upd != "Instalação inicial":
                last_upd_color = C_GREEN_TEXT
            elif last_res == "rollback" or (last_res == "failed" and upd.get("has_update")):
                last_upd_color = C_RED_TEXT
            else:
                last_upd_color = C_TEXT_MAIN

            self._upd_labels["agent_ver"].configure(text=f"v{self.controller.version}")
            self._upd_labels["tray_ver"].configure(text=f"v{TRAY_APP_VERSION}")
            self._upd_labels["last_upd"].configure(
                text=last_upd,
                text_color=last_upd_color,
            )
            self._upd_labels["last_chk"].configure(
                text=f"{last_chk} • {state_txt}",
                text_color=C_AMBER_TEXT if upd.get("has_update") else C_TEXT_MUTED,
            )

    def _ui_logs_poll(self):
        log_path = os.path.join(LOGS_DIR, "agent.log")
        if os.path.exists(log_path):
            try:
                with open(log_path, "r", encoding="utf-8", errors="replace") as f:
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

        self.txt_logs.tag_configure("HIGHLIGHT", background="#059669", foreground="#ffffff")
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
            with open(log_path, "w", encoding="utf-8") as f:
                f.write("Log do Voron Agente iniciado.\n")
        subprocess.Popen(["notepad.exe", log_path])

    def hide_to_tray(self):
        self.withdraw()
        if self.on_hide_callback:
            self.on_hide_callback()

    def show_from_tray(self):
        self.deiconify()
        try:
            self.state("normal")
        except Exception:
            pass
        self._apply_dark_titlebar()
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
