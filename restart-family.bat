@echo off
chcp 65001 >nul
echo Restarting MeGz family bots...
for %%B in (music music2 music3 quran voice) do (
  schtasks /end /tn "MeGz %%B" >nul 2>&1
)
timeout /t 5 /nobreak >nul
for %%B in (music music2 music3 quran voice) do (
  schtasks /run /tn "MeGz %%B" >nul 2>&1
  echo   MeGz %%B started
)
echo Done. Main bot restart is separate: restart-megz-bot.bat
pause
