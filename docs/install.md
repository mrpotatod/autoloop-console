# 在 Windows 上安装和连接

[返回首页](../README.md) · [使用教程](guide.md) · [故障排查](troubleshooting.md)

先看自己属于哪种情况。

| 你的电脑上有什么 | 从哪里开始 |
| --- | --- |
| 已经能用 Autoloop 派发本机 Codex 任务 | [直接安装控制台](#安装控制台) |
| 已经在终端里用 Codex，但没装中台 | [安装官方中台](#安装官方中台) |
| 只有桌面聊天应用，或第一次接触命令行 | [准备工具](#准备工具) |
| 旧版控制台已经在用 | [更新控制台](#更新控制台) |

## 准备工具

使用 Windows 10 或 11 的普通用户账号。安装 [Node.js](https://nodejs.org/zh-cn/download) 24 或更新版本和 [Git for Windows](https://git-scm.com/download/win)。装完后，从开始菜单新开一个 PowerShell 窗口，依次运行下面两行。

```powershell
node --version
git --version
```

第一行应显示 `v24` 或更高版本，第二行应显示 Git 版本号。如果系统提示找不到命令，关闭旧终端后重开。

然后按 [Codex CLI 官方指南](https://developers.openai.com/codex/cli/) 安装并登录命令行版 Codex。已经装好的人可以直接运行 `codex login status` 核对登录状态。仅在桌面应用中能聊天，不能说明后台命令行也已登录。登录请在官方页面完成，不需要把凭据交给控制台。

## 安装官方中台

控制台连接同一台电脑、同一个 Windows 账号下的 Agent Autoloop。它使用默认目录 `%USERPROFILE%\.agent-autoloop`。如果中台已经正常工作，请跳过安装脚本。

1. 打开 [Agent Autoloop 官方安装说明](https://github.com/KKKKhazix/agent-autoloop/blob/main/INSTALL.md)，确认来源和 Windows 要求。其安装器会安装中台并配置用户登录后启动。
2. 新安装且准备使用 Codex 时，可在普通 PowerShell 中依次执行下面三行。前两行下载固定版本的官方安装脚本，第三行执行它并指定 Codex。该脚本会从官方仓库获取发行版，安装的中台版本可能比脚本新。

   ```powershell
   $setup = Join-Path $env:TEMP 'agent-autoloop-install-v1.13.5.ps1'
   Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/KKKKhazix/agent-autoloop/v1.13.5/install.ps1' -OutFile $setup
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File $setup --agent codex
   ```

3. 开一个新的 PowerShell 窗口，运行以下检查。如果看到中台、规则和执行端正常，即可继续。

   ```powershell
   agent-autoloop check
   agent-autoloop doctor
   agent-autoloop status
   ```

已有自定义安装或多台接单电脑时，不要直接重装。请核对[支持的连接方式](troubleshooting.md#找不到本机-codex)，保留原有数据。

## 安装控制台

1. [下载 autoloop-console-windows.zip](https://github.com/mrpotatod/autoloop-console/releases/latest/download/autoloop-console-windows.zip)。如需核对来源，可在[发行页](https://github.com/mrpotatod/autoloop-console/releases/latest)下载 `SHA256SUMS.txt`，与 PowerShell 的 `Get-FileHash .\autoloop-console-windows.zip -Algorithm SHA256` 输出比较。
2. 右键 ZIP，选择 **全部解压**。进入解压后的文件夹，双击 **install.cmd**。不要在压缩包预览窗口直接运行。
3. 输入菜单编号并回车。选 **1** 安装或更新，选 **2** 只检查环境。看到「提醒」时读一下后面的处理建议。若显示「失败」，先解决该项再运行安装器。
4. 看到程序目录、桌面入口和登录任务说明后，输入 **Y** 并回车。安装器会在 `%USERPROFILE%\.agent-autoloop\console` 下放置程序，添加桌面快捷方式和普通权限的 `Autoloop-Console` 登录任务。无需管理员权限。
5. 双击桌面 **Autoloop 控制台**。默认使用 Edge 独立窗口，如果无法启动 Edge，会尝试系统默认浏览器。点击工作台的「连接检查」。如果已收起引导，在页面底部也能找到它。

**连接成功的标志**是检查结果显示「管理授权有效，Codex 接单程序在线」。这一步不会调用模型。再用[只读示例](guide.md#第一次执行)确认模型可以实际回复。

## 选配飞书

控制台在未绑定时不会启动飞书监听。需要用手机派发任务或处理卡片时，按[飞书接入指南](feishu.md)安装官方 CLI 并绑定自己的机器人。安装包不包含机器人凭据。

## 更新控制台

先保存草稿，等运行中的任务结束，按需暂停尚未派发的任务组。解压新版，双击 `install.cmd`，选 **1**，核对后输入 **Y**。更新会重新启动控制台，保留模板、角色、任务组和工作台目录。更新后从桌面重新打开。

官方中台和控制台可分别更新。更新中台后，建议先选 **2** 做一次只读检查。未经验证的新版本可能调整接口。

## 卸载控制台

先处理「定时任务」和「多 Agent」里不想保留的任务。再次双击安装包里的 `install.cmd`，选 **3**，核对后输入 **Y**。找不到原安装包时可以重新下载。

卸载会移除已识别的控制台程序、桌面入口和 `Autoloop-Console` 登录任务。中台、已有规则、执行记录及 `console-data` 会保留。**已交给中台的任务和定时计划仍可运行。** 未取消的任务组在重装控制台后可能继续派发。请勿直接删除整个 `.agent-autoloop` 文件夹。

卸载控制台会停止飞书私聊指令。中台的官方飞书卡片通道会独立运行，已保存的私聊绑定也会在重装时重新生效。需要彻底停用时，请参考[飞书停用说明](feishu.md#连不上或想停用)。
