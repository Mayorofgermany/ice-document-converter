@echo off
title Build ICE
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org then run this file again.
  pause
  exit /b 1
)
set CSC_IDENTITY_AUTO_DISCOVERY=false
if exist "%LOCALAPPDATA%\electron-builder\Cache\winCodeSign" rmdir /s /q "%LOCALAPPDATA%\electron-builder\Cache\winCodeSign"
set TRIES=0
:install
set /a TRIES+=1
echo.
echo Installing tools (attempt %TRIES% of 3, the first run takes a few minutes)...
call npm install --fetch-retries=5 --fetch-retry-maxtimeout=120000
if not errorlevel 1 goto build
if %TRIES% GEQ 3 goto fail
if %TRIES%==2 (
  echo Switching to a download mirror for the next attempt...
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
)
echo Download problem, trying again...
goto install
:build
echo.
echo Building the app...
call npm run win
if errorlevel 1 goto fail
echo.
echo Done. Opening the dist folder. Use ICE-Setup.exe to install
start "" dist
pause
exit /b 0
:fail
echo.
echo Build failed. Copy the error above and send it to me.
pause
exit /b 1
