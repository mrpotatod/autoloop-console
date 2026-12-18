#Requires -Version 5.1
param([switch]$Menu,[switch]$CheckOnly,[switch]$UpdateConsole,[switch]$Uninstall)
$ErrorActionPreference='Stop'

function Stop-ConsoleSetup([string]$Message) {
  $problem=[InvalidOperationException]::new($Message)
  $problem.Data['ConsoleSetup']=$true
  throw $problem
}

function Assert-ConsolePath([string]$Path,[bool]$Folder=$false) {
  $item=Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if (!$item) { return }
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.PSIsContainer -ne $Folder) {
    Stop-ConsoleSetup "路径类型异常或包含链接，请检查 $Path"
  }
}

function Get-ConsoleRegistration {
  foreach ($dir in @($base,$dest,(Join-Path $dest 'web'),$store)) { Assert-ConsolePath $dir $true }
  foreach ($file in $installedFiles) { Assert-ConsolePath (Join-Path $dest $file) }
  Assert-ConsolePath $ws
  Assert-ConsolePath $shortcut
  $existing=Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\' -and $_.TaskName -eq $taskName }
  if ($existing) {
    $userId=$existing.Principal.UserId
    if (!$userId -or $existing.Principal.RunLevel -ne 'Limited' -or $existing.Principal.LogonType -ne 'Interactive' -or
        ($userId -ne $me.User.Value -and [Security.Principal.NTAccount]::new($userId).Translate([Security.Principal.SecurityIdentifier]).Value -ne $me.User.Value) -or
        @($existing.Actions).Count -ne 1 -or $existing.Actions[0].Execute -ne $hostExe -or
        $existing.Actions[0].Arguments -ne $watchArgs -or $existing.Actions[0].WorkingDirectory -ne $dest) {Stop-ConsoleSetup "同名登录任务不属于本次安装，或 Node.js 位置已改变。请在任务计划程序中核对 $taskName。" }
    if ($existing.State -notin @('Ready','Running','Disabled')) { Stop-ConsoleSetup '登录任务正在切换状态，请稍后再试。' }
  }
  $hasLink=Test-Path -LiteralPath $shortcut -PathType Leaf
  if ($hasLink) {
    $link=$sh.CreateShortcut($shortcut)
    if ($link.Arguments -ne $linkArgs -or $link.TargetPath -ne $hostExe -or $link.WorkingDirectory -ne $dest) {
      Stop-ConsoleSetup "桌面上已有其他同名快捷方式。请先核对并重命名 $shortcut。"
    }
  }
  $known=$hasLink -or [bool]$existing
  if (!$known -and (Test-Path -LiteralPath $dest -PathType Container) -and
      (Get-ChildItem -LiteralPath $dest -Force | Select-Object -First 1)) {
    if (!(Test-Path -LiteralPath $handler -PathType Leaf) -or !([IO.File]::ReadAllText($handler).Contains('Autoloop-local-console-v1/'))) {
      Stop-ConsoleSetup "无法确认原目录属于本控制台，已保留全部文件。请检查 $dest。"
    }
    $known=$true
  }
  $listeners=@(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq 3351 })
  if ($listeners.Count -gt 1) { Stop-ConsoleSetup '端口 3351 上有多个监听程序，请先核实端口占用情况。' }
  $proc=$null
  $wrapper=$null
  foreach ($listener in $listeners) {
    $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if (!$known -or $listener.LocalAddress -ne '127.0.0.1' -or $proc.ExecutablePath -ne $node -or
        $proc.CommandLine -notmatch $pattern) {Stop-ConsoleSetup '端口 3351 已被其他程序占用。请核对并关闭占用该端口的程序。'}
    $wrapper=Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ParentProcessId)"
    if ($wrapper.ExecutablePath -ne $hostExe -or
        !(($wrapper.CommandLine.EndsWith($linkArgs)) -or ($existing -and $wrapper.CommandLine.EndsWith($watchArgs)))) {Stop-ConsoleSetup '无法核实控制台的启动程序。若正在通过命令行运行源码，请先关闭该实例。'}
  }
  return @{Known=$known;Task=$existing;HasLink=$hasLink;Process=$proc;Wrapper=$wrapper}
}

