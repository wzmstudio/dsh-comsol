# dsh-comsol

<p align="center"><strong>Run COMSOL Multiphysics 6.1 inside the DeepSeek Harness sidebar</strong><br>
A workbench for models, batch jobs, and results.</p>

<p align="center">
  <a href="#from-model-to-results"><img src="docs/images/workbench-cover.png" width="900" alt="DSH COMSOL cover with an interactive 3D temperature field in the dark sidebar"></a>
</p>

<p align="center">
  <a href="#install">Quick start</a> · <a href="#from-model-to-results">Workbench preview</a> · <a href="README.md">中文</a>
</p>

DSH COMSOL provides **32 MCP tools**. Open an `.mph` file to inspect parameters, run studies, and follow batch progress and results. The sidebar and MCP tools share the same working model and jobs.

Open local `.mph` models with the file picker. [File picker guide (Chinese)](docs/USAGE.md#打开模型并求解)

## From model to results

| Inspect the model and its parameters | Follow a batch solve |
| :--- | :--- |
| <a href="docs/images/model.png"><img src="docs/images/model.png" width="440" alt="Model tab in light mode with geometry dimensions, a parameter slider, and the model tree"></a> | <a href="docs/images/jobs.png"><img src="docs/images/jobs.png" width="440" alt="Jobs tab in dark mode with the reported COMSOL stage, progress, cancel control, and log"></a> |
| Browse the model tree and check which edits require a rebuild or a new solve. | COMSOL runs batch jobs in a separate process and reports their stages, progress, and logs to the sidebar. |

![Rotating a 3D temperature field in the sidebar with its mesh and color scale visible](docs/images/field-orbit.gif)

### Results

Choose an expression, dataset, time step, or mode. Rotate, zoom, and clip the field in the sidebar, play transient results, render a native COMSOL PNG, or export CSV.

<p align="center">
  <a href="docs/images/results.png"><img src="docs/images/results.png" width="760" alt="Full Results tab with expression selection, PNG and CSV export, a 3D temperature field, a color scale, and view controls"></a>
</p>

## Install

You need **64-bit Windows, COMSOL Multiphysics 6.1, and a working COMSOL license**. The package is designed for DSH Desktop and the DSH web profile. It was tested on the `0.2.2-rc.5` web profile.

1. In DSH, open **Plugins → Add plugin**, enter `@albertwang08/dsh-comsol`, and install and enable the plugin.
2. Fully quit and restart DSH. Open a session and select **COMSOL** from the right sidebar.
3. First launch needs internet access. The plugin downloads and verifies its own Python runtime, installs dependencies, and locates COMSOL 6.1 through Windows registration or `PATH`.

For the DSH command line, install into the web profile and launch it.

```powershell
dsh plugin --profile web add @albertwang08/dsh-comsol
dsh --profile web
```

To switch from the earlier GitHub package, remove `@wzmstudio/dsh-comsol` from the same DSH profile before installing the npm package. Open saved models from your existing data directory. [GitHub package (v0.1.1)](https://github.com/wzmstudio/dsh-comsol/releases/tag/v0.1.1)

## Long jobs and meshing

The mesh panel reports element and vertex counts, mesh quality, and element types. Run a large mesh build in the background and follow it from the **Jobs** tab.

<p align="center">
  <a href="docs/images/ui-mesh-panel.png"><img src="docs/images/ui-mesh-panel.png" width="700" alt="Mesh panel with element and vertex counts, minimum and mean quality, and a background build control"></a>
</p>

Use `comsol_status` to check the connection and `comsol_help` for API guidance. For long operations, call `comsol_mesh(background=True)` or `comsol_python(..., background=True)`. The `comsol_python` tool runs local Python with your user permissions.

## Documentation

Data lives in `%LOCALAPPDATA%\dsh-comsol` by default. See `logs\setup.log` or `logs\daemon.log` for startup diagnostics. Available physics interfaces depend on the COMSOL license.

- [User guide (Chinese)](docs/USAGE.md)
- [Architecture and MCP tool reference (Chinese)](docs/DETAIL.md)
- [MIT License](LICENSE)

---

<p align="center">Community support · <a href="https://linux.do/">Linux Do</a></p>
