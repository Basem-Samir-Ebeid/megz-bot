@echo off
chcp 65001 >nul
rem MeGz Family setup: run this INSIDE the main bot folder (megz-bot).
rem Creates sibling folders megz-music, megz-music2, megz-music3, megz-quran, megz-voice,
rem copies the code, creates .env from template if missing (EDIT TOKENS YOURSELF),
rem and registers hidden Windows scheduled tasks.
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -Command "Start-Process '%~f0' -Verb RunAs"
  exit /b
)
set "MAIN=%~dp0"
if "%MAIN:~-1%"=="\" set "MAIN=%MAIN:~0,-1%"
for %%D in ("%MAIN%") do set "PARENT=%%~dpD"
if "%PARENT:~-1%"=="\" set "PARENT=%PARENT:~0,-1%"
echo Main bot folder: %MAIN%
echo Family folders will be created in: %PARENT%
echo.
for %%B in (music music2 music3 quran voice) do call :setup %%B
echo.
echo Done. NOW: put each bot token in its .env file, then run restart-family.bat
pause
exit /b

:setup
set "ID=%~1"
set "DIR=%PARENT%\megz-%ID%"
echo === megz-%ID% ===
if not exist "%DIR%" mkdir "%DIR%"
robocopy "%MAIN%" "%DIR%" /E /XD quran .git megz-clean-sync src-backup-* /XF .env *.log setup-family.bat /NFL /NDL /NJH /NJS >nul
if not exist "%DIR%\.env" (
  if exist "%MAIN%\family\env-%ID%.txt" copy /y "%MAIN%\family\env-%ID%.txt" "%DIR%\.env" >nul
  echo   .env created from template - EDIT THE TOKEN inside it
) else (
  echo   .env already exists - left untouched
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d='%DIR%'; $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -Command \"Set-Location ''' + $d + '''; .\megz-service.bat\"') -WorkingDirectory $d; $trigger = New-ScheduledTaskTrigger -AtStartup; $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Hours 0) -Hidden; Register-ScheduledTask -TaskName 'MeGz %ID%' -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest -Force | Out-Null"
echo   scheduled task "MeGz %ID%" registered (hidden, at startup)
exit /b
