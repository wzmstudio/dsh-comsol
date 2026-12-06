"""MCP (stdio) server exposing the dsh-comsol tools to DeepSeek Harness.

The server is a thin proxy: it talks to the local daemon over loopback HTTP so
the sidebar and the agent share one model and one job queue.  Large arrays are
written to files and summarised; images are returned as MCP image content.
"""

from __future__ import annotations

import csv
import functools
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from mcp.server.fastmcp import FastMCP, Image

from . import cookbook, paths

HERE = Path(__file__).resolve().parent
RUN_DAEMON = HERE.parent / "run_daemon.py"
DEFAULT_DAEMON = os.environ.get("DSH_COMSOL_DAEMON", "http://127.0.0.1:8765")
DATA_DIR = Path(os.environ.get("DSH_COMSOL_DATA") or paths.DEFAULT_DATA_DIR)

LOG_PATH = DATA_DIR / "logs" / "mcp.log"
LOG_PATH.parent.mkdir(parents=True, exist_ok=True)

mcp = FastMCP(
    "dsh-comsol",
    instructions=(
        "COMSOL Multiphysics 6.1 workbench. Build models with comsol_python, solve with "
        "comsol_solve (batch mode gives real progress and cancellation), watch with "
        "comsol_wait/comsol_job, and inspect results with comsol_image/comsol_views/"
        "comsol_field/comsol_table. Call comsol_help for verified API recipes and pitfalls."
    ),
    log_level="WARNING",
)


# --------------------------------------------------------------------------- utils
def _log(kind: str, message: str) -> None:
    try:
        with open(LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {kind} {message}\n")
    except Exception:
        pass


def _daemon() -> str:
    if os.environ.get("DSH_COMSOL_RUN_DIR"):
        runtime = json.loads(paths.runtime_path().read_text(encoding="utf-8"))
        return f"http://127.0.0.1:{int(runtime['http_port'])}"
    return os.environ.get("DSH_COMSOL_DAEMON", DEFAULT_DAEMON).rstrip("/")


def _token() -> str:
    """Local API token written by the daemon; required for every non-health call."""
    token = paths.read_token()
    if not token:
        raise RuntimeError(
            "dsh-comsol daemon token is not available at "
            f"{paths.token_path()}. The local API only accepts requests that send "
            "X-DSH-COMSOL-Token; wait for the daemon to start (or restart the plugin).")
    return token


def _http(method: str, path: str, payload=None, timeout: float = 120.0) -> dict:
    url = _daemon() + path
    data = None
    headers = {}
    if path != "/api/health":
        headers["X-DSH-COMSOL-Token"] = _token()
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(body)
            message = parsed.get("error") or parsed.get("detail") or body
        except Exception:
            message = body
        if exc.code == 401:
            message = (f"dsh-comsol daemon rejected the local API token ({message}). "
                       "Restart the plugin/daemon if the token file is stale.")
        raise RuntimeError(str(message)[:4000]) from None
    except (TimeoutError, socket.timeout) as exc:
        raise RuntimeError(
            f"dsh-comsol request timed out after {timeout:.0f}s. The daemon may still be "
            "executing the operation and holding the model lock. For long meshes or Python "
            "scripts use comsol_python(..., background=True) or comsol_mesh(background=True), "
            "then poll comsol_job(job_id). Do not blindly resubmit the same long operation."
        ) from None
    except urllib.error.URLError as exc:
        raise RuntimeError(f"dsh-comsol daemon is not reachable at {_daemon()}: {exc}") from None


def _health(timeout: float = 2.0) -> bool:
    try:
        _http("GET", "/api/health", timeout=timeout)
        return True
    except Exception:
        return False


_DAEMON_STARTED = False


def _ensure_daemon() -> None:
    global _DAEMON_STARTED
    if _health():
        return
    # The DSH host plugin normally starts the daemon; wait for it briefly first.
    deadline = time.time() + 50
    while time.time() < deadline:
        if _health():
            return
        time.sleep(1.0)
    if os.environ.get("DSH_COMSOL_RUN_DIR"):
        raise RuntimeError("The DSH COMSOL daemon is not ready. Check logs/daemon.log.")
    if _DAEMON_STARTED:
        raise RuntimeError("dsh-comsol daemon is not reachable; restart the plugin or DSH.")
    port = _daemon().rsplit(":", 1)[-1]
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "logs").mkdir(parents=True, exist_ok=True)
    logfile = open(DATA_DIR / "logs" / "mcp_daemon.log", "a", encoding="utf-8")
    env = dict(os.environ)
    env["TEMP"] = env["TMP"] = str(DATA_DIR / "tmp")
    env["DSH_COMSOL_DATA"] = str(DATA_DIR)
    _log("daemon", f"spawning daemon on port {port}")
    subprocess.Popen(
        [sys.executable, "-u", str(RUN_DAEMON), "--port", str(port), "--data-dir", str(DATA_DIR)],
        stdout=logfile, stderr=subprocess.STDOUT, env=env, stdin=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    _DAEMON_STARTED = True
    deadline = time.time() + 120
    while time.time() < deadline:
        if _health():
            return
        time.sleep(1.0)
    raise RuntimeError("dsh-comsol daemon failed to start; see logs/mcp_daemon.log")


def _tool(fn):
    """Decorator adding logging and daemon readiness around a tool."""
    name = fn.__name__

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        started = time.time()
        if kwargs:
            brief = ", ".join(f"{k}={str(v)[:120]!r}" for k, v in list(kwargs.items())[:6])
        elif args:
            brief = ", ".join(str(a)[:80] for a in args[:3])
        else:
            brief = ""
        try:
            _ensure_daemon()
            result = fn(*args, **kwargs)
            _log("tool", f"{name}({brief[:400]}) ok {time.time() - started:.1f}s")
            return result
        except Exception as exc:
            _log("tool", f"{name}({brief[:400]}) FAIL {time.time() - started:.1f}s "
                         f"{type(exc).__name__}: {str(exc)[:800]}")
            raise

    return wrapper


def _dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, default=str)


