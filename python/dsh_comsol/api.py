"""Local HTTP API used by the DSH sidebar (through the host plugin proxy).

Loopback only.  Every COMSOL operation runs on the session actor thread; the
sidebar and the agent therefore share one serialised model state.
"""

from __future__ import annotations

import os
import secrets
import string
import subprocess
import time
import traceback
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

from . import paths
from .codejobs import CodeJobManager
from .exporters import Exporter
from .jobs import JobManager
from .paths import Settings
from .session import ComsolError, Session, _jsonable

STATE = {"rev": 0, "notes": []}
#: Last /api/state payload.  A background Python/mesh job runs on the COMSOL actor
#: thread, so calling session.state() then would block until the job finishes;
#: the sidebar must still be able to poll status during a 20-minute mesh.
_LAST_STATE: dict = {}

#: Result features created by this plugin; hidden from the default model tree.
_ARTIFACT_TAGS = {"dshpg", "dshexp", "dshdata", "dshcp", "dshpdata", "dshbox", "dshview"}
_ARTIFACT_PREFIXES = ("dshpg_", "dshexp_", "dshdata_", "dshcp_", "dshpdata_")


def _prune_tree(tree: dict, session: Session) -> dict:
    """Drop plugin artifacts and duplicate sibling rows from the model tree."""
    def walk(node: dict) -> dict | None:
        tag = str(node.get("tag") or "")
        if tag in _ARTIFACT_TAGS or tag.startswith(_ARTIFACT_PREFIXES):
            return None
        children = []
        seen = set()
        for child in node.get("children") or []:
            pruned = walk(child)
            if pruned is None:
                continue
            key = (pruned.get("tag"), pruned.get("label"), pruned.get("type"))
            if key in seen:
                continue
            seen.add(key)
            children.append(pruned)
        node["children"] = children
        return node

    root = tree.get("root")
    if isinstance(root, dict):
        tree = dict(tree)
        tree["root"] = walk(root) or {"path": "", "label": "model", "children": []}
        tree["pruned_artifacts"] = True
    return tree


def bump() -> None:
    STATE["rev"] = int(STATE["rev"]) + 1


def list_files(path: str | None, default_root: Path) -> dict:
    """List drives/folders/.mph files for the sidebar file browser.

    The browser only needs a path (never file bytes); opening still goes through
    ``/api/model/open`` on the daemon, so large models are not uploaded through
    the WebView.  Directories are listed first; only ``.mph`` files are exposed
    as openable entries, which keeps the dialog focused and avoids accidentally
    selecting arbitrary data files.
    """
    drives = [f"{c}:\\" for c in string.ascii_uppercase if Path(f"{c}:\\").exists()]
    raw = (path or "").strip().strip('"') or str(default_root)
    try:
        current = Path(raw).expanduser()
        if current.is_file():
            current = current.parent
        current = current.resolve()
    except Exception as exc:
        raise ComsolError(f"Invalid folder path: {raw} ({exc})") from exc
    entries: list[dict] = []
    truncated = False
    try:
        with os.scandir(current) as it:
            for item in it:
                try:
                    is_dir = item.is_dir(follow_symlinks=False)
                    if not is_dir and not item.name.lower().endswith(".mph"):
                        continue
                    stat = item.stat(follow_symlinks=False)
                    if len(entries) == 2000:
                        truncated = True
                        break
                    entries.append({
                        "name": item.name,
                        "path": str(current / item.name),
                        "is_dir": is_dir,
                        "size": None if is_dir else int(stat.st_size),
                        "modified": stat.st_mtime,
                    })
                except (OSError, ValueError):
                    continue
    except (FileNotFoundError, NotADirectoryError) as exc:
        raise ComsolError(f"Folder not found: {current}") from exc
    except PermissionError as exc:
        raise ComsolError(f"Permission denied: {current}") from exc
    except OSError as exc:
        raise ComsolError(f"Cannot read folder: {current} ({exc})") from exc
    entries.sort(key=lambda e: (not e["is_dir"], e["name"].casefold()))
    parent = current.parent
    return {
        "path": str(current),
        "parent": str(parent) if parent != current else None,
        "drives": drives,
        "home": str(Path.home()),
        "default_root": str(default_root),
        "entries": entries,
        "truncated": truncated,
    }


