@echo off
chcp 65001 >nul
title Cartera de Clientes - Local de Comida de Animales
cd /d "%~dp0"

set "PYTHON_CMD="
where python >nul 2>nul
if %errorlevel%==0 (
    set "PYTHON_CMD=python"
) else (
    where py >nul 2>nul
    if %errorlevel%==0 (
        set "PYTHON_CMD=py -3"
    )
)

if "%PYTHON_CMD%"=="" (
    echo ==============================================================
    echo   No se encontro Python 3 en este computador.
    echo   1. Descarga Python desde https://www.python.org/downloads/
    echo   2. Al instalar, marca la casilla "Add Python to PATH"
    echo   3. Vuelve a dar doble clic en iniciar.bat
    echo ==============================================================
    pause
    exit /b 1
)

echo Cerrando cualquier instancia anterior del sistema en este equipo...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -like '*server\app.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>nul

echo Iniciando sistema de Cartera de Clientes...
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:3000"
%PYTHON_CMD% server\app.py
pause
