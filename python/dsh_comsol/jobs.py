"""Asynchronous solve jobs.

Real progress comes from COMSOL's own batch progress log (``-batchlog``):
percent, phase, time-step and iteration tables.  Nothing is synthesised — when
COMSOL reports nothing, the job reports no numbers.
"""

from __future__ import annotations

import math
import os
import re
import subprocess
import threading
import time
import uuid
from collections import deque
from pathlib import Path

from . import paths
from .paths import Settings
from .session import ComsolError, Session, _jsonable

PROGRESS_RE = re.compile(r"(?:当前进度|Progress)\s*[::：]\s*(\d+)\s*%"
                         r"(?:\s*-\s*(.*?))?\s*$")
SECTION_RE = re.compile(r"[<\-]+.*?[“\"](.+?)[”\"].*?[-]>+")
SOLVE_TIME_RE = re.compile(r"(?:求解时间|Solution time)\s*[::：]\s*([0-9.]+)")
TOTAL_TIME_RE = re.compile(r"(?:总时间|Total time)\s*[::：]\s*([0-9.]+)")
OPEN_TIME_RE = re.compile(r"(?:打开时间|Opening time)\s*[::：]\s*([0-9.]+)")
SAVE_MODEL_RE = re.compile(r"(?:正在保存模型|Saving model)\s*[::：]\s*(.+?)\s*$")

STATIONARY_HEADER = "Iter"
TRANSIENT_HEADER = "Step"

#: Solver table columns are parsed by NAME from COMSOL's own header lines:
#: stationary ``Iter SolEst Damping Stepsize #Res #Jac #Sol LinErr LinRes``
#: transient ``Step Time Stepsize Res Jac Sol Order Tfail NLfail LinErr LinRes``.
#: ``#Res``/``Res`` are *residual evaluation counts* (``res_evals``), never the
#: residual value itself; ``LinErr``/``LinRes`` are the linear solver errors.
SOLVER_INT_FIELDS = {"iter", "step", "res_evals", "jac", "sol", "order", "tfail", "nlfail"}
SOLVER_FLOAT_FIELDS = {"soloest", "damping", "stepsize", "time", "linerr", "linres"}
SOLVER_COLUMN_NAMES = {
    "iter": "iter", "step": "step", "time": "time", "stepsize": "stepsize",
    "solest": "soloest", "damping": "damping",
    "res": "res_evals", "res_evals": "res_evals",
    "jac": "jac", "sol": "sol", "order": "order",
    "tfail": "tfail", "nlfail": "nlfail",
    "linerr": "linerr", "linres": "linres",
}


def parse_solver_header(line: str):
    """Parse a COMSOL solver table header line.

    Returns ``(kind, [(field, start, end), ...])`` or ``None``.  Column bounds
    are derived from the header token *end* positions, which is how COMSOL
    right-aligns the numeric cells (verified against real batch logs).
    """
    if not line:
        return None
    tokens = [(m.group(0), m.start(), m.end()) for m in re.finditer(r"\S+", line)]
    if not tokens:
        return None
    names = [token[0].lower().lstrip("#") for token in tokens]
    if names[:1] == ["iter"] and "solest" in names:
        kind = "stationary"
    elif names[:1] == ["step"] and "time" in names and "stepsize" in names:
        kind = "transient"
    else:
        return None
    layout = []
    previous_end = 0
    for (_token, _start, end), name in zip(tokens, names):
        field = SOLVER_COLUMN_NAMES.get(name)
        if field:
            layout.append((field, previous_end, end))
        previous_end = end
    if "linres" not in [field for field, _s, _e in layout]:
        return None
    return kind, layout


def parse_solver_row(line: str, kind: str, layout) -> dict | None:
    """Parse one numeric solver-table row into named values.

    Missing/flag cells become ``None`` (e.g. the initial transient step prints
    ``- out`` for Stepsize).  ``res`` is always ``None`` here: COMSOL's tables
    only report residual *evaluation counts* (``res_evals``) plus the linear
    solver ``linerr``/``linres``; a nonlinear residual column is not printed.
    """
    if not line or not layout:
        return None
    if not re.match(r"^\s{0,10}\d+\s", line):
        return None
    point: dict = {"kind": kind}
    for field, start, end in layout:
        text = line[start:end].strip()
        if "out" in text.lower():
            point["output"] = True
            text = re.sub(r"\bout\b", "", text, flags=re.IGNORECASE).strip()
        if not text:
            point[field] = None
            continue
        if field == "stepsize" and text.startswith("-"):
            point[field] = None
            continue
        try:
            point[field] = int(float(text)) if field in SOLVER_INT_FIELDS else float(text)
        except ValueError:
            point[field] = None
    if point.get("iter") is None and point.get("step") is None:
        return None
    point.setdefault("res", None)
    return point


