@echo off
echo Starting Passport Monitor...

:: Get the directory where this script is located
set SCRIPT_DIR=%~dp0
set BOT_DIR=%SCRIPT_DIR%
set EXTENSION_DIR=%SCRIPT_DIR%passport-extension

:: Start bot
echo Starting bot...
start "Passport Bot" cmd /k "cd /d %BOT_DIR% && npm start"

:: Wait for bot to start
echo Waiting for bot to start...
timeout /t 5 /nobreak >nul

:: Check if Chrome is available
where chrome >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Chrome not found in PATH. Please open Chrome manually and load the extension from:
    echo %EXTENSION_DIR%
    echo.
    echo Then navigate to: https://toronto.pasport.org.ua/solutions/e-queue
    pause
    exit /b
)

:: Open Chrome with extension
echo Opening Chrome with extension...
start chrome --load-extension="%EXTENSION_DIR%" "https://toronto.pasport.org.ua/solutions/e-queue"

echo.
echo Done! Check the Chrome tabs and Telegram bot.
echo Press any key to exit...
pause >nul
