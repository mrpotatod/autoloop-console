@echo off
setlocal
set "APP=%USERPROFILE%\.agent-autoloop\console"
if exist "%APP%\launch.js" (
  "%SystemRoot%\System32\wscript.exe" //Nologo //E:JScript "%APP%\launch.js"
) else (
  node "%~dp0server.mjs"
  if errorlevel 1 pause
)
