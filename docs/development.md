# 工作原理与开发测试

[返回首页](../README.md) · [安装指南](install.md) · [数据与权限](../SECURITY.md)

日常使用请选择发行包。以下步骤供准备修改代码、运行测试或复核安装包的人使用。

## 从网页到中台

1. `launch.js` 启动本机 `server.mjs`。已有控制台在监听时，启动器核对服务身份并复用进程。`watch.js` 在用户登录期间负责控制台异常退出后的重启。
2. `web/` 通过同源请求与控制台通信。`bridge.mjs` 在服务端读取默认安装的配置，请求中台的 `/v1/state`、轮次和待处理卡片。浏览器不会收到中台的管理密钥。
3. `doctor.mjs` 检查本机程序、配置、规则与授权状态。`rules.mjs` 根据本机执行端生成任务，调用官方解析器校验，备份并替换规则文件，等中台确认加载后再派发手动任务。定时规则由中台到点触发。
4. `workflows.mjs` 在本机保存已确认任务组和依赖。派发前先记录意图。恢复时按规则和历史轮次核对结果，派单回执不明时不盲目重试。`planner.mjs` 仅接受规定结构的草案。目录、权限和最终派发由用户决定。
5. `service.mjs` 只管理匹配当前 Windows 用户和官方路径的登录任务。修改并发时先检查是否空闲，再备份配置并调用官方服务命令。

## 在源码目录运行

要求 Windows、Node.js 24 或更高版本。无须运行 `npm install`。

```powershell
node doctor.mjs
node server.mjs
```

`node doctor.mjs --json` 输出适合程序读取的检查列表。退出码 0 表示没有阻断安装的问题，仍可能有提醒。退出码 1 表示检查未通过，2 表示参数有误。

端口 3351 已被安装版占用时，启动器会复用安装版。**源码模式仍连接正式中台。** 调试派发行为时请运行下面的隔离测试，避免拿自己的任务做实验。

## 运行隔离测试

请下载完整源码。Windows 发行 ZIP 不包含测试目录和打包脚本。默认从 `%USERPROFILE%\.agent-autoloop\app` 读取官方代码。也可以指定一个独立、可信的上游源码目录，不用安装两套中台。

```powershell
git clone --depth 1 --branch v1.13.5 https://github.com/KKKKhazix/agent-autoloop.git ..\autoloop-test-app
$env:AUTOLOOP_TEST_APP = (Resolve-Path ..\autoloop-test-app).Path
node --test tests/*.test.mjs
```

测试用临时数据目录、临时端口和模拟执行端，不调用真实 Codex。覆盖规则热加载、重复提交、提问续办、任务依赖、自动拆分、连接恢复和配置回滚。文件系统禁止创建测试链接时，相关用例可能被跳过，请留意测试统计。

## 生成安装包

在项目根目录执行以下命令。脚本只打包指定的程序、网页和文档，另写入 SHA-256 文件。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\package.ps1
Get-FileHash .\dist\autoloop-console-windows.zip -Algorithm SHA256
```

发布前将 ZIP 解压到新的文件夹，确认 `先读我.html` 可以离线打开，运行 `install.cmd` 选 2 做只读检查。不要将 `.agent-autoloop` 目录、浏览器会话或测试环境复制到安装包。