function Stop-VerifiedConsole($Registration) {
  $existing=$Registration.Task
  $proc=$Registration.Process
  $wrapper=$Registration.Wrapper
  if ($existing -and $existing.State -eq 'Running') {
    Stop-ScheduledTask -InputObject $existing
    Start-Sleep -Milliseconds 800
  }
  if (!$proc) { return }
  $current=Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ProcessId)"
  if (!$current) { return }
  if ($current.CreationDate -ne $proc.CreationDate -or $current.ExecutablePath -ne $node -or $current.CommandLine -notmatch $pattern) {
    Stop-ConsoleSetup '控制台进程已改变，请重新运行安装器。'
  }
  $parent=Get-CimInstance Win32_Process -Filter "ProcessId=$($wrapper.ProcessId)"
  if ($parent -and $parent.CreationDate -eq $wrapper.CreationDate -and $parent.ExecutablePath -eq $hostExe -and
      $parent.CommandLine.EndsWith($linkArgs)) {
    Stop-Process -Id $parent.ProcessId -Force
  }
  Stop-Process -Id $current.ProcessId -Force
}

function Remove-VerifiedConsole($Registration) {
  Stop-VerifiedConsole $Registration
  if ($Registration.Task) { Unregister-ScheduledTask -InputObject $Registration.Task -Confirm:$false }
  if ($Registration.HasLink) { Remove-Item -LiteralPath $shortcut }
  # Keep unknown files, user data and the official Agent Autoloop installation.
  foreach ($file in $installedFiles) {
    $target=Join-Path $dest $file
    Assert-ConsolePath $target
    if (Test-Path -LiteralPath $target -PathType Leaf) { Remove-Item -LiteralPath $target }
  }
  foreach ($dir in @((Join-Path $dest 'web'),$dest)) {
    if ((Test-Path -LiteralPath $dir -PathType Container) -and !(Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1)) {
      [IO.Directory]::Delete($dir,$false)
    }
  }
  Write-Host '已卸载控制台。中台本身、原有规则、任务记录和控制台数据均已保留。' -ForegroundColor Green
  Write-Host "控制台数据保存在 $store"
}

function Wait-ConsoleReady {
  for ($i=0;$i -lt 30;$i++) {
    Start-Sleep -Milliseconds 500
    $response=$null
    try {
      $request=[Net.WebRequest]::Create('http://127.0.0.1:3351/team.js')
      $request.Proxy=$null
      $request.AllowAutoRedirect=$false
      $request.Timeout=2000
      $request.ReadWriteTimeout=2000
      $response=$request.GetResponse()
      if ([int]$response.StatusCode -eq 200) {
        $reader=[IO.StreamReader]::new($response.GetResponseStream())
        try { if ($reader.ReadToEnd().Contains('export function teamPage')) { return } }
        finally { $reader.Dispose() }
      }
    } catch {} finally { if ($response) { $response.Dispose() } }
  }
  Stop-ConsoleSetup "控制台未能启动。请检查端口 3351 和 Windows 脚本宿主，再查看 $store\startup.log。"
}

