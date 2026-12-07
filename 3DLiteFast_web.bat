@echo off
setlocal
REM 3D Lite Fast en el navegador, sin instalar nada: sirve web\ con PowerShell y abre el navegador.
REM Uso: 3DLiteFast_web.bat [--port <n>]   (8660 por defecto)
set "HERE=%~dp0"
set "PORT=8660"
if /I "%~1"=="--port" set "PORT=%~2"
powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%tools\serve.ps1" -Port %PORT% -Open
exit /b %ERRORLEVEL%
