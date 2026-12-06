"""Paths, configuration and COMSOL installation discovery for dsh-comsol."""

from __future__ import annotations

import json
import os
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_DATA_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "dsh-comsol"

#: Sub-directories created inside the data directory.
SUBDIRS = (
    "models",      # working .mph files
    "jobs",        # per-job input/output .mph and logs
    "exports",     # images / tabular exports shown in the sidebar
    "logs",        # daemon, server and batch logs
    "tmp",         # COMSOL temp + scratch (also TEMP/TMP for the child)
    "backups",     # automatic model backups
    "cache",       # parsed field data cache
    "run",         # runtime secrets (local API token)
)


def data_dir() -> Path:
    raw = os.environ.get("DSH_COMSOL_DATA") or DEFAULT_DATA_DIR
    return Path(raw)


def run_dir() -> Path:
    """Directory for runtime-only files (the local API token lives here)."""
    path = Path(os.environ.get("DSH_COMSOL_RUN_DIR") or data_dir() / "run")
    try:
        path.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    return path


def token_path() -> Path:
    return run_dir() / "token"


def runtime_path() -> Path:
    directory = run_dir() if os.environ.get("DSH_COMSOL_RUN_DIR") else data_dir()
    return directory / "runtime.json"


def read_token() -> str | None:
    """Read the daemon's local API token written on startup (None if absent)."""
    try:
        value = token_path().read_text(encoding="utf-8").strip()
    except Exception:
        return None
    return value or None


def write_token(token: str) -> Path:
    """Persist the local API token atomically for the proxy / MCP server."""
    path = token_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(str(token).strip() + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return path


def ensure_dirs() -> Path:
    root = data_dir()
    for sub in SUBDIRS:
        (root / sub).mkdir(parents=True, exist_ok=True)
    return root


def job_dir(job_id: str) -> Path:
    path = data_dir() / "jobs" / job_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def child_env() -> dict:
    """Environment for COMSOL / batch children, using the configured scratch directory."""
    env = dict(os.environ)
    tmp = str(data_dir() / "tmp")
    for key in ("TEMP", "TMP", "TMPDIR"):
        env[key] = tmp
    return env


_COMSOL_CACHE: dict | None = None


def comsol_backend(version: str | None = None) -> dict:
    """Locate the COMSOL installation (cached).

    Returns a dict with at least ``bin`` (directory holding the executables)
    and ``version``.  ``COMSOL_BIN`` overrides discovery entirely.
    """
    global _COMSOL_CACHE
    if _COMSOL_CACHE is not None:
        return _COMSOL_CACHE

    override = os.environ.get("COMSOL_BIN")
    if override and Path(override).is_dir():
        _COMSOL_CACHE = {"bin": override, "version": version or "6.1", "source": "env"}
        return _COMSOL_CACHE

    import mph.discovery as discovery  # local import: jpype stays lazy

    backend = discovery.backend(version or Settings.load().comsol_version)
    server = backend.get("server") or []
    root = backend.get("root")
    if server:
        exe = Path(server[0])
        bin_dir = exe.parent
    elif root:
        bin_dir = Path(root) / "bin" / "win64"
    else:
        raise RuntimeError("COMSOL installation found but its bin directory is unknown")
    _COMSOL_CACHE = {
        "bin": str(bin_dir),
        "version": backend.get("name", version or "6.1"),
        "source": "discovery",
        "root": str(root) if root else None,
    }
    return _COMSOL_CACHE


def comsol_exe(name: str) -> str:
    """Absolute path of a COMSOL executable, e.g. ``comsolbatch``."""
    bin_dir = Path(comsol_backend()["bin"])
    candidate = bin_dir / (name + ".exe")
    if candidate.exists():
        return str(candidate)
    alt = bin_dir / name
    if alt.exists():
        return str(alt)
    raise FileNotFoundError(f"COMSOL executable not found: {candidate}")


@dataclass
class Settings:
    """Runtime settings of the daemon."""

    data_dir: Path = field(default_factory=data_dir)
    comsol_version: str = field(default_factory=lambda: os.environ.get("DSH_COMSOL_VERSION", "6.1"))
    cores: int = field(default_factory=lambda: int(os.environ.get("DSH_COMSOL_CORES", "2")))
    server_port: int = field(default_factory=lambda: int(os.environ.get("DSH_COMSOL_SERVER_PORT", "2046")))
    http_port: int = field(default_factory=lambda: int(os.environ.get("DSH_COMSOL_HTTP_PORT", "8765")))
    language: str = field(default_factory=lambda: os.environ.get("DSH_COMSOL_LANG", "en"))
    max_log_lines: int = 4000
    max_series: int = 2000

    @classmethod
    def load(cls) -> "Settings":
        settings = cls()
        cfg_file = settings.data_dir / "config.json"
        if cfg_file.exists():
            try:
                raw = json.loads(cfg_file.read_text(encoding="utf-8"))
            except Exception:
                raw = {}
            for key in ("comsol_version", "cores", "server_port", "http_port", "language"):
                if key in raw and raw[key] not in (None, ""):
                    setattr(settings, key, raw[key])
            settings.cores = int(settings.cores)
            settings.server_port = int(settings.server_port)
            settings.http_port = int(settings.http_port)
        return settings


def write_runtime_info(settings: Settings, extra: dict | None = None) -> None:
    # argv is deliberately not written: it can contain non-ASCII workspace paths
    # and the launcher never needs the daemon's own command line.
    info = {
        "pid": os.getpid(),
        "python": sys.executable,
        "data_dir": str(settings.data_dir),
        "http_port": settings.http_port,
        "server_port": settings.server_port,
        "comsol_version": settings.comsol_version,
        "cores": settings.cores,
        "started": time.time(),
    }
    if extra:
        info.update({k: v for k, v in extra.items() if k != "argv"})
    path = runtime_path()
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(info, ensure_ascii=True, indent=2), encoding="utf-8")
    os.replace(temporary, path)
