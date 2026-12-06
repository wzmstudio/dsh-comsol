"""Run with python -m unittest discover -s tests -v from the python directory."""

import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from dsh_comsol import paths
from dsh_comsol.api import create_app
from dsh_comsol.paths import Settings


class FileBrowserTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "DSH_COMSOL_DATA": str(root),
            "DSH_COMSOL_RUN_DIR": str(root / "run"),
        }))
        self.models = paths.ensure_dirs() / "models"
        app = create_app(Settings(data_dir=root))
        self.client = self.enterContext(TestClient(app))
        self.headers = {"X-DSH-COMSOL-Token": app.state.token}

    def browse(self, path=None):
        params = {} if path is None else {"path": str(path)}
        return self.client.get("/api/files/list", params=params, headers=self.headers)

    def test_default_folder_lists_directories_and_mph_files(self):
        (self.models / "示例文件夹").mkdir()
        (self.models / "base.MPH").write_bytes(b"test")
        (self.models / "notes.txt").touch()
        (self.models / "base.mph.lock").touch()

        response = self.browse()
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(Path(data["path"]), self.models.resolve())
        self.assertEqual(Path(data["parent"]), self.models.resolve().parent)
        self.assertEqual([(item["name"], item["is_dir"]) for item in data["entries"]],
                         [("示例文件夹", True), ("base.MPH", False)])
        self.assertEqual(data["entries"][1]["size"], 4)
        self.assertFalse(data["truncated"])

    def test_a_quoted_model_path_opens_its_containing_folder(self):
        folder = self.models / "带空格 的文件夹"
        folder.mkdir()
        model = folder / "测试.mph"
        model.touch()

        response = self.browse(f'"{model}"')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(Path(data["path"]), folder.resolve())
        self.assertEqual(Path(data["entries"][0]["path"]), model.resolve())

    def test_missing_folder_returns_a_user_facing_error(self):
        response = self.browse(self.models / "missing")
        self.assertEqual(response.status_code, 400)
        self.assertIn("Folder not found", response.json()["error"])

    def test_listing_requires_the_daemon_token(self):
        self.assertEqual(self.client.get("/api/files/list").status_code, 401)