def _tree_text(node: dict, depth: int = 0, lines: list[str] | None = None) -> list[str]:
    lines = lines if lines is not None else []
    label = node.get("label") or node.get("path") or "?"
    tag = node.get("tag")
    ntype = node.get("type")
    suffix = ""
    if tag and str(tag) != str(label):
        suffix += f" [{tag}]"
    if ntype:
        suffix += f" <{ntype}>"
    lines.append("  " * depth + str(label) + suffix)
    for child in node.get("children") or []:
        _tree_text(child, depth + 1, lines)
    return lines


def _job_summary(detail: dict, log_tail: int = 40) -> dict:
    summary = {
        "id": detail.get("id"),
        "kind": detail.get("kind") or "solve",
        "status": detail.get("status"),
        "mode": detail.get("mode"),
        "study": detail.get("study"),
        "params": detail.get("params"),
        "phase": detail.get("phase"),
        "percent": detail.get("percent"),
        "elapsed_s": detail.get("elapsed"),
        "error": (detail.get("error") or "")[:2500] or None,
        "result": detail.get("result"),
        "stalled": detail.get("stalled"),
    }
    series = detail.get("series") or []
    table = [p for p in series if p.get("kind") in ("stationary", "transient")]
    if table:
        summary["last_solver_row"] = table[-1]
        summary["solver_rows"] = len(table)
    progress = detail.get("progress_points") or []
    if progress:
        summary["progress_tail"] = progress[-5:]
    tail = (detail.get("log_tail") or [])[-log_tail:]
    if tail:
        summary["log_tail"] = tail
    if detail.get("stdout"):
        summary["stdout"] = str(detail.get("stdout"))[-6000:]
    if detail.get("traceback"):
        summary["traceback"] = str(detail.get("traceback"))[-4000:]
    return summary


# --------------------------------------------------------------------------- tools
@mcp.tool()
@_tool
def comsol_status() -> str:
    """Show the COMSOL session, open model, active job and recent jobs.

    Call this first in a session: it reports whether COMSOL is running, which
    model is open, and if a solve is in progress.
    """
    state = _http("GET", "/api/state")
    model = state.get("model") or {}
    payload = {
        "session": state.get("session"),
        "model": {
            "open": model.get("open"),
            "name": model.get("name"),
            "path": model.get("path"),
            "dirty": model.get("dirty"),
            "components": model.get("components"),
            "physics": model.get("physics"),
            "materials": model.get("materials"),
            "meshes": model.get("meshes"),
            "study_tags": model.get("study_tags"),
            "has_results": model.get("has_results"),
            "time_count": model.get("time_count"),
            "result_dataset": model.get("result_dataset"),
        },
        "busy": state.get("busy"),
        "active_job": _job_summary(state["active_job"], log_tail=10) if state.get("active_job") else None,
        "recent_jobs": [
            {k: j.get(k) for k in ("id", "status", "mode", "study", "phase", "percent", "elapsed")}
            for j in (state.get("jobs") or [])[:5]
        ],
        "notes": state.get("notes"),
        "data_dir": state.get("data_dir"),
        "disk_mb": state.get("disk_mb"),
    }
    return _dump(payload)


