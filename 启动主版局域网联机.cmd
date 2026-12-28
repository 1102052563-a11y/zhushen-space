@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0联机工具"
node start.mjs --lan
if errorlevel 1 pause
endlocal
