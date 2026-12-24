@echo off
chcp 65001 >nul
setlocal
title Warlock Brawl - 术士之战 本地启动器
cd /d "%~dp0"

echo ==================================================
echo   Warlock Brawl 《术士之战》一键启动器
echo ==================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :NO_NODE

if not exist "node_modules" goto :INSTALL_DEPS
goto :CHECK_SERVER

:INSTALL_DEPS
echo [1/2] 首次运行，正在自动安装项目依赖 npm install ...
call npm install
if errorlevel 1 goto :INSTALL_FAIL
echo.
goto :CHECK_SERVER

:CHECK_SERVER
node -e "const h=require('http');const r=h.get('http://localhost:5173/',s=>{let d='';s.on('data',c=>d+=c);s.on('end',()=>process.exit(/warlock brawl/i.test(d)?0:1));});r.setTimeout(1000,()=>{r.destroy();process.exit(1);});r.on('error',()=>process.exit(1));" >nul 2>&1
if not errorlevel 1 goto :ALREADY_RUNNING

echo [启动中] 正在拉起本地游戏服务并自动打开浏览器...
echo [提示] 游玩期间请勿关闭本窗口；结束游戏时直接关闭即可。
echo.
call npm run dev -- --port 5173 --open
if errorlevel 1 goto :DEV_FAIL
exit /b 0

:ALREADY_RUNNING
echo [提示] 检测到本地游戏服务已在 http://localhost:5173/ 运行，正在打开浏览器...
start "" "http://localhost:5173/"
exit /b 0

:NO_NODE
echo [错误] 未检测到 Node.js 环境！
echo 请先前往 https://nodejs.org/ 安装 Node.js LTS 版本，安装完成后重新双击本文件即可。
echo.
pause
exit /b 1

:INSTALL_FAIL
echo.
echo [错误] 依赖安装失败，请检查网络连接后重试。
pause
exit /b 1

:DEV_FAIL
echo.
echo [错误] 本地服务启动异常，请查看上方报错日志。
pause
exit /b 1
