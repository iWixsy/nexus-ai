@echo off
powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\win\nexus-ctl.ps1" -Action stop %*
exit /b %ERRORLEVEL%