@mcp.tool()
@_tool
def comsol_help(topic: str = "overview") -> str:
    """Verified COMSOL 6.1 API recipes: overview, geometry, physics_heat,
    physics_other, material, mesh, mesh_3d, study, parameters, solve, results,
    structural, cfd, cfd_periodic, one_way_fsi, thermal_stress, eigenfrequency,
    heat_sink, pitfalls, debugging.

    Read this before writing model-building code with comsol_python.
    """
    return cookbook.help_text(topic)


@mcp.tool()
@_tool
def comsol_model_new(name: str = "model") -> str:
    """Create a new empty COMSOL model and make it the working model."""
    return _dump(_http("POST", "/api/model/new", {"name": name}))


@mcp.tool()
@_tool
def comsol_model_open(path: str) -> str:
    """Open an existing .mph model and make it the working model.

    Args:
        path: absolute path to a .mph file (the configured data directory's models/ is preferred).
    """
    return _dump(_http("POST", "/api/model/open", {"path": path}, timeout=300))


@mcp.tool()
@_tool
def comsol_model_save(path: str | None = None, overwrite: bool = True) -> str:
    """Save the working model to a .mph file (defaults to its current path)."""
    payload = {"overwrite": bool(overwrite)}
    if path:
        payload["path"] = path
    return _dump(_http("POST", "/api/model/save", payload, timeout=300))


@mcp.tool()
@_tool
def comsol_tree(depth: int = 3, include_results: bool = False) -> str:
    """Show the model tree as indented text (labels, tags, node types).

    Plugin-created result artifacts are hidden and duplicate sibling rows are
    collapsed.  Use it to find node paths for comsol_node/comsol_set_node.

    Args:
        depth: tree depth (1-8).
        include_results: also show the Results branch (plots/exports/datasets).
    """
    tree = _http("GET", f"/api/model/tree?depth={max(1, min(int(depth), 8))}"
                        f"&include_results={'true' if include_results else 'false'}")
    lines = _tree_text(tree["root"])[:4000]
    return "\n".join(lines) + f"\n\nnodes={tree.get('nodes')}"


@mcp.tool()
@_tool
def comsol_params() -> str:
    """List global model parameters with expression, evaluated value and a
    usage classification: requires_rebuild (geometry/mesh), requires_solve,
    view_only, or unknown.
    """
    data = _http("GET", "/api/model/params")
    items = []
    for item in data.get("parameters") or []:
        usage = item.get("usage") or {}
        items.append({
            "name": item.get("name"),
            "expression": item.get("expression"),
            "value": item.get("value"),
            "description": item.get("description"),
            "stage": usage.get("stage"),
        })
    return _dump({"parameters": items, "count": len(items)})


@mcp.tool()
@_tool
def comsol_set_params(updates: dict | None = None, persist: bool = False,
                      create: dict | None = None, delete: list | None = None) -> str:
    """Set, create or delete global parameters.

    Args:
        updates: mapping of existing parameter name to expression, e.g. {"L": "0.3[m]"}.
        persist: also save the model after applying.
        create: mapping of new parameter name to expression (created if missing).
        delete: list of parameter names to remove.
    """
    payload: dict = {"persist": bool(persist)}
    if updates:
        payload["updates"] = updates
    if create:
        payload["create"] = create
    if delete:
        payload["delete"] = list(delete)
    if not (updates or create or delete):
        raise RuntimeError("Provide updates and/or create and/or delete")
    return _dump(_http("POST", "/api/model/params", payload))


@mcp.tool()
@_tool
def comsol_node(path: str, max_props: int = 45) -> str:
    """Inspect one model-tree node: tag, type, label, properties and selection.

    Args:
        path: slash-separated path; each segment may be a localized label
              ("physics/Heat Transfer") or a tag ("physics/ht").  Examples:
              "physics/ht", "physics/ht/hf1", "components/comp1/geometries/geom1".
        max_props: properties to show (default 45, 0 = all).  Unrelated default
                   properties of COMSOL features are filtered out.
    """
    data = _http("GET", f"/api/model/node?path={urllib.parse.quote(path)}")
    props = data.get("properties") or {}
    noise = ("BenzeneSurfaceType", "EthanolSurfaceType", "nPentaneSurfaceType",
             "WaterSurfaceType", "BoilingFluidType", "liqmatList", "vapmatList",
             "matList", "materialType", "showPhysicsSymbols", "loadGroup",
             "StudyStep", "pairContrib", "harmonicPerturbation", "pairContrib",
             "dummy_divider_prop", "lastchangedproperty", "changedproperties")
    clean = {k: v for k, v in props.items()
             if not any(part in k for part in noise)}
    shown = list(clean)[: int(max_props) if max_props else len(clean)]
    data["properties"] = {k: clean[k] for k in shown}
    hidden = len(props) - len(shown)
    if hidden > 0:
        data["properties_hidden"] = hidden
        data["hint"] = "pass max_props=0 for every property"
    return _dump(data)[:12000]


