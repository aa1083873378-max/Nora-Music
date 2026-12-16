@echo off
cd /d "%~dp0"
if not exist "node_modules\@primno\dpapi" (
  call npm ci || goto fail
)
node launch.mjs
if errorlevel 1 goto fail
exit /b
:fail
pause