def create_app(settings: Settings) -> FastAPI:
    session = Session(settings)
    jobs = JobManager(session, settings)
    code_jobs = CodeJobManager(session, settings)
    exporter = Exporter(session, settings)
    # Local API token: every endpoint except /api/health requires this header.
    # The host proxy and the MCP server read the same file; the browser never
    # sees the token (it only talks to the same-origin host proxy).
    api_token = secrets.token_hex(16)
    try:
        paths.write_token(api_token)
    except Exception:
        pass
    app = FastAPI(title="dsh-comsol daemon", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.token = api_token

    @app.middleware("http")
    async def _require_local_token(request: Request, call_next):
        if request.url.path == "/api/health":
            return await call_next(request)
        supplied = request.headers.get("x-dsh-comsol-token") or ""
        if not secrets.compare_digest(supplied, api_token):
            return JSONResponse(status_code=401, content={
                "error": "missing or invalid X-DSH-COMSOL-Token; local API access is restricted",
                "kind": "auth"})
        return await call_next(request)

    app.state.session = session
    app.state.jobs = jobs
    app.state.code_jobs = code_jobs
    app.state.exporter = exporter

    @app.on_event("startup")
    def _announce_serving():
        paths.write_runtime_info(settings)
        STATE["notes"].append("http API serving")

    def A(fn, timeout: float = 1800.0):
        """Run ``fn`` on the COMSOL actor thread."""
        return session.run(fn, timeout=timeout)

    @app.exception_handler(ComsolError)
    async def _comsol_error(_request: Request, exc: ComsolError):
        return JSONResponse(status_code=400, content={"error": str(exc), "kind": "comsol"})

    @app.exception_handler(Exception)
    async def _generic_error(_request: Request, exc: Exception):
        return JSONResponse(status_code=500, content={
            "error": f"{type(exc).__name__}: {str(exc)[:1500]}",
            "kind": "daemon",
            "traceback": traceback.format_exc()[-3000:],
        })

    def must_not_be_busy() -> None:
        if jobs.is_busy():
            raise HTTPException(status_code=409, detail=(
                "A solve job is active or queued; the model is locked. "
                "Cancel it or wait for it to finish before editing."))
        if code_jobs.is_busy():
            raise HTTPException(status_code=409, detail=(
                "A background Python/mesh job is active; the model is locked. "
                "Poll it with /api/code/jobs/{id} and wait before editing."))

    def dir_size_mb(path: Path) -> float:
        total = 0
        try:
            for root, _dirs, files in os.walk(path):
                for name in files:
                    try:
                        total += os.path.getsize(os.path.join(root, name))
                    except OSError:
                        pass
        except Exception:
            pass
        return round(total / (1024 * 1024), 1)

    # ------------------------------------------------------------------ health
    @app.get("/api/health")
    def health():
        return {
            "ok": True,
            "pid": os.getpid(),
            "uptime_s": round(time.time() - jobs.started_at, 1),
            "data_dir": str(settings.data_dir),
            "comsol_version": settings.comsol_version,
            "session_started": session.started,
            "model_open": session.has_model(),
            "busy": jobs.is_busy(),
            "rev": STATE["rev"],
        }

    @app.get("/api/state")
    def state():
        merged_jobs = jobs.list() + code_jobs.list()
        merged_jobs.sort(key=lambda job: job.get("created") or 0, reverse=True)
        if code_jobs.is_busy():
            payload = dict(_LAST_STATE) if _LAST_STATE else {
                "session": {"started": True},
                "model": {"open": session.has_model(),
                          "name": session.meta.get("name"),
                          "path": session.meta.get("path")},
                "data_dir": str(settings.data_dir),
            }
            payload["rev"] = STATE["rev"]
            payload["server_time"] = time.time()
            payload["jobs"] = merged_jobs[:30]
            payload["code_jobs"] = code_jobs.list()[:10]
            payload["active_job"] = code_jobs.active() or payload.get("active_job")
            payload["busy"] = True
            payload["busy_reason"] = "background code/mesh job"
            return _jsonable(payload)
        payload = A(lambda: session.state())
        payload["rev"] = STATE["rev"]
        payload["server_time"] = time.time()
        payload["data_dir"] = str(settings.data_dir)
        payload["disk_mb"] = dir_size_mb(settings.data_dir)
        payload["notes"] = STATE["notes"][-20:]
        payload["jobs"] = merged_jobs[:30]
        payload["code_jobs"] = code_jobs.list()[:10]
        payload["active_job"] = jobs.active() or code_jobs.active()
        payload["busy"] = jobs.is_busy() or code_jobs.is_busy()
        try:
            _LAST_STATE.clear()
            _LAST_STATE.update(payload)
        except Exception:
            pass
        return _jsonable(payload)

    # ------------------------------------------------------------------- model
    @app.post("/api/model/new")
    def model_new(body: dict = Body(default={})):
        must_not_be_busy()
        name = str(body.get("name") or "model")
        info = A(lambda: session.new_model(name))
        bump()
        return {"model": info, "rev": STATE["rev"]}

    @app.post("/api/model/open")
    def model_open(body: dict = Body(default={})):
        must_not_be_busy()
        path = body.get("path")
        if not path:
            raise ComsolError("path is required")
        info = A(lambda: session.open_model(str(path)))
        bump()
        return {"model": info, "rev": STATE["rev"]}

    @app.post("/api/model/save")
    def model_save(body: dict = Body(default={})):
        path = body.get("path")
        info = A(lambda: session.save_model(path, overwrite=bool(body.get("overwrite", True))))
        bump()
        return {"model": info, "rev": STATE["rev"]}

    @app.post("/api/model/close")
    def model_close():
        must_not_be_busy()
        def _close():
            with session.lock:
                session._drop_current_model()
                session.meta.update({"name": None, "path": None, "dirty": False,
                                     "has_results": False, "solution_count": 0})
        A(_close)
        bump()
        return {"ok": True, "rev": STATE["rev"]}

    @app.get("/api/model/tree")
    def model_tree(depth: int = 4, include_results: bool = False):
        tree = A(lambda: session.tree(max_depth=max(1, min(int(depth), 8))))
        if not include_results:
            tree = _prune_tree(tree, session)
        return tree

    @app.get("/api/model/params")
    def model_params():
        return A(lambda: session.parameters())

    @app.post("/api/model/params")
    def model_params_set(body: dict = Body(default={})):
        must_not_be_busy()
        updates = body.get("updates") or {}
        create = body.get("create") or {}
        delete = body.get("delete") or []
        if not isinstance(updates, dict) or not isinstance(create, dict):
            raise ComsolError("updates/create must be objects of {name: expression}")
        if not isinstance(delete, list):
            raise ComsolError("delete must be a list of parameter names")
        if not updates and not create and not delete:
            raise ComsolError(
                "Nothing to do: provide updates {name: expr}, create {name: expr} or delete [names]")
        result = A(lambda: session.set_parameters(
            updates=updates, persist=bool(body.get("persist", False)),
            create=create, delete=delete))
        bump()
        result["rev"] = STATE["rev"]
        return result

    @app.post("/api/model/eval")
    def model_eval(body: dict = Body(default={})):
        exprs = body.get("exprs") or body.get("expr")
        if not exprs:
            raise ComsolError("exprs is required")
        return A(lambda: session.evaluate(exprs, body.get("unit"), body.get("dataset"),
                                          body.get("inner"), body.get("outer"),
                                          body.get("time_index")))

    @app.get("/api/model/dataset")
    def model_dataset(name: str | None = None):
        return A(lambda: session.dataset_info(name))

    @app.get("/api/model/node")
    def model_node(path: str):
        return A(lambda: session.node_info(path))

    @app.post("/api/model/node/set")
    def model_node_set(body: dict = Body(default={})):
        must_not_be_busy()
        path = body.get("path")
        if not path:
            raise ComsolError("path is required")
        if "values" in body and isinstance(body["values"], dict):
            result = A(lambda: session.set_properties(path, body["values"]))
        else:
            if "name" not in body:
                raise ComsolError("name (or values) is required")
            result = A(lambda: session.set_property(path, body["name"], body.get("value")))
        bump()
        return result

    @app.post("/api/model/node/select")
    def model_node_select(body: dict = Body(default={})):
        must_not_be_busy()
        result = A(lambda: session.set_selection(body.get("path"), body.get("entities") or []))
        bump()
        return result

    @app.post("/api/model/node/create")
    def model_node_create(body: dict = Body(default={})):
        must_not_be_busy()
        result = A(lambda: session.create_node(body.get("parent") or "", body.get("type"),
                                              body.get("name")))
        bump()
        return result

    @app.post("/api/model/node/remove")
    def model_node_remove(body: dict = Body(default={})):
        must_not_be_busy()
        result = A(lambda: session.remove_node(body.get("path")))
        bump()
        return result

    @app.post("/api/model/node/run")
    def model_node_run(body: dict = Body(default={})):
        must_not_be_busy()
        result = A(lambda: session.run_node(body.get("path")))
        bump()
        return result

    @app.post("/api/model/python")
    def model_python(body: dict = Body(default={})):
        must_not_be_busy()
        code = body.get("code")
        if not code:
            raise ComsolError("code is required")
        result = A(lambda: session.execute_python(str(code), str(body.get("mode") or "exec")))
        bump()
        return result

    @app.get("/api/model/entities")
    def model_entities(geom: str | None = None):
        return A(lambda: exporter.entities(geom))

    @app.get("/api/files/list")
    def files_list(path: str | None = None):
        """Browse local directories and .mph files for the open dialog."""
        return list_files(path, settings.data_dir / "models")

    @app.post("/api/model/parameterize")
    def model_parameterize(body: dict = Body(default={})):
        must_not_be_busy()
        path = body.get("path")
        prop = body.get("prop")
        name = body.get("param")
        if not path or not prop or not name:
            raise ComsolError("path, prop and param are required")
        result = A(lambda: session.parameterize(path, prop, name, body.get("expression")))
        bump()
        return result

    @app.post("/api/mesh/build")
    def mesh_build(body: dict = Body(default={})):
        must_not_be_busy()
        result = A(lambda: session.build_mesh(body.get("mesh")))
        bump()
        return result

    @app.get("/api/mesh/stats")
    def mesh_stats(mesh: str | None = None):
        return A(lambda: session.mesh_stats(mesh))

    # ------------------------------------------------------- background Python
    @app.post("/api/code/jobs")
    def code_job_submit(body: dict = Body(default={})):
        must_not_be_busy()
        kind = str(body.get("kind") or "python")
        spec = {"mode": body.get("mode") or "exec",
                "code": body.get("code") or "",
                "mesh": body.get("mesh")}
        job = code_jobs.submit(kind, spec)
        bump()
        return {"job": job.detail(),
                "hint": ("Poll GET /api/code/jobs/{id} (or MCP comsol_job). "
                         "A running COMSOL Java call cannot be interrupted; a cancel "
                         "request is honoured after it returns.")}

    @app.get("/api/code/jobs")
    def code_jobs_list():
        return {"jobs": code_jobs.list(), "active": code_jobs.active()}

    @app.get("/api/code/jobs/{job_id}")
    def code_job_detail(job_id: str):
        return code_jobs.get(job_id).detail()

    @app.post("/api/code/jobs/{job_id}/cancel")
    def code_job_cancel(job_id: str):
        result = code_jobs.cancel(job_id)
        bump()
        return result

    @app.post("/api/model/rebuild")
    def model_rebuild(body: dict = Body(default={})):
        """Re-run geometry and mesh after parameter changes (no solve).

        Returns per-step results; a failing step is reported in the payload
        (``ok: false``) instead of failing the whole request.
        """
        must_not_be_busy()
        geometry = bool(body.get("geometry", True))
        mesh = bool(body.get("mesh", True))

        def _rebuild():
            rebuild = session.rebuild(geometry=geometry, mesh=mesh)
            return {"rebuild": rebuild, "model": session.model_info()}

        result = A(_rebuild, timeout=1800)
        bump()
        result["rev"] = STATE["rev"]
        return result

    # -------------------------------------------------------------------- jobs
    @app.get("/api/jobs")
    def jobs_list():
        merged = jobs.list() + code_jobs.list()
        merged.sort(key=lambda job: job.get("created") or 0, reverse=True)
        return {"jobs": merged,
                "active": jobs.active() or code_jobs.active()}

    @app.post("/api/jobs/solve")
    def jobs_solve(body: dict = Body(default={})):
        spec = {
            "study": body.get("study"),
            "mode": body.get("mode") or "batch",
            "params": body.get("params") or {},
            "timeout_s": body.get("timeout_s") or 1800,
            "sweep": body.get("sweep"),
        }
        job = jobs.submit_solve(spec)
        bump()
        return {"job": job.summary(), "rev": STATE["rev"]}

    @app.post("/api/jobs/sweep")
    def jobs_sweep(body: dict = Body(default={})):
        param = body.get("param")
        values = body.get("values") or []
        if not param or not values:
            raise ComsolError("param and values are required for a sweep")
        spec = {
            "study": body.get("study"),
            "mode": "batch",
            "params": {},
            "timeout_s": body.get("timeout_s") or 3600,
            "sweep": {"param": str(param), "values": list(values),
                      "expr": body.get("expr"),
                      "mode_index": body.get("mode_index")},
        }
        job = jobs.submit_solve(spec)
        bump()
        return {"job": job.summary(), "rev": STATE["rev"]}

    @app.get("/api/jobs/{job_id}")
    def job_detail(job_id: str):
        try:
            return jobs.get(job_id).detail()
        except ComsolError:
            return code_jobs.get(job_id).detail()

    @app.post("/api/jobs/{job_id}/cancel")
    def job_cancel(job_id: str):
        try:
            result = jobs.cancel(job_id)
        except ComsolError:
            result = code_jobs.cancel(job_id)
        bump()
        return result

    @app.post("/api/jobs/{job_id}/retry")
    def job_retry(job_id: str):
        job = jobs.retry(job_id)
        bump()
        return {"job": job.summary(), "rev": STATE["rev"]}

    # ----------------------------------------------------------------- results
    @app.get("/api/results/variables")
    def results_variables():
        return A(lambda: exporter.variables())

    @app.post("/api/results/mesh")
    def results_mesh(body: dict = Body(default={})):
        """Real mesh surface topology (vertices + triangles) for the interactive field view.

        Read-only and cached per model revision; ``dataset`` in the body is
        accepted for symmetry but not needed (topology is geometry-only).
        """
        return A(lambda: session.mesh_topology(), timeout=600)

    @app.get("/api/results/plots")
    def results_plots():
        return A(lambda: exporter.plot_list())

    @app.post("/api/results/image")
    def results_image(body: dict = Body(default={})):
        return A(lambda: exporter.export_image(
            expr=body.get("expr") or "T",
            plot_group=body.get("plot_group"),
            width=body.get("width") or 1000,
            height=body.get("height") or 700,
            dimension=body.get("dimension"),
            plot_type=body.get("plot_type") or "surface",
            fixed_range=body.get("fixed_range"),
            time_index=body.get("time_index"),
            dataset=body.get("dataset"),
            mode_index=body.get("mode_index"),
            view=body.get("view"),
        ), timeout=900)

    @app.post("/api/results/views")
    def results_views(body: dict = Body(default={})):
        """Native multi-angle export: one PNG per camera preset (3D only)."""
        return A(lambda: exporter.export_views(
            expr=body.get("expr") or "T",
            views=body.get("views"),
            width=body.get("width") or 640,
            height=body.get("height") or 420,
            dimension=body.get("dimension"),
            plot_type=body.get("plot_type") or "surface",
            fixed_range=body.get("fixed_range"),
            time_index=body.get("time_index"),
            dataset=body.get("dataset"),
            mode_index=body.get("mode_index"),
        ), timeout=900)

    @app.post("/api/results/probe")
    def results_probe(body: dict = Body(default={})):
        exprs = body.get("exprs") or ([body["expr"]] if body.get("expr") else ["T"])
        points = body.get("points") or []
        if not points:
            raise ComsolError("points is required, e.g. [[0.1, 0.05], ...]")
        return A(lambda: exporter.probe_points(
            exprs, points, body.get("dimension"), body.get("time_index"),
            body.get("dataset")), timeout=600)

    @app.get("/api/results/file")
    def results_file(name: str):
        path = exporter.resolve_export_file(name)
        return FileResponse(str(path))

    @app.post("/api/results/field")
    def results_field(body: dict = Body(default={})):
        return A(lambda: exporter.field_payload(
            expr=body.get("expr") or "T",
            dataset=body.get("dataset"),
            time_index=body.get("time_index"),
            max_points=int(body.get("max_points") or 30000),
        ), timeout=900)

    @app.post("/api/results/table")
    def results_table(body: dict = Body(default={})):
        exprs = body.get("exprs") or ["T"]
        return A(lambda: exporter.export_table(exprs, body.get("time_index"),
                                               body.get("dataset")), timeout=900)

    @app.post("/api/results/scalar")
    def results_scalar(body: dict = Body(default={})):
        return A(lambda: exporter.evaluate_scalar(body.get("expr") or "T",
                                                  body.get("time_index"),
                                                  body.get("dataset")))

    # ---------------------------------------------------------------- backups
    @app.get("/api/backups")
    def backups_list():
        folder = settings.data_dir / "backups"
        items = []
        if folder.exists():
            for path in sorted(folder.glob("*.mph"), key=lambda p: p.stat().st_mtime,
                               reverse=True)[:50]:
                items.append({"name": path.name, "path": str(path),
                              "mb": round(path.stat().st_size / (1024 * 1024), 2),
                              "mtime": path.stat().st_mtime})
        return {"backups": items}

    @app.post("/api/backups/restore")
    def backups_restore(body: dict = Body(default={})):
        must_not_be_busy()
        name = body.get("name") or body.get("path")
        if not name:
            raise ComsolError("name is required")
        path = Path(name)
        if not path.is_absolute():
            path = settings.data_dir / "backups" / Path(name).name
        if not path.exists():
            raise ComsolError(f"Backup not found: {path}")
        info = A(lambda: session.open_model(str(path)))
        bump()
        return {"model": info, "restored_from": str(path)}

    # ---------------------------------------------------------------- desktop
    @app.post("/api/desktop/open")
    def desktop_open(body: dict = Body(default={})):
        if not session.has_model():
            raise ComsolError("No model is open.")
        target = body.get("path")
        if not target:
            # Never overwrite the working model file: COMSOL may hold it open, and
            # the Desktop window should be a snapshot anyway.  A snapshot save also
            # leaves the session's path/dirty/save_state untouched.
            stamp = time.strftime("%Y%m%d-%H%M%S")
            stem = str((session.meta or {}).get("name") or "model").replace(" ", "_")
            target = str(settings.data_dir / "desktop" / f"{stem}_{stamp}.mph")
        saved = A(lambda: session.save_snapshot(str(target)), timeout=600)
        exe = None
        for candidate in ("comsolxpl", "comsol"):
            try:
                exe = paths.comsol_exe(candidate)
                break
            except Exception:
                exe = None
        if not exe:
            raise ComsolError("COMSOL Desktop executable not found")
        try:
            proc = subprocess.Popen(
                [exe, str(saved)], cwd=str(Path(exe).parent),
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0)
        except Exception as exc:
            raise ComsolError(f"Could not launch COMSOL Desktop: {exc}") from exc
        bump()
        return {"launched": True, "pid": proc.pid, "exe": exe, "file": str(saved),
                "snapshot": True,
                "working_path": session.meta.get("working_path"),
                "save_state": session.meta.get("save_state"),
                "note": "COMSOL Desktop opens a saved snapshot copy; the working model "
                        "path, dirty flag and save state are unchanged. Run this again after "
                        "further model changes to refresh the desktop window."}

    # ------------------------------------------------------------------- misc
    @app.get("/api/notes")
    def notes():
        return {"notes": STATE["notes"]}

    @app.post("/api/shutdown")
    def shutdown():
        A(lambda: session.shutdown(), timeout=60)
        return {"ok": True}

    return app
