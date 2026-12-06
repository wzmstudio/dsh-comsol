# DSH COMSOL 使用说明

安装与启动见[项目首页](../README.md#安装)。打开 DSH 会话后，从原生右侧栏的 **+** 选择 **COMSOL**。

## 打开模型并求解

1. 在 **模型** 页点击 **打开**，选择一个本机 `.mph` 的绝对路径。模型存在未保存的修改时，先保存当前文件。
2. 检查模型树中的几何、网格、材料、物理场与研究。在参数表里修改表达式与单位后，按提示选择 **应用**、**应用并重建** 或 **应用并求解**。参数改动后，旧结果会保留并标记为可能过期。
3. 选择研究后开始求解。批处理模式支持查看阶段、进度和日志，也可以取消。内联模式适合小模型。没有进度数据时，任务页显示正在运行。
4. 求解结束后到 **结果** 选择表达式和数据集。瞬态与模态分别使用时间步与模态下标。确认选中的解之后再生成图表。

## 查看结果与导出

- **3D 场**支持拖拽旋转、滚轮缩放、Shift 或右键拖拽平移、裁剪、色标和预设视角。可用的瞬态结果支持逐帧播放。
- **渲染 PNG**使用 COMSOL 自带的渲染器。**导出 CSV**按当前表达式、数据集和时间步导出，表头包含相应单位。
- 多研究模型中，显式选择数据集可以确保各次求值和导出使用同一组解。比较不同结果时，可固定色标范围。
- **在桌面打开**会保存当前模型的带时间戳副本，并交给 COMSOL Desktop。桌面里的修改保存在你处理的文件中，回到侧栏时可重新打开该文件。

## 在对话中使用

先让 AI 调用 `comsol_status`，再用 `comsol_help` 查看建模接口。侧栏和 MCP 共用同一份工作模型。

| 任务 | 工具 |
| --- | --- |
| 浏览模型、节点与实体 | `comsol_tree`、`comsol_node`、`comsol_entities` |
| 修改参数和节点 | `comsol_set_params`、`comsol_set_node` |
| 运行或查询求解 | `comsol_solve`、`comsol_wait`、`comsol_job`、`comsol_sweep` |
| 查询数据并导出 | `comsol_times`、`comsol_eval`、`comsol_image`、`comsol_table` |
| 列出与恢复备份 | `comsol_backups`、`comsol_restore_backup` |

`comsol_python` 以本机用户权限执行 Python。长脚本和大网格用 `background=True` 提交，再用 `comsol_job` 查询。若已进入 COMSOL Java 调用，取消可能需要等当前调用返回。脚本文件使用 UTF-8 或带 BOM 的 UTF-8 编码。

## 数据目录与排障

默认目录是 `%LOCALAPPDATA%\dsh-comsol`。

| 子目录 | 内容 |
| --- | --- |
| `models` | 本机保存的模型 |
| `jobs` | 任务输入、结果与原始批处理日志 |
| `exports` | 表格、场数据与图片 |
| `backups`、`desktop` | 求解前备份与桌面副本 |
| `logs` | 依赖安装、守护进程与 MCP 日志 |
| `runtime` | 可复用的本地 Python 运行环境 |

- **找不到 COMSOL 页签**时先确认插件已启用并完全重启 DSH。打开会话后再展开右侧栏。
- **卡在首次启动**时查看 `logs\setup.log`，确认能访问 GitHub 和 Python 软件源。网络恢复后可重启 DSH 继续使用。
- **守护进程启动失败**时查看 `logs\daemon.log`。确认 COMSOL 6.1 已完成 Windows 安装且许可证可用。求解失败时再查看对应任务的 `batch.log`。
- 如需把模型和缓存保存在其他盘，可在启动 DSH 前设置 `DSH_COMSOL_DATA` 为可写的绝对路径。