@mcp.tool()
@_tool
def comsol_set_node(path: str, values: dict | None = None, name: str | None = None,
                    value: str | None = None) -> str:
    """Set node properties (one property or a mapping) and mark the model dirty.

    Args:
        path: node path; segments may be labels or tags (e.g. "physics/ht/hf1").
        values: mapping of property name to value.
        name/value: set a single property instead.
    """
    payload: dict = {"path": path}
    if values:
        payload["values"] = values
    elif name is not None:
        payload["name"] = name
        payload["value"] = value
    else:
        raise RuntimeError("Provide values or name+value")
    return _dump(_http("POST", "/api/model/node/set", payload))


@mcp.tool()
@_tool
def comsol_python(code: str = "", mode: str = "exec", background: bool = False,
                  file: str | None = None) -> str:
    """Run Python against the open model (the escape hatch for model building).

    The namespace provides: model (MPh Model), java (raw COMSOL Java API),
    mph, np, json, data_dir.  Use it for geometry/physics/study construction;
    read comsol_help first.  Modes: exec (run code, result var returned) or
    eval (evaluate a single expression).

    Long jobs: pass background=True. The call returns a job id immediately;
    poll it with comsol_job(job_id). This is required for meshing/running a
    large study from Python because the inline request has a hard 900 s limit.
    ``file`` runs a local .py script with UTF-8-SIG (BOM) tolerance and is
    preferred over sending a large script through JSON.

    Args:
        code: Python source using `java` for the COMSOL API, e.g.
              j = java; j.geom().create("geom1", 2); j.geom("geom1").run()
        mode: exec or eval.
        background: submit to the background code-job queue and return a job id.
        file: local .py path to execute instead of code (UTF-8-SIG tolerated).
    """
    if file:
        script_path = Path(file).expanduser()
        if not script_path.is_file():
            raise RuntimeError(f"Python file not found: {script_path}")
        code = script_path.read_text(encoding="utf-8-sig")
        mode = "exec"
    if not code:
        raise RuntimeError("code or file is required")
    if background:
        result = _http("POST", "/api/code/jobs",
                       {"kind": "python", "code": code, "mode": mode}, timeout=30)
        job = result.get("job") or {}
        return _dump({
            "job_id": job.get("id"),
            "status": job.get("status"),
            "kind": "python",
            "seconds": 0,
            "hint": ("Poll comsol_job(job_id); cancel with comsol_job_cancel(job_id). "
                     "A running COMSOL Java call cannot be interrupted."),
            "stdout": "",
        })
    result = _http("POST", "/api/model/python", {"code": code, "mode": mode}, timeout=900)
    stdout = (result.get("stdout") or "")[-6000:]
    value = result.get("result")
    payload = {"seconds": result.get("seconds"), "stdout": stdout}
    if value is not None:
        try:
            payload["result"] = json.loads(json.dumps(value, default=str))
        except Exception:
            payload["result"] = str(value)[:4000]
    return _dump(payload)


@mcp.tool()
@_tool
def comsol_mesh(mesh: str | None = None, background: bool = False) -> str:
    """Build the model mesh (all meshes by default, or a named mesh tag).

    Returns element count, vertex count, min/mean quality and build seconds.
    Large 3D meshes can take many minutes: pass background=True to get a job
    id and poll comsol_job(job_id). Inline calls are capped at 900 s.
    """
    payload = {}
    if mesh:
        payload["mesh"] = mesh
    if background:
        result = _http("POST", "/api/code/jobs",
                       {"kind": "mesh", "mesh": mesh}, timeout=30)
        job = result.get("job") or {}
        return _dump({"job_id": job.get("id"), "status": job.get("status"),
                      "kind": "mesh",
                      "hint": "Poll comsol_job(job_id); a running mesh cannot be interrupted."})
    return _dump(_http("POST", "/api/mesh/build", payload, timeout=900))


