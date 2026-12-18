# Autoloop 中文控制台

在 Windows 桌面管理 [Agent Autoloop](https://github.com/KKKKhazix/agent-autoloop) 和本机 Codex CLI。输入任务、选择项目文件夹，就能在同一个窗口查看进度、回答问题，或把一件事交给多个 Agent 分工完成。

**[下载 Windows 安装包](https://github.com/mrpotatod/autoloop-console/releases/latest/download/autoloop-console-windows.zip)**　·　[从零安装](docs/install.md)　·　[使用示例](docs/guide.md)　·　[连不上怎么办](docs/troubleshooting.md)　·　[数据与权限](SECURITY.md)

![工作台、多 Agent 协作和连接检查的操作示意图](docs/overview.svg)

## 已经在用 Autoloop？

1. 下载上方的 ZIP，在资源管理器中右键选 **全部解压**。打开解压后的文件夹，双击 **`install.cmd`**。使用平时登录 Windows 的账号。
2. 输入 **`1`** 并回车。安装器会检查 Node.js、Autoloop、Codex 执行端和本机端口。核对安装位置，输入 **`Y`** 确认。只想检查环境时，选择 **`2`**。
3. 双击桌面 **Autoloop 控制台**。点 **连接检查**，看到「管理授权有效，Codex 接单程序在线」就连好了。检查本身不调用模型。

控制台从当前用户的默认安装目录读取中台地址和授权信息。**无需填写 API Key、复制配置文件或安装 npm 依赖。** 首次使用 Autoloop 时，请先按[安装指南](docs/install.md)准备好本机中台和已登录的 Codex CLI。

## 第一次派单

在工作台选择一个空文件夹，点「填入只读示例」。检查目录、模型和「只读」权限，再点「立即执行 → 确认执行」。也可以手动输入这句话。

> 请只回复「Autoloop 已连接」，不要使用工具，不要读取或修改任何文件。

打开「任务记录」，点刚才那一轮查看回复。看到「已完成」且收到回复，就验证了从控制台到模型的整条路径。**执行会使用你的 Codex 额度。** 如果任务正在等回复，点右上角的铃铛。

## 你想做什么？

| 目标 | 在控制台中的操作 |
| --- | --- |
| 检查一个项目 | 工作台 → 选择目录 → 填入指令 → 只读执行 |
| 两个 Agent 分头检查，再汇总 | 多 Agent → 批量派发 → 填写两项 → 添加汇总 → 核对并派发 |
| 只描述目标，让 Codex 拆分 | 多 Agent → 自动拆分 → 只读生成方案 → 审核方案 → 确认派发 |
| 更改模型、推理强度或权限 | 在工作台或每项任务中单独选择。可在「角色管理」中保存常用组合 |
| 调整同时执行的任务数 | 右上角「并发」→ 选择 1–10。空闲时才能应用，更改会重启本机中台 |
| 每周重复执行 | 工作台 → 定时执行 → 核对下次时间。之后可在「定时任务」中暂停 |
| 断线或任务卡住 | 点「连接检查」，按提示处理。若派单结果未确认，先核对运行记录 |

## 适用范围

- Windows 10 / 11，Node.js 24 或更高版本，当前用户目录下的官方 Agent Autoloop，以及本机 Codex CLI。通过官方 v1.13.4 和 v1.13.5 的隔离中台测试。其他版本请先做连接检查。
- 支持默认目录 `%USERPROFILE%\.agent-autoloop`。中台可以使用自定义本机端口。控制台监听 `127.0.0.1:3351`，不支持公网、远程中台或多用户共享。
- 这是独立的社区项目。官方中台负责接单、运行和保留历史。控制台负责桌面操作和多步骤调度。安装时会创建普通权限的登录任务 `Autoloop-Console`，不新增业务定时规则。
- 控制台只连本机。**Codex 在执行任务时可能把指令和相关文件内容发送给模型服务。** 请只选择允许处理的目录，勿在指令、截图或 Issue 中放入凭据。

## 更多资料

[安装、更新和卸载](docs/install.md) · [单任务与多 Agent 教程](docs/guide.md) · [常见问题](docs/troubleshooting.md) · [工作原理与开发测试](docs/development.md) · [版本记录](CHANGELOG.md)

本项目采用 [MIT 许可](LICENSE)。感谢 [KKKKhazix/agent-autoloop](https://github.com/KKKKhazix/agent-autoloop) 提供中台和执行协议。安装包不包含上游程序、模型、登录凭据或个人数据。
