@echo off
cd /d "%~dp0"
echo ================================
echo   WindowPilot
echo ================================
echo.
call node_modules\.bin\electron.cmd . 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Failed to launch.
    pause
)