@mcp.tool()
@_tool
def comsol_solve(study: str | None = None, mode: str = "batch",
                 params: dict | None = None, timeout_s: int = 1800,
                 wait_s: int = 120) -> str:
    """Start a solve job and wait up to wait_s seconds for it.

    Args:
        study: study tag (e.g. "std1"); defaults to the model's last study.
        mode: "batch" (separate COMSOL process, real progress, cancellable) or
              "inline" (fast in-session solve, no progress/cancel).
        params: optional parameter overrides applied before solving.
        timeout_s: kill the batch job after this many seconds.
        wait_s: 0 returns immediately with the job id; >0 waits before returning.

    Returns the job id plus progress and result when it finished.  If it is
    still running, use comsol_wait or comsol_job.
    """
    job = _http("POST", "/api/jobs/solve", {
        "study": study, "mode": mode, "params": params or {},
        "timeout_s": timeout_s,
    })
    job_id = job["job"]["id"]
    deadline = time.time() + max(0, int(wait_s))
    detail = _http("GET", f"/api/jobs/{job_id}")
    while detail.get("status") in ("queued", "running") and time.time() < deadline:
        time.sleep(1.2)
        detail = _http("GET", f"/api/jobs/{job_id}")
    out = _job_summary(detail)
    if detail.get("status") in ("queued", "running"):
        out["next"] = f"still running; call comsol_wait(job_id='{job_id}') or comsol_job('{job_id}')"
    return _dump(out)


@mcp.tool()
@_tool
def comsol_wait(job_id: str, timeout_s: int = 180) -> str:
    """Wait for a solve job and return its final status, log tail and result."""
    deadline = time.time() + max(1, min(int(timeout_s), 900))
    detail = _http("GET", f"/api/jobs/{job_id}")
    while detail.get("status") in ("queued", "running") and time.time() < deadline:
        time.sleep(1.5)
        detail = _http("GET", f"/api/jobs/{job_id}")
    return _dump(_job_summary(detail))


@mcp.tool()
@_tool
def comsol_job(job_id: str) -> str:
    """Read one job: status, phase, percent, log tail, solver rows and result."""
    detail = _http("GET", f"/api/jobs/{job_id}")
    return _dump(_job_summary(detail, log_tail=80))


@mcp.tool()
@_tool
def comsol_jobs() -> str:
    """List recent jobs with status, phase, percent and timing."""
    data = _http("GET", "/api/jobs")
    jobs = []
    for job in data.get("jobs") or []:
        jobs.append({k: job.get(k) for k in
                     ("id", "kind", "status", "mode", "study", "phase", "percent", "elapsed",
                      "created", "error")})
    return _dump({"jobs": jobs, "active": data.get("active")})


@mcp.tool()
@_tool
def comsol_job_cancel(job_id: str) -> str:
    """Cancel a queued/running solve or background Python/mesh job.

    Batch solves are killed safely. A running COMSOL Java call (Python/mesh)
    cannot be interrupted; the request is recorded and output is discarded.
    """
    return _dump(_http("POST", f"/api/jobs/{job_id}/cancel"))


@mcp.tool()
@_tool
def comsol_job_retry(job_id: str) -> str:
    """Re-run a failed or cancelled job with the same specification."""
    return _dump(_http("POST", f"/api/jobs/{job_id}/retry"))


@mcp.tool()
@_tool
def comsol_variables() -> str:
    """List expressions that COMSOL can evaluate for this model (e.g. T, u, p).

    Use these with comsol_image / comsol_field / comsol_eval.
    """
    return _dump(_http("GET", "/api/results/variables"))


@mcp.tool()
@_tool
def comsol_entities(geom: str | None = None) -> str:
    """List geometry entities and which boundary index is left/right/top/...

    Returns the geometry dimension, bounding box, entity counts and the
    directional boundary index sets computed from real COMSOL Box selections
    on the final geometry.  Use it before assigning boundary conditions when
    the physical side of an index matters.

    Args:
        geom: geometry tag (defaults to the first geometry, e.g. geom1).
    """
    path = "/api/model/entities" + (f"?geom={urllib.parse.quote(geom)}" if geom else "")
    return _dump(_http("GET", path))


@mcp.tool()
@_tool
def comsol_parameterize(path: str, prop: str, param: str,
                        expression: str | None = None) -> str:
    """Create/update a global parameter and bind a model property to it.

    This is the safe way to make a property follow a parameter: setting a
    parameter alone does nothing unless some property references it.

    Args:
        path: node path, e.g. "physics/ht/hf1" or "physics/Heat Transfer/Heat Flux 1".
        prop: property name, e.g. "q0".
        param: parameter name, e.g. "q0".
        expression: value expression used to create/update the parameter,
                    e.g. "1e5[W/m^2]"; omit to bind an existing parameter.
    """
    payload = {"path": path, "prop": prop, "param": param}
    if expression is not None:
        payload["expression"] = expression
    return _dump(_http("POST", "/api/model/parameterize", payload))


