"""Background jobs for long non-solve work (Python scripts, 3D meshing).

The browse/solve path already has ``JobManager``, but ``comsol_python`` and
``comsol_mesh`` used to run inline.  A 15-minute mesh easily exceeded the MCP
request timeout; the HTTP client then returned a TimeoutError while the daemon
kept holding the model lock.  These jobs give long operations the same
submit/poll/cancel shape as solves, without pretending that a running COMSOL
Java call can be interrupted (it cannot be killed safely).

Jobs are intentionally in-memory: they are diagnostic operations, not results.
A daemon restart cancels them and leaves the already-saved model/result files
untouched.
"""

from __future__ import annotations

import threading
import time
import traceback
import uuid
from collections import deque

from .session import ComsolError, Session, _jsonable
from .paths import Settings


class CodeJob:
    def __init__(self, kind: str, spec: dict, settings: Settings):
        self.id = uuid.uuid4().hex[:10]
        self.kind = kind                 # "python" | "mesh"
        self.spec = dict(spec or {})
        self.status = "queued"           # queued|running|succeeded|failed|cancelled
        self.created = time.time()
        self.started = None
        self.finished = None
        self.seconds = None
        self.phase = "queued"
        self.stdout = ""
        self.result = {}
        self.error = None
        self.traceback = None
        self.cancel_requested = False
        self.max_stdout = 30000

    def summary(self) -> dict:
        elapsed = None
        if self.started:
            elapsed = round((self.finished or time.time()) - self.started, 1)
        return _jsonable({
            "id": self.id,
            "kind": self.kind,
            "mode": self.spec.get("mode") or "exec",
            "status": self.status,
            "phase": self.phase,
            "percent": None,
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
            "elapsed": elapsed,
            "error": self.error,
            "cancel_requested": self.cancel_requested,
            "log_lines": len(self.stdout.splitlines()) if self.stdout else 0,
            "series_points": 0,
            "result": self.result if self.status == "succeeded" else {},
        })

    def detail(self) -> dict:
        data = self.summary()
        data["stdout"] = self.stdout[-20000:]
        data["log_tail"] = self.stdout.splitlines()[-300:]
        data["spec"] = _jsonable(self.spec)
        if self.traceback:
            data["traceback"] = self.traceback[-6000:]
        return data


class CodeJobManager:
    """Single-worker FIFO for Python/mesh operations."""

    def __init__(self, session: Session, settings: Settings):
        self.session = session
        self.settings = settings
        self.jobs: dict[str, CodeJob] = {}
        self.order: list[str] = []
        self.queue: deque[str] = deque()
        self.lock = threading.RLock()
        self._worker: threading.Thread | None = None
        self._stop = threading.Event()
        self.active_id: str | None = None

    # ------------------------------------------------------------------ public
    def start(self) -> None:
        if self._worker and self._worker.is_alive():
            return
        self._stop.clear()
        self._worker = threading.Thread(target=self._loop, name="comsol-code-jobs", daemon=True)
        self._worker.start()

    def stop(self) -> None:
        self._stop.set()
        with self.lock:
            active = self.jobs.get(self.active_id) if self.active_id else None
            if active:
                active.cancel_requested = True
        if self._worker:
            self._worker.join(timeout=5)

    def submit(self, kind: str, spec: dict) -> CodeJob:
        kind = str(kind or "").strip().lower()
        if kind not in ("python", "mesh"):
            raise ComsolError("kind must be 'python' or 'mesh'")
        if not self.session.has_model() and kind in ("python", "mesh"):
            raise ComsolError("No model is open.")
        with self.lock:
            busy = [j for j in self.jobs.values() if j.status in ("queued", "running")]
            if len(busy) >= 2:
                raise ComsolError("A background code/mesh job is already running; "
                                  "poll it with comsol_job before submitting another.")
            job = CodeJob(kind, spec, self.settings)
            self.jobs[job.id] = job
            self.order.append(job.id)
            self.queue.append(job.id)
        self.start()
        return job

    def get(self, job_id: str) -> CodeJob:
        with self.lock:
            job = self.jobs.get(job_id)
        if job is None:
            raise ComsolError(f"Unknown code job: {job_id}")
        return job

    def list(self) -> list[dict]:
        with self.lock:
            return [self.jobs[jid].summary() for jid in reversed(self.order) if jid in self.jobs]

    def active(self) -> dict | None:
        with self.lock:
            job = self.jobs.get(self.active_id) if self.active_id else None
            if job:
                return job.summary()
            for jid in self.order:
                j = self.jobs.get(jid)
                if j and j.status == "queued":
                    return j.summary()
        return None

    def is_busy(self) -> bool:
        with self.lock:
            return any(j.status in ("queued", "running") for j in self.jobs.values())

    def cancel(self, job_id: str) -> dict:
        job = self.get(job_id)
        with self.lock:
            if job.status == "queued":
                try:
                    self.queue.remove(job.id)
                except ValueError:
                    pass
                job.status = "cancelled"
                job.finished = time.time()
                job.phase = "cancelled before start"
            elif job.status == "running":
                # A blocking COMSOL Java call cannot be interrupted safely from
                # another thread.  Mark it, report honestly, and discard the
                # output when the call returns.
                job.cancel_requested = True
                job.phase = "cancel requested (waiting for COMSOL call)"
            else:
                return {"job": job.summary(), "note": "job already finished"}
        return {"job": job.summary()}

    # ------------------------------------------------------------------ worker
    def _loop(self) -> None:
        while not self._stop.is_set():
            job = None
            with self.lock:
                if self.queue:
                    job = self.jobs.get(self.queue.popleft())
            if job is None:
                time.sleep(0.15)
                continue
            self._run(job)
            with self.lock:
                self.active_id = None

    def _run(self, job: CodeJob) -> None:
        with self.lock:
            if job.status == "cancelled":
                return
            job.status = "running"
            job.started = time.time()
            self.active_id = job.id
            job.phase = "meshing" if job.kind == "mesh" else "executing Python"
        try:
            # COMSOL's API is only safe on the session actor thread.  The long
            # timeout is deliberate: the HTTP caller polls this job instead of
            # holding a 15-minute request open.
            if job.kind == "mesh":
                result = self.session.run(
                    lambda: self.session.build_mesh(job.spec.get("mesh")),
                    timeout=86400)
            else:
                result = self.session.run(
                    lambda: self.session.execute_python(str(job.spec.get("code") or ""),
                                                        str(job.spec.get("mode") or "exec")),
                    timeout=86400)
            with self.lock:
                job.seconds = round(time.time() - job.started, 1)
                job.stdout = str((result or {}).get("stdout") or "")[-job.max_stdout:]
                if job.cancel_requested:
                    job.status = "cancelled"
                    job.phase = "cancelled; COMSOL call completed but its output was discarded"
                    job.error = "cancelled by request (the running COMSOL call could not be interrupted)"
                else:
                    job.status = "succeeded"
                    job.phase = "done"
                    job.result = result
                job.finished = time.time()
        except Exception as exc:  # noqa: BLE001 - job boundary
            with self.lock:
                job.status = "failed"
                job.phase = "failed"
                job.error = f"{type(exc).__name__}: {str(exc)[:3000]}"
                job.traceback = traceback.format_exc()[-6000:]
                job.finished = time.time()
                job.seconds = round((job.finished or time.time()) - (job.started or job.created), 1)
