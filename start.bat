@echo off
chcp 65001 >nul
setlocal
title Warlock Brawl - 术士之战 本地启动器
pushd "%~dp0" || exit /b 1

echo ==================================================
echo   Warlock Brawl 《术士之战》一键启动器
echo ==================================================
echo.

where node.exe >nul 2>&1
if errorlevel 1 goto :NO_NODE
where npm.cmd >nul 2>&1
if errorlevel 1 goto :NO_NODE
node -e "const m=Number(process.versions.node.split('.')[0]); process.exit([18,20].includes(m)||m>=22?0:1)"
if errorlevel 1 goto :NO_NODE

if not exist "node_modules\.bin\vite.cmd" goto :INSTALL_DEPS
if not exist "node_modules\three\package.json" goto :INSTALL_DEPS
goto :CHECK_SERVER

:INSTALL_DEPS
echo [1/2] 首次运行，正在自动安装项目依赖 npm install ...
call npm install
if errorlevel 1 goto :INSTALL_FAIL
echo.
goto :CHECK_SERVER

:CHECK_SERVER
node -e "const h=require('http');const r=h.get('http://localhost:5173/',s=>{let d='';s.setEncoding('utf8');s.on('data',c=>d+=c);s.on('end',()=>process.exit(s.statusCode===200&&d.includes('name=\x22application-name\x22 content=\x22Warlock Brawl\x22')?0:1));});setTimeout(()=>process.exit(1),1500);r.on('error',()=>process.exit(1));" >nul 2>&1
if not errorlevel 1 goto :ALREADY_RUNNING

echo [启动中] 正在拉起本地游戏服务并自动打开浏览器...
echo [提示] 游玩期间请勿关闭本窗口；结束游戏时直接关闭即可。
echo.
call npm run dev -- --port 5173 --open
if errorlevel 1 goto :DEV_FAIL
goto :DONE

:ALREADY_RUNNING
echo [提示] 检测到本地游戏服务已在 http://localhost:5173/ 运行，正在打开浏览器...
start "" "http://localhost:5173/"
goto :DONE

:NO_NODE
echo [错误] 未检测到可用的 Node.js 与 npm，或 Node.js 版本不符合 Vite 要求。
echo 请先前往 https://nodejs.org/ 安装 Node.js LTS 版本，安装完成后重新双击本文件即可。
echo.
goto :FAIL

:INSTALL_FAIL
echo.
echo [错误] 依赖安装失败，请检查网络连接后重试。
goto :FAIL

:DEV_FAIL
echo.
echo [错误] 本地服务启动异常，请查看上方报错日志。

:FAIL
pause
popd
exit /b 1

:DONE
popd
exit /b 0
