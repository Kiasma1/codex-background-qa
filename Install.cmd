@echo off
setlocal
title Background QA for Codex
where pwsh.exe >nul 2>&1
if errorlevel 1 (
  echo Install PowerShell 7.2 or newer from https://aka.ms/powershell
  pause
  exit /b 1
)
pwsh.exe -NoLogo -NoProfile -File "%~dp0install.ps1"
set "result=%ERRORLEVEL%"
if not "%result%"=="0" echo Setup did not finish. Review the message above and retry.
pause
exit /b %result%
