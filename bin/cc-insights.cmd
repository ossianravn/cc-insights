@echo off
rem cc-insights for PowerShell and cmd on Windows. Claude Code puts this folder on the agent's path while the
rem plugin is enabled.
where node >nul 2>nul
if errorlevel 1 (
  echo cc-insights needs Node.js 24 or later on the path, and found no node. Install it from https://nodejs.org and start Claude Code again. 1>&2
  exit /b 127
)
node "%~dp0cc-insights.mjs" %*
