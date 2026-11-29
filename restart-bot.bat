@echo off
chcp 65001 >nul
echo Restarting MeGz Bot...
schtasks /end /tn "MeGz Bot"
timeout /t 5 /nobreak >nul
schtasks /run /tn "MeGz Bot"
echo.
echo Done. MeGz Bot restarted.
pause
