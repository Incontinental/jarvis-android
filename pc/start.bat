@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js was not found.
  echo Install Node.js 18 or newer from https://nodejs.org and run start.bat again.
  echo.
  pause
  exit /b 1
)

set "PORT=8765"
echo Starting JARVIS PC server on http://127.0.0.1:%PORT%/ ...
start "JARVIS PC server" /min cmd /c "node server.js"
timeout /t 1 /nobreak >nul

set "URL=http://127.0.0.1:%PORT%/?main=1"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
set "CHROME86=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
set "EDGE64=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if exist "%CHROME%" (
  start "" "%CHROME%" --app=%URL%
  exit /b 0
)
if exist "%CHROME86%" (
  start "" "%CHROME86%" --app=%URL%
  exit /b 0
)
if exist "%EDGE%" (
  start "" "%EDGE%" --app=%URL%
  exit /b 0
)
if exist "%EDGE64%" (
  start "" "%EDGE64%" --app=%URL%
  exit /b 0
)

echo Chrome/Edge was not found; opening in the default browser. For Persian speech recognition use Chrome or Edge.
start "" "%URL%"
exit /b 0
