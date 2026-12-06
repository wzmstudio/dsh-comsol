"""Result exports: plot images, tabular data and field payloads for the sidebar.

The sidebar renders COMSOL's own PNG for 2D/3D views and additionally fetches
real mesh-point field data for its interactive interactive field view.  Every number shown
comes from COMSOL; nothing is simulated.
"""

from __future__ import annotations

import math
import os
import re
import time
import uuid
from pathlib import Path

from . import paths
from .paths import Settings
from .session import ComsolError, Session, _jsonable

#: Physics type -> candidate dependent-variable expressions.  Only expressions
#: that COMSOL can actually evaluate are returned to the caller.
VARIABLE_CANDIDATES = {
    "HeatTransfer": ["T", "ht.dTdx", "ht.dTdy", "ht.dTdz", "ht.ntflux"],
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
FALLBACK_EXPRESSIONS = ["T", "u", "v", "w", "p", "V", "A", "c"]

#: Native COMSOL camera presets for 3D models.  ``direction`` is the unit
#: direction from the model centre towards the camera; ``up`` is the camera's
#: up vector.  The camera distance is ``VIEW_DISTANCE_FACTOR * span`` where
#: ``span`` is the longest geometry bounding-box edge.
VIEW_PRESETS = {
    "iso": {"direction": (-1.0, -1.0, 1.0), "up": (0.0, 0.0, 1.0)},
    "front": {"direction": (0.0, -1.0, 0.0), "up": (0.0, 0.0, 1.0)},
    "back": {"direction": (0.0, 1.0, 0.0), "up": (0.0, 0.0, 1.0)},
    "left": {"direction": (-1.0, 0.0, 0.0), "up": (0.0, 0.0, 1.0)},
    "right": {"direction": (1.0, 0.0, 0.0), "up": (0.0, 0.0, 1.0)},
    "top": {"direction": (0.0, 0.0, 1.0), "up": (0.0, 1.0, 0.0)},
    "bottom": {"direction": (0.0, 0.0, -1.0), "up": (0.0, 1.0, 0.0)},
}
DEFAULT_VIEWS = ["iso", "front", "top", "right"]
VIEW_DISTANCE_FACTOR = 2.8
#: Plugin-owned, temporary COMSOL view node used for camera-controlled exports.
#: The user's own views are never modified.
VIEW_NODE_TAG = "dshview"
#: Camera properties saved/restored around every view-controlled export.
VIEW_CAMERA_PROPS = ("projection", "position", "target", "up")


def _normalise(vec) -> list[float]:
    length = math.sqrt(sum(float(v) * float(v) for v in vec)) or 1.0
    return [float(v) / length for v in vec]


def _vec_string(vec) -> str:
    """Format a 3-vector the way COMSOL's camera properties expect it."""
    return ",".join(f"{float(v):.12g}" for v in vec)


def _bbox_center_span(bbox: dict) -> tuple[list[float], float]:
    """Centre point and longest edge of an ``entities()`` bbox (x/y/z)."""
    ranges: list[tuple[float, float]] = []
    for axis in ("x", "y", "z"):
        pair = (bbox or {}).get(axis)
        if isinstance(pair, (list, tuple)) and len(pair) >= 2:
            ranges.append((float(pair[0]), float(pair[1])))
        else:
            ranges.append((0.0, 0.0))
    center = [(lo + hi) / 2.0 for lo, hi in ranges]
    span = max(hi - lo for lo, hi in ranges)
    if span <= 0:
        span = 1.0
    return center, span


def _value_unit(columns: list) -> str | None:
    """Unit from a COMSOL data-export column header, e.g. ``T (K)`` -> ``K``.

    Transient headers look like ``T (K) @ t=20`` and expressions can carry
    their own parentheses (``aveop1(T) (K)``), so the last parenthesised group
    is the unit.
    """
    if not columns:
        return None
    text = re.sub(r"@\d+$", "", str(columns[-1])).strip()
    groups = re.findall(r"\(([^()]*)\)", text)
    if not groups:
        return None
    unit = groups[-1].strip()
    return unit or None


class Exporter:
    def __init__(self, session: Session, settings: Settings):
        self.session = session
        self.settings = settings
        self.export_dir = settings.data_dir / "exports"
        self.export_dir.mkdir(parents=True, exist_ok=True)
        self._field_cache: dict = {}

    # ------------------------------------------------------------- time helpers
    def time_info(self, time_index=None, dataset_label: str | None = None) -> dict:
        """Resolve a time selection to a concrete time value.

        ``time_index`` may be None (latest), an int (0-based, negatives count
        from the end), "last", or "all".  For eigenfrequency datasets the inner
        values are mode frequencies, so they are reported as ``mode="eigen"``.
        """
        model = self.session.require_model()
        label = dataset_label
        if label is None:
            preferred = self.session.preferred_dataset()
            label = (preferred or {}).get("label")
        kind = "unknown"
        for entry in self.session.datasets_info():
            if str(entry.get("label")) == str(label):
                kind = str(entry.get("kind") or "unknown")
                break
        indices: list[int] = []
        times: list[float] = []
        try:
            idx, vals = model.inner(label)
            indices = [int(i) for i in idx]
            times = [float(v) for v in vals]
        except Exception:
            times = []
        if kind == "eigen":
            return {"mode": "eigen", "index": None, "time": None, "times": [],
                    "mode_count": len(times),
                    "solnum": None, "dataset": label, "dataset_kind": kind}
        if not times:
            return {"mode": "steady", "index": None, "time": None, "times": [],
                    "solnum": None, "dataset": label, "dataset_kind": kind}
        requested = time_index
        if len(times) == 1 and times[0] == 0.0:
            return {"mode": "steady", "index": None, "time": None, "times": times,
                    "solnum": indices[0] if indices else None, "dataset": label,
                    "dataset_kind": kind}
        if requested in (None, "last", -1) or requested == "-1":
            position = len(times) - 1
            mode = "latest"
        elif requested == "all":
            return {"mode": "all", "index": None, "time": None, "times": times,
                    "solnum": None, "dataset": label}
        else:
            try:
                position = int(requested)
            except (TypeError, ValueError):
                raise ComsolError(f"Invalid time_index: {requested!r} "
                                  "(use an int, 'last' or 'all')")
            if position < 0:
                position += len(times)
            if position < 0 or position >= len(times):
                raise ComsolError(
                    f"time_index {requested} is out of range: this dataset has "
                    f"{len(times)} time steps (0..{len(times) - 1}).")
            mode = "single"
        return {"mode": mode, "index": position, "time": times[position],
                "times": times, "solnum": indices[position] if position < len(indices) else None,
                "dataset": label, "dataset_kind": kind}

    # ------------------------------------------------------------- variables
    def variables(self) -> dict:
        with self.session.lock:
            model = self.session.require_model()
            types = []
            try:
                for node in (model / "physics").children():
                    types.append(str(node.type() or node.tag()))
            except Exception:
                pass
            candidates: list[str] = []
            for ptype in types:
                for expr in VARIABLE_CANDIDATES.get(ptype, []):
                    if expr not in candidates:
                        candidates.append(expr)
            for expr in FALLBACK_EXPRESSIONS:
                if expr not in candidates:
                    candidates.append(expr)
            usable = []
            preferred = self.session.result_dataset()
            ds_label = preferred["label"] if preferred else None
            for expr in candidates:
                try:
                    values = self.session.evaluate_clean(expr, dataset=ds_label) if ds_label else self.session.evaluate_clean(expr)
                    arr = values if isinstance(values, list) else [values]
                    sample = None
                    try:
                        sample = _jsonable(float(arr[0].flat[0]))
                    except Exception:
                        sample = None
                    usable.append({"expr": expr, "sample": sample})
                except Exception:
                    continue
            datasets = []
            try:
                datasets = list(model.datasets())
            except Exception:
                pass
            return _jsonable({"physics_types": types, "expressions": usable,
                              "datasets": datasets})

    # ------------------------------------------------------------------ image
    def _dimension(self) -> int:
        model = self.session.require_model()
        try:
            for tag in self.session.tags("geometries"):
                try:
                    sdim = int(model.java.geom(tag).getSDim())
                    if sdim in (2, 3):
                        return sdim
                except Exception:
                    continue
        except Exception:
            pass
        return 2

    def _create_plot(self, model, tag: str, expr: str, dimension: int,
                     plot_type: str = "surface", fixed_range: list | None = None,
                     time_value: float | None = None, dataset_label: str | None = None,
                     mode_index: int | None = None) -> str:
        """Create a short-lived plot group for one export (caller removes it)."""
        group_type = "PlotGroup3D" if dimension == 3 else "PlotGroup2D"
        model.java.result().create(tag, group_type)
        group = model.java.result(tag)
        preferred = None
        if dataset_label:
            resolved = self.session.resolve_dataset(dataset_label, expr)
            preferred = {"tag": (resolved or {}).get("tag")}
        if preferred is None:
            preferred = self.session.preferred_dataset(expr)
        if preferred and preferred.get("tag"):
            try:
                group.set("data", preferred["tag"])
            except Exception:
                pass
        if plot_type == "contour":
            feature = group.create("surf1", "Contour")
        elif plot_type == "points":
            feature = group.create("surf1", "Point")
        else:
            feature = group.create("surf1", "Surface")
        feature.set("expr", expr)
        if fixed_range and len(fixed_range) == 2:
            try:
                feature.set("rangecoloractive", True)
                feature.set("rangecolormin", float(fixed_range[0]))
                feature.set("rangecolormax", float(fixed_range[1]))
            except Exception:
                pass
        if time_value is not None:
            try:
                group.set("t", repr(float(time_value)))
            except Exception:
                pass
        if mode_index is not None:
            try:
                from jpype import JArray, JInt

                group.set("looplevel", JArray(JInt)([int(mode_index)]))
            except Exception:
                pass
        try:
            group.set("title", f"{expr}")
            group.set("titletype", "manual")
        except Exception:
            pass
        try:
            group.run()
        except Exception:
            pass
        return tag

    def _prepare_existing_plot(self, model, tag: str, expr: str,
                               time_value: float | None = None,
                               mode_index: int | None = None) -> str:
        """Point a caller-supplied plot group at the current data and run it.

        The user's own plot group is not rebuilt: only ``data``/``t``/
        ``looplevel`` are set so its own features (expressions, styling) render.
        """
        group = model.java.result(tag)
        preferred = self.session.preferred_dataset(expr)
        if preferred and preferred.get("tag"):
            try:
                group.set("data", preferred["tag"])
            except Exception:
                pass
        if time_value is not None:
            try:
                group.set("t", repr(float(time_value)))
            except Exception:
                pass
        if mode_index is not None:
            try:
                from jpype import JArray, JInt

                group.set("looplevel", JArray(JInt)([int(mode_index)]))
            except Exception:
                pass
        try:
            group.run()
        except Exception:
            pass
        return tag

    def _check_mode_time(self, info: dict, time_index, mode_index,
                         dataset_label: str | None) -> None:
        """Reject a time/mode selection that does not exist on this dataset."""
        kind = str(info.get("dataset_kind") or "unknown")
        if info.get("mode") == "eigen":
            if time_index is not None:
                raise ComsolError(
                    f"time_index {time_index!r} is not valid for eigenfrequency dataset "
                    f"{dataset_label!r} (it has modes, not time steps; use mode_index).")
            return
        if mode_index is not None:
            raise ComsolError(
                f"mode_index is only valid for eigenfrequency datasets; dataset "
                f"{dataset_label!r} is {kind}. Omit mode_index.")
        if info.get("mode") == "steady" and time_index is not None:
            text = str(time_index).strip().lower()
            if text not in ("0", "last", "-1"):
                raise ComsolError(
                    f"dataset {dataset_label!r} has a single stationary solution; "
                    f"time_index {time_index!r} does not exist.")
    # ------------------------------------------------------------- 3D cameras
    def available_views(self) -> list[str]:
        """Camera preset names offered by the native multi-angle exporter."""
        return sorted(VIEW_PRESETS)

    def _bbox(self) -> dict | None:
        """Real geometry bounding box taken from :meth:`entities`."""
        info = self.entities()
        bbox = info.get("bbox") if isinstance(info, dict) else None
        return bbox if isinstance(bbox, dict) and bbox else None

    def _camera_for_view(self, view_name: str, bbox: dict) -> dict:
        """Camera position/target/up for one preset, from the real bbox."""
        preset = VIEW_PRESETS.get(str(view_name))
        if preset is None:
            raise ComsolError(
                f"Unknown view {view_name!r}; available views: "
                + ", ".join(sorted(VIEW_PRESETS)))
        center, span = _bbox_center_span(bbox)
        direction = _normalise(preset["direction"])
        distance = VIEW_DISTANCE_FACTOR * span
        position = [center[i] + direction[i] * distance for i in range(3)]
        return {
            "position": position,
            "target": center,
            "up": list(preset["up"]),
            "projection": "perspective",
            "distance": distance,
            "span": span,
        }

    def _apply_camera_view(self, model, plot_tag: str, view_name: str,
                           bbox: dict) -> dict:
        """Point a temporary COMSOL view at ``view_name`` for ``plot_tag``.

        A plugin-owned view node (:data:`VIEW_NODE_TAG`) is created (or reused
        after a previous crash) and selected as the plot group's view; the
        user's own views are never modified.  Returns the state that
        :meth:`_restore_camera_view` needs.  On failure the partial changes are
        rolled back before the error is raised.
        """
        j = model.java
        view_tag = VIEW_NODE_TAG
        saved: dict = {"view_tag": view_tag, "created": False,
                       "plot_view": None, "camera": None}
        try:
            existing = [str(t) for t in j.view().tags()]
        except Exception:
            existing = []
        if view_tag not in existing:
            # create(tag, dimension): 3 => ResultView3D
            j.view().create(view_tag, 3)
            saved["created"] = True
        try:
            node = j.result(plot_tag)
            try:
                saved["plot_view"] = str(node.getString("view"))
            except Exception:
                saved["plot_view"] = "auto"
            camera = j.view(view_tag).camera()
            saved["camera"] = {prop: str(camera.getString(prop))
                              for prop in VIEW_CAMERA_PROPS}
            target = self._camera_for_view(view_name, bbox)
            camera.set("position", _vec_string(target["position"]))
            camera.set("target", _vec_string(target["target"]))
            camera.set("up", _vec_string(target["up"]))
            camera.set("projection", "perspective")
            node.set("view", view_tag)
        except Exception as exc:
            cleanup = self._restore_camera_view(model, plot_tag, saved)
            message = f"Could not apply camera view {view_name!r}: {str(exc)[:400]}"
            if cleanup:
                message += " (cleanup: " + "; ".join(cleanup[:2]) + ")"
            raise ComsolError(message) from exc
        return saved

    def _restore_camera_view(self, model, plot_tag: str, saved: dict) -> list[str]:
        """Restore the plot group's view and the saved camera; drop a created view."""
        j = model.java
        errors: list[str] = []
        if saved.get("plot_view") is not None:
            try:
                j.result(plot_tag).set("view", saved["plot_view"])
            except Exception as exc:
                errors.append(f"plot group view restore failed: {str(exc)[:200]}")
        camera_state = saved.get("camera") or {}
        if camera_state:
            try:
                camera = j.view(saved.get("view_tag") or VIEW_NODE_TAG).camera()
                for prop, value in camera_state.items():
                    try:
                        camera.set(prop, value)
                    except Exception as exc:
                        errors.append(f"camera {prop} restore failed: {str(exc)[:160]}")
            except Exception as exc:
                errors.append(f"camera restore failed: {str(exc)[:200]}")
        if saved.get("created"):
            try:
                j.view().remove(saved.get("view_tag") or VIEW_NODE_TAG)
            except Exception as exc:
                errors.append(f"temporary view cleanup failed: {str(exc)[:200]}")
        return errors

    def export_image(self, expr: str | None = None, plot_group: str | None = None,
                     width: int = 1000, height: int = 700, dimension: int | None = None,
                     plot_type: str = "surface", fixed_range: list | None = None,
                     time_index=None, dataset: str | None = None,
                     mode_index: int | None = None, view: str | None = None,
                     bbox: dict | None = None) -> dict:
        import hashlib
        from .session import _jvalue

        expr = (expr or "T").strip()
        width = max(160, min(int(width or 1000), 2400))
        height = max(120, min(int(height or 700), 1800))
        used_view: str | None = None
        view_camera: dict | None = None
        view_state: dict | None = None
        view_restore_errors: list[str] = []
        with self.session.lock:
            model = self.session.require_model()
            dim = int(dimension or self._dimension())
            if view is not None and str(view).strip():
                used_view = str(view).strip().lower()
                if dim != 3:
                    raise ComsolError(
                        f"view={view!r} needs a 3D model, but this model is {dim}D. "
                        "Export without view (or use /api/results/views, which reports "
                        "supported=false for 2D models).")
                if used_view not in VIEW_PRESETS:
                    raise ComsolError(
                        f"Unknown view {view!r}; available views: "
                        + ", ".join(sorted(VIEW_PRESETS)))
                if not isinstance(bbox, dict) or not bbox:
                    bbox = self._bbox()
                if not isinstance(bbox, dict) or not bbox:
                    raise ComsolError(
                        "Cannot apply a camera view: the geometry bounding box is "
                        "unavailable (no geometry?).")
                view_camera = self._camera_for_view(used_view, bbox)
            resolved = self.session.resolve_dataset(dataset, expr)
            label = (resolved or {}).get("label")
            info = self.time_info(time_index, label)
            self._check_mode_time(info, time_index, mode_index, label)
            if not label:
                raise ComsolError(
                    "No computed solution is available to plot. Solve the model first "
                    "(comsol_solve / POST /api/jobs/solve).")
            used_mode = None
            requested_mode = None
            mode_count = None
            if info.get("dataset_kind") == "eigen":
                mode_count = int(info.get("mode_count") or 0)
                if mode_count <= 0:
                    mode_count = next(
                        (int(d.get("modes") or d.get("inner") or 0)
                         for d in self.session.datasets_info()
                         if str(d.get("label")) == str(label)), 1)
                mode_count = max(1, mode_count)
                requested_mode = int(mode_index) if mode_index is not None else 1
                if requested_mode < 1 or requested_mode > mode_count:
                    raise ComsolError(
                        f"mode_index {requested_mode} is out of range: this eigenfrequency "
                        f"dataset has {mode_count} mode(s) (1..{mode_count}).")
                used_mode = requested_mode
            stats = None
            try:
                if used_mode is None:
                    stats = self.evaluate_scalar(expr, time_index=info["index"],
                                                 dataset=dataset).get("stats")
            except Exception:
                stats = None
            color_range = list(fixed_range) if fixed_range and len(fixed_range) == 2 else None
            clipped = None
            suggested = None
            if stats and color_range:
                lo, hi = color_range
                if stats.get("min") is not None:
                    if stats["min"] < lo or stats["max"] > hi:
                        clipped = True
                        pad = max(1e-9, (stats["max"] - stats["min"]) * 0.02)
                        suggested = [round(stats["min"] - pad, 6),
                                     round(stats["max"] + pad, 6)]
            time_value = info["time"] if info["mode"] in ("single", "latest") else None
            # Short-lived tags: plot groups / exporters are created for this render
            # and removed in ``finally`` so repeated exports cannot leak nodes or
            # reuse a stale render (and the user's own plot groups are untouched
            # unless they were passed explicitly).
            created_group = not plot_group
            tag = plot_group or f"dshpg_{uuid.uuid4().hex[:8]}"
            export_tag = f"dshexp_{uuid.uuid4().hex[:8]}"
            name = f"img_{time.strftime('%Y%m%d-%H%M%S')}_{uuid.uuid4().hex[:6]}.png"
            path = self.export_dir / name
            view_state: dict | None = None
            try:
                if created_group:
                    self._create_plot(model, tag, expr, dim, plot_type, color_range,
                                      time_value, label, used_mode)
                else:
                    self._prepare_existing_plot(model, tag, expr, time_value, used_mode)
                model.java.result().export().create(export_tag, "Image")
                exporter = model.java.result().export(export_tag)
                exporter.set("sourceobject", tag)
                exporter.set("pngfilename", str(path))
                try:
                    exporter.set("size", "manualweb")
                    exporter.set("width", _jvalue(width))
                    exporter.set("height", _jvalue(height))
                except Exception:
                    pass
                if used_view:
                    # Apply the requested camera just before rendering; the plot
                    # group's view and the camera are restored in ``finally``.
                    view_state = self._apply_camera_view(model, tag, used_view, bbox)
                exporter.run()
            finally:
                if view_state is not None:
                    view_restore_errors = self._restore_camera_view(model, tag, view_state)
                try:
                    model.java.result().export().remove(export_tag)
                except Exception:
                    pass
                if created_group:
                    try:
                        model.java.result().remove(tag)
                    except Exception:
                        pass
            if not path.exists():
                raise ComsolError("COMSOL did not produce an image file")
            digest = hashlib.sha256(path.read_bytes()).hexdigest()[:16]
            return _jsonable({
                "path": str(path),
                "url": f"/api/results/file?name={name}",
                "bytes": path.stat().st_size,
                "sha256_16": digest,
                "used_mode": used_mode,
                "requested_mode": requested_mode,
                "mode_count": mode_count,
                "expr": expr,
                "dimension": dim,
                "dataset": label,
                "dataset_label": label,
                "plot_group": tag,
                "plot_group_temporary": created_group,
                "width": width,
                "height": height,
                "color_range": color_range,
                "color_range_clipped": clipped,
                "suggested_range": suggested,
                "stats": stats,
                "times": info["times"],
                "time_index": info["index"],
                "used_time": info["time"],
                "time_mode": info["mode"],
                "result_rev": int(self.session.meta.get("result_rev") or 0),
                "results_stale": bool(self.session.meta.get("results_stale")),
                "used_view": used_view,
                "view_camera": view_camera,
                "camera_restored": (not view_restore_errors) if used_view else None,
                "camera_restore_errors": view_restore_errors,
                "available_views": sorted(VIEW_PRESETS) if used_view else None,
                "note": ("COMSOL auto-scales colours per image unless fixed_range is given; "
                         "compare cases with comsol_eval/stats, not by image bytes."),
            })
    # ------------------------------------------------------------------- data
    def export_views(self, expr: str | None = None, views=None, width: int = 640,
                     height: int = 420, dimension: int | None = None,
                     plot_type: str = "surface", fixed_range: list | None = None,
                     time_index=None, dataset: str | None = None,
                     mode_index: int | None = None) -> dict:
        """Export one result from several native COMSOL camera angles (3D only).

        Every view is rendered by COMSOL itself with a temporary camera; a
        failing view is reported as ``{"name": ..., "error": ...}`` and never
        stops the other views.  2D models return ``supported: false`` (HTTP 200)
        with an explanation instead of an error.
        """
        expr = (expr or "T").strip()
        width = max(160, min(int(width or 640), 2400))
        height = max(120, min(int(height or 420), 1800))
        requested: list[str] = []
        for name in (views if views else DEFAULT_VIEWS):
            text = str(name).strip().lower()
            if text and text not in requested:
                requested.append(text)
        if not requested:
            requested = list(DEFAULT_VIEWS)
        with self.session.lock:
            self.session.require_model()
            dim = int(dimension or self._dimension())
            bbox = None
            if dim == 3:
                try:
                    bbox = self._bbox()
                except ComsolError:
                    bbox = None
            # Validate the dataset/time/mode selection once: a selection that does
            # not exist must fail as a clear 400, not once per view.
            resolved = self.session.resolve_dataset(dataset, expr)
            dataset_label = (resolved or {}).get("label")
            info = self.time_info(time_index, dataset_label)
            self._check_mode_time(info, time_index, mode_index, dataset_label)
        if dim != 3:
            return _jsonable({
                "supported": False,
                "dimension": dim,
                "expr": expr,
                "dataset": dataset,
                "dataset_label": dataset_label,
                "requested_views": requested,
                "views": [],
                "count": 0,
                "result_rev": int(self.session.meta.get("result_rev") or 0),
                "results_stale": bool(self.session.meta.get("results_stale")),
                "reason": (f"Native multi-angle camera views need a 3D model; this model "
                           f"is {dim}D. Use comsol_image / POST /api/results/image for a "
                           "2D plot."),
                "note": "No files were exported.",
            })
        stamp = time.strftime("%Y%m%d-%H%M%S")
        items: list[dict] = []
        used_time = None
        used_mode = None
        times = None
        for name in requested:
            if bbox is None:
                items.append({"name": name,
                              "error": "geometry bounding box unavailable, cannot place a camera"})
                continue
            try:
                data = self.export_image(
                    expr=expr, width=width, height=height, dimension=3,
                    plot_type=plot_type, fixed_range=fixed_range,
                    time_index=time_index, dataset=dataset, mode_index=mode_index,
                    view=name, bbox=bbox)
            except Exception as exc:
                items.append({"name": name,
                              "error": f"{type(exc).__name__}: {str(exc)[:500]}"})
                continue
            path = data.get("path")
            digest = str(data.get("sha256_16") or "")
            final_path = path
            if path and digest:
                try:
                    candidate = Path(path).with_name(f"view_{name}_{stamp}_{digest}.png")
                    os.replace(path, candidate)
                    final_path = str(candidate)
                except Exception:
                    final_path = path
            final_name = Path(final_path).name if final_path else None
            item = {
                "name": name,
                "path": final_path,
                "url": f"/api/results/file?name={final_name}" if final_name else None,
                "bytes": data.get("bytes"),
                "sha256_16": data.get("sha256_16"),
                "used_time": data.get("used_time"),
                "used_mode": data.get("used_mode"),
                "used_view": data.get("used_view"),
                "camera_restored": data.get("camera_restored"),
                "width": data.get("width"),
                "height": data.get("height"),
                "dataset": data.get("dataset"),
                "dataset_label": data.get("dataset_label"),
                "time_mode": data.get("time_mode"),
                "result_rev": data.get("result_rev"),
            }
            if data.get("camera_restore_errors"):
                item["camera_restore_errors"] = data["camera_restore_errors"]
            items.append(item)
            used_time = data.get("used_time")
            used_mode = data.get("used_mode")
            times = data.get("times")
        ok_items = [item for item in items if item.get("path")]
        invalid = [item["name"] for item in items if item.get("error")]
        return _jsonable({
            "supported": True,
            "dimension": dim,
            "expr": expr,
            "dataset": dataset,
            "plot_type": plot_type,
            "width": width,
            "height": height,
            "fixed_range": fixed_range,
            "requested_views": requested,
            "available_views": sorted(VIEW_PRESETS),
            "dataset_label": dataset_label,
            "result_rev": int(self.session.meta.get("result_rev") or 0),
            "results_stale": bool(self.session.meta.get("results_stale")),
            "count": len(ok_items),
            "ok": not invalid and len(ok_items) == len(requested),
            "failed_views": invalid,
            "views": items,
            "used_time": used_time,
            "used_mode": used_mode,
            "times": times,
            "file_pattern": f"view_<name>_{stamp}_<sha256_16>.png",
            "files_dir": str(self.export_dir),
            "note": ("Each PNG is COMSOL's own render from a native camera view. The "
                     "temporary camera view is restored and removed after every export, "
                     "so the model's own camera is unchanged."),
        })

    def _raw_export(self, exprs: list[str], dataset_label: str | None = None,
                    time_value: float | None = None) -> dict:
        """Data export.  Selecting a time requires the ``t`` property; setting
        ``innerinput``/``solnum`` makes COMSOL export every time step instead."""
        model = self.session.require_model()
        tag = f"dshdata_{uuid.uuid4().hex[:8]}"
        path = self.export_dir / f"data_{uuid.uuid4().hex[:8]}.txt"
        model.java.result().export().create(tag, "Data")
        exporter = model.java.result().export(tag)
        try:
            exporter.set("expr", exprs)
            exporter.set("filename", str(path))
            if dataset_label:
                ds_tag = self.session.dataset_tag(dataset_label)
                if ds_tag:
                    try:
                        exporter.set("data", ds_tag)
                    except Exception:
                        pass
            if time_value is not None:
                try:
                    exporter.set("t", [repr(float(time_value))])
                except Exception:
                    pass
            exporter.run()
            if not path.exists():
                raise ComsolError(
                    "COMSOL did not produce a data export file. Check that the expression "
                    "is valid for the selected dataset and that a solution has been computed.")
            return _parse_data_file(path)
        finally:
            try:
                model.java.result().export().remove(tag)
            except Exception:
                pass
            try:
                if path.exists():
                    path.unlink()
            except Exception:
                pass

    def field_payload(self, expr: str = "T", dataset: str | None = None,
                      time_index=None, max_points: int = 30000,
                      tri: bool = True) -> dict:
        model = self.session.require_model()
        with self.session.lock:
            resolved = self.session.resolve_dataset(dataset, expr)
            label = (resolved or {}).get("label")
            info = self.time_info(time_index, label)
            self._check_mode_time(info, time_index, None, label)
            time_value = info["time"] if info["mode"] in ("single", "latest") else None
            parsed = self._raw_export([expr], label, time_value)
            points, values = _points_and_values(parsed, expr, len(info["times"]) if info["mode"] != "steady" else None)
            if not points:
                raise ComsolError("COMSOL returned no data points for this expression")
            # Real min/max of the exported mesh-point set (before decimation), so
            # the sidebar can crop/scale its interactive field view and colour bar.  ``bbox``
            # is axis-named (like entities()); bbox_min/bbox_max are plain
            # per-dimension arrays for simple iteration.
            dims = len(points[0])
            axes = ("x", "y", "z")[:dims]
            bbox = {axis: [round(min(p[i] for p in points), 9),
                           round(max(p[i] for p in points), 9)]
                    for i, axis in enumerate(axes)}
            bbox_min = [bbox[axis][0] for axis in axes]
            bbox_max = [bbox[axis][1] for axis in axes]
            total = len(points)
            # Statistics describe the FULL exported set; the decimated sample gets
            # its own `sample_stats` so the UI never mistitles a subsample as the
            # field range.
            full_stats = _stats(values)
            stride = max(1, int(math.ceil(total / max(1, int(max_points)))))
            if stride > 1:
                points = points[::stride]
                values = values[::stride]
            payload = {
                "expr": expr,
                "dataset": label,
                "dataset_label": label,
                "dimension": 3 if len(points[0]) >= 3 else 2,
                "count": len(points),
                "total_count": total,
                "decimated": stride > 1,
                "times": info["times"],
                "time_index": info["index"],
                "used_time": info["time"],
                "time_mode": info["mode"],
                "bbox": bbox,
                "bbox_min": bbox_min,
                "bbox_max": bbox_max,
                "value_unit": _value_unit(parsed.get("columns") or []),
                "points": [[round(c, 9) for c in p] for p in points],
                "values": [round(v, 9) for v in values],
                "stats": full_stats,
                "sample_stats": _stats(values),
                "sampled": stride > 1,
                "result_rev": int(self.session.meta.get("result_rev") or 0),
                "results_stale": bool(self.session.meta.get("results_stale")),
            }
            if tri:
                triangles = _triangulate(points)
                if triangles is not None:
                    payload["triangles"] = triangles
            return _jsonable(payload)

    def export_table(self, exprs: list[str], time_index=None,
                     dataset: str | None = None) -> dict:
        with self.session.lock:
            model = self.session.require_model()
            resolved = self.session.resolve_dataset(dataset, exprs[0] if exprs else None)
            label = (resolved or {}).get("label")
            info = self.time_info(time_index, label)
            self._check_mode_time(info, time_index, None, label)
            time_value = info["time"] if info["mode"] in ("single", "latest") else None
            if info["mode"] == "eigen" and len(exprs) == 1 and \
                    str(exprs[0]).strip().lower() in ("freq", "frequency", "eigenfrequency"):
                # Data export cannot export the eigenvalue pseudo-expression.
                values = self.session.evaluate_clean("freq", dataset=label)
                modes = [float(v) for v in values.flatten()]
                rows = [[index + 1, round(value, 6)] for index, value in enumerate(modes)]
                return _jsonable({
                    "columns": ["mode", "freq (Hz)"],
                    "rows": rows,
                    "count": len(rows),
                    "truncated": False,
                    "mode": "eigen", "dataset": label, "dataset_label": label,
                    "used_time": None, "time_mode": "eigen",
                    "result_rev": int(self.session.meta.get("result_rev") or 0),
                    "results_stale": bool(self.session.meta.get("results_stale")),
                })
            parsed = self._raw_export([str(e) for e in exprs], label, time_value)
            rows = parsed["rows"][:20000]
            return _jsonable({
                "columns": parsed["columns"],
                "rows": rows,
                "count": len(parsed["rows"]),
                "truncated": len(parsed["rows"]) > 20000,
                "times": info["times"],
                "time_index": info["index"],
                "used_time": info["time"],
                "time_mode": info["mode"],
                "dataset": label,
                "dataset_label": label,
                "result_rev": int(self.session.meta.get("result_rev") or 0),
                "results_stale": bool(self.session.meta.get("results_stale")),
            })

    def evaluate_scalar(self, expr: str, time_index=None, dataset: str | None = None) -> dict:
        with self.session.lock:
            model = self.session.require_model()
            resolved = self.session.resolve_dataset(dataset, expr)
            label = (resolved or {}).get("label")
            info = self.time_info(time_index, label)
            self._check_mode_time(info, time_index, None, label)
            result_rev = int(self.session.meta.get("result_rev") or 0)
            stale = bool(self.session.meta.get("results_stale"))
            if info["mode"] == "eigen":
                if str(expr).strip().lower() not in ("freq", "frequency", "eigenfrequency"):
                    raise ComsolError(
                        "This is an eigenfrequency dataset. comsol_eval only supports the "
                        "expression 'freq' here; use comsol_image(mode_index=N) for a mode "
                        "shape (per-mode field exports are not supported).")
                try:
                    values = (self.session.evaluate_clean(expr, dataset=label) if label
                              else self.session.evaluate_clean(expr))
                except Exception as exc:
                    raise ComsolError(f"Cannot evaluate '{expr}': {str(exc)[:400]}") from exc
                modes = [float(v) for v in values.flatten()]
                return _jsonable({"expr": expr, "count": len(modes), "stats": _stats(modes),
                                  "modes": [round(v, 6) for v in modes[:50]],
                                  "mode": "eigen", "dataset": label, "dataset_label": label,
                                  "dataset_kind": info.get("dataset_kind"),
                                  "result_rev": result_rev, "results_stale": stale,
                                  "note": "eigenfrequency dataset: values are per-mode frequencies"})
            if info["mode"] == "all":
                per_time = []
                for position, value in enumerate(info["times"]):
                    try:
                        if label:
                            data = self.session.evaluate_clean(expr, dataset=label, inner=[position + 1])
                        else:
                            data = self.session.evaluate_clean(expr, inner=[position + 1])
                        stats = _stats([float(v) for v in data.flatten()])
                    except Exception as exc:
                        stats = {"error": str(exc)[:200]}
                    per_time.append({"time_index": position, "time": value, "stats": stats})
                return _jsonable({"expr": expr, "mode": "all", "times": info["times"],
                                  "per_time": per_time, "dataset": label,
                                  "dataset_label": label,
                                  "result_rev": result_rev, "results_stale": stale})
            inner = [info["index"] + 1] if info["index"] is not None else None
            try:
                if label:
                    values = self.session.evaluate_clean(expr, dataset=label, inner=inner)
                else:
                    values = self.session.evaluate_clean(expr, inner=inner)
            except Exception as exc:
                raise ComsolError(f"Cannot evaluate '{expr}': {str(exc)[:400]}") from exc
            flat = []
            for arr in (values if isinstance(values, list) else [values]):
                try:
                    flat.extend([float(x) for x in arr.flatten()])
                except Exception:
                    continue
            return _jsonable({"expr": expr, "count": len(flat), "stats": _stats(flat),
                              "used_time": info["time"], "time_index": info["index"],
                              "time_mode": info["mode"], "times": info["times"],
                              "dataset": label, "dataset_label": label,
                              "dataset_kind": info.get("dataset_kind"),
                              "result_rev": result_rev, "results_stale": stale})

    def plot_list(self) -> dict:
        with self.session.lock:
            model = self.session.require_model()
            plots = []
            try:
                for tag in model.plots():
                    node = model.plots(tag) if callable(getattr(model, "plots", None)) else None
                    title = None
                    try:
                        title = model.java.result(tag).label()
                    except Exception:
                        pass
                    plots.append({"tag": tag, "title": title})
            except Exception:
                pass
            return _jsonable({"plots": plots, "dimension": self._dimension()})

    # --------------------------------------------------------------- entities
    def entities(self, geom: str | None = None) -> dict:
        """Geometry entity inventory with real measures and direction mapping."""
        import jpype
        from .session import _jvalue

        with self.session.lock:
            model = self.session.require_model()
            tags = self.session.tags("geometries")
            if not tags:
                raise ComsolError("The model has no geometry.")
            tag = geom or tags[0]
            g = model.java.geom(tag)
            try:
                sdim = int(g.getSDim())
            except Exception:
                sdim = 2
            try:
                raw = [float(v) for v in g.getBoundingBox()]
            except Exception:
                raw = []
            if len(raw) < 2 * sdim:
                raw = [0.0] * (2 * sdim)
            bbox = {name: [raw[2 * i], raw[2 * i + 1]] for i, name in enumerate(["x", "y", "z"][:sdim])}
            counts = {}
            for label, method in (("domains", "getNDomains"),
                                  ("boundaries", "getNBoundaries"),
                                  ("edges", "getNEdges"),
                                  ("vertices", "getNVertices"),
                                  ("faces", "getNFaces"),
                                  ("finite_voids", "getNFiniteVoids")):
                try:
                    counts[label] = int(getattr(g, method)())
                except Exception:
                    continue
            span = max([raw[2 * i + 1] - raw[2 * i] for i in range(sdim)] + [1.0])
            eps = max(1e-12, span * 1e-6)
            sel_tag = "dshbox"

            def drop_selection():
                try:
                    model.java.selection().remove(sel_tag)
                except Exception:
                    pass

            def box(edim: int, axis: int | None, side: str | None) -> list[int]:
                bounds = []
                for k in range(sdim):
                    lo, hi = raw[2 * k], raw[2 * k + 1]
                    if axis is None or side is None or k != axis:
                        bounds += [lo - eps, hi + eps]
                    elif side == "min":
                        bounds += [lo - eps, lo + eps]
                    else:
                        bounds += [hi - eps, hi + eps]
                drop_selection()
                model.java.selection().create(sel_tag, "Box")
                sel = model.java.selection(sel_tag)
                sel.set("entitydim", jpype.JInt(edim))
                sel.set("condition", "inside")
                keys = ["xmin", "xmax", "ymin", "ymax", "zmin", "zmax"]
                for k, value in enumerate(bounds):
                    sel.set(keys[k], _jvalue(value))
                try:
                    out = [int(v) for v in sel.entities()]
                finally:
                    drop_selection()
                return out

            directions = {}
            if sdim == 2:
                for name, axis, side in (("left", 0, "min"), ("right", 0, "max"),
                                         ("bottom", 1, "min"), ("top", 1, "max")):
                    directions[name] = box(1, axis, side)
            elif sdim == 3:
                for name, axis, side in (("left", 0, "min"), ("right", 0, "max"),
                                         ("front", 1, "min"), ("back", 1, "max"),
                                         ("bottom", 2, "min"), ("top", 2, "max")):
                    directions[name] = box(2, axis, side)
            return _jsonable({
                "geometry": tag,
                "dimension": sdim,
                "bbox": bbox,
                "counts": counts,
                "directional_boundaries": directions,
                "note": ("Directional boundaries come from real COMSOL Box selections on the "
                         "final geometry entities; use these indices in boundary conditions."),
            })

    # ------------------------------------------------------------ point probe
    def probe_points(self, exprs: list[str], points: list, dimension: int | None = None,
                     time_index=None, dataset: str | None = None) -> dict:
        from .session import _jvalue

        exprs = [str(e) for e in exprs]
        with self.session.lock:
            model = self.session.require_model()
            dim = int(dimension or self._dimension())
            pts = [[float(c) for c in p] for p in points]
            if not pts:
                raise ComsolError("points is empty")
            preferred = self.session.resolve_dataset(dataset, exprs[0])
            label = (preferred or {}).get("label")
            info = self.time_info(time_index, label)
            self._check_mode_time(info, time_index, None, label)
            if info["mode"] == "all":
                raise ComsolError("comsol_probe needs one time step; pass a time_index")
            time_value = info["time"]
            j = model.java
            # Short-lived tags: removed in ``finally`` even if the export fails.
            dataset_tag = f"dshcp_{uuid.uuid4().hex[:8]}"
            export_tag = f"dshpdata_{uuid.uuid4().hex[:8]}"
            path = self.export_dir / f"points_{uuid.uuid4().hex[:8]}.txt"
            try:
                j.result().dataset().create(dataset_tag, "CutPoint3D" if dim == 3 else "CutPoint2D")
                ds = j.result().dataset(dataset_tag)
                ds.set("pointx", _jvalue([p[0] for p in pts]))
                ds.set("pointy", _jvalue([p[1] if len(p) > 1 else 0.0 for p in pts]))
                if dim == 3:
                    ds.set("pointz", _jvalue([p[2] if len(p) > 2 else 0.0 for p in pts]))
                j.result().export().create(export_tag, "Data")
                exporter = j.result().export(export_tag)
                exporter.set("expr", exprs)
                exporter.set("data", dataset_tag)
                exporter.set("filename", str(path))
                if time_value is not None:
                    try:
                        exporter.set("t", [repr(float(time_value))])
                    except Exception:
                        pass
                exporter.run()
                if not path.exists():
                    raise ComsolError("COMSOL did not produce a point export file")
                parsed = _parse_data_file(path)
            finally:
                try:
                    j.result().export().remove(export_tag)
                except Exception:
                    pass
                try:
                    j.result().dataset().remove(dataset_tag)
                except Exception:
                    pass
                try:
                    if path.exists():
                        path.unlink()
                except Exception:
                    pass
            rows = parsed.get("rows") or []
            result = {"points": pts, "dimension": dim, "dataset": label,
                      "dataset_label": label,
                      "time_index": info["index"], "used_time": info["time"],
                      "time_mode": info["mode"], "times": info["times"],
                      "result_rev": int(self.session.meta.get("result_rev") or 0),
                      "results_stale": bool(self.session.meta.get("results_stale")),
                      "expressions": {}, "point_results": []}
            warnings = []
            for k, expr in enumerate(exprs):
                column = dim + k
                values = [row[column] if len(row) > column else None for row in rows]
                result["expressions"][expr] = values
            status_counts = {"ok": 0, "no_value": 0, "outside_domain": 0}
            for index, point in enumerate(pts):
                entry = {"point": point, "values": {}}
                for expr in exprs:
                    values = result["expressions"][expr]
                    entry["values"][expr] = values[index] if index < len(values) else None
                # COMSOL may return NaN for points outside the mesh; JSON turns that
                # into null. Treat non-finite values as "no value", not as success.
                present = []
                for value in entry["values"].values():
                    if isinstance(value, (int, float)) and math.isfinite(float(value)):
                        present.append(value)
                if not present:
                    # COMSOL returns nothing (or NaN) at this coordinate.
                    status = "outside_domain"
                elif len(present) < len(exprs):
                    status = "no_value"
                else:
                    status = "ok"
                entry["status"] = status
                status_counts[status] = status_counts.get(status, 0) + 1
                result["point_results"].append(entry)
                if status != "ok":
                    warnings.append(f"point {index} {point}: {status}")
            result["count"] = len(rows)
            result["status_counts"] = status_counts
            if warnings:
                result["warnings"] = warnings
                result["hint"] = ("COMSOL returns nothing for coordinates outside the mesh; "
                                  "use comsol_entities() to check the bounding box.")
            return _jsonable(result)
    # ------------------------------------------------------------------ files
    def resolve_export_file(self, name: str) -> Path:
        candidate = (self.export_dir / Path(name).name).resolve()
        if not str(candidate).startswith(str(self.export_dir.resolve())):
            raise ComsolError("Invalid file path")
        if not candidate.exists():
            raise ComsolError(f"File not found: {name}")
        return candidate


# ---------------------------------------------------------------------- helpers
def _parse_data_file(path: Path) -> dict:
    """Parse COMSOL's Data export (.txt).

    The file starts with ``%`` metadata lines; the last such line that carries
    column names is the real header (``% x   y   T (K)``), and every following
    line is numeric data.  Column names are split on runs of 2+ spaces so that
    ``T (K)`` stays one column.
    """
    raw_lines = []
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        raw_lines = fh.read().splitlines()
    columns: list[str] = []
    for line in raw_lines:
        stripped = line.strip()
        if not stripped.startswith("%"):
            continue
        body = stripped.lstrip("%").strip()
        if not body:
            continue
        parts = re.split(r"\s{2,}", body)
        if len(parts) >= 2 and any(p.lower() in ("x", "y", "z") for p in parts[:3]):
            columns = parts
    rows: list[list[float]] = []
    for line in raw_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("%"):
            continue
        parts = stripped.split()
        try:
            rows.append([float(x) for x in parts])
        except ValueError:
            continue
    if not columns and rows:
        ncoord = len(rows[0]) - 1
        coords = ["x", "y", "z"][: max(1, ncoord)]
        columns = coords + ["value"]
    if columns:
        seen: dict[str, int] = {}
        deduped = []
        for name in columns:
            base = str(name)
            seen[base] = seen.get(base, 0) + 1
            deduped.append(base if seen[base] == 1 else f"{base}@{seen[base]}")
        columns = deduped
    return {"columns": columns, "rows": rows}


def _points_and_values(parsed: dict, expr: str, time_count: int | None = None):
    columns = parsed.get("columns") or []
    rows = parsed.get("rows") or []
    if not rows:
        return [], []
    lowered = [str(c).lower() for c in columns]
    coord_count = 3 if any(c.startswith("z") for c in lowered[:4]) else 2
    if len(rows[0]) <= coord_count:
        return [], []
    points = [row[:coord_count] for row in rows if len(row) > coord_count]
    values = [row[-1] for row in rows if len(row) > coord_count]
    return points, values


def _stats(values: list[float]) -> dict:
    clean = [v for v in values if isinstance(v, (int, float)) and math.isfinite(v)]
    if not clean:
        return {}
    return {"min": round(min(clean), 6), "max": round(max(clean), 6),
            "mean": round(sum(clean) / len(clean), 6), "n": len(clean)}


def _triangulate(points: list[list[float]]):
    """Delaunay triangulation in 2D, or for a planar 3D point set; else None."""
    try:
        import numpy as np
        from scipy.spatial import Delaunay, QhullError
    except Exception:
        return None
    pts = np.asarray(points, dtype=float)
    if len(pts) < 4:
        return None
    try:
        if pts.shape[1] == 2:
            tri = Delaunay(pts)
            return tri.simplices[:, :3].astype(int).tolist()
        # planar test for 3D boundary/slice data
        center = pts.mean(axis=0)
        centered = pts - center
        _, _, vt = np.linalg.svd(centered, full_matrices=False)
        normal = vt[2]
        residual = float(np.abs(centered @ normal).max())
        span = float(np.linalg.norm(centered, axis=1).max()) or 1.0
        if residual / span > 0.02:
            return None
        basis_x, basis_y = vt[0], vt[1]
        projected = np.stack([centered @ basis_x, centered @ basis_y], axis=1)
        tri = Delaunay(projected)
        return tri.simplices[:, :3].astype(int).tolist()
    except (QhullError, Exception):
        return None