@mcp.tool()
@_tool
def comsol_probe(exprs: list[str], points: list,
                 time_index: int | str | None = None, dataset: str | None = None) -> str:
    """Evaluate expressions at explicit coordinates (2D: [x,y], 3D: [x,y,z]).

    Use it to verify boundary values, compare against an analytical solution,
    or sample a few points without exporting the whole field.  The response
    echoes the resolved used_time and dataset.

    Args:
        exprs: expressions to evaluate, e.g. ["T"].
        points: list of coordinate pairs/triples.
        time_index: 0-based solution time index, "last" (default) or -1.
        dataset: dataset tag/label when the model has several solutions.
    """
    payload = {"exprs": exprs, "points": points}
    if time_index is not None:
        payload["time_index"] = time_index
    if dataset:
        payload["dataset"] = dataset
    return _dump(_http("POST", "/api/results/probe", payload, timeout=600))


@mcp.tool()
@_tool
def comsol_sweep(param: str, values: list, study: str | None = None,
                 expr: str = "T", wait_s: int = 240,
                 mode_index: int | None = None) -> str:
    """Run one parameter sweep in a single COMSOL batch process.

    Much faster than N separate solves (one ~30 s COMSOL startup instead of N).
    Results include per-case min/max/mean for ``expr``.

    Args:
        param: global parameter name (must already be referenced by the model).
        values: values with units, e.g. ["1e5[W/m^2]", "2e5[W/m^2]"].
        study: study tag (default: last study).  Pass it explicitly when the
               model has several studies (e.g. a stationary and an eigenstudy).
        expr: expression summarised per case; use "freq" for an eigenfrequency
              study (reports first_mode_hz per case).
        wait_s: seconds to wait before returning the job id.
        mode_index: for expr="freq", which mode (1-based) is reported as
                    first_mode_hz (default 1).
    """
    payload = {"param": param, "values": values, "study": study, "expr": expr}
    if mode_index is not None:
        payload["mode_index"] = int(mode_index)
    job = _http("POST", "/api/jobs/sweep", payload)
    job_id = job["job"]["id"]
    deadline = time.time() + max(0, int(wait_s))
    detail = _http("GET", f"/api/jobs/{job_id}")
    while detail.get("status") in ("queued", "running") and time.time() < deadline:
        time.sleep(1.5)
        detail = _http("GET", f"/api/jobs/{job_id}")
    out = _job_summary(detail)
    if detail.get("status") in ("queued", "running"):
        out["next"] = f"still running; call comsol_wait(job_id='{job_id}')"
    return _dump(out)


@mcp.tool()
@_tool
def comsol_image(expr: str = "T", width: int = 1000, height: int = 700,
                 plot_type: str = "surface", fixed_range: list | None = None,
                 time_index: int | str | None = None, dataset: str | None = None,
                 mode_index: int | None = None, view: str | None = None):
    """Render a COMSOL result plot to PNG and return the image plus its file path.

    The renderer is COMSOL's own; colours are auto-scaled per image unless
    ``fixed_range`` is given, so compare cases with the returned stats/eval,
    not by PNG bytes.

    Args:
        expr: expression to plot, e.g. "T" (see comsol_variables).
        width/height: pixel size.
        plot_type: "surface", "contour" or "points".
        fixed_range: optional [min, max] colour range shared by several images.
        time_index: for transient solutions: 0-based index, "last" (default) or
                    -1; the response echoes used_time.
        dataset: dataset tag/label (see comsol_times) for multi-solution models.
        mode_index: 1-based eigenfrequency mode to render (eigen datasets only);
                    the response echoes used_mode. Plot a deformation expression
                    such as "solid.disp" or "solid.mises" for mode shapes.
        view: optional native camera for 3D models: "iso" (default look), "front",
              "back", "left", "right", "top" or "bottom" (see comsol_views to
              render several at once).  The returned used_view echoes it; the
              model's own camera and the plot group's view are restored after the
              export.
    """
    payload = {"expr": expr, "width": width, "height": height, "plot_type": plot_type}
    if fixed_range:
        payload["fixed_range"] = fixed_range
    if time_index is not None:
        payload["time_index"] = time_index
    if dataset:
        payload["dataset"] = dataset
    if mode_index is not None:
        payload["mode_index"] = int(mode_index)
    if view:
        payload["view"] = view
    data = _http("POST", "/api/results/image", payload, timeout=600)
    path = data.get("path")
    text = _dump({"expr": data.get("expr"), "dimension": data.get("dimension"),
                  "path": path, "bytes": data.get("bytes"),
                  "dataset": data.get("dataset"), "dataset_label": data.get("dataset_label"),
                  "result_rev": data.get("result_rev"), "results_stale": data.get("results_stale"),
                  "stats": data.get("stats"), "color_range": data.get("color_range"),
                  "used_time": data.get("used_time"), "used_mode": data.get("used_mode"),
                  "time_mode": data.get("time_mode"),
                  "used_view": data.get("used_view"),
                  "view_camera": data.get("view_camera"),
                  "camera_restored": data.get("camera_restored"),
                  "sha256_16": data.get("sha256_16"), "note": data.get("note"),
                  "hint": "the sidebar also shows this image; open the file for detail"})
    if path and Path(path).exists():
        return [text, Image(path=path)]
    return text


