@echo off
setlocal DisableDelayedExpansion
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-console.ps1" -Menu
set "result=%ERRORLEVEL%"
pause >nul
exit /b %result%
