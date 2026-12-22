@echo off
setlocal enabledelayedexpansion

REM CodeSpacce — Windows Launcher (PostgreSQL + Backend + Compiler Engine + Frontend)
REM Usage:
REM   run_all.bat           Start all services (bootstraps venvs/deps/env if missing)
REM   run_all.bat --no-db   Skip Docker PostgreSQL and Alembic migrations
REM   run_all.bat --help    Show this help message

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "BACKEND_DIR=%ROOT_DIR%\backend"
set "FRONTEND_DIR=%ROOT_DIR%\frontend"

set "SKIP_DB=0"

:parse_args
if "%~1"=="" goto after_args
if /I "%~1"=="--no-db" (
    set "SKIP_DB=1"
    shift
    goto parse_args
)
if /I "%~1"=="--help" goto show_help
if /I "%~1"=="-h" goto show_help
echo [ERROR] Unknown option: %~1
echo Run run_all.bat --help for usage.
exit /b 2

:show_help
echo CodeSpacce Windows Launcher
echo   run_all.bat           Start PostgreSQL, Backend (:8000), Compiler (:8001), Frontend (:5173)
echo   run_all.bat --no-db   Skip Docker PostgreSQL startup and Alembic migrations
echo   run_all.bat --help    Show this help message
exit /b 0

:after_args

REM Locate Python 3
set "PYTHON_CMD="
where py >nul 2>&1
if %ERRORLEVEL%==0 (
    py -3 --version >nul 2>&1 && set "PYTHON_CMD=py -3"
)
if not defined PYTHON_CMD (
    where python >nul 2>&1
    if %ERRORLEVEL%==0 set "PYTHON_CMD=python"
)
if not defined PYTHON_CMD (
    echo [ERROR] Python 3 was not found in PATH. Install Python 3.12+ and retry.
    pause
    exit /b 1
)

where node >nul 2>&1
if not %ERRORLEVEL%==0 (
    echo [ERROR] Node.js was not found in PATH.
    pause
    exit /b 1
)

where npm >nul 2>&1
if not %ERRORLEVEL%==0 (
    echo [ERROR] npm was not found in PATH.
    pause
    exit /b 1
)

REM 1. Bootstrap Backend virtual environment
if not exist "%BACKEND_DIR%\.venv\Scripts\python.exe" (
    echo [Backend] Creating virtual environment ...
    %PYTHON_CMD% -m venv "%BACKEND_DIR%\.venv"
    if errorlevel 1 exit /b 1
)
if not exist "%BACKEND_DIR%\.venv\Scripts\uvicorn.exe" (
    echo [Backend] Installing backend dependencies ...
    "%BACKEND_DIR%\.venv\Scripts\python.exe" -m pip install --upgrade pip
    "%BACKEND_DIR%\.venv\Scripts\pip.exe" install -r "%BACKEND_DIR%\requirements.txt"
    if errorlevel 1 exit /b 1
)

REM 2. Bootstrap Compiler virtual environment
if not exist "%ROOT_DIR%\.venv\Scripts\python.exe" (
    echo [Compiler] Creating virtual environment ...
    %PYTHON_CMD% -m venv "%ROOT_DIR%\.venv"
    if errorlevel 1 exit /b 1
)
if not exist "%ROOT_DIR%\.venv\Scripts\uvicorn.exe" (
    echo [Compiler] Installing compiler dependencies ...
    "%ROOT_DIR%\.venv\Scripts\python.exe" -m pip install --upgrade pip
    "%ROOT_DIR%\.venv\Scripts\pip.exe" install -r "%ROOT_DIR%\requirements.txt"
    if errorlevel 1 exit /b 1
)

REM 3. Bootstrap Frontend Node dependencies
if not exist "%FRONTEND_DIR%\node_modules" (
    echo [Frontend] Installing npm dependencies ...
    pushd "%FRONTEND_DIR%"
    call npm ci --no-audit --no-fund
    if errorlevel 1 (
        popd
        exit /b 1
    )
    popd
)

REM 4. Ensure backend\.env exists for local development (never committed)
if not exist "%BACKEND_DIR%\.env" (
    if exist "%BACKEND_DIR%\.env.example" (
        echo [Backend] Creating backend\.env from backend\.env.example ...
        copy /Y "%BACKEND_DIR%\.env.example" "%BACKEND_DIR%\.env" >nul
    )
)

REM 5. Start PostgreSQL and run Alembic migrations
if "%SKIP_DB%"=="0" (
    where docker >nul 2>&1
    if not %ERRORLEVEL%==0 (
        echo [ERROR] Docker CLI not found. Install Docker Desktop or re-run with --no-db.
        pause
        exit /b 1
    )
    docker info >nul 2>&1
    if not %ERRORLEVEL%==0 (
        echo [ERROR] Docker daemon is not running. Start Docker Desktop or re-run with --no-db.
        pause
        exit /b 1
    )

    echo [PostgreSQL] Starting postgres container ...
    pushd "%BACKEND_DIR%"
    docker compose up -d postgres
    if errorlevel 1 (
        popd
        exit /b 1
    )

    echo [PostgreSQL] Waiting for database readiness ...
    set "PG_READY=0"
    for /L %%i in (1,1,30) do (
        docker exec coding_platform_postgres pg_isready -U platform_user -d coding_platform >nul 2>&1
        if !ERRORLEVEL!==0 (
            set "PG_READY=1"
            goto pg_ready_done
        )
        timeout /t 1 /nobreak >nul
    )
    :pg_ready_done
    if "!PG_READY!"=="0" (
        echo [ERROR] PostgreSQL did not become ready within 30s.
        popd
        exit /b 1
    )

    echo [Backend] Running Alembic migrations ...
    "%BACKEND_DIR%\.venv\Scripts\alembic.exe" upgrade head
    if errorlevel 1 (
        popd
        exit /b 1
    )
    popd
)

if not defined VITE_API_BASE_URL set "VITE_API_BASE_URL=http://localhost:8000"
if not defined VITE_COMPILER_API_BASE_URL set "VITE_COMPILER_API_BASE_URL=http://localhost:8001"

echo [Backend] Launching FastAPI Backend on http://localhost:8000 ...
start "CodeSpacce - Backend (:8000)" /D "%BACKEND_DIR%" cmd /k "set PYTHONDONTWRITEBYTECODE=1&& set PYTHONPATH=.&& .venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --reload"

echo [Compiler] Launching Compiler Engine on http://localhost:8001 ...
start "CodeSpacce - Compiler (:8001)" /D "%ROOT_DIR%" cmd /k "set PYTHONDONTWRITEBYTECODE=1&& set PYTHONPATH=.&& .venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8001 --reload"

echo [Frontend] Launching Vite Frontend on http://localhost:5173 ...
start "CodeSpacce - Frontend (:5173)" /D "%FRONTEND_DIR%" cmd /k "npm run dev -- --host localhost --port 5173"

echo.
echo ==========================================================
echo  CodeSpacce services launched in separate windows:
echo    Frontend : http://localhost:5173
echo    Backend  : http://localhost:8000/docs
echo    Compiler : http://localhost:8001/docs
echo  Close the individual service windows or press Ctrl+C in each to stop.
echo ==========================================================
endlocal
