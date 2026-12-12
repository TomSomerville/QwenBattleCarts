@echo off
title BattleCarts server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)

if not exist "node_modules\ws" (
  echo First run: installing dependencies...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

echo Building the game...
call npx vite build --logLevel warn
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)

echo.
echo  Starting BattleCarts - your browser will open automatically.
echo  Friends on your network can join using the "Same network" address below.
echo  Keep this window open while playing. Close it to stop the server.
call node server/index.js --open
pause
