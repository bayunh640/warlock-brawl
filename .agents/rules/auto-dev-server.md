---
trigger: always_on
description: Auto-start Warlock Brawl local Vite dev server (port 5173) if not running
---

# Warlock Brawl 本地开发服自动拉起规则

每当新开会话进入 `warlock-brawl` 项目，或收到后台服务重启通知且当前仍在处理 `warlock-brawl` 时：

1. 先静默检查本地 `5173` 端口是否已在监听（Windows PowerShell：`Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue`）。
2. 若 `5173` 端口未监听，自动以后台守护进程（`IsDaemon: true`）拉起本地开发服：
   ```powershell
   npm.cmd run dev -- --port 5173 --strictPort
   ```
3. 若 `5173` 端口已在监听，则直接复用，不重复启动。
