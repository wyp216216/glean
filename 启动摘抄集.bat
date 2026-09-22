@echo off
chcp 65001 >nul
cd /d %~dp0
if not exist node_modules (
  echo 首次运行，正在安装依赖...
  call "%~dp0node_modules\.bin\electron" --version >nul 2>&1
)
start "" "%~dp0node_modules\.bin\electron.cmd" .
