@echo off
setlocal
cd /d "%~dp0"

set "PORT=4321"
set "URL=http://127.0.0.1:%PORT%"

:: Inicia o servidor local silenciosamente se ainda não estiver rodando
powershell -NoProfile -Command "try { (New-Object Net.Sockets.TcpClient('127.0.0.1', %PORT%)).Close(); exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "" /B node "%~dp0studio\server.mjs" >nul 2>&1
  powershell -NoProfile -Command "Start-Sleep -Milliseconds 600"
)

:: Abre em modo janela dedicada (App Mode sem barra de abas/URL)
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"

if exist "%CHROME%" (
  start "" "%CHROME%" --app=%URL% --window-size=1440,900
  exit /b 0
)
if exist "%EDGE%" (
  start "" "%EDGE%" --app=%URL% --window-size=1440,900
  exit /b 0
)

start "" "%URL%"
exit /b 0
