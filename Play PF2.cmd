@echo off
rem Builds the game if needed, serves it on this computer only and opens the browser.
title PF2 Tactics
cd /d "%~dp0"
where node >nul 2>nul || (echo PF2 Tactics needs Node.js 22 or newer: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo First start: installing. This is the only step that needs the internet.
  call npm ci || (pause & exit /b 1)
)
node tools\play.mjs %* || pause
