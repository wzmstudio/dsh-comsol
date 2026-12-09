# dsh-comsol

<p align="center"><strong>在 DeepSeek Harness 侧栏里操作 COMSOL Multiphysics 6.1</strong><br>
A COMSOL workbench inside DeepSeek Harness.</p>

<p align="center">
  <a href="#从参数到结果"><img src="docs/images/workbench-cover.png" width="900" alt="DSH COMSOL 封面，深色侧栏展示可交互旋转的三维温度场"></a>
</p>

<p align="center">
  <a href="#安装">快速开始</a> · <a href="#从参数到结果">功能预览</a> · <a href="README.en.md">English</a>
</p>

让 AI 通过 **32 个 MCP 工具**调用 COMSOL。打开 `.mph` 后，你可以在侧栏核对参数、运行研究，查看批处理进度和结果。侧栏与 MCP 共用同一个工作模型和任务列表。

打开模型时可以浏览本机磁盘和文件夹。 [文件浏览说明](docs/USAGE.md#打开模型并求解)

## 从参数到结果

| 看清模型再动手 | 后台求解时也能看进度 |
| :--- | :--- |
| <a href="docs/images/model.png"><img src="docs/images/model.png" width="440" alt="浅色模型页显示几何尺寸、带重建提示的参数滑条和模型树"></a> | <a href="docs/images/jobs.png"><img src="docs/images/jobs.png" width="440" alt="深色任务页显示真实批处理阶段、进度、取消按钮和 COMSOL 日志"></a> |
| 浏览模型树，检查几何和参数。修改参数时可查看是否需要重建几何或重新求解。 | 在独立的 COMSOL 进程中完成批处理，侧栏跟踪已报告的阶段、进度与日志。 |

![在侧栏拖拽旋转三维温度场，网格和色标随视图保留](docs/images/field-orbit.gif)

### 结果页

选择表达式、数据集、时间步或模态后，可以旋转、缩放和裁剪三维场，播放瞬态结果，渲染 COMSOL 原生 PNG 或导出 CSV。

<p align="center">
  <a href="docs/images/results.png"><img src="docs/images/results.png" width="760" alt="完整结果页，展示表达式选择、PNG 和 CSV 导出、三维温度场、色标及视角控制"></a>
</p>

## 安装

需要 **64 位 Windows、COMSOL Multiphysics 6.1 和可用的 COMSOL 许可证**。安装包适用于 DSH 桌面版与 `dsh web`，已在 DSH `0.2.2-rc.5` 的 Web profile 验证。

1. 打开 DSH 的 **插件 → 添加插件**，输入 `@albertwang08/dsh-comsol`，安装并启用。
2. 彻底退出并重启 DSH。打开一个会话，从右侧栏的入口选择 **COMSOL**。
3. 第一次启动需要联网。插件会下载并校验 Python、安装依赖，然后从 Windows 注册表或 `PATH` 查找 COMSOL 6.1。

使用 DSH 命令行时，可以安装到 Web profile 并打开界面。

```powershell
dsh plugin --profile web add @albertwang08/dsh-comsol
dsh --profile web
```

从旧的 GitHub 安装包切换时，在同一个 DSH profile 移除 `@wzmstudio/dsh-comsol`，再安装 npm 版。可以继续从原数据目录打开已保存的模型。 [GitHub 安装包（v0.1.1）](https://github.com/wzmstudio/dsh-comsol/releases/tag/v0.1.1)

## 长任务与网格

模型页的网格面板会显示单元数、顶点数、网格质量和单元类型。大网格可以在后台构建，并从 **任务** 页查看进度。

<p align="center">
  <a href="docs/images/ui-mesh-panel.png"><img src="docs/images/ui-mesh-panel.png" width="700" alt="网格面板显示单元数、顶点数、最小和平均质量，以及后台构建按钮"></a>
</p>

使用 MCP 时，可以先调用 `comsol_status` 查看连接、用 `comsol_help` 查阅接口。长脚本和网格可通过 `comsol_python(..., background=True)` 或 `comsol_mesh(background=True)` 提交。

## 进一步阅读

默认数据目录为 `%LOCALAPPDATA%\dsh-comsol`。初始化与运行日志在其中的 `logs` 目录。可用物理接口取决于 COMSOL 许可证。

- [使用说明](docs/USAGE.md) · 模型操作、结果导出、目录和排障
- [架构与 MCP 工具](docs/DETAIL.md) · 连接方式、工具列表与结果语义
- [MIT 许可证](LICENSE)

---

<p align="center">社区支持：<a href="https://linux.do/">Linux Do</a></p>
