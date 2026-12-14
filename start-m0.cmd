@echo off
chcp 65001 >nul
setlocal
set ELECTRON_RUN_AS_NODE=
set CHROME_CRASHPAD_PIPE_NAME=
cd /d "%~dp0"

if not exist "out\main\index.js" (
  echo [TFT Helper] Building first...
  call pnpm build
  if errorlevel 1 (
    echo [TFT Helper] Build failed.
    pause
    exit /b 1
  )
)

echo [TFT Helper] Starting M0... (Alt+Q toggle sidebar, tray icon to quit)
call "node_modules\.bin\electron.cmd" --no-sandbox --user-data-dir=".user-data" .
set EXIT_CODE=%errorlevel%
if not "%EXIT_CODE%"=="0" (
  echo [TFT Helper] Exited with code: %EXIT_CODE%
  if exist "m0-runtime.log" (
    echo --- m0-runtime.log ---
    type "m0-runtime.log"
  )
  pause
)
