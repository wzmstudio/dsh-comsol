# DSH COMSOL

[中文](README.md)

A COMSOL Multiphysics 6.1 workbench inside the DeepSeek Harness right sidebar. MCP tools let an agent work with models, run studies, and inspect results. The sidebar shows the same model and jobs.

![DSH COMSOL workbench showing a 3D temperature field and its color scale in the dark sidebar](docs/images/workbench-cover.png)

[Install](#install) · [Workbench preview](#use-the-workbench)

## Install

You need **64-bit Windows, COMSOL Multiphysics 6.1, and a working COMSOL license**. The package is designed for DSH Desktop and the DSH web profile. It was tested on the `0.2.2-rc.5` web profile.

1. In DSH, open **Plugins → Add plugin**, paste the release package URL, and install and enable the plugin.
2. Fully quit and restart DSH. Open a session and choose **+ → COMSOL** in the right sidebar.
3. First launch needs internet access. The plugin downloads and verifies its own Python runtime, installs its dependencies, and locates COMSOL 6.1 through Windows registration or `PATH`.

```text
https://github.com/wzmstudio/dsh-comsol/releases/download/v0.1.0/wzmstudio-dsh-comsol-0.1.0.tgz
```

For the DSH command line, install into the web profile and launch it.

```powershell
dsh plugin --profile web add https://github.com/wzmstudio/dsh-comsol/releases/download/v0.1.0/wzmstudio-dsh-comsol-0.1.0.tgz
dsh --profile web
```

## Use the workbench

| Model and parameters | Batch jobs |
| --- | --- |
| <a href="docs/images/model.png"><img src="docs/images/model.png" width="420" alt="Model tab in light mode showing the parameter slider, geometry dimensions, and model tree"></a> | <a href="docs/images/jobs.png"><img src="docs/images/jobs.png" width="420" alt="Jobs tab in dark mode showing the stage, progress, and log of a COMSOL batch run"></a> |

![Rotating a 3D temperature field in the Results tab with the mesh and color scale visible](docs/images/field-orbit.gif)

[View the full Results tab screenshot](docs/images/results.png)

- **Model** opens and saves `.mph` files and lets you inspect the model tree, edit parameters and node properties, and inspect the mesh.
- **Jobs** shows batch solve stages, reported progress, original logs, and available residuals. Batch jobs can be cancelled or retried. Parameter sweeps are available through MCP.
- **Results** lets you pick a dataset, time step, or mode, interact with a 3D field, render native COMSOL PNGs, and export CSV.
- **MCP** exposes 32 tools. Start with `comsol_status` for connection status and `comsol_help` for API guidance.

Data lives in `%LOCALAPPDATA%\dsh-comsol` by default. If startup stalls, check `logs\setup.log` and `logs\daemon.log` there. Installations must be discoverable by MPh, and available physics interfaces depend on the COMSOL license. The MCP tool `comsol_python` executes local Python with your user's permissions.

The plugin source is available under the [MIT License](LICENSE).
