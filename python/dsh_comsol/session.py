"""COMSOL session: the single owned JVM connection and model operations.

All COMSOL calls are serialised through ``Session.lock``; solve jobs run in a
separate ``comsolbatch`` process so a run never blocks the daemon and can be
cancelled without harming this session.
"""

from __future__ import annotations

import concurrent.futures
import io
import json
import math
import os
import queue
import shutil
import socket
import threading
import time
import traceback
from contextlib import redirect_stdout
from pathlib import Path
from threading import RLock

from . import paths
from .paths import Settings


class Actor:
    """Runs every COMSOL call on one dedicated thread.

    MPh binds its client and JVM to the thread that created it, and COMSOL's
    API is not thread-safe.  Marshalling all operations through this actor
    keeps thread affinity and serialisation without the API layer knowing.
    """

    def __init__(self) -> None:
        self._queue: queue.Queue = queue.Queue()
        self._ident: int | None = None
        self._thread: threading.Thread | None = None
        self._ready = threading.Event()

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._loop, name="comsol-actor", daemon=True)
        self._thread.start()
        self._ready.wait(10)

    def _loop(self) -> None:
        self._ident = threading.get_ident()
        self._ready.set()
        while True:
            item = self._queue.get()
            if item is None:
                return
            fn, future = item
            if future.set_running_or_notify_cancel():
                try:
                    future.set_result(fn())
                except BaseException as exc:  # propagate to the caller
                    future.set_exception(exc)

    def on_actor(self) -> bool:
        return threading.get_ident() == self._ident

    def call(self, fn, timeout: float = 1800.0):
        self.start()
        if self.on_actor():
            return fn()
        future: concurrent.futures.Future = concurrent.futures.Future()
        self._queue.put((fn, future))
        return future.result(timeout=timeout)

MODEL_MUTATING = True

#: Physics interface type -> candidate dependent-variable expressions.
#: Used to probe which dataset actually holds a computed solution.
PHYSICS_VARIABLES = {
    "HeatTransfer": ["T", "ht.dTdx", "ht.dTdy", "ht.dTdz"],
    "SolidMechanics": ["u", "v", "w", "solid.disp", "solid.mises"],
    "LaminarFlow": ["u", "v", "w", "p", "spf.U"],
    "TurbulentFlow": ["u", "v", "w", "p"],
    "ElectricCurrents": ["V", "ec.normE", "ec.normJ"],
    "Electrostatics": ["V", "es.normE"],
    "MagneticFields": ["A", "mf.normB"],
    "CoefficientFormPDE": ["u"],
    "GeneralFormPDE": ["u"],
    "WeakFormPDE": ["u"],
    "WaveEquationElectric": ["Ez"],
    "PressureAcoustics": ["p"],
}
FALLBACK_VARIABLES = ["T", "u", "v", "w", "p", "V", "A", "c", "freq", "1"]


class ComsolError(RuntimeError):
    """A user-facing COMSOL / session error (message is safe to show)."""


def _jsonable(value, depth: int = 0):
    """Convert numpy / Java-ish values to plain JSON values."""
    if depth > 6:
        return str(value)
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {str(k): _jsonable(v, depth + 1) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v, depth + 1) for v in list(value)[:5000]]
    try:
        import numpy as np

        if isinstance(value, np.ndarray):
            return _jsonable(value.tolist(), depth + 1)
        if isinstance(value, np.generic):
            return _jsonable(value.item(), depth + 1)
    except Exception:
        pass
    if hasattr(value, "tolist"):
        try:
            return _jsonable(value.tolist(), depth + 1)
        except Exception:
            pass
    # JPype-wrapped Java objects (e.g. java.lang.String) are not JSON values.
    try:
        import jpype

        if isinstance(value, jpype.JClass) or isinstance(value, jpype.JObject):
            return str(value)
    except Exception:
        pass
    try:
        return str(value)
    except Exception:
        return "<unserializable>"


def _jvalue(value):
    """Cast Python scalars so JPype picks one COMSOL property overload.

    COMSOL's property setters overload on boolean/int/double/String; a plain
    Python int is ambiguous between boolean and int, which fails with
    "Ambiguous overloads found".
    """
    try:
        import numpy as np

        if isinstance(value, np.generic):
            value = value.item()
    except Exception:
        pass
    try:
        import jpype

        if isinstance(value, bool):
            return jpype.JBoolean(value)
        if isinstance(value, int):
            return jpype.JInt(value)
        if isinstance(value, float):
            return jpype.JDouble(value)
        if isinstance(value, (list, tuple)) and value:
            if all(isinstance(v, bool) for v in value):
                return jpype.JArray(jpype.JBoolean)(list(value))
            if all(isinstance(v, int) and not isinstance(v, bool) for v in value):
                return jpype.JArray(jpype.JInt)([int(v) for v in value])
            if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value):
                return jpype.JArray(jpype.JDouble)([float(v) for v in value])
            return [str(v) for v in value]
    except Exception:
        pass
    return value


def _contains_word(text: str, word: str) -> bool:
    """True when ``word`` appears as a standalone identifier inside ``text``."""
    if not text or not word:
        return False
    start = 0
    while True:
        idx = text.find(word, start)
        if idx < 0:
            return False
        before = text[idx - 1] if idx > 0 else " "
        after = text[idx + len(word)] if idx + len(word) < len(text) else " "
        if not (before.isalnum() or before == "_") and not (after.isalnum() or after == "_"):
            return True
        start = idx + 1


