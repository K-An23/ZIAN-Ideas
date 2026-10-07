@echo off
REM ============================================================================
REM  ZIAN Ideas - launcher (idempotent: exits if already running)
REM
REM  Registered as autostart via HKCU\...\CurrentVersion\Run ->
REM  bin\start-hidden.vbs (hidden, no console window). Can also be run manually.
REM
REM  Logs:
REM    data\logs\server.log    <- node's stdout/stderr (INFO banner, API errors)
REM    data\logs\launcher.log  <- this script's own messages (started/skipped)
REM  Split on purpose: while node runs it holds server.log open for redirect, so
REM  cmd cannot append to that same file.
REM
REM  IMPORTANT: keep this file ASCII-only + CRLF. cmd.exe mishandles UTF-8
REM  Chinese and LF-only line endings (a mangled quote breaks the script).
REM ============================================================================
setlocal

set "NODE=%USERPROFILE%\.local\node\node.exe"
if not exist "%NODE%" set "NODE=node"

set "PROJ=%~dp0.."
pushd "%PROJ%" || (echo Cannot enter project dir & exit /b 1)

set "LOGDIR=%PROJ%\data\logs"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"
set "LOG=%LOGDIR%\server.log"
set "LLOG=%LOGDIR%\launcher.log"

if not exist "src\server.js" (
  echo ERROR: src\server.js not found in "%PROJ%" >> "%LLOG%"
  popd & exit /b 1
)

set "PORT=%ZIAN_PORT%"
if "%PORT%"=="" set "PORT=8787"

REM Use UTF-8 code page so Node's redirected (Chinese) log text is not mojibake
chcp 65001 >nul 2>&1

REM ---- Skip if the port is already listening (avoid a duplicate instance) ----
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo port %PORT% already listening - skip start >> "%LLOG%"
  popd & exit /b 0
)

REM NOTE: deliberately no %date%/%time% here. cmd's localized date string is not
REM       UTF-8, so it lands in the log as mojibake. Node prints an ISO
REM       timestamp in server.log instead.
echo ===== starting ZIAN Ideas on port %PORT% ===== >> "%LLOG%"

"%NODE%" src\server.js >> "%LOG%" 2>&1

echo ===== server process exited with code %ERRORLEVEL% ===== >> "%LLOG%"
popd
endlocal