@mcp.tool()
@_tool
def comsol_views(expr: str = "T", views: list | None = None, width: int = 640,
                 height: int = 420, dataset: str | None = None,
                 time_index: int | str | None = None, mode_index: int | None = None,
                 fixed_range: list | None = None, plot_type: str = "surface"):
    """Render one result from several native COMSOL camera angles (3D only).

    Each PNG is COMSOL's own render with a real camera preset computed from the
    geometry bounding box; up to 6 images are returned.  The temporary camera is
    restored and removed after every export, so the model's own camera is not
    changed.  2D models return supported=false (no error).

    Args:
        expr: expression to plot, e.g. "T" (see comsol_variables).
        views: any of "iso", "front", "back", "left", "right", "top", "bottom";
               defaults to ["iso", "front", "top", "right"].
        width/height: pixel size per image (default 640x420).
        dataset: dataset tag/label (see comsol_times).
        time_index: 0-based index, "last" (default) or -1 for transient results.
        mode_index: 1-based eigenfrequency mode (eigen datasets only).
        fixed_range: optional [min, max] colour range shared by all views.
        plot_type: "surface", "contour" or "points".
    """
    payload = {"expr": expr, "width": width, "height": height, "plot_type": plot_type}
    if views:
        payload["views"] = views
    if fixed_range:
        payload["fixed_range"] = fixed_range
    if time_index is not None:
        payload["time_index"] = time_index
    if dataset:
        payload["dataset"] = dataset
    if mode_index is not None:
        payload["mode_index"] = int(mode_index)
    data = _http("POST", "/api/results/views", payload, timeout=900)
    shown = []
    images = []
    for item in data.get("views") or []:
        shown.append({key: item.get(key) for key in
                      ("name", "path", "url", "bytes", "sha256_16", "used_time",
                       "used_mode", "used_view", "camera_restored", "error")})
        path = item.get("path")
        if path and Path(path).exists() and len(images) < 6:
            images.append(Image(path=path))
    summary = {
        "supported": data.get("supported"),
        "dimension": data.get("dimension"),
        "expr": data.get("expr"),
        "dataset": data.get("dataset"),
        "requested_views": data.get("requested_views"),
        "available_views": data.get("available_views"),
        "count": data.get("count"),
        "ok": data.get("ok"),
        "failed_views": data.get("failed_views"),
        "views": shown,
        "used_time": data.get("used_time"),
        "used_mode": data.get("used_mode"),
        "files_dir": data.get("files_dir"),
        "reason": data.get("reason"),
        "note": data.get("note"),
        "hint": ("pass views=[...] to choose angles; open the PNG files for detail. "
                 "The sidebar shows the same exports."),
    }
    text = _dump(summary)
    if images:
        return [text] + images
    return text


@mcp.tool()
@_tool
def comsol_field(expr: str = "T", time_index: int | str | None = None,
                 max_points: int = 20000, dataset: str | None = None) -> str:
    """Export real field data (mesh points + values) and summarise it.

    The full arrays are written to a JSON file for the sidebar/plots; the tool
    returns statistics, bounding box and the dataset's time list instead of the
    raw data, to keep the conversation small.

    Args:
        expr: expression to sample.
        time_index: 0-based time index, "last" (default) or -1.  The response
                    echoes used_time so transient data is never confused with t=0.
        max_points: sampling limit for the interactive 3D preview.
    """
    payload = {"expr": expr, "max_points": int(max_points)}
    if time_index is not None:
        payload["time_index"] = time_index
    if dataset:
        payload["dataset"] = dataset
    data = _http("POST", "/api/results/field", payload, timeout=900)
    points = data.get("points") or []
    bbox = None
    if points:
        dims = len(points[0])
        bbox = [[round(min(p[d] for p in points), 6), round(max(p[d] for p in points), 6)]
                for d in range(dims)]
    out_dir = DATA_DIR / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)
    file_path = out_dir / f"field_{time.strftime('%Y%m%d-%H%M%S')}.json"
    file_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    summary = {
        "expr": data.get("expr"),
        "dataset": data.get("dataset"),
        "dimension": data.get("dimension"),
        "count": data.get("count"),
        "total_count": data.get("total_count"),
        "decimated": data.get("decimated"),
        "triangles": len(data.get("triangles") or []),
        "stats": data.get("stats"),
        "bbox": bbox,
        "value_unit": data.get("value_unit"),
        "times": data.get("times"),
        "time_index": data.get("time_index"),
        "used_time": data.get("used_time"),
        "file": str(file_path),
    }
    return _dump(summary)


