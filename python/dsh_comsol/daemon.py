"""dsh-comsol daemon entry point."""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time

from . import paths
from .api import STATE, create_app
from .paths import Settings


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="dsh-comsol-daemon")
    parser.add_argument("--port", type=int, default=None, help="HTTP port (loopback only)")
    parser.add_argument("--server-port", type=int, default=None, help="COMSOL server port")
    parser.add_argument("--data-dir", default=None, help="plugin data directory")
    parser.add_argument("--cores", type=int, default=None)
    parser.add_argument("--comsol-version", default=None)
    parser.add_argument("--no-prewarm", action="store_true",
                        help="do not start COMSOL until the first request")
    return parser.parse_args(argv)


def configure(args: argparse.Namespace) -> Settings:
    if args.data_dir:
        os.environ["DSH_COMSOL_DATA"] = args.data_dir
    if args.port is not None:
        os.environ["DSH_COMSOL_HTTP_PORT"] = str(args.port)
    if args.server_port is not None:
        os.environ["DSH_COMSOL_SERVER_PORT"] = str(args.server_port)
    if args.cores is not None:
        os.environ["DSH_COMSOL_CORES"] = str(args.cores)
    if args.comsol_version:
        os.environ["DSH_COMSOL_VERSION"] = args.comsol_version
    paths.ensure_dirs()
    settings = Settings.load()
    if args.port is not None:
        settings.http_port = args.port
    return settings


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    settings = configure(args)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", settings.http_port))
        settings.http_port = listener.getsockname()[1]
        return serve(settings, listener, prewarm_enabled=not args.no_prewarm)


def serve(settings: Settings, listener: socket.socket, *, prewarm_enabled: bool) -> int:
    app = create_app(settings)
    session = app.state.session
    jobs = app.state.jobs
    STATE["notes"].append(f"daemon started on 127.0.0.1:{settings.http_port}")

    if prewarm_enabled:
        def prewarm():
            try:
                session.run(session.ensure_started, timeout=300)
                STATE["notes"].append(f"COMSOL {session.client.version} ready")
            except Exception as exc:
                STATE["notes"].append(f"COMSOL start failed: {type(exc).__name__}: {str(exc)[:300]}")
        threading.Thread(target=prewarm, name="comsol-prewarm", daemon=True).start()
    else:
        STATE["notes"].append("prewarm disabled; COMSOL starts on first request")

    import uvicorn

    print(f"[dsh-comsol] daemon listening on http://127.0.0.1:{settings.http_port}", flush=True)
    try:
        server = uvicorn.Server(uvicorn.Config(
            app, host="127.0.0.1", port=settings.http_port, log_level="warning", access_log=False,
        ))
        server.run(sockets=[listener])
    finally:
        try:
            jobs.stop()
        except Exception:
            pass
        try:
            session.shutdown()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
