@echo off
chcp 65001 >nul
echo Restarting M̷e̷G̷z̷ Bot...
schtasks /end /tn "MeGz Bot"
timeout /t 5 /nobreak >nul
schtasks /run /tn "MeGz Bot"
echo.
echo Done. M̷e̷G̷z̷ Bot restarted.
pause