# Temporary files and backups stay on the same volume as the installed program.
# Only paths from the release manifest are touched, never a recursive tree delete.
function Install-VerifiedConsole($Registration) {
  Write-Host '正在准备并检查全部程序文件…'
  $stage=Join-Path $base ('console-stage-'+[Guid]::NewGuid().ToString('N'))
  $receipt=@()
  $changes=@()
  $createdDirs=@()
  $keep=$false
  $newLink=$newTask=$starting=$restart=$false
  if (Test-Path -LiteralPath $stage) { Stop-ConsoleSetup '暂存目录已存在，请重新运行安装器。' }
  [void][IO.Directory]::CreateDirectory($stage)
  try {
    Assert-ConsolePath $stage $true
    foreach ($file in $installedFiles) {
      $stem=Join-Path $stage ($file.Replace('\','_'))
      $entry=@{Target=(Join-Path $dest $file); Fresh="$stem.new"; Previous="$stem.bak"}
      $receipt+=$entry
      if ($file -eq 'autoloop.ico') {
        & $node (Join-Path $PSScriptRoot 'icon.mjs') $entry.Fresh
        if ($LASTEXITCODE) { Stop-ConsoleSetup '创建图标失败，请检查 Node.js 和安装目录权限。' }
      } else {
        [IO.File]::Copy((Join-Path $PSScriptRoot $file),$entry.Fresh)
      }
      Assert-ConsolePath $entry.Fresh
      if (!(Get-Item -LiteralPath $entry.Fresh).Length) { Stop-ConsoleSetup "暂存的 $file 为空，请重新下载并解压。" }
    }

    $latest=Get-ConsoleRegistration
    if ($latest.Known -ne $Registration.Known -or $latest.HasLink -ne $Registration.HasLink -or
        $latest.Task.Settings.Enabled -ne $Registration.Task.Settings.Enabled) {
      Stop-ConsoleSetup '准备期间安装状态发生变化，请重新运行安装器。'
    }
    $restart=$latest.Task.State -eq 'Running'
    Stop-VerifiedConsole $latest
    Write-Host '正在部署控制台程序…'
    foreach ($dir in @($dest,(Join-Path $dest 'web'),$store)) {
      if ($dir -ne $store -and ![IO.Directory]::Exists($dir)) { $createdDirs=@($dir)+$createdDirs }
      [void][IO.Directory]::CreateDirectory($dir)
      Assert-ConsolePath $dir $true
    }
    foreach ($entry in $receipt) {
      Assert-ConsolePath $entry.Target
      $entry.Existed=[IO.File]::Exists($entry.Target)
      if ($entry.Existed) {
        # Windows may have saved the previous file before reporting a replacement failure.
        try { [IO.File]::Replace($entry.Fresh,$entry.Target,$entry.Previous) }
        finally { if ([IO.File]::Exists($entry.Previous)) { $changes+=$entry } }
      } else {
        [IO.File]::Move($entry.Fresh,$entry.Target)
        $changes+=$entry
      }
    }
    if (!(Test-Path -LiteralPath $ws)) {
      [IO.File]::WriteAllText($ws,(@{cwd=$initialFolder}|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
    }
    # Existing shortcuts and task definitions have already been checked. Leave them intact.
    if (!$latest.HasLink) {
      $link=$sh.CreateShortcut($shortcut)
      $link.TargetPath=$hostExe
      $link.Arguments=$linkArgs
      $link.WorkingDirectory=$dest
      $link.IconLocation=(Join-Path $dest 'autoloop.ico')+',0'
      $link.Description='Autoloop 本机任务控制台'
      $link.Save()
      $newLink=$true
    }
    if (!$latest.Task) {
      $action=New-ScheduledTaskAction -Execute $hostExe -Argument $watchArgs -WorkingDirectory $dest
      $trigger=New-ScheduledTaskTrigger -AtLogOn -User $me.Name
      $principal=New-ScheduledTaskPrincipal -UserId $me.Name -LogonType Interactive -RunLevel Limited
      $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
      Register-ScheduledTask -TaskPath '\' -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Autoloop 本机控制台与断线恢复' | Out-Null
      $newTask=$true
    }
    if ($latest.Task -and !$latest.Task.Settings.Enabled) {
      Write-Host '更新完成。已保留登录任务的禁用状态，不会自动启动。' -ForegroundColor Yellow
    } else {
      Write-Host '正在启动控制台并检查本机连接…'
      $starting=$true
      Start-ScheduledTask -TaskName $taskName -TaskPath '\'
      Wait-ConsoleReady
      Write-Host '控制台已就绪。' -ForegroundColor Green
    }
  } catch {
    $cause=$_
    try {
      if ($starting -or $newTask -or $newLink) {
        $now=Get-ConsoleRegistration
        if ($starting) { Stop-VerifiedConsole $now }
        if ($newTask -and $now.Task) { Unregister-ScheduledTask -InputObject $now.Task -Confirm:$false }
        if ($newLink -and $now.HasLink) { Remove-Item -LiteralPath $shortcut }
      }
      foreach ($entry in $changes) {
        Assert-ConsolePath $entry.Target
        if ($entry.Existed) { [IO.File]::Copy($entry.Previous,$entry.Target,$true) }
        else { [IO.File]::Delete($entry.Target) }
      }
      foreach ($dir in $createdDirs) {
        Assert-ConsolePath $dir $true
        if ([IO.Directory]::Exists($dir) -and !(Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1)) {
          [IO.Directory]::Delete($dir,$false)
        }
      }
      if ($restart) { Start-ScheduledTask -TaskName $taskName -TaskPath '\' }
      if ($changes.Count) { Write-Host '本次程序文件变更已回滚。' -ForegroundColor Yellow }
    } catch {
      $keep=$true
      Stop-ConsoleSetup "未能完整回滚。请先检查控制台登录任务，原程序备份保留在 $stage 中，文件名以 .bak 结尾。"
    }
    throw $cause
  } finally {
    if (!$keep) {
      try {
        Assert-ConsolePath $stage $true
        foreach ($entry in $receipt) {
          [IO.File]::Delete($entry.Fresh)
          [IO.File]::Delete($entry.Previous)
        }
        [IO.Directory]::Delete($stage,$false)
      } catch { Write-Host "有暂存文件未清理，请检查 $stage。" -ForegroundColor Yellow }
    }
  }
  Write-Host '请双击桌面上的「Autoloop 控制台」进入工作台。'
  Write-Host "程序目录  $dest"
  Write-Host "桌面入口  $shortcut"
  Write-Host '以后更新时，请先保存草稿，解压新版后双击 install.cmd，选择 1。'
}

function Invoke-ConsoleSetup {
  if ($Menu) {
    Write-Host '  1   安装或更新控制台'
    Write-Host '  2   只检查环境和连接'
    Write-Host '  3   卸载控制台'
    $answer=Read-Host '请选择 1、2 或 3，直接回车退出'
    switch ($answer.Trim()) {
      '1' {}
      '2' { $CheckOnly=$true }
      '3' { $Uninstall=$true }
      default { Write-Host '已取消。'; return }
    }
  }
  if ($CheckOnly -and $Uninstall) { Stop-ConsoleSetup '请单独选择环境检查或卸载。' }
  if ($env:OS -ne 'Windows_NT' -or [Environment]::OSVersion.Version.Major -lt 10) {
    Stop-ConsoleSetup '此安装器适用于 Windows 10 或 Windows 11。'
  }
  $base=Join-Path $env:USERPROFILE '.agent-autoloop'
  if ($env:AGENT_AUTOLOOP_HOME) {
    $specified=[IO.Path]::GetFullPath([IO.Path]::Combine($PWD.ProviderPath,$env:AGENT_AUTOLOOP_HOME))
    if ($specified.TrimEnd('\') -ne $base) {
      Stop-ConsoleSetup "检测到自定义 AGENT_AUTOLOOP_HOME。此版本仅支持官方默认安装目录 $base。请先核对中台位置，安装器不会切换目录或迁移数据。"
    }
  }
  if ($env:AGENT_AUTOLOOP_RULES) {
    $defaultRules=Join-Path $base 'rules.json'
    try { $specified=[IO.Path]::GetFullPath([IO.Path]::Combine($PWD.ProviderPath,$env:AGENT_AUTOLOOP_RULES)) }
    catch { Stop-ConsoleSetup '无法识别 AGENT_AUTOLOOP_RULES 指定的规则路径，请先核对该环境变量。' }
    if ($specified -ne $defaultRules) {
      Stop-ConsoleSetup "检测到自定义 AGENT_AUTOLOOP_RULES。此版本仅支持官方默认规则文件 $defaultRules。请先核对规则位置，安装器不会迁移或覆盖规则。"
    }
  }
  $me=[Security.Principal.WindowsIdentity]::GetCurrent()
  if ([Security.Principal.WindowsPrincipal]::new($me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Stop-ConsoleSetup '请关闭管理员窗口，使用平常登录 Windows 的账号直接双击 install.cmd。'
  }
  $dest=Join-Path $base 'console'
  $store=Join-Path $base 'console-data'
  $ws=Join-Path $store 'workspace.json'
  $initialFolder=[Environment]::GetFolderPath('MyDocuments')
  if (!$initialFolder -or $initialFolder -notmatch '^[a-z]:\\' -or !(Test-Path -LiteralPath $initialFolder -PathType Container)) {
    $initialFolder=$env:USERPROFILE
  }
  $node=(Get-Command node.exe -ErrorAction SilentlyContinue).Source
  if (!$node -or [int](& $node -p 'parseInt(process.versions.node)') -lt 24) {
    Stop-ConsoleSetup '请先从 https://nodejs.org/ 安装 Node.js 24 或更高版本，再重新双击 install.cmd。'
  }
  $taskName='Autoloop-Console'
  $hostExe=Join-Path $env:SystemRoot 'System32\wscript.exe'
  $watchArgs='//B //Nologo //E:JScript "'+(Join-Path $dest 'watch.js')+'" "'+$node+'"'
  $linkArgs='//Nologo //E:JScript "'+(Join-Path $dest 'launch.js')+'" "'+$node+'"'
  if (!(Test-Path -LiteralPath $hostExe -PathType Leaf)) { Stop-ConsoleSetup '未找到 Windows 脚本宿主 wscript.exe，请检查系统组件。' }
  $handler=Join-Path $dest 'server.mjs'
  $pattern='^"?' + [Regex]::Escape($node) + '"?\s+"' + [Regex]::Escape($handler) + '"(?:\s+--serve)?\s*$'
  $files=@('server.mjs','bridge.mjs','rules.mjs','planner.mjs','roles.mjs','workflows.mjs','service.mjs','doctor.mjs','launch.js','watch.js','package.json','LICENSE',
    'feishu.mjs','feishu-profile.mjs','feishu-events.mjs','feishu-commands.mjs','continuity.mjs',
    'web\index.html','web\app.js','web\style.css','web\logo.svg','web\team.js','web\team.css','web\reconnect.js')
  $installedFiles=$files + @('autoloop.ico')
  if (!$Uninstall) {
    foreach ($file in ($files + @('icon.mjs'))) {
      $source=Join-Path $PSScriptRoot $file
      if (!(Test-Path -LiteralPath $source -PathType Leaf)) { Stop-ConsoleSetup "缺少 $file，请完整解压下载的压缩包后再运行。" }
      Assert-ConsolePath $source
    }
    if (!(Test-Path -LiteralPath (Join-Path $base 'app\protocol\rules.ts') -PathType Leaf)) {
      Stop-ConsoleSetup "请先按说明安装 Agent Autoloop 到 $base，再运行控制台安装器。安装说明见 https://github.com/KKKKhazix/agent-autoloop/blob/main/INSTALL.md"
    }
    Write-Host '正在检查 Agent Autoloop 与 Codex 的本机连接…'
    & $node (Join-Path $PSScriptRoot 'doctor.mjs')
    if ($LASTEXITCODE -ne 0) { Stop-ConsoleSetup '环境检查未通过，请按上面的提示处理，再运行安装器。' }
  }
  Write-Host '正在核对桌面快捷方式、登录任务和本机端口 3351…'
  $desktop=[Environment]::GetFolderPath('DesktopDirectory')
  if (!$desktop) { Stop-ConsoleSetup '未找到当前用户的桌面文件夹。请在已登录的 Windows 桌面中使用安装器。' }
  $shortcut=Join-Path $desktop 'Autoloop 控制台.lnk'
  $sh=New-Object -ComObject WScript.Shell
  $registration=Get-ConsoleRegistration
  if ($CheckOnly) {
    Write-Host '安装条件检查完成，未修改文件或启动任务。' -ForegroundColor Green
    return
  }
  if ($Uninstall -and !$registration.Known) { Write-Host '没有检测到已安装的控制台。'; return }
  $operation=if ($Uninstall) { '卸载' } elseif ($registration.Known) { '更新' } else { '安装' }
  Write-Host ''
  Write-Host "即将$operation Autoloop 中文控制台" -ForegroundColor Cyan
  Write-Host "程序目录  $dest"
  Write-Host "桌面入口  $shortcut"
  if ($Uninstall) {
    Write-Host "将停止控制台，移除登录任务 $taskName、桌面入口和已知程序文件。"
    Write-Host '中台和本机数据将保留。已交给中台的任务与定时规则仍会运行。' -ForegroundColor Yellow
    Write-Host '若有尚未派发的任务组，请先在实时看板暂停或取消，避免重装时继续。'
  } else {
    if ($registration.Known) { Write-Host '将替换控制台程序并重新启动。请先保存草稿，关闭旧页面。' -ForegroundColor Yellow }
    if (!(Test-Path -LiteralPath $ws)) { Write-Host "初始工作目录  $initialFolder" }
    Write-Host "将创建或更新桌面快捷方式，并使用当前用户的普通权限登录任务 $taskName。"
    if ($registration.Task -and !$registration.Task.Settings.Enabled) {
      Write-Host '现有登录任务已禁用，将保留禁用状态。'
    } else {
      Write-Host '控制台将在本次启动，以后随登录自动运行，只监听 127.0.0.1:3351。'
      Write-Host '已确认的任务组可在后台继续派发。中台断线时会尝试启动已启用的官方登录任务。'
    }
    Write-Host '保留原有中台配置、规则、历史和控制台数据。安装不会替你提交新任务。'
  }
  $confirmation=Read-Host "确认$($operation)？输入 Y 并回车继续，其他输入取消"
  if ($confirmation.Trim() -ne 'Y') { Write-Host '已取消，未做更改。'; return }

  # Serialize updates and uninstalls, then recheck after the confirmation screen.
  $guard=[Threading.Mutex]::new($false,('Local\Autoloop-Console-Setup-'+$me.User.Value))
  $held=$false
  try {
    try { $held=$guard.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held=$true }
    if (!$held) { Stop-ConsoleSetup '另一个安装器正在运行，请等待它完成。' }
    $reviewed=Get-ConsoleRegistration
    if ($reviewed.Known -ne $registration.Known -or $reviewed.Task.Settings.Enabled -ne $registration.Task.Settings.Enabled) {
      Stop-ConsoleSetup '确认期间安装状态发生变化，请重新运行安装器。'
    }
    if ($Uninstall) { Remove-VerifiedConsole $reviewed }
    else { Install-VerifiedConsole $reviewed }
  } finally {
    if ($held) { $guard.ReleaseMutex() }
    $guard.Dispose()
  }
}

$code=0
try {
  [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
  Write-Host ''
  Write-Host 'Autoloop 中文控制台  |  Windows 10 / 11' -ForegroundColor Cyan
  Write-Host ''
  Invoke-ConsoleSetup
} catch {
  $code=1
  if ($_.Exception.Data['ConsoleSetup']) { Write-Host $_.Exception.Message -ForegroundColor Yellow }
  else {
    Write-Host '操作未完成。请检查文件夹权限、任务计划程序和系统组件。' -ForegroundColor Red
    Write-Host ("出错位置  第 {0} 行，错误代码 {1}" -f $_.InvocationInfo.ScriptLineNumber,$_.Exception.HResult)
  }
} finally {
  if ($Menu) { Write-Host ''; Write-Host '按任意键关闭此窗口。' }
}
exit $code
