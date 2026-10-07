@echo off
REM ============================================================================
REM  ZIAN Ideas - stop the server by killing whatever listens on the port.
REM  Keep this file ASCII-only + CRLF (see note in start.cmd).
REM ============================================================================
setlocal
set "PORT=%ZIAN_PORT%"
if "%PORT%"=="" set "PORT=8787"

set "FOUND="
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  echo killing PID %%p on port %PORT%
  taskkill /pid %%p /t /f >nul 2>&1
  set "FOUND=1"
)

if not defined FOUND (
  echo no server listening on port %PORT%.
) else (
  echo stopped.
)
endlocal