@mcp.tool()
@_tool
def comsol_table(exprs: list[str], time_index: int | str | None = None,
                 max_rows: int = 40, dataset: str | None = None) -> str:
    """Export a tabular field table (coordinates + expressions) as CSV.

    Args:
        exprs: expressions to export, e.g. ["T"] or ["T", "ht.dTdy"].
        time_index: 0-based time index, "last" (default), -1, or "all" (one
                    column per time step).  The response echoes used_time.
        max_rows: rows to preview here (the CSV holds everything).
    """
    payload = {"exprs": exprs}
    if time_index is not None:
        payload["time_index"] = time_index
    if dataset:
        payload["dataset"] = dataset
    data = _http("POST", "/api/results/table", payload, timeout=900)
    rows = data.get("rows") or []
    out_dir = DATA_DIR / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / f"table_{time.strftime('%Y%m%d-%H%M%S')}.csv"
    with open(csv_path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(data.get("columns") or [])
        writer.writerows(rows)
    return _dump({
        "columns": data.get("columns"),
        "row_count": data.get("count"),
        "preview_rows": rows[:max(1, int(max_rows))],
        "csv": str(csv_path),
        "used_time": data.get("used_time"),
        "time_mode": data.get("time_mode"),
        "truncated_in_tool": data.get("truncated"),
    })


@mcp.tool()
@_tool
def comsol_times() -> str:
    """List solution datasets and which solver produced each (tag + kind)."""
    data = _http("GET", "/api/model/dataset")
    preferred = data.get("preferred") or {}
    return _dump({
        "datasets": data.get("datasets"),
        "dataset_info": data.get("dataset_info"),
        "computed_dataset": preferred.get("label"),
        "computed_kind": preferred.get("kind"),
        "times": data.get("times"),
        "time_count": data.get("time_count"),
        "inner_error": data.get("inner_error"),
        "hint": "pass dataset=<tag> to comsol_eval/field/table/probe/image when the model "
                "has several solutions (e.g. static + eigenfrequency).",
    })


@mcp.tool()
@_tool
def comsol_eval(exprs: list[str], time_index: int | str | None = None,
                dataset: str | None = None) -> str:
    """Evaluate expressions and return min/max/mean statistics (no raw arrays).

    Args:
        exprs: expressions such as ["T"], ["freq"] (eigenfrequency) or ["aveop1(T)"].
        time_index: 0-based time index, "last" (default), -1, or "all"
                    (per-time statistics).  The response echoes used_time, so
                    a transient result is never silently read at t=0.
        dataset: optional dataset tag/label (see comsol_times) when the model
                 has several solutions (e.g. static + eigenfrequency).  For an
                 eigenfrequency dataset, "freq" returns all modes.
    """
    results = []
    for expr in exprs:
        payload = {"expr": expr}
        if time_index is not None:
            payload["time_index"] = time_index
        if dataset:
            payload["dataset"] = dataset
        try:
            results.append(_http("POST", "/api/results/scalar", payload, timeout=300))
        except Exception as exc:
            results.append({"expr": expr, "error": str(exc)[:500]})
    return _dump({"results": results})


@mcp.tool()
@_tool
def comsol_desktop_open() -> str:
    """Save the model and open that copy in the COMSOL Desktop window.

    The desktop works on a saved file: call this again after changing the model
    to refresh it.  (COMSOL cannot live-sync one in-memory model into Desktop.)
    """
    return _dump(_http("POST", "/api/desktop/open", {}, timeout=300))


@mcp.tool()
@_tool
def comsol_backups() -> str:
    """List automatic model backups (taken before each solve)."""
    return _dump(_http("GET", "/api/backups"))


@mcp.tool()
@_tool
def comsol_restore_backup(name: str) -> str:
    """Open a backup model by file name or absolute path."""
    return _dump(_http("POST", "/api/backups/restore", {"name": name}, timeout=300))


def main() -> int:
    _log("start", f"mcp server pid={os.getpid()} daemon={_daemon()}")
    mcp.run(transport="stdio")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
