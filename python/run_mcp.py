"""Launcher for the dsh-comsol MCP stdio server."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from dsh_comsol.mcp_server import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
