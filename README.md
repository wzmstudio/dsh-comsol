# DSH COMSOL

[English](README.en.md)

在 DeepSeek Harness 的右侧栏打开 COMSOL Multiphysics 6.1 工作台。AI 可以通过 MCP 工具读写模型、提交求解并提取结果。你可以在侧栏核对参数、任务进度和场图。

![DSH COMSOL 工作台。深色侧栏展示带色标的三维温度场](docs/images/workbench-cover.png)

[安装](#安装) · [工作台预览](#工作台) · [使用说明](docs/USAGE.md)

## 安装

需要 **64 位 Windows、已安装的 COMSOL Multiphysics 6.1 和可用的 COMSOL 许可证**。DeepSeek Harness 的 Windows 桌面版和 `dsh web` 共用同一个插件包，已在 DSH `0.2.2-rc.5` 的 Web profile 验证。

1. 打开 DSH 的 **插件 → 添加插件**，粘贴以下发行包链接，安装并启用。
2. 完全退出并重启 DSH。打开一个会话，在右侧栏点 **+ → COMSOL**。
3. 首次启动时，插件会下载并校验 Python 运行时、安装依赖，然后从 Windows 注册表或 `PATH` 查找 COMSOL 6.1。首次启动需要联网，所需的 Python 和路径由插件处理。

```text
https://github.com/wzmstudio/dsh-comsol/releases/download/v0.1.0/wzmstudio-dsh-comsol-0.1.0.tgz
```

使用 DSH 命令行的用户可以安装到 Web profile，然后启动界面。

```powershell
dsh plugin --profile web add https://github.com/wzmstudio/dsh-comsol/releases/download/v0.1.0/wzmstudio-dsh-comsol-0.1.0.tgz
dsh --profile web
```

## 工作台

| 模型与参数 | 批处理任务 |
| --- | --- |
| <a href="docs/images/model.png"><img src="docs/images/model.png" width="420" alt="浅色模式的模型页，显示参数滑条、几何尺寸和模型树"></a> | <a href="docs/images/jobs.png"><img src="docs/images/jobs.png" width="420" alt="深色模式的任务页，显示一次实际批处理的阶段、进度与日志"></a> |

![在结果页拖拽旋转三维温度场，查看网格表面与色标](docs/images/field-orbit.gif)

[查看完整结果页截图](docs/images/results.png)

- **模型**可以打开、保存 `.mph`，浏览模型树与网格，编辑参数和节点属性。
- **任务**显示 COMSOL 批处理的阶段、已报告的进度、原始日志与残差，支持取消、重试和参数扫描。
- **结果**可以选择表达式、数据集、时间步或模态。支持交互式三维场预览、COMSOL 原生 PNG 和 CSV 导出。
- **MCP**提供 32 个工具，与侧栏共享当前模型和任务。可以让 AI 先运行 `comsol_status` 确认连接，再用 `comsol_help` 查看工具用法。

默认数据目录为 `%LOCALAPPDATA%\dsh-comsol`。首次安装进度会在侧栏显示，日志在该目录的 `logs` 文件夹。COMSOL 模块由当前许可证决定。使用方法、目录位置和排障见[使用说明](docs/USAGE.md)。实现和结果语义见[架构与工具](docs/DETAIL.md)。

源码采用 [MIT 许可证](LICENSE)。
