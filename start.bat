@echo off
powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\win\nexus-ctl.ps1" -Action start %*
exit /b %ERRORLEVEL%