class Session:
    """Owns the COMSOL client, the single working model and model metadata."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.lock = RLock()
        self.actor = Actor()
        self.client = None
        self.model = None
        self.meta = {
            "name": None,
            "path": None,
            "dirty": False,
            "created": None,
            "last_saved": None,
            "last_solved": None,
            "solution_count": 0,
            "has_results": False,
            "study": None,
            # Save/result provenance: ``path`` is the file backing the current
            # in-memory model; ``working_path`` is the user's own working file
            # (never replaced by job outputs); ``result_path`` is the job output
            # the current results were loaded from.
            "working_path": None,
            "result_path": None,
            "save_state": None,          # saved | dirty | job_output | unsaved
            "results_stale": False,
            "result_rev": 0,
            "stale_reason": None,
            "result_study": None,
            "result_solution": None,
            "result_dataset_tag": None,
            "result_dataset_label": None,
        }
        self._param_usage_cache: dict = {"at": 0.0, "data": None}
        self._dataset_cache: dict | None = None
        self._py_ns: dict | None = None
        self._started_at = None
        self._note = ""
        # Monotonic revision of in-memory model edits; invalidates caches such
        # as the mesh topology.
        self._model_rev = 0
        self._topology_cache: dict | None = None

    # ---------------------------------------------------------------- lifecycle
    @property
    def started(self) -> bool:
        return self.client is not None

    def _port_open(self, port: int, timeout: float = 1.0) -> bool:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=timeout):
                return True
        except OSError:
            return False

    def run(self, fn, timeout: float = 1800.0):
        """Run ``fn`` on the COMSOL actor thread and return its result."""
        return self.actor.call(fn, timeout=timeout)

    def ensure_started(self, timeout: float = 240.0) -> None:
        """Start the COMSOL session (stand-alone JVM inside this process).

        MPh's Windows default is a stand-alone client: the JVM lives in this
        process, there is no separate server port and no client/server hop.
        """
        with self.lock:
            if self.client is not None:
                return
            import mph

            try:
                mph.option("session", "stand-alone")
            except Exception:
                pass
            t0 = time.time()
            client = mph.start(cores=self.settings.cores,
                               version=self.settings.comsol_version)
            self.client = client
            self._started_at = time.time()
            self._note = (f"COMSOL {client.version} stand-alone session "
                          f"(started in {time.time() - t0:.1f}s)")

    def shutdown(self) -> None:
        with self.lock:
            try:
                if self.client is not None:
                    self.client.disconnect()
            except Exception:
                pass
            self.client = None
            self.model = None

    # ------------------------------------------------------------------- model
    def has_model(self) -> bool:
        return self.model is not None and self.client is not None

    def require_model(self):
        if not self.has_model():
            raise ComsolError(
                "No model is open. Call comsol_model_new or comsol_model_open first "
                "(or use the sidebar's New/Open buttons)."
            )
        return self.model

    def _set_meta(self, **kwargs) -> None:
        self.meta.update(kwargs)

    def bump_model_rev(self) -> int:
        """Monotonic revision of model edits; invalidates derived caches."""
        self._model_rev = int(self._model_rev) + 1
        self._topology_cache = None
        return self._model_rev

    def mark_results_stale(self, reason: str) -> None:
        """Mark computed results as stale after a model-changing edit."""
        self.bump_model_rev()
        self._set_meta(results_stale=True, stale_reason=str(reason)[:300],
                       dirty=True, save_state="dirty")

    def mark_results_fresh(self, study: str | None = None) -> dict:
        """Successful solve / loaded job output: bump ``result_rev``, clear stale."""
        self.bump_model_rev()
        revision = int(self.meta.get("result_rev") or 0) + 1
        self._set_meta(results_stale=False, stale_reason=None, result_rev=revision,
                       last_solved=time.time(), save_state="dirty")
        if study:
            self._set_meta(study=str(study))
        return {"result_rev": revision}

    def model_rev(self) -> int:
        return int(self._model_rev)

    def _drop_current_model(self) -> None:
        if self.model is not None and self.client is not None:
            try:
                self.client.remove(self.model)
            except Exception:
                pass
        self.model = None

    def _activate_model(self, model, *, path: str | None, name: str | None = None) -> None:
        self._drop_current_model()
        self.model = model
        self._py_ns = None  # stale Java references must not survive a model swap
        try:
            model_name = model.name()
        except Exception:
            model_name = name or "model"
        self._dataset_cache = None
        self.bump_model_rev()
        self._set_meta(
            name=name or model_name,
            path=path,
            dirty=False,
            created=time.time(),
            last_saved=None,
            last_solved=None,
            study=None,
            solution_count=0,
            has_results=False,
            working_path=path,
            result_path=None,
            save_state="saved" if path else "unsaved",
            results_stale=False,
            result_rev=0,
            stale_reason=None,
            result_study=None,
            result_solution=None,
            result_dataset_tag=None,
            result_dataset_label=None,
        )
        self._refresh_results_state()

    def _refresh_results_state(self) -> None:
        if self.model is None:
            return
        self._dataset_cache = None
        try:
            solutions = list(self.model.solutions())
            datasets = list(self.model.datasets())
        except Exception:
            solutions, datasets = [], []
        try:
            dataset_info = self.datasets_info()
        except Exception:
            dataset_info = []
        self._set_meta(
            solution_count=len(solutions),
            has_results=bool(solutions),
            datasets=datasets,
            dataset_info=dataset_info,
            solutions=solutions,
        )

    def new_model(self, name: str = "model") -> dict:
        with self.lock:
            self.ensure_started()
            model = self.client.create(name)
            self._activate_model(model, path=None, name=name)
            self._set_meta(created=time.time())
            return self.model_info()

    def open_model(self, path: str) -> dict:
        target = Path(path)
        if not target.exists():
            raise ComsolError(f"Model file not found: {target}")
        with self.lock:
            self.ensure_started()
            model = self.client.load(str(target))
            self._activate_model(model, path=str(target), name=model.name())
            self.cleanup_plugin_artifacts()
            return self.model_info()

    def cleanup_plugin_artifacts(self) -> list[str]:
        """Remove transient result/export/view nodes left by an older crashed export.

        Unique tags are removed in ``finally`` by the exporters; this only sweeps
        legacy fixed tags (``dshpg``/``dshexp``/``dshdata``) and orphaned ``dsh*``
        tags from models saved by earlier versions.  It never removes a user node.
        """
        removed: list[str] = []
        if not self.has_model():
            return removed
        java = self.model.java
        prefixes = ("dshpg", "dshexp", "dshdata", "dshview", "dshcp", "dshpdata")
        try:
            for tag in list(java.result().tags()):
                name = str(tag)
                if name in prefixes or any(name.startswith(p + "_") for p in prefixes):
                    try:
                        java.result().remove(name)
                        removed.append("result:" + name)
                    except Exception:
                        pass
        except Exception:
            pass
        try:
            for tag in list(java.result().export().tags()):
                name = str(tag)
                if name in prefixes or any(name.startswith(p + "_") for p in prefixes):
                    try:
                        java.result().export().remove(name)
                        removed.append("export:" + name)
                    except Exception:
                        pass
        except Exception:
            pass
        try:
            for tag in list(java.view().tags()):
                name = str(tag)
                if name in prefixes or any(name.startswith(p + "_") for p in prefixes):
                    try:
                        java.view().remove(name)
                        removed.append("view:" + name)
                    except Exception:
                        pass
        except Exception:
            pass
        try:
            for tag in list(java.result().dataset().tags()):
                name = str(tag)
                if any(name.startswith(p + "_") for p in prefixes):
                    try:
                        java.result().dataset().remove(name)
                        removed.append("dataset:" + name)
                    except Exception:
                        pass
        except Exception:
            pass
        return removed

    def save_model(self, path: str | None = None, overwrite: bool = True) -> dict:
        with self.lock:
            model = self.require_model()
            target = Path(path or self.meta.get("path")
                          or self.meta.get("working_path") or "")
            if not str(target):
                raise ComsolError("No save path given and the model was never saved.")
            if target.suffix.lower() != ".mph":
                target = target.with_suffix(".mph")
            if target.exists() and target.is_dir():
                raise ComsolError(
                    f"Cannot save to {target}: it is a directory, not a .mph file. "
                    "Choose a file path.")
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists() and not overwrite:
                raise ComsolError(f"File exists: {target} (pass overwrite=true)")
            # Never delete an existing file before a save attempt (a failure would
            # lose it).  Keep a .bak copy, try to save, restore the copy on failure.
            backup: Path | None = None
            had_existing = target.exists()
            if had_existing:
                candidate = target.with_name(target.name + ".bak")
                try:
                    shutil.copy2(target, candidate)
                    backup = candidate
                except Exception:
                    backup = None
            try:
                model.save(str(target))
            except Exception as first_exc:
                restored = False
                if backup is not None and backup.exists():
                    try:
                        shutil.copy2(backup, target)
                        restored = True
                    except Exception:
                        restored = False
                hint = ("the previous file was restored from its .bak copy"
                        if restored else
                        "the previous file was left untouched (no .bak copy was available)")
                raise ComsolError(
                    f"Cannot save {target}: {str(first_exc)[:400]}; {hint}. "
                    "Close COMSOL Desktop or choose another name if the file is in use."
                ) from first_exc
            if backup is not None:
                try:
                    backup.unlink()
                except Exception:
                    pass
            self._set_meta(path=str(target), working_path=str(target),
                           name=target.stem, last_saved=time.time(),
                           dirty=False, save_state="saved")
            return self.model_info()

    def save_snapshot(self, path: str) -> str:
        """Save the working model to ``path`` (used as batch input)."""
        with self.lock:
            model = self.require_model()
            target = Path(path)
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                target.unlink()
            model.save(str(target))
            return str(target)

    def backup(self, label: str = "backup") -> str | None:
        """Copy the current model file into the backups directory."""
        src = self.meta.get("path")
        if not src or not Path(src).exists():
            return None
        stamp = time.strftime("%Y%m%d-%H%M%S")
        name = Path(src).stem
        dest = self.settings.data_dir / "backups" / f"{stamp}_{name}_{label}.mph"
        try:
            shutil.copy2(src, dest)
            return str(dest)
        except Exception:
            return None

    def solution_for_study(self, study_tag: str | None) -> str | None:
        """Find the solver sequence produced by a study (via its StudyStep)."""
        if not study_tag:
            return None
        model = self.require_model()
        j = model.java
        try:
            tags = [str(t) for t in j.sol().tags()]
        except Exception:
            return None
        for sol_tag in tags:
            study = None
            try:
                study = str(j.sol(sol_tag).feature("st1").getString("study"))
            except Exception:
                try:
                    study = str(j.sol(sol_tag).study())
                except Exception:
                    study = None
            if study and study == str(study_tag):
                return sol_tag
        return None

    def apply_result_dataset(self, study_tag: str | None) -> dict:
        """Select the dataset belonging to ``study_tag`` as the preferred result.

        Batch solves load a whole output file whose dataset order must not be
        mistaken for "the last study"; this maps study -> solver sequence ->
        dataset explicitly and records that relation in the model metadata.
        """
        from mph.node import escape

        label = tag = solution = None
        error = None
        try:
            solution = self.solution_for_study(study_tag)
        except Exception as exc:
            error = f"study->solution lookup failed: {str(exc)[:200]}"
        if solution:
            try:
                for ds_tag in [str(t) for t in self.model.java.result().dataset().tags()]:
                    node = self.model.java.result().dataset(ds_tag)
                    try:
                        sol_ref = str(node.getString("solution"))
                    except Exception:
                        continue
                    if sol_ref == solution:
                        tag = ds_tag
                        label = escape(node.label())
                        break
            except Exception as exc:
                error = error or f"dataset lookup failed: {str(exc)[:200]}"
        kind = self.study_kind(study_tag) if study_tag else "unknown"
        if label:
            self._dataset_cache = {"label": label, "tag": tag, "expr": None, "kind": kind}
            self._set_meta(result_study=study_tag, result_solution=solution,
                           result_dataset_tag=tag, result_dataset_label=label,
                           study=study_tag)
        else:
            self._dataset_cache = None
            self._set_meta(result_study=study_tag, result_solution=solution,
                           result_dataset_tag=None, result_dataset_label=None)
            if study_tag:
                error = error or (f"no dataset found for study {study_tag!r} "
                                  f"(solution {solution!r})")
        return {"study": study_tag, "solution": solution, "dataset_tag": tag,
                "dataset_label": label, "error": error}

    def replace_with_output(self, output_path: str, expected_name: str,
                            study: str | None = None) -> dict:
        """Load a batch output model and make it the working model.

        ``path`` becomes the job output file (that is what backs the in-memory
        model now) and ``save_state`` is ``job_output`` — never "saved", so the
        UI cannot mistake a job result for the user's own saved file.  The user's
        working file is preserved in ``working_path``; results of *this* job's
        study are selected explicitly instead of reusing the previous study.
        """
        with self.lock:
            self.ensure_started()
            old_path = self.meta.get("path")
            old_working = self.meta.get("working_path") or old_path
            # Load first; if that fails the current model stays untouched.
            new_model = self.client.load(str(output_path))
            self._drop_current_model()
            self.model = new_model
            self._py_ns = None
            try:
                new_model.rename(expected_name)
            except Exception:
                pass
            self.mark_results_fresh(study)
            self._set_meta(path=str(output_path), result_path=str(output_path),
                           working_path=old_working, dirty=False,
                           save_state="job_output")
            try:
                self._refresh_results_state()
            except Exception:
                pass
            try:
                self.cleanup_plugin_artifacts()
            except Exception:
                pass
            mapping = self.apply_result_dataset(study)
            mapping["save_state"] = "job_output"
            mapping["path"] = str(output_path)
            mapping["working_path"] = old_working
            mapping["result_rev"] = int(self.meta.get("result_rev") or 0)
            return mapping

    def restore_input(self, input_path: str) -> None:
        """Recovery: reload the pre-solve model after a failed batch job."""
        try:
            with self.lock:
                model = self.client.load(str(input_path))
                self._drop_current_model()
                self.model = model
                self._py_ns = None
                self.bump_model_rev()
                self._dataset_cache = None
                self._set_meta(dirty=False, results_stale=True,
                               stale_reason="job failed; restored the pre-solve snapshot")
        except Exception:
            pass

    def model_info(self) -> dict:
        info = dict(self.meta)
        if info.get("save_state") is None:
            info["save_state"] = ("dirty" if info.get("dirty") else
                                  ("saved" if info.get("path") else "unsaved"))
        info["model_rev"] = self.model_rev()
        info.setdefault("working_path", info.get("path"))
        info.setdefault("result_path", None)
        info.setdefault("results_stale", False)
        info.setdefault("result_rev", 0)
        info.setdefault("stale_reason", None)
        info["open"] = self.has_model()
        info["started"] = self.started
        if self.has_model():
            try:
                info["description"] = self.model.description("", None) if False else None
            except Exception:
                pass
            info["components"] = list(self.model.components())
            info["component_tags"] = self.tags("components")
            info["geometry_tags"] = self.tags("geometries")
            info["geometries"] = list(self.model.geometries())
            info["physics"] = list(self.model.physics())
            info["materials"] = list(self.model.materials())
            info["meshes"] = list(self.model.meshes())
            info["studies"] = list(self.model.studies())
            info["study_tags"] = self.study_tags()
            info["plots"] = list(self.model.plots())
            info["datasets"] = list(self.model.datasets())
            preferred = self.result_dataset()
            info["result_dataset"] = preferred
            if preferred and preferred.get("label"):
                if str(preferred.get("kind") or "") == "eigen":
                    info["time_count"] = 0
                    info["times"] = []
                    info["mode_count"] = next(
                        (d.get("inner") for d in self.datasets_info()
                         if d.get("label") == preferred.get("label")), None)
                else:
                    try:
                        _idx, values = self.model.inner(preferred["label"])
                        times = [float(v) for v in values]
                        info["time_count"] = len(times)
                        info["times"] = times[:200]
                    except Exception:
                        info["time_count"] = 0
            else:
                info["time_count"] = 0
        return _jsonable(info)

    # -------------------------------------------------------------------- tree
    def tags(self, section: str) -> list[str]:
        """Tags of a model section, e.g. ``studies`` or ``geometries``."""
        node = self.model / section
        try:
            return [str(child.tag()) for child in node.children() if child.tag()]
        except Exception:
            return []

    def study_tags(self) -> list[str]:
        return self.tags("studies")

    def datasets_info(self) -> list[dict]:
        """Describe every dataset and which solver produced it (stationary/eigen/...)."""
        model = self.require_model()
        info = []
        try:
            labels = [str(label) for label in model.datasets()]
        except Exception:
            return info
        for label in labels:
            tag = self.dataset_tag(label)
            entry = {"tag": tag, "label": label, "solution": None,
                     "kind": "unknown", "inner": None, "times": []}
            if not tag:
                info.append(entry)
                continue
            try:
                ds = model.java.result().dataset(tag)
                entry["solution"] = str(ds.getString("solution"))
            except Exception:
                pass
            sol_tag = entry.get("solution")
            if sol_tag:
                kinds = []
                try:
                    for feat_tag in model.java.sol(sol_tag).feature().tags():
                        kinds.append(str(model.java.sol(sol_tag).feature(feat_tag).getType()))
                except Exception:
                    kinds = []
                joined = " ".join(kinds).lower()
                if "eigen" in joined:
                    entry["kind"] = "eigen"
                elif "stationary" in joined:
                    entry["kind"] = "stationary"
                elif "transient" in joined or "time" in joined:
                    entry["kind"] = "transient"
            try:
                idx, values = model.inner(label)
                count = len(list(idx))
                entry["inner"] = count
                if entry["kind"] != "eigen":
                    entry["times"] = [float(v) for v in values]
                else:
                    entry["modes"] = count
            except Exception:
                pass
            info.append(entry)
        return info

    def study_kind(self, study_tag: str | None) -> str:
        if not study_tag:
            return "unknown"
        try:
            study = self.model.java.study(str(study_tag))
            types = " ".join(str(study.feature(t).getType()) for t in study.feature().tags()).lower()
        except Exception:
            return "unknown"
        if "eigen" in types:
            return "eigen"
        if "transient" in types or "time" in types:
            return "transient"
        if "stationary" in types:
            return "stationary"
        return "unknown"

    def preferred_dataset(self, expr_hint: str | None = None) -> dict | None:
        """Pick the dataset belonging to the last solved study, not just the newest."""
        if self._dataset_cache is not None:
            return self._dataset_cache
        wanted = "unknown"
        if expr_hint and str(expr_hint).strip().lower() in ("freq", "frequency", "eigenfrequency"):
            wanted = "eigen"
        elif self.meta.get("study"):
            wanted = self.study_kind(str(self.meta["study"]))
        candidates = [d for d in self.datasets_info() if d.get("label")]
        if wanted != "unknown":
            matching = [d for d in candidates if d.get("kind") == wanted]
            ordered = matching + [d for d in candidates if d.get("kind") != wanted]
        else:
            ordered = list(candidates)  # creation order: stable across save/reload
        exprs: list[str] = []
        if expr_hint:
            exprs.append(str(expr_hint))
        try:
            for child in (self.model / "physics").children():
                ptype = str(child.type() or "")
                exprs.extend(PHYSICS_VARIABLES.get(ptype, []))
        except Exception:
            pass
        exprs.extend(FALLBACK_VARIABLES)
        seen: set[str] = set()
        for entry in ordered:
            label = entry["label"]
            for expr in exprs:
                key = (label, expr)
                if key in seen:
                    continue
                seen.add(key)
                try:
                    self.evaluate_clean(expr, dataset=label)
                    self._dataset_cache = {"label": label, "tag": entry.get("tag"),
                                           "expr": expr, "kind": entry.get("kind")}
                    return self._dataset_cache
                except Exception as exc:
                    if "has not been computed" in str(exc) or "not initialized" in str(exc):
                        break
                    continue
        self._dataset_cache = {"label": None, "tag": None, "expr": None, "kind": "unknown"}
        return self._dataset_cache

    def resolve_dataset(self, hint: str | None, expr_hint: str | None = None) -> dict | None:
        """Accept a dataset tag or label (or None for the preferred dataset)."""
        if not hint:
            return self.preferred_dataset(expr_hint)
        from mph.node import unescape

        text = str(hint)
        for entry in self.datasets_info():
            if text in (entry["tag"], entry["label"], unescape(entry["label"])):
                return {"label": entry["label"], "tag": entry["tag"],
                        "expr": expr_hint, "kind": entry.get("kind")}
        preferred = self.preferred_dataset(expr_hint)
        if preferred and preferred.get("label") and str(preferred["label"]) == text:
            return preferred
        raise ComsolError(f"Dataset not found: {text} (pass a dataset tag or label from comsol_times)")

    def dataset_tag(self, label: str) -> str | None:
        try:
            for child in (self.model / "datasets").children():
                if str(child.name()) == str(label):
                    return str(child.tag())
        except Exception:
            pass
        return None

    # ------------------------------------------------------------------ meshes
    def _model_dimension(self) -> int:
        """Highest geometry space dimension of the model (2 or 3)."""
        model = self.require_model()
        best = 0
        for tag in self.tags("geometries"):
            try:
                best = max(best, int(model.java.geom(tag).getSDim()))
            except Exception:
                continue
        return best or 2

    def mesh_topology(self) -> dict:
        """Real surface triangulation of the model mesh, cached per model rev.

        * 2D: ``getElem("tri")`` are the domain triangles.
        * 3D: ``getElem("tri")`` are the boundary (surface) triangles of the
          volume mesh, i.e. exactly the part the sidebar can render.

        Vertex coordinates come from ``getVertex()`` (x[], y[], z[] arrays) and
        triangle indices are 0-based into that vertex array (verified against
        the mesh element arrays, not synthesised).
        """
        revision = self.model_rev()
        cache = self._topology_cache
        if cache and cache.get("model_rev") == revision:
            data = dict(cache["data"])
            data["cached"] = True
            return data
        with self.lock:
            model = self.require_model()
            j = model.java
            candidates = []
            for tag in self.tags("meshes"):
                mesh = j.mesh(tag)
                try:
                    types = [str(t) for t in mesh.getTypes()]
                except Exception:
                    types = []
                dimension = 3 if "tet" in types else (2 if "tri" in types else 0)
                counts: dict[str, int] = {}
                for etype in ("tet", "hex", "prism", "pyr", "tri", "quad", "edg", "vtx"):
                    if etype in types:
                        try:
                            counts[etype] = int(mesh.getNumElem(etype))
                        except Exception:
                            continue
                try:
                    vertex_count = int(mesh.getNumVertex())
                except Exception:
                    vertex_count = 0
                candidates.append({"tag": tag, "types": types, "dimension": dimension,
                                   "element_counts": counts, "vertices": vertex_count,
                                   "elements": sum(counts.values())})
            if not candidates:
                raise ComsolError("The model has no mesh; build a mesh first "
                                  "(POST /api/mesh/build or comsol_mesh).")
            model_dim = self._model_dimension()
            matching = [c for c in candidates if c["dimension"] == model_dim] or candidates
            chosen = max(matching, key=lambda c: (c["elements"], c["vertices"]))
            mesh = j.mesh(chosen["tag"])
            types = chosen["types"]
            dimension = chosen["dimension"] or model_dim
            try:
                raw = mesh.getVertex()
            except Exception as exc:
                raise ComsolError(f"Cannot read mesh vertices for {chosen['tag']}: {exc}") from exc
            n = int(mesh.getNumVertex())
            xs = [float(v) for v in raw[0]]
            ys = [float(v) for v in raw[1]]
            if dimension >= 3 and len(raw) > 2:
                zs = [float(v) for v in raw[2]]
            else:
                zs = [0.0] * n
            count = min(n, len(xs), len(ys), len(zs))
            vertices = [[xs[i], ys[i], zs[i]] for i in range(count)]
            triangles: list[list[int]] = []
            element_type = None
            if "tri" in types:
                element_type = "tri"
                matrix = mesh.getElem("tri")
                rows = [ [int(v) for v in row] for row in matrix]
                if len(rows) >= 3:
                    for column in range(min(len(rows[0]), len(rows[1]), len(rows[2]))):
                        tri = [rows[0][column], rows[1][column], rows[2][column]]
                        if all(0 <= v < count for v in tri):
                            triangles.append(tri)
            elif "quad" in types:
                element_type = "quad"
                matrix = mesh.getElem("quad")
                rows = [[int(v) for v in row] for row in matrix]
                if len(rows) >= 3:
                    columns = min(len(row) for row in rows[:4])
                    for column in range(columns):
                        quad = [rows[r][column] for r in range(min(4, len(rows)))]
                        if not all(0 <= v < count for v in quad):
                            continue
                        triangles.append([quad[0], quad[1], quad[2]])
                        if len(quad) == 4:
                            triangles.append([quad[0], quad[2], quad[3]])
            data = {
                "mesh": chosen["tag"],
                "dimension": int(dimension),
                "geometry_dimension": int(model_dim),
                "vertices": vertices,
                "triangles": triangles,
                "vertex_count": len(vertices),
                "triangle_count": len(triangles),
                "element_type": element_type,
                "element_types": types,
                "element_counts": chosen["element_counts"],
                "mesh_tags": [c["tag"] for c in candidates],
                "model_rev": revision,
                "cached": False,
                "note": ("Real COMSOL mesh data: vertex arrays come from getVertex(), "
                         "triangles from getElem('tri') (3D boundary triangles / 2D "
                         "domain triangles). Triangle indices are 0-based."),
            }
            self._topology_cache = {"model_rev": revision, "data": data}
            return data

    def result_dataset(self, expr_hint: str | None = None) -> dict | None:
        """Backward-compatible alias for :meth:`preferred_dataset`."""
        return self.preferred_dataset(expr_hint)

    def tree(self, max_depth: int = 4, max_nodes: int = 800) -> dict:
        with self.lock:
            model = self.require_model()
            import mph.node as mphnode

            budget = {"nodes": 0}

            def walk(node, depth: int) -> dict:
                budget["nodes"] += 1
                try:
                    label = node.name()
                except Exception:
                    label = "?"
                try:
                    tag = node.tag()
                except Exception:
                    tag = None
                try:
                    ntype = node.type()
                except Exception:
                    ntype = None
                entry = {
                    "path": str(node),
                    "tag": tag,
                    "type": ntype,
                    "label": label,
                    "children": [],
                }
                if depth >= max_depth or budget["nodes"] >= max_nodes:
                    return entry
                try:
                    children = list(node.children())
                except Exception:
                    children = []
                for child in children:
                    if budget["nodes"] >= max_nodes:
                        entry["truncated"] = True
                        break
                    try:
                        entry["children"].append(walk(child, depth + 1))
                    except Exception:
                        continue
                return entry

            try:
                roots = list(model)
            except Exception as exc:
                raise ComsolError(f"Cannot read model tree: {exc}") from exc
            return {"root": {"path": "", "label": "model", "children": [walk(r, 1) for r in roots]},
                    "nodes": budget["nodes"]}

    # ---------------------------------------------------------------- params
    def parameters(self, include_usage: bool = True) -> dict:
        with self.lock:
            model = self.require_model()
            exprs = {}
            values = {}
            try:
                exprs = {str(k): str(v) for k, v in model.parameters(evaluate=False).items()}
            except Exception:
                pass
            try:
                evaluated = model.parameters(evaluate=True)
                for key, val in evaluated.items():
                    values[str(key)] = _jsonable(val)
            except Exception:
                pass
            try:
                descriptions = {str(k): str(v) for k, v in model.descriptions().items()}
            except Exception:
                descriptions = {}
            usage = {}
            if include_usage:
                try:
                    usage = self._param_usage(exprs.keys() | values.keys())
                except Exception:
                    usage = {}
            items = []
            for name in sorted(set(exprs) | set(values)):
                items.append({
                    "name": name,
                    "expression": exprs.get(name, ""),
                    "value": values.get(name),
                    "description": descriptions.get(name, ""),
                    "usage": usage.get(name, {}) if include_usage else None,
                })
            return _jsonable({"parameters": items, "count": len(items),
                              "usage_included": include_usage})

    def set_parameters(self, updates: dict | None = None, persist: bool = False,
                       create: dict | None = None, delete: list | None = None) -> dict:
        """Set/create/delete global parameters.

        ``updates``/``create`` map name -> expression; names that do not exist
        yet are reported in ``created`` (COMSOL's parameter table creates them on
        set).  ``delete`` is a list of parameter names to remove.
        """
        updates = dict(updates or {})
        create = dict(create or {})
        delete = [str(n) for n in (delete or []) if str(n)]
        with self.lock:
            model = self.require_model()
            j = model.java
            applied: list[str] = []
            created: list[str] = []
            deleted: list[str] = []
            errors: list[dict] = []
            try:
                existing = {str(k) for k in model.parameters(evaluate=False).keys()}
            except Exception:
                existing = set()
            for name, expr in list(updates.items()) + list(create.items()):
                name = str(name)
                try:
                    j.param().set(name, str(expr))
                    if name in existing:
                        applied.append(name)
                    else:
                        created.append(name)
                        existing.add(name)
                except Exception as exc:
                    errors.append({"name": name, "error": str(exc)[:300]})
            for name in delete:
                try:
                    j.param().remove(name)
                    deleted.append(name)
                    existing.discard(name)
                except Exception as exc:
                    errors.append({"name": name, "error": f"delete failed: {str(exc)[:280]}"})
            changed = applied or created or deleted
            unused = []
            if changed:
                self.mark_results_stale("parameters changed")
                self._param_usage_cache = {"at": 0.0, "data": None}
                try:
                    usage = self._param_usage(applied + created)
                except Exception:
                    usage = {}
                for name in applied + created:
                    total = (usage.get(name) or {}).get("total", 0)
                    if not total:
                        unused.append(name)
            result = {"applied": applied, "errors": errors,
                      "created": created, "deleted": deleted,
                      "results_stale": bool(self.meta.get("results_stale")),
                      "changed": bool(changed)}
            if unused:
                result["warning"] = (
                    "These parameters were set but are not referenced anywhere in the model: "
                    + ", ".join(unused)
                    + ". Changing them cannot affect results until a model property "
                      "references the parameter (bind it with comsol_parameterize or "
                      "comsol_set_node).")
                result["unused_parameters"] = unused
            if persist:
                try:
                    result["save"] = self.save_model()
                except Exception as exc:
                    result["save_error"] = str(exc)[:300]
            return _jsonable(result)

    def parameterize(self, path: str, prop: str, name: str,
                     expression: str | None = None) -> dict:
        """Create/update a global parameter and bind a model property to it."""
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            model = self.require_model()
            warnings = []
            if expression is not None:
                try:
                    model.parameter(str(name), str(expression))
                except Exception as exc:
                    raise ComsolError(f"Could not set parameter {name}: {exc}") from exc
            else:
                try:
                    values = dict(model.parameters(evaluate=False))
                except Exception:
                    values = {}
                if name not in values:
                    raise ComsolError(
                        f"Parameter '{name}' does not exist; pass expression to create it.")
            node.property(str(prop), str(name))
            self.mark_results_stale("parameter bound to a model property")
            self._param_usage_cache = {"at": 0.0, "data": None}
            usage = self._param_usage([name]).get(name, {})
            if not usage.get("total"):
                warnings.append("parameter is still not detected in any model property text")
            return _jsonable({"path": path, "property": prop, "parameter": name,
                              "expression": expression, "usage": usage,
                              "warnings": warnings})

    def _param_usage(self, names) -> dict:
        """Heuristically classify where each parameter is referenced.

        Stage labels are derived by walking real model nodes and scanning their
        property strings for the parameter name; nothing is invented.
        """
        now = time.time()
        cached = self._param_usage_cache
        if cached["data"] is not None and now - cached["at"] < 8.0:
            return cached["data"]
        wanted = {str(n) for n in names if str(n)}
        if not wanted:
            self._param_usage_cache = {"at": now, "data": {}}
            return {}
        counts = {n: {"geometry": 0, "mesh": 0, "physics": 0, "study": 0, "results": 0, "other": 0}
                  for n in wanted}
        stages = ["geom", "mesh", "physics", "study", "sol", "result", "function", "material",
                  "component", "selection", "view", "export", "dataset", "plot"]
        budget = [3000]

        def classify(path: str) -> str:
            parts = [p.lower() for p in path.split("/")]
            for part in parts:
                for stage in stages:
                    if part.startswith(stage):
                        if stage.startswith("geom"):
                            return "geometry"
                        if stage.startswith("mesh"):
                            return "mesh"
                        if stage.startswith("physics"):
                            return "physics"
                        if stage.startswith("study") or stage.startswith("sol"):
                            return "study"
                        if stage.startswith("result") or stage.startswith("plot") or stage.startswith("dataset") or stage.startswith("export"):
                            return "results"
            return "other"

        def scan(node, depth: int):
            if budget[0] <= 0:
                return
            budget[0] -= 1
            path = str(node)
            try:
                props = node.properties()
            except Exception:
                props = {}
            category = classify(path)
            for key, value in (props or {}).items():
                text = value if isinstance(value, str) else json.dumps(_jsonable(value), ensure_ascii=False) if not isinstance(value, (int, float, bool)) else str(value)
                for name in wanted:
                    if name and _contains_word(text, name):
                        counts[name][category] = counts[name].get(category, 0) + 1
            if depth >= 6:
                return
            try:
                for child in node.children():
                    scan(child, depth + 1)
            except Exception:
                pass

        try:
            if self.model is not None:
                for root in list(self.model):
                    scan(root, 1)
        except Exception:
            pass

        # MPh's node.properties() does not expose array-valued geometry inputs
        # (e.g. a Block "size" of ["0.12","0.003","hfin"]), so scan the Java
        # geometry features explicitly; otherwise geometry parameters look unused.
        try:
            java = self.model.java
            for geom_tag in self.tags("geometries"):
                try:
                    geom = java.geom(geom_tag)
                    feature_tags = [str(t) for t in geom.feature().tags()]
                except Exception:
                    continue
                for feature_tag in feature_tags:
                    if budget[0] <= 0:
                        break
                    budget[0] -= 1
                    try:
                        feature = geom.feature(feature_tag)
                        names = [str(n) for n in feature.properties()]
                    except Exception:
                        continue
                    for prop_name in names:
                        try:
                            text = str(feature.getString(prop_name))
                        except Exception:
                            continue
                        for name in wanted:
                            if name and _contains_word(text, name):
                                counts[name]["geometry"] = counts[name].get("geometry", 0) + 1
        except Exception:
            pass

        for name, cnt in counts.items():
            total = sum(cnt.values())
            if cnt.get("geometry") or cnt.get("mesh"):
                stage = "requires_rebuild"
            elif cnt.get("physics") or cnt.get("study"):
                stage = "requires_solve"
            elif cnt.get("results"):
                stage = "view_only"
            else:
                stage = "unknown" if total == 0 else "other"
            cnt["stage"] = stage
            cnt["total"] = total
        self._param_usage_cache = {"at": now, "data": counts}
        return counts

    # ---------------------------------------------------------------- evaluate
    def evaluate_clean(self, expressions, unit=None, **kwargs):
        """Evaluate through MPh (kept as a single indirection point).

        Do NOT delete MPh's temporary numerical/coupling nodes here: MPh caches
        and reuses them, and removing them while the evaluator still holds Java
        references can crash the COMSOL JVM (observed as a daemon restart during
        a regression run).  Stale evaluation nodes are a known MPh limitation;
        restart the daemon if a failed expression poisons later solves.
        """
        model = self.require_model()
        return model.evaluate(expressions, unit, **kwargs)

    def evaluate(self, expressions, unit=None, dataset=None, inner=None, outer=None,
                 time_index=None) -> dict:
        with self.lock:
            model = self.require_model()
            if isinstance(expressions, str):
                expressions = [expressions]
            resolved = self.resolve_dataset(dataset, expressions[0] if expressions else None)
            label = (resolved or {}).get("label")
            eigen_expr = any(str(e).strip().lower() in ("freq", "frequency", "eigenfrequency")
                             for e in expressions)
            if time_index is not None:
                try:
                    idx, values = model.inner(label)
                    times = [float(v) for v in values]
                    if not times:
                        inner = None
                    else:
                        position = int(time_index)
                        if position < 0:
                            position += len(times)
                        if not 0 <= position < len(times):
                            raise ComsolError(
                                f"time_index {time_index} out of range (0..{len(times) - 1})")
                        inner = [position + 1]
                except ComsolError:
                    raise
                except Exception:
                    inner = None
            try:
                kwargs = {"dataset": label, "inner": inner, "outer": outer}
                if eigen_expr:
                    # Eigenfrequency values are only meaningful across all modes.
                    kwargs["inner"] = None
                elif inner is None:
                    kwargs["inner"] = "last" if label else None
                try:
                    values = self.evaluate_clean(expressions, unit, **kwargs)
                except Exception:
                    if kwargs.get("inner") == "last":
                        kwargs["inner"] = None
                        values = self.evaluate_clean(expressions, unit, **kwargs)
                    else:
                        raise
            except Exception:
                raise
            data = []
            shapes = []
            truncated = False
            for arr in (values if isinstance(values, list) else [values]):
                try:
                    chunk = [float(x) for x in arr.flatten()]
                except Exception:
                    data.append(_jsonable(arr))
                    shapes.append(1)
                    continue
                shapes.append(len(chunk))
                if len(chunk) > 200000:
                    chunk = chunk[:200000]
                    truncated = True
                data.append(_jsonable(chunk))
            result = {"expressions": list(expressions), "values": data,
                      "dataset": label, "shapes": shapes,
                      "truncated": truncated}
            if truncated:
                result["note"] = ("evaluation returned more than 200000 values per "
                                  "expression; the array was truncated. Use comsol_eval/"
                                  "comsol_field for statistics.")
            return result

    def dataset_info(self, dataset: str | None = None) -> dict:
        with self.lock:
            model = self.require_model()
            preferred = self.preferred_dataset()
            info: dict = {"datasets": list(model.datasets()),
                          "dataset_info": self.datasets_info(),
                          "preferred": preferred}
            resolved = self.resolve_dataset(dataset) if dataset else preferred
            target = (resolved or {}).get("label")
            kind = str((resolved or {}).get("kind") or "")
            for entry in info["dataset_info"]:
                if str(entry.get("label")) == str(target):
                    kind = str(entry.get("kind") or kind)
                    break
            if kind == "eigen":
                info["times"] = []
                info["time_count"] = 0
                info["mode_count"] = next(
                    (d.get("inner") for d in info["dataset_info"]
                     if str(d.get("label")) == str(target)), None)
                return _jsonable(info)
            try:
                indices, values = model.inner(target)
                info["inner"] = {"indices": _jsonable(indices), "values": _jsonable(values)}
                info["times"] = _jsonable(values)
                info["time_count"] = len(list(values))
            except Exception as exc:
                info["inner_error"] = str(exc)[:300]
            try:
                indices, values = model.outer(target)
                info["outer"] = {"indices": _jsonable(indices), "values": _jsonable(values)}
            except Exception as exc:
                info["outer_error"] = str(exc)[:200]
            return _jsonable(info)

    # ------------------------------------------------------------------- nodes
    def node(self, path: str):
        """Resolve a model path by label *or* by tag at every level.

        MPh paths are label-based ("physics/Heat Transfer"), while agents and
        the COMSOL Java API think in tags ("physics/ht").  Accept both.
        """
        model = self.require_model()
        node = model
        for part in [p for p in str(path).split("/") if p]:
            if part == "propertyGroups":
                # MPh exposes material property groups as <material>/<group>; accept
                # the COMSOL-style <material>/propertyGroups/<group> path too.
                continue
            resolved = None
            try:
                candidate = node / part
                if candidate is not None and candidate.exists():
                    resolved = candidate
            except Exception:
                resolved = None
            if resolved is None:
                try:
                    children = list(node.children())
                except Exception:
                    children = []
                for child in children:
                    try:
                        if str(child.tag()) == part:
                            resolved = child
                            break
                    except Exception:
                        continue
            if resolved is None:
                raise ComsolError(f"Node not found: {path} (missing segment '{part}')")
            node = resolved
        return node

    def node_info(self, path: str) -> dict:
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            props = {}
            try:
                props = {str(k): _jsonable(v) for k, v in node.properties().items()}
            except Exception as exc:
                props = {"_error": str(exc)[:200]}
            selection = None
            try:
                sel = node.selection()
                if sel is not None and hasattr(sel, "__len__"):
                    values = [int(v) for v in list(sel)]
                    selection = {"count": len(values), "entities": values[:1000],
                                 "truncated": len(values) > 1000}
            except Exception:
                pass
            return _jsonable({
                "path": path,
                "tag": node.tag(),
                "type": node.type(),
                "label": node.name(),
                "properties": props,
                "selection": selection,
                "problems": node.problems() if hasattr(node, "problems") else [],
            })

    def set_property(self, path: str, name: str, value) -> dict:
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            node.property(str(name), _jvalue(value))
            self.mark_results_stale(f"property {name} of {path} changed")
            return {"path": path, "name": name, "value": _jsonable(value)}

    def set_properties(self, path: str, values: dict) -> dict:
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            applied, errors = [], []
            for name, value in values.items():
                try:
                    node.property(str(name), _jvalue(value))
                    applied.append(str(name))
                except Exception as exc:
                    errors.append({"name": str(name), "error": str(exc)[:250]})
            if applied:
                self.mark_results_stale(f"{len(applied)} property/properties of {path} changed")
            return {"path": path, "applied": applied, "errors": errors}

    def set_selection(self, path: str, entities) -> dict:
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            values = [int(v) for v in entities]
            node.select(values)
            self.mark_results_stale(f"selection of {path} changed")
            return {"path": path, "entities": values}

    def create_node(self, parent_path: str, node_type: str, name: str | None = None) -> dict:
        with self.lock:
            parent = self.node(parent_path)
            if not parent.exists():
                raise ComsolError(f"Parent node not found: {parent_path}")
            if name:
                created = parent.create(node_type, name)
            else:
                created = parent.create(node_type)
            self.mark_results_stale(f"node created: {created}")
            return {"path": str(created), "tag": created.tag(), "type": created.type()}

    def remove_node(self, path: str) -> dict:
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            node.remove()
            self.mark_results_stale(f"node removed: {path}")
            return {"removed": path}

    def run_node(self, path: str) -> dict:
        with self.lock:
            node = self.node(path)
            if not node.exists():
                raise ComsolError(f"Node not found: {path}")
            started = time.time()
            node.run()
            head = str(path).split("/")[0].strip().lower()
            if head.startswith(("stud", "sol")):
                # Running a study/solver node computes results in place.
                self.mark_results_fresh()
            else:
                self.mark_results_stale(f"node ran: {path}")
            self._refresh_results_state()
            return {"ran": path, "seconds": round(time.time() - started, 2),
                    "results_stale": bool(self.meta.get("results_stale")),
                    "result_rev": int(self.meta.get("result_rev") or 0)}

    # ---------------------------------------------------------------- rebuild
    def _mesh_tag(self, mesh: str | None = None) -> str:
        """Resolve a mesh tag; MPh's ``meshes()`` returns localized labels."""
        tags = self.tags("meshes")
        if mesh:
            if mesh in tags:
                return str(mesh)
            try:
                labels = [str(label) for label in self.model.meshes()]
                if mesh in labels:
                    return tags[labels.index(mesh)]
            except Exception:
                pass
            return str(mesh)
        if tags:
            return tags[0]
        raise ComsolError("The model has no mesh.")

    def _mesh_label(self, mesh: str | None = None) -> str:
        """MPh ``model.mesh(label)`` takes the displayed label, not the Java tag."""
        try:
            labels = [str(label) for label in self.model.meshes()]
        except Exception:
            labels = []
        tags = self.tags("meshes")
        if mesh:
            if mesh in labels:
                return str(mesh)
            if mesh in tags and tags.index(mesh) < len(labels):
                return labels[tags.index(mesh)]
            return str(mesh)
        if labels:
            return labels[0]
        raise ComsolError("The model has no mesh.")

    def mesh_stats(self, mesh: str | None = None) -> dict:
        """Element/quality statistics for one mesh (real COMSOL values).

        MeshStatisticsImpl's getNumElem/getVolume/getMaxDimension take a unit
        string; the no-argument methods are getNumVertex/getMinQuality/
        getMeanQuality.  Keep the probe defensive: a missing optional statistic
        is reported as null instead of failing the whole mesh build.
        """
        with self.lock:
            model = self.require_model()
            tag = self._mesh_tag(mesh)
            java = model.java
            mesh_obj = java.mesh(tag)
            stats: dict = {"mesh": tag}
            for key, call in (
                ("vertices", lambda: int(mesh_obj.getNumVertex())),
                ("min_quality", lambda: float(mesh_obj.stat().getMinQuality())),
                ("mean_quality", lambda: float(mesh_obj.stat().getMeanQuality())),
            ):
                try:
                    stats[key] = call()
                except Exception:
                    stats[key] = None
            counts: dict[str, int] = {}
            try:
                for etype in mesh_obj.getTypes():
                    counts[str(etype)] = int(mesh_obj.getNumElem(etype))
            except Exception:
                pass
            stats["element_types"] = counts
            stats["elements"] = sum(counts.values()) if counts else None
            try:
                stats["max_dimension"] = str(mesh_obj.stat().getMaxDimension("m"))
            except Exception:
                stats["max_dimension"] = None
            return _jsonable(stats)

    def build_mesh(self, mesh: str | None = None) -> dict:
        """Build one mesh and return timing plus real element/quality stats."""
        with self.lock:
            model = self.require_model()
            label = self._mesh_label(mesh)
            tag = self._mesh_tag(mesh)
            started = time.time()
            model.mesh(label)
            seconds = round(time.time() - started, 2)
            self.mark_results_stale(f"mesh rebuilt: {tag}")
            self._dataset_cache = None
            try:
                self._refresh_results_state()
            except Exception:
                pass
            stats = {}
            try:
                stats = self.mesh_stats(tag)
            except Exception:
                stats = {}
            return _jsonable({
                "mesh": tag,
                "seconds": seconds,
                "results_stale": bool(self.meta.get("results_stale")),
                "result_rev": int(self.meta.get("result_rev") or 0),
                "stats": stats,
            })

    def rebuild(self, geometry: bool = True, mesh: bool = True) -> dict:
        """Re-run every geometry and/or mesh sequence after parameter changes.

        Steps run in model order; a failure is recorded per step instead of
        aborting the whole rebuild, so one broken parameter does not hide the
        state of the remaining steps (``ok`` is false when any step failed).
        No solve is started -- that still goes through the solve job queue.
        """
        with self.lock:
            model = self.require_model()
            started_all = time.time()

            def run_steps(kind: str, tags: list[str], runner, steps: list[dict]) -> None:
                for tag in tags:
                    started = time.time()
                    entry: dict = {"tag": tag}
                    try:
                        runner(tag)
                        entry["ok"] = True
                    except Exception as exc:
                        entry["ok"] = False
                        entry["error"] = f"{type(exc).__name__}: {str(exc)[:800]}"
                    entry["seconds"] = round(time.time() - started, 2)
                    steps.append(entry)

            geometry_steps: list[dict] = []
            mesh_steps: list[dict] = []
            if geometry:
                run_steps("geometry", self.tags("geometries"),
                          lambda tag: model.java.geom(tag).run(), geometry_steps)
            if mesh:
                run_steps("mesh", self.tags("meshes"),
                          lambda tag: model.java.mesh(tag).run(), mesh_steps)
            steps = geometry_steps + mesh_steps
            ok = all(step.get("ok") for step in steps) if steps else True
            failed = ([f"geometry:{step['tag']}" for step in geometry_steps if not step.get("ok")]
                      + [f"mesh:{step['tag']}" for step in mesh_steps if not step.get("ok")])
            self.mark_results_stale("geometry/mesh rebuilt")
            self._param_usage_cache = {"at": 0.0, "data": None}
            self._dataset_cache = None
            try:
                self._refresh_results_state()
            except Exception:
                pass
            return _jsonable({
                "ok": ok,
                "geometry": geometry_steps,
                "mesh": mesh_steps,
                "geometry_requested": bool(geometry),
                "mesh_requested": bool(mesh),
                "step_count": len(steps),
                "failed_steps": failed,
                "total_seconds": round(time.time() - started_all, 2),
                "dirty": True,
                "results_stale": True,
                "solved": False,
                "note": ("Geometry/mesh were rebuilt; no solve was run. Use POST "
                         "/api/jobs/solve (comsol_solve) to compute results."),
            })

    def rename_node(self, path: str, name: str) -> dict:
        with self.lock:
            node = self.node(path)
            node.rename(name)
            self.mark_results_stale(f"node renamed: {path}")
            return {"path": path, "name": name}

    # --------------------------------------------------------------- raw python
    def execute_python(self, code: str, mode: str = "exec") -> dict:
        self.ensure_started()
        with self.lock:
            model = self.require_model()
            import numpy as np

            def step(name, fn):
                """Run one COMSOL API step and report which step failed."""
                try:
                    return fn()
                except Exception as exc:
                    raise RuntimeError(f"{name} failed: {exc}") from exc

            if self._py_ns is None:
                self._py_ns = {
                    "mph": __import__("mph"),
                    "np": np,
                    "session": self,
                    "json": json,
                    "paths": paths,
                    "data_dir": str(self.settings.data_dir),
                    "step": step,
                }
            ns = self._py_ns
            # Refresh model-bound names on every call so they never go stale, but
            # keep user variables across calls (a build can span several calls).
            ns.update({"model": model, "java": model.java, "j": model.java})
            buffer = io.StringIO()
            started = time.time()
            try:
                with redirect_stdout(buffer):
                    if mode == "eval":
                        value = eval(compile(code, "<dsh-comsol>", "eval"), ns)  # noqa: S307
                    else:
                        exec(compile(code, "<dsh-comsol>", "exec"), ns)  # noqa: S102
                        value = ns.get("result")
            except Exception as exc:
                partial = buffer.getvalue()[-4000:]
                message = f"{type(exc).__name__}: {str(exc)[:1500]}"
                if partial.strip():
                    message += "\n--- stdout before the error ---\n" + partial
                raise ComsolError(message) from exc
            self.mark_results_stale("python model edit")
            return _jsonable({
                "stdout": buffer.getvalue()[-8000:],
                "result": value,
                "seconds": round(time.time() - started, 2),
                "scope": "persistent (variables from earlier comsol_python calls are kept)",
            })

    # -------------------------------------------------------------------- state
    def state(self) -> dict:
        with self.lock:
            payload = {
                "session": {
                    "started": self.started,
                    "comsol_version": getattr(self.client, "version", None),
                    "server_port": self.settings.server_port,
                    "cores": self.settings.cores,
                    "note": self._note,
                },
                "model": self.model_info(),
            }
            try:
                payload["parameters"] = (self.parameters(include_usage=False)["parameters"]
                                         if self.has_model() else [])
            except Exception:
                payload["parameters"] = []
            return _jsonable(payload)
