@echo off
chcp 65001 >nul
cd /d "D:\newww\megz-bot-windows-v3\megz-bot"
:loop
for %%F in (megz-bot.log) do if %%~zF GTR 5000000 move /y megz-bot.log megz-bot.old.log >nul 2>&1
echo [%date% %time%] starting >> megz-bot.log
if exist selfcheck.js node selfcheck.js >> megz-bot.log 2>&1
node index.js >> megz-bot.log 2>&1
echo [%date% %time%] bot exited with code %errorlevel%, restarting in 15s >> megz-bot.log
ping -n 16 127.0.0.1 >nul
goto loop