def _now() -> float:
    return time.time()


def _decode_line(raw: bytes) -> str:
    """COMSOL batch logs are usually UTF-8 but can fall back to the system GBK."""
    for encoding in ("utf-8", "gbk"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


class Job:
    def __init__(self, spec: dict, session: Session, settings: Settings):
        self.id = spec.get("id") or uuid.uuid4().hex[:10]
        self.spec = dict(spec)
        self.session = session
        self.settings = settings
        self.status = "queued"           # queued|running|succeeded|failed|cancelled
        self.created = _now()
        self.started = None
        self.finished = None
        self.phase = "queued"
        self.percent = None
        self.progress_points: list[dict] = []
        self.series: list[dict] = []
        self.log_lines: deque[str] = deque(maxlen=settings.max_log_lines)
        self.log_offset_seen = 0
        self.table_kind = None
        self.table_columns: list[str] = []
        self.table_layout = None
        self.last_log_at = None
        self.stalled = False
        self.error = None
        self.result = {}
        self.proc = None
        self.cancel_requested = False
        self.timeout_s = float(spec.get("timeout_s") or 1800)
        self.mode = spec.get("mode") or "batch"
        self.study = spec.get("study")
        self.params = spec.get("params") or {}
        self.expected_name = spec.get("model_name") or "model"
        self.input_path = None
        self.output_path = None
        self.log_path = None
        self.load_seconds = None
        self.backup_path = None

    # ------------------------------------------------------------------ public
    def summary(self) -> dict:
        elapsed = None
        if self.started:
            elapsed = round((self.finished or _now()) - self.started, 1)
        return _jsonable({
            "id": self.id,
            "status": self.status,
            "mode": self.mode,
            "study": self.study,
            "params": self.params,
            "phase": self.phase,
            "percent": self.percent,
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
            "elapsed": elapsed,
            "error": self.error,
            "result": self.result,
            "stalled": self.stalled,
            "cancel_requested": self.cancel_requested,
            "log_lines": len(self.log_lines),
            "series_points": len(self.series),
            "output_path": self.output_path,
            "backup_path": self.backup_path,
            "model_name": self.expected_name,
        })

    def detail(self) -> dict:
        data = self.summary()
        tail = []
        for line in self.log_lines:
            if not tail or tail[-1] != line:
                tail.append(line)
        data["log_tail"] = tail[-400:]
        data["series"] = self.series[-1200:]
        data["progress_points"] = self.progress_points[-400:]
        data["spec"] = _jsonable(self.spec)
        return data


class JobManager:
    """Single-worker job queue with batch progress parsing."""

    def __init__(self, session: Session, settings: Settings):
        self.session = session
        self.settings = settings
        self.jobs: dict[str, Job] = {}
        self.order: list[str] = []
        self.queue: deque[str] = deque()
        self.lock = threading.RLock()
        self._worker = None
        self._stop = threading.Event()
        self.active_id: str | None = None
        self.started_at = _now()

    # --------------------------------------------------------------- lifecycle
    def start(self) -> None:
        if self._worker and self._worker.is_alive():
            return
        self._stop.clear()
        self._worker = threading.Thread(target=self._loop, name="comsol-jobs", daemon=True)
        self._worker.start()

    def stop(self) -> None:
        self._stop.set()
        with self.lock:
            active = self.jobs.get(self.active_id) if self.active_id else None
        if active:
            self._cancel_process(active)
        if self._worker:
            self._worker.join(timeout=5)

    def _loop(self) -> None:
        while not self._stop.is_set():
            job = None
            with self.lock:
                if self.queue:
                    job = self.jobs.get(self.queue.popleft())
            if job is None:
                time.sleep(0.15)
                continue
            try:
                if job.mode == "inline":
                    self._run_inline(job)
                else:
                    self._run_batch(job)
            except Exception as exc:  # never kill the worker
                with self.lock:
                    if job.status == "running":
                        job.status = "failed"
                        job.error = f"{type(exc).__name__}: {str(exc)[:1500]}"
                        job.finished = _now()
            finally:
                with self.lock:
                    self.active_id = None

    # ------------------------------------------------------------------ intake
    def submit_solve(self, spec: dict) -> Job:
        spec = dict(spec or {})
        if not self.session.has_model():
            raise ComsolError("No model is open; cannot solve.")
        with self.lock:
            busy = [j for j in self.jobs.values() if j.status in ("queued", "running")]
            if len(busy) >= 4:
                raise ComsolError("Job queue is full (4 pending). Wait for a job to finish first.")
            spec.setdefault("model_name", self.session.meta.get("name") or "model")
            job = Job(spec, self.session, self.settings)
            self.jobs[job.id] = job
            self.order.append(job.id)
            self.queue.append(job.id)
        self.start()
        return job

    def get(self, job_id: str) -> Job:
        with self.lock:
            job = self.jobs.get(job_id)
        if job is None:
            raise ComsolError(f"Unknown job: {job_id}")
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

    def find_stalled(self) -> list[str]:
        with self.lock:
            return [j.id for j in self.jobs.values() if j.status == "running" and j.stalled]

    # ------------------------------------------------------------------ cancel
    def cancel(self, job_id: str) -> dict:
        job = self.get(job_id)
        with self.lock:
            if job.status == "queued":
                try:
                    self.queue.remove(job.id)
                except ValueError:
                    pass
                job.status = "cancelled"
                job.finished = _now()
                job.error = "cancelled before start"
                return {"id": job.id, "status": job.status}
            if job.status != "running":
                raise ComsolError(f"Job {job.id} is {job.status}; nothing to cancel.")
            job.cancel_requested = True
        if job.mode == "inline":
            job.phase = "cancel requested (inline solve cannot be interrupted by COMSOL)"
            return {"id": job.id, "status": job.status, "note": "inline solve cannot be cancelled"}
        self._cancel_process(job)
        return {"id": job.id, "status": job.status}

    def _cancel_process(self, job: Job) -> None:
        proc = job.proc
        if proc is None:
            return
        try:
            proc.terminate()
        except Exception:
            pass
        for _ in range(16):
            if proc.poll() is not None:
                break
            time.sleep(0.25)
        if proc.poll() is None:
            try:
                subprocess.run(
                    ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                    capture_output=True, creationflags=paths_child_flags(),
                )
            except Exception:
                pass
        with self.lock:
            if job.status == "running":
                job.status = "cancelled"
                job.finished = _now()
                job.phase = "cancelled"

    # ------------------------------------------------------------------ retry
    def retry(self, job_id: str) -> Job:
        job = self.get(job_id)
        spec = dict(job.spec)
        spec.pop("id", None)
        return self.submit_solve(spec)

    # ----------------------------------------------------------- batch runner
    def _run_batch(self, job: Job) -> None:
        with self.lock:
            job.status = "running"
            job.started = _now()
            job.phase = "preparing model snapshot"
            self.active_id = job.id
        folder = paths.job_dir(job.id)
        job.input_path = str(folder / "input.mph")
        job.output_path = str(folder / "output.mph")
        job.log_path = str(folder / "batch.log")
        for stale in (job.input_path, job.output_path, job.log_path):
            if os.path.exists(stale):
                os.unlink(stale)

        # 1) apply parameter overrides, back up, save snapshot (on the COMSOL actor)
        try:
            def _prepare():
                if job.params:
                    self.session.set_parameters(job.params)
                if self.session.meta.get("path"):
                    job.backup_path = self.session.backup("pre_solve")
                self.session.save_snapshot(job.input_path)
            self.session.run(_prepare, timeout=900)
        except Exception as exc:
            with self.lock:
                job.status = "failed"
                job.error = f"Could not prepare model snapshot: {str(exc)[:1200]}"
                job.finished = _now()
                job.phase = "failed"
            return

        study = job.study
        if not study:
            try:
                study = self.session.run(lambda: self.session.study_tags()[-1])
            except Exception:
                study = None
            job.study = study
        if not study:
            with self.lock:
                job.status = "failed"
                job.error = "No study found in the model; add a study first."
                job.finished = _now()
                job.phase = "failed"
            return

        try:
            batch = paths.comsol_exe("comsolbatch")
        except Exception as exc:
            with self.lock:
                job.status = "failed"
                job.error = f"COMSOL batch executable not found: {exc}"
                job.finished = _now()
                job.phase = "failed"
            return

        cmd = [
            batch,
            "-inputfile", job.input_path,
            "-outputfile", job.output_path,
            "-study", str(study),
            "-batchlog", job.log_path,
            "-batchlogout",
            "-np", str(self.settings.cores),
            "-tmpdir", str(self.settings.data_dir / "tmp"),
        ]
        sweep = job.spec.get("sweep") or {}
        if sweep.get("param") and sweep.get("values"):
            values = [str(v) for v in sweep["values"]]
            cmd += ["-pname", str(sweep["param"]), "-plist", ",".join(values)]
            with self.lock:
                job.log_lines.append(
                    f"[dsh-comsol] parameter sweep: {sweep['param']} = {', '.join(values)}")
        with self.lock:
            job.phase = "starting COMSOL batch"
            job.log_lines.append(f"$ {' '.join(cmd)}")
        env = paths.child_env()
        try:
            proc = subprocess.Popen(
                cmd, cwd=str(folder), env=env,
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                creationflags=paths_child_flags(),
            )
        except Exception as exc:
            with self.lock:
                job.status = "failed"
                job.error = f"Failed to launch COMSOL batch: {str(exc)[:1200]}"
                job.finished = _now()
                job.phase = "failed"
            return
        with self.lock:
            job.proc = proc

        reader = threading.Thread(target=self._pump_stdout, args=(job, proc), daemon=True)
        reader.start()

        file_pos = 0
        buffer = b""
        last_size = 0
        deadline = job.started + job.timeout_s
        while True:
            rc = proc.poll()
            # read new log bytes (decode per line; logs may be UTF-8 or GBK)
            if job.log_path and os.path.exists(job.log_path):
                try:
                    size = os.path.getsize(job.log_path)
                    if size > last_size:
                        with open(job.log_path, "rb") as fh:
                            fh.seek(file_pos)
                            chunk = fh.read()
                            file_pos = fh.tell()
                        last_size = size
                        buffer += chunk
                        parts = buffer.split(b"\n")
                        buffer = parts.pop()
                        for raw in parts:
                            self._handle_log_line(job, _decode_line(raw).rstrip("\r"))
                except Exception:
                    pass
            with self.lock:
                job.stalled = (job.last_log_at is not None
                               and _now() - job.last_log_at > 300
                               and rc is None)
            if rc is not None:
                break
            if job.cancel_requested:
                self._cancel_process(job)
                rc = proc.poll()
                if rc is None:
                    rc = -1
                break
            if _now() > deadline:
                with self.lock:
                    job.error = f"solve exceeded timeout ({job.timeout_s:.0f}s)"
                self._cancel_process(job)
                rc = proc.poll()
                break
            time.sleep(0.25)
        try:
            proc.wait(timeout=10)
        except Exception:
            pass
        reader.join(timeout=4)
        # flush remaining buffered log
        if buffer.strip():
            self._handle_log_line(job, _decode_line(buffer))

        with self.lock:
            cancelled = job.cancel_requested or job.status == "cancelled"
        sweep = job.spec.get("sweep") or {}
        sweep_files = []
        if sweep and not cancelled:
            import glob
            indicator = job.input_path or ""
            folder = os.path.dirname(job.output_path or indicator) if (job.output_path or indicator) else ""
            if folder:
                sweep_files = sorted(glob.glob(os.path.join(folder, "output_*.mph")),
                                     key=lambda p: os.path.getmtime(p))
            if not sweep_files and job.output_path and os.path.exists(job.output_path):
                sweep_files = [job.output_path]
        out_ok = bool(job.output_path and os.path.exists(job.output_path)
                      and os.path.getsize(job.output_path) > 0)
        log_error = self._find_log_error(job)
        if cancelled:
            with self.lock:
                job.status = "cancelled"
                job.finished = _now()
                job.phase = "cancelled"
            return
        if sweep:
            if proc.returncode not in (0, None) or not sweep_files or log_error:
                tail = "\n".join(list(job.log_lines)[-60:])
                with self.lock:
                    job.status = "failed"
                    job.finished = _now()
                    job.phase = "failed"
                    job.error = (job.error or
                                 (f"COMSOL sweep reported an error in its log: {log_error}" if log_error
                                  else f"COMSOL sweep exited with code {proc.returncode} and produced "
                                       f"{len(sweep_files)} output file(s).")) + \
                                "\n--- log tail ---\n" + tail[-3000:]
                try:
                    self.session.run(lambda: self.session.restore_input(job.input_path),
                                     timeout=300)
                except Exception:
                    pass
                return
            self._finish_sweep(job, sweep_files)
            return
        if proc.returncode not in (0, None) or not out_ok or log_error:
            tail = "\n".join(list(job.log_lines)[-60:])
            with self.lock:
                job.status = "failed"
                job.finished = _now()
                job.phase = "failed"
                if log_error:
                    job.error = (job.error or
                                 f"COMSOL reported an error in the batch log: {log_error}") + \
                                "\n--- log tail ---\n" + tail[-3000:]
                else:
                    job.error = (job.error or f"COMSOL batch exited with code {proc.returncode}; "
                                 f"no valid output file.") + "\n--- log tail ---\n" + tail[-3000:]
            try:
                self.session.run(lambda: self.session.restore_input(job.input_path), timeout=300)
            except Exception:
                pass
            return

        # load results back into the session
        with self.lock:
            job.phase = "loading results into session"
        t0 = _now()
        mapping: dict = {}
        try:
            mapping = self.session.run(
                lambda: self.session.replace_with_output(job.output_path,
                                                         job.expected_name,
                                                         study=job.study),
                timeout=900) or {}
            job.load_seconds = round(_now() - t0, 2)
        except Exception as exc:
            with self.lock:
                job.status = "failed"
                job.finished = _now()
                job.phase = "load failed"
                job.error = (f"COMSOL solve finished, but loading the result model failed: "
                             f"{str(exc)[:1200]}. Result file: {job.output_path}")
            try:
                self.session.run(lambda: self.session.restore_input(job.input_path), timeout=300)
            except Exception:
                pass
            return
        with self.lock:
            job.status = "succeeded"
            job.finished = _now()
            job.phase = "completed"
            wall = round(job.finished - job.started, 2)
            comsol_total = _pick_number(job.series, "total_seconds")
            solve_s = _pick_number(job.series, "solve_seconds")
            open_s = _pick_number(job.series, "open_seconds")
            overhead = None
            if comsol_total is not None:
                overhead = round(wall - comsol_total, 2)
            job.result = {
                "study": job.study,
                "output_path": job.output_path,
                "output_mb": round(os.path.getsize(job.output_path) / (1024 * 1024), 2),
                "load_seconds": job.load_seconds,
                "solve_seconds": solve_s,
                "total_seconds": comsol_total,
                "timing": {
                    "wall_s": wall,
                    "comsol_total_s": comsol_total,
                    "solve_s": solve_s,
                    "model_open_s": open_s,
                    "load_s": job.load_seconds,
                    "process_overhead_s": overhead,
                    "note": ("wall = whole job including comsolbatch startup; solve_s is COMSOL's "
                             "rounded solver time and may read 0 for tiny models"),
                },
                "model": self.session.model_info(),
                "parameters": job.params,
                "dataset": mapping.get("dataset_label"),
                "dataset_tag": mapping.get("dataset_tag"),
                "solution": mapping.get("solution"),
                "result_study": mapping.get("study"),
                "save_state": mapping.get("save_state"),
                "result_rev": mapping.get("result_rev"),
                "dataset_error": mapping.get("error"),
                "sweep": job.spec.get("sweep"),
                "log_file": job.log_path,
                "input_file": job.input_path,
            }
        if job.spec.get("sweep"):
            summary = self._sweep_summary(job)
            if summary:
                with self.lock:
                    job.result["sweep_result"] = summary
        try:
            self.session.run(lambda: self.session._set_meta(study=job.study), timeout=60)
        except Exception:
            pass

    # ------------------------------------------------------------ sweep finish
    def _finish_sweep(self, job: Job, files: list[str]) -> None:
        """Evaluate every per-value output file and make the last one current."""
        sweep = job.spec.get("sweep") or {}
        expr = str(sweep.get("expr") or "T")
        with self.lock:
            job.phase = "summarising sweep cases"
        cases = []
        eigen_mode = str(expr).strip().lower() in ("freq", "frequency", "eigenfrequency")
        target_expr = "freq" if eigen_mode else expr
        mode_index = int(sweep.get("mode_index") or 1) if eigen_mode else None
        study_tag = job.study

        def pick_dataset(model) -> tuple[str | None, bool]:
            """Pick the dataset produced by the swept study (not just the newest)."""
            j = model.java
            want_eigen = eigen_mode
            if study_tag:
                try:
                    study = j.study(str(study_tag))
                    step_types = " ".join(
                        str(study.feature(t).getType()) for t in study.feature().tags()).lower()
                    want_eigen = "eigen" in step_types
                except Exception:
                    pass
            tag_by_label = {}
            try:
                for child in (model / "datasets").children():
                    tag_by_label[str(child.name())] = str(child.tag())
            except Exception:
                pass
            candidates = []
            for label in list(model.datasets()):
                tag = tag_by_label.get(str(label))
                if not tag:
                    continue
                is_eigen = False
                try:
                    sol_tag = str(j.result().dataset(tag).getString("solution"))
                    kinds = " ".join(str(j.sol(sol_tag).feature(f).getType())
                                     for f in j.sol(sol_tag).feature().tags()).lower()
                    is_eigen = "eigen" in kinds
                except Exception:
                    pass
                candidates.append((str(label), is_eigen))
            for label, is_eigen in candidates:
                if is_eigen == want_eigen:
                    return label, want_eigen
            return (candidates[-1][0] if candidates else None), want_eigen

        for index, path in enumerate(files):
            def _evaluate(path=path, target_expr=target_expr, eigen_mode=eigen_mode):
                client = self.session.client
                model = client.load(path)  # temporary model, removed right after
                try:
                    label, is_eigen = pick_dataset(model)
                    if label is None:
                        return {"error": "no dataset in this output file"}
                    kwargs = {"dataset": label}
                    if not (eigen_mode or is_eigen):
                        try:
                            kwargs["inner"] = "last"
                        except Exception:
                            pass
                    data = model.evaluate(target_expr, **kwargs)
                    values = [float(v) for v in data.flatten()]
                    clean = [v for v in values if math.isfinite(v)]
                    return {
                        "min": round(min(clean), 6) if clean else None,
                        "max": round(max(clean), 6) if clean else None,
                        "mean": round(sum(clean) / len(clean), 6) if clean else None,
                        "n": len(clean),
                        "dataset": label,
                        **({"modes": [round(v, 6) for v in clean[:12]]}
                           if (eigen_mode or is_eigen) else {}),
                    }
                finally:
                    try:
                        client.remove(model)
                    except Exception:
                        pass
            try:
                case_started = _now()
                stats = self.session.run(_evaluate, timeout=300)
                case_seconds = round(_now() - case_started, 2)
            except Exception as exc:
                stats = {"error": str(exc)[:300]}
                case_seconds = None
            value = _value_from_sweep_filename(path, sweep.get("param") or "")
            case = {"case": index, "parameter_value": value, "expr": expr,
                    "seconds": case_seconds,
                    "stats": stats if "error" not in stats else None,
                    "error": stats.get("error")}
            if eigen_mode and case["stats"]:
                modes = case["stats"].get("modes") or []
                position = max(0, min((mode_index or 1) - 1, len(modes) - 1)) if modes else 0
                case["mode_index"] = mode_index
                case["first_mode_hz"] = modes[position] if modes else case["stats"].get("min")
            cases.append(case)
        restore = bool(sweep.get("restore_model", True))
        restored = False
        if restore and job.input_path and os.path.exists(job.input_path):
            try:
                self.session.run(lambda: self.session.restore_input(job.input_path), timeout=900)
                restored = True
            except Exception as exc:
                with self.lock:
                    job.error = f"sweep finished but restoring the input model failed: {str(exc)[:400]}"
        if not restored:
            try:
                self.session.run(
                    lambda: self.session.replace_with_output(files[-1], job.expected_name,
                                                             study=job.study),
                    timeout=900)
            except Exception as exc:
                with self.lock:
                    job.error = (job.error or "") + \
                        f"\nloading the last sweep case failed: {str(exc)[:400]}"
        wall = round(_now() - job.started, 2)
        with self.lock:
            job.status = "succeeded"
            job.finished = _now()
            job.phase = "completed"
            job.output_path = files[-1]
            job.result = {
                "study": job.study,
                "sweep": sweep,
                "output_files": files,
                "output_mb": [round(os.path.getsize(p) / (1024 * 1024), 2) for p in files],
                "timing": {"wall_s": wall,
                           "comsol_total_s": _pick_number(job.series, "total_seconds"),
                           "note": "one COMSOL start for all sweep cases"},
                "sweep_result": {"param": sweep.get("param"), "expr": expr,
                                 "mode": "batch -pname/-plist",
                                 "files": files, "cases": cases,
                                 "session_restored": restored,
                                 "note": ("the session is back on the pre-sweep model; "
                                          "open one of output_files to inspect a case"
                                          if restored else
                                          "the session holds the last sweep case")},
                "model": self.session.model_info(),
                "log_file": job.log_path,
                "input_file": job.input_path,
            }
        try:
            self.session.run(lambda: self.session._set_meta(study=job.study), timeout=60)
        except Exception:
            pass

    def _sweep_summary(self, job: Job) -> dict | None:
        """Per-case min/max/mean for a -pname/-plist batch sweep."""
        sweep = job.spec.get("sweep") or {}
        expr = sweep.get("expr")
        try:
            def compute():
                model = self.session.require_model()
                preferred = self.session.result_dataset(expr)
                label = (preferred or {}).get("label")
                if not label:
                    return None
                expr_list = [str(expr)] if expr else []
                if not expr_list:
                    expr_list = ["T"]
                target = expr_list[0]
                outer_idx, outer_vals = model.outer(label)
                cases = []
                for position, value in enumerate(list(outer_vals)):
                    try:
                        data = model.evaluate(target, dataset=label, outer=[int(position) + 1])
                        values = [float(v) for v in data.flatten()]
                        clean = [v for v in values if math.isfinite(v)]
                        stats = ({"min": round(min(clean), 6), "max": round(max(clean), 6),
                                  "mean": round(sum(clean) / len(clean), 6)} if clean else None)
                        cases.append({"case": position, "parameter_value": float(value),
                                      "expr": target, "stats": stats})
                    except Exception as exc:
                        cases.append({"case": position, "parameter_value": float(value),
                                      "expr": target, "error": str(exc)[:200]})
                return {"param": sweep.get("param"), "expr": target,
                        "values": [float(v) for v in list(outer_vals)], "cases": cases}
            return self.session.run(compute, timeout=300)
        except Exception as exc:
            return {"error": str(exc)[:400]}

    def _find_log_error(self, job: Job) -> str | None:
        """Detect a COMSOL error section even when comsolbatch exits with code 0."""
        patterns = (
            re.compile(r"\*{3,}\s*(?:错误|ERROR|Error)\s*\*{3,}"),
            re.compile(r"Failed to find a solution"),
            re.compile(r"Failed to generate physics-controlled mesh"),
            re.compile(r"多物理场编译错误"),
            re.compile(r"未定义.*材料属性"),
            re.compile(r"Failed to compute the matrix factorization"),
            re.compile(r"Returned solution is not converged"),
        )
        with self.lock:
            lines = list(job.log_lines)[-600:]
        for line in lines:
            if any(pattern.search(line) for pattern in patterns):
                return line.strip()[:300]
        return None

    def _pump_stdout(self, job: Job, proc: subprocess.Popen) -> None:
        try:
            for raw in proc.stdout or []:
                if isinstance(raw, str):
                    line = raw.rstrip()
                else:
                    line = _decode_line(raw).rstrip()
                if line.strip():
                    with self.lock:
                        job.log_lines.append(line)
        except Exception:
            pass

    # ------------------------------------------------------------- log parsing
    def _handle_log_line(self, job: Job, line: str) -> None:
        if not line.strip():
            return
        with self.lock:
            job.log_lines.append(line)
            job.last_log_at = _now()
        m = PROGRESS_RE.search(line)
        if m:
            percent = int(m.group(1))
            phase = (m.group(2) or "").strip()
            with self.lock:
                job.percent = percent
                if phase:
                    job.phase = phase
                job.progress_points.append({"t": round(_now() - (job.started or _now()), 2),
                                            "percent": percent, "phase": phase})
                if len(job.progress_points) > self.settings.max_series:
                    job.progress_points = job.progress_points[-self.settings.max_series:]
            if phase:
                self._record_event(job, "phase", phase)
            return
        m = SECTION_RE.search(line)
        if m:
            phase = m.group(1).strip()
            with self.lock:
                job.phase = phase
            self._record_event(job, "phase", phase)
            return
        stripped = line.strip()
        header = parse_solver_header(line)
        if header:
            kind, layout = header
            with self.lock:
                job.table_kind = kind
                job.table_columns = [field for field, _start, _end in layout]
                job.table_layout = layout
            return
        if job.table_kind and job.table_layout and re.match(r"^\s{0,10}\d+\s", line):
            point = parse_solver_row(line, job.table_kind, job.table_layout)
            if point:
                point["t"] = round(_now() - (job.started or _now()), 2)
                with self.lock:
                    job.series.append(point)
                    if len(job.series) > self.settings.max_series:
                        job.series = job.series[-self.settings.max_series:]
            return
        if stripped.startswith("- "):
            return
        for regex, key in ((SOLVE_TIME_RE, "solve_seconds"), (TOTAL_TIME_RE, "total_seconds"),
                           (OPEN_TIME_RE, "open_seconds")):
            m = regex.search(line)
            if m:
                try:
                    with self.lock:
                        job.series.append({"kind": "event", key: float(m.group(1)),
                                           "t": round(_now() - (job.started or _now()), 2)})
                except ValueError:
                    pass
                self._record_event(job, key, m.group(1))
                return
        m = SAVE_MODEL_RE.search(line)
        if m:
            self._record_event(job, "save_model", m.group(1).strip())

    def _record_event(self, job: Job, kind: str, value) -> None:
        with self.lock:
            job.series.append({"kind": kind, "value": value,
                               "t": round(_now() - (job.started or _now()), 2)})
            if len(job.series) > self.settings.max_series:
                job.series = job.series[-self.settings.max_series:]

    # ---------------------------------------------------------- inline runner
    def _run_inline(self, job: Job) -> None:
        """Solve inside the warm JVM. Fast, but COMSOL exposes no progress here."""
        with self.lock:
            job.status = "running"
            job.started = _now()
            job.phase = "solving in session (no COMSOL progress stream in this mode)"
            self.active_id = job.id
        try:
            def _solve_inline():
                if job.params:
                    self.session.set_parameters(job.params)
                model = self.session.require_model()
                tag = job.study
                if not tag:
                    tags = self.session.study_tags()
                    tag = tags[-1] if tags else None
                    job.study = tag
                if not tag:
                    raise ComsolError("No study found in the model; add a study first.")
                with self.session.lock:
                    model.java.study(tag).run()
                    self.session.mark_results_fresh(tag)
                    self.session._refresh_results_state()
                    mapping = self.session.apply_result_dataset(tag)
                return {"study": tag, "dataset": mapping.get("dataset_label"),
                        "dataset_tag": mapping.get("dataset_tag"),
                        "solution": mapping.get("solution"),
                        "result_rev": int(self.session.meta.get("result_rev") or 0)}
            solved = self.session.run(_solve_inline, timeout=max(600, job.timeout_s))
            study = solved.get("study") if isinstance(solved, dict) else solved
            with self.lock:
                job.status = "succeeded"
                job.finished = _now()
                job.phase = "completed"
                job.percent = None
                job.result = {
                    "study": study,
                    "mode": "inline",
                    "notes": "Inline solve: COMSOL does not expose a progress stream or "
                             "cancellation for in-session solves; use mode=batch for real "
                             "progress and cancellation.",
                    "dataset": (solved or {}).get("dataset") if isinstance(solved, dict) else None,
                    "dataset_tag": (solved or {}).get("dataset_tag") if isinstance(solved, dict) else None,
                    "solution": (solved or {}).get("solution") if isinstance(solved, dict) else None,
                    "result_rev": (solved or {}).get("result_rev") if isinstance(solved, dict) else None,
                    "model": self.session.model_info(),
                    "parameters": job.params,
                }
        except Exception as exc:
            with self.lock:
                job.status = "failed"
                job.finished = _now()
                job.phase = "failed"
                job.error = f"{type(exc).__name__}: {str(exc)[:1500]}"


def _pick_number(series: list[dict], key: str):
    for point in reversed(series):
        if point.get("kind") == "event" and key in point:
            return point[key]
    return None


def _value_from_sweep_filename(path: str, param: str) -> float | None:
    """COMSOL names sweep outputs ``output_<param>_<value>.mph`` (SI base units)."""
    stem = os.path.splitext(os.path.basename(path))[0]
    if param and f"_{param}_" in stem:
        tail = stem.rsplit(f"_{param}_", 1)[-1]
    else:
        tail = stem.rsplit("_", 1)[-1]
    try:
        return float(tail)
    except ValueError:
        return None


def paths_child_flags() -> int:
    return subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
