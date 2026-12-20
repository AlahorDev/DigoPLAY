@echo off
cd /d "%~dp0"

if exist "node_modules\electron\dist\electron.exe" (
    start "" "node_modules\electron\dist\electron.exe" "."
    exit /b 0
)

if exist "dist\win-unpacked\DigoPLAY.exe" (
    start "" "dist\win-unpacked\DigoPLAY.exe"
    exit /b 0
)

start "" npm.cmd start
exit /b 0
