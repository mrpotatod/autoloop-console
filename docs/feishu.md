# 在飞书里操作 Autoloop

[返回首页](../README.md) · [数据与权限](../SECURITY.md)

## 已经绑定了？先发「状态」

在飞书里搜索自己创建的机器人，打开与它的**单独会话**。直接发送 `状态`，不用加斜杠，也不用 @ 机器人。收到运行中和排队数量，说明从飞书到这台电脑的收发都通了。电脑需要开机、联网并登录 Windows，控制台网页可以关掉。

| 想做的事 | 直接发给机器人 |
| --- | --- |
| 查看指令 | `帮助` |
| 确认可操作的项目 | `项目` |
| 查整体情况和飞书任务编号 | `状态` |
| 查第 12 轮的进度 | `进度 12` |
| 看未处理卡片编号 | `待办` |
| 让 Codex 检查文件 | `只读 工作区 检查目录结构，列出缺少的说明` |
| 让 Codex 写文件 | `写入 工作区 创建一份入门指南，已有文件请保留` |
| 一次交给多个 Agent | `协作 工作区 检查说明；写入 补充使用示例` |
| 停止飞书派发的当前轮次 | `停止 12` |
| 放弃最新预览 | `取消` |

**派单和停止都要确认。** 先检查自己发出的任务和机器人返回的项目、权限、步骤数。确定继续时，另发一条纯文本消息 `确认 123456`，把示例数字换成最新预览里的六位码。不要引用回复。确认码只能用一次，5 分钟后失效。新预览会替换旧预览，重新连接后若提示失效，请先查「状态」再重新预览。停止不会撤销已经写入的文件。

`工作区` 对应当前 Windows 用户的 **文档 → Autoloop任务**。请先把要处理的文件复制进去。用自然语言描述目标，避免发送密码、密钥、完整路径、终端命令或配置参数。机器人不会把完整执行日志或任务输出发回聊天。请在电脑上打开「任务记录」查看详细结果。

## 多人分工的写法

可以一行发完，也可以把下面三行合成一条纯文本消息发出。

```text
协作 工作区
检查目录中有哪些资料缺少说明
写入 新建一份文件索引，已有文件不要改
```

每项默认只读，只有以「写入 」开头的项目允许编辑。每组最多 11 项，最后自动增加一个只读汇总步骤。同组的多项写入会依次进行，只读检查与写入可能同时开始。实际并发数以控制台里的设置为准。要让第二项严格等待第一项的结果，请使用桌面端的前置任务设置。所有任务沿用本机模型设置，确认执行后会消耗 Codex 额度。

## 飞书待办卡片

在卡片上选一个选项或按提示填写回复。桌面端和飞书处理的是同一张卡。若卡片已在另一处处理，以中台记录为准。`待办` 只列编号，处理时请回到原卡片。官方通道可以投递其他任务产生的待办，可能包含来源、正文、选项和处理结果。启用前请核对现有规则及待办是否适合发到本人飞书。指令和卡片分别连接，能收到文字回复并不代表卡片按钮也已接通。

## 第一次安装

本功能可选，适用于包含 `feishu.mjs` 和 `scripts` 的 Windows 发行包。先按[安装指南](install.md)连接好本机控制台。下面的命令都在解压后的控制台目录中，用当前用户的普通 PowerShell 执行。

1. 从 [飞书官方 CLI v1.0.101](https://github.com/larksuite/cli/releases/tag/v1.0.101) 下载适合 Windows 的压缩包，按官方校验值检查文件。把解压出来的程序放在 `%LOCALAPPDATA%\AutoloopConsole\lark-cli\1.0.101\lark-cli.exe`。
2. 运行下面的命令创建应用。按屏幕提示用本人手机飞书扫码，核对应用名称、组织和授权范围。已有名为 `autoloop` 的配置请先核对，不要覆盖另一个应用。官方卡片使用默认配置，默认配置也必须是同一应用。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'AutoloopConsole\lark-cli\1.0.101\lark-cli.exe'
& $cli config init --new --name autoloop --lang zh --brand feishu
& $cli --profile autoloop auth status --json
& $cli --profile autoloop event consume im.message.receive_v1 --as bot --dry-run
& $cli --profile autoloop event consume card.action.trigger --as bot --dry-run
```

3. 确认机器人身份可用。控制台用机器人身份工作，无需个人聊天记录授权。若检查结果为 `blocked`，按官方提示打开授权页或扫描二维码。也可在[飞书开发者后台](https://open.feishu.cn/app)选择应用，检查「事件与回调」中的长连接、接收消息事件和卡片回传交互。按提示保存并发布，再检查一次。组织要求审批时需等管理员通过。
4. 创建独立目录，粘贴上一步的公开 App ID。请勿粘贴 App Secret。脚本要求应用创建者和所有者一致，只绑定这个账号。不会让第一个发消息的人获得权限。

```powershell
$ws = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Autoloop任务'
[void][IO.Directory]::CreateDirectory($ws)
$appId = Read-Host '请输入应用 App ID'
node .\scripts\pair-feishu.mjs $ws $appId
```

5. 在桌面控制台「连接信息」确认私聊已连接。向机器人发 `状态` 试用。需要卡片时先执行检查。**只有确认将待办发给本人、允许生成本机通道密钥并在空闲时重启中台，才运行第二条命令。** 这会保留桌面通道及已有规则的显式通道选择。

```powershell
node --disable-warning=ExperimentalWarning .\scripts\enable-feishu-cards.mjs --check
node --disable-warning=ExperimentalWarning .\scripts\enable-feishu-cards.mjs --enable
```

## 连不上或想停用

- 机器人无响应时，检查桌面「连接信息」里的私聊状态、最近收发时间。使用普通文本新发一条「帮助」。群聊、引用、修改过的消息、富文本、其他账号及过期事件会被忽略。多行被转成富文本时，试试表格中的单行写法。断线后控制台会重试，电脑离线期间的消息不保证补收。
- 卡片无法点击时，重新检查 `card.action.trigger`。同一个应用只在这台电脑运行监听。不要手工启动另一个长期运行的 `event consume`。官方通道依赖默认飞书应用，使用期间请勿切换。
- 暂停飞书指令时，将 `%USERPROFILE%\.agent-autoloop\console-data\feishu.json` 的 `enabled` 改为 `false` 并保存。通常 5 秒内停止接单，已派发的工作不会被取消。**这不会停用官方卡片。** 需要同时断开两条通道时，在飞书开发者后台停用专用应用。卸载桌面控制台也不会移除官方中台或它的卡片设置。
