@echo off
chcp 65001 >nul
setlocal
title Warlock Brawl - 术士之战 本地启动器
cd /d "%~dp0"

echo ==================================================
echo   Warlock Brawl (《术士之战》) 一键启动器
echo ==================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 Node.js 环境！
  echo 请先前往 https://nodejs.org/ 安装 Node.js (LTS 版本)，安装完成后重新双击本文件即可。
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] 首次运行，正在自动安装项目依赖 (npm install)...
  call npm install
  if errorlevel 1 (
    echo.
    echo [错误] 依赖安装失败，请检查网络连接后重试。
    pause
    exit /b 1
  )
  echo.
)

REM 若本地 5173 端口已运行术士之战开发服，直接打开浏览器复用，避免重复启动
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5173/' -TimeoutSec 1; if ($r.Content -match 'Warlock Brawl|术士之战') { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel%==0 (
  echo [提示] 检测到本地游戏服务已在 http://localhost:5173/ 运行，正在打开浏览器...
  start "" "http://localhost:5173/"
  timeout /t 2 /nobreak >nul
  exit /b 0
)

echo [启动中] 正在拉起本地游戏服务并自动打开浏览器...
echo [提示] 游玩期间请勿关闭本窗口；结束游戏时直接关闭本窗口即可。
echo.
call npm run dev -- --port 5173 --open
if errorlevel 1 (
  echo.
  echo [错误] 服务启动异常，请查看上方日志。
  pause
  exit /b 1
)
