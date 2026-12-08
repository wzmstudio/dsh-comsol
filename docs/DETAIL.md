# COMSOL 仿真工作台

DSH COMSOL 在 DeepSeek Harness 的原生右侧栏提供模型、任务、结果和日志视图，并向 AI 提供 32 个 COMSOL MCP 工具。

## 连接方式

- DSH 宿主在首次启用时准备本地 Python，启动环回 HTTP 守护进程，并通过标准 MCP 客户端连接同一模型会话。浏览器请求通过 DSH 的会话和来源校验后，由同源路由转发给守护进程。
- MPh 查找 COMSOL 6.1，在本机启动 Java API。批处理求解调用该安装中的 `comsolbatch`。打开桌面副本时，插件从同一安装选择桌面启动器。
- 本机文件浏览通过 `GET /api/files/list` 读取文件夹和 `.mph` 文件元数据。选中文件后仍由本机守护进程通过 `/api/model/open` 打开。
- 求解输入、输出、原始日志、导出和备份保存在用户数据目录。COMSOL 的物理接口与求解能力由本机许可证决定。

## MCP 工具

| 任务 | 工具 |
| --- | --- |
| 会话与建模 | `comsol_status`、`comsol_help`、`comsol_model_new`、`comsol_model_open`、`comsol_model_save`、`comsol_tree`、`comsol_node`、`comsol_set_node`、`comsol_python`、`comsol_mesh`、`comsol_entities`、`comsol_parameterize` |
| 参数与求值 | `comsol_params`、`comsol_set_params`、`comsol_eval`、`comsol_variables`、`comsol_times` |
| 求解与任务 | `comsol_solve`、`comsol_sweep`、`comsol_wait`、`comsol_job`、`comsol_jobs`、`comsol_job_cancel`、`comsol_job_retry` |
| 结果 | `comsol_image`、`comsol_views`、`comsol_field`、`comsol_table`、`comsol_probe` |
| 桌面与备份 | `comsol_desktop_open`、`comsol_backups`、`comsol_restore_backup` |

`comsol_python` 能以用户权限执行 Python 和访问本机文件。使用 MCP 工具调用该能力。

## 结果与任务语义

- `comsol_times` 列出数据集类型、时间步与模态。位置索引从零起，`time_index="last"` 或 `-1` 选择最终时刻。`mode_index` 选择模态，其编号从一开始。
- 多解模型可通过 `dataset` 指定结果数据集。选择特征频率会返回对应的数据，时间与模态的选择分别处理。
- 侧栏的交互场基于导出的网格与场数据，通过 Canvas 绘制。COMSOL 原生 PNG、多视角输出和表格是单独的导出操作。
- 批处理任务保存进度、原始日志和输出文件。后台网格与脚本也会出现在任务列表中。内联调用超时后，COMSOL 可能仍在执行，先检查任务或会话状态。

安装与排障见[使用说明](USAGE.md)。
