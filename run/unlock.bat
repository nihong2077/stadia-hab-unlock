@echo off
rem One-click launcher. Everything else lives in unlock.ps1 (PowerShell is part
rem of Windows, so this still needs no Python).
rem
rem   unlock.bat          unlock for real
rem   unlock.bat /dry     boot the VM without passing the device through
chcp 65001 >nul
setlocal

set "ARGS="
if /i "%~1"=="/dry"       set "ARGS=-DryRun"
if /i "%~1"=="--dry-run"  set "ARGS=-DryRun"
if /i "%~1"=="/dryrun"    set "ARGS=-DryRun"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0unlock.ps1" %ARGS%

echo.
pause
