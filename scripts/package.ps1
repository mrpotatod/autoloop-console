# Explicit release contents only. Run in Windows PowerShell 5.1 or newer.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
[void][IO.Directory]::CreateDirectory($dist)
if ([IO.File]::GetAttributes($dist) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked output directory' }
$name = 'autoloop-console-windows'
$zip = Join-Path $dist "$name.zip"
$checksum = Join-Path $dist 'SHA256SUMS.txt'
$files = @(
  'install.cmd','install-console.ps1','打开控制台.cmd','先读我.html','LICENSE','package.json',
  'README.md','SECURITY.md','CHANGELOG.md','docs/overview.svg','docs/install.md','docs/guide.md',
  'docs/troubleshooting.md','docs/development.md','launch.js','watch.js','icon.mjs','bridge.mjs',
  'docs/feishu.md','scripts/pair-feishu.mjs','scripts/enable-feishu-cards.mjs',
  'feishu.mjs','feishu-profile.mjs','feishu-events.mjs','feishu-commands.mjs','continuity.mjs',
  'server.mjs','doctor.mjs','planner.mjs','roles.mjs','rules.mjs','service.mjs','workflows.mjs',
  'web/app.js','web/index.html','web/logo.svg','web/reconnect.js','web/style.css','web/team.css','web/team.js'
)
foreach ($entry in @($zip,$checksum,(Join-Path $root 'web'),(Join-Path $root 'docs'),(Join-Path $root 'scripts'))) {
  if ((Test-Path -LiteralPath $entry) -and ([IO.File]::GetAttributes($entry) -band [IO.FileAttributes]::ReparsePoint)) { throw "Linked path $entry" }
}
$bytes=@{}
foreach ($file in $files) {
  $source = Join-Path $root $file
  if ([IO.File]::GetAttributes($source) -band [IO.FileAttributes]::ReparsePoint) { throw "Linked input $file" }
  $raw=[IO.File]::ReadAllText($source, [Text.UTF8Encoding]::new($false,$true))
  $raw=$raw.Replace("`r`n","`n")
  if ($file -match '\.(cmd|ps1)$') { $raw=$raw.Replace("`n","`r`n") }
  if ($file -match '\.ps1$') { $raw=[char]0xFEFF + $raw }
  $bytes[$file]=[Text.Encoding]::UTF8.GetBytes($raw)
}
$stream=[IO.File]::Open($zip,[IO.FileMode]::Create,[IO.FileAccess]::Write,[IO.FileShare]::None)
try {
  $archive=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create,$true,[Text.Encoding]::UTF8)
  try {
    foreach ($file in $files) {
      $entry=$archive.CreateEntry("$name/$file",[IO.Compression.CompressionLevel]::Optimal)
      $entry.LastWriteTime=[DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
      $target=$entry.Open()
      try { $target.Write($bytes[$file],0,$bytes[$file].Length) } finally { $target.Dispose() }
    }
  } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
$verify=[IO.Compression.ZipFile]::OpenRead($zip)
try {
  if ($verify.Entries.Count -ne $files.Count) {throw 'Unexpected file count'}
  foreach ($file in $files) {
    $entry=$verify.GetEntry("$name/$file")
    if (!$entry -or $entry.Length -ne $bytes[$file].Length) { throw "Invalid entry $file" }
  }
} finally { $verify.Dispose() }
$hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($checksum, "$hash  $name.zip`n", [Text.UTF8Encoding]::new($false))
Write-Output "$($files.Count) files, SHA-256 $hash"
Write-Output $zip
