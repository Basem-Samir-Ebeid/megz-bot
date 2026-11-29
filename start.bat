@echo off
chcp 65001 >nul
cd /d "%~dp0"
title MeGz Bot
:loop
echo [%date% %time%] Starting MeGz bot...
node index.js
echo.
echo Bot stopped. Restarting in 10 seconds... (close this window to stop)
timeout /t 10 /nobreak >nul
goto loop
