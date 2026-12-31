@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM CodeSpacce — One-Click Windows Launcher (Docker Desktop + PostgreSQL + Backend + Compiler + Frontend)
REM Usage:
REM   run_all.bat               Start Docker/PostgreSQL, migrate DB, start Backend/Compiler/Frontend, open browser
REM   run_all.bat --no-db       Skip Docker Desktop, PostgreSQL container, and Alembic migrations
REM   run_all.bat --no-browser  Do not automatically open http://localhost:5173
REM   run_all.bat --pull-images Pull required compiler Docker runtime images if missing
REM   run_all.bat --no-pause    Exit immediately on error without prompting (for automation)
REM   run_all.bat --help        Show this help message

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "BACKEND_DIR=%ROOT_DIR%\backend"
set "FRONTEND_DIR=%ROOT_DIR%\frontend"

set "SKIP_DB=0"
set "NO_BROWSER=0"
set "PULL_IMAGES=0"
set "NO_PAUSE=0"

for %%A in (%*) do (
    if /I "%%~A"=="--no-pause" set "NO_PAUSE=1"
)

:parse_args
if "%~1"=="" goto after_args
if /I "%~1"=="--no-db" (
    set "SKIP_DB=1"
    shift
    goto parse_args
)
if /I "%~1"=="--no-browser" (
    set "NO_BROWSER=1"
    shift
    goto parse_args
)
if /I "%~1"=="--pull-images" (
    set "PULL_IMAGES=1"
    shift
    goto parse_args
)
if /I "%~1"=="--no-pause" (
    set "NO_PAUSE=1"
    shift
    goto parse_args
)
if /I "%~1"=="--help" goto show_help
if /I "%~1"=="-h" goto show_help
echo [ERROR] Unknown option: %~1
echo Run run_all.bat --help for usage.
if "%NO_PAUSE%"=="0" pause
exit /b 2

:show_help
echo CodeSpacce Windows One-Click Launcher
echo   run_all.bat               Start Docker + PostgreSQL + Backend (:8000) + Compiler (:8001) + Frontend (:5173)
echo   run_all.bat --no-db       Skip Docker Desktop startup, PostgreSQL, and Alembic migrations
echo   run_all.bat --no-browser  Skip opening http://localhost:5173 in your browser
echo   run_all.bat --pull-images Pull missing compiler sandbox Docker images on startup
echo   run_all.bat --no-pause    Exit immediately on error without prompting (for automation)
echo   run_all.bat --help        Show this help message
exit /b 0

:after_args
echo ==========================================================
echo  Starting CodeSpacce Full Stack
echo ==========================================================

REM ----------------------------------------------------------
REM 1. Locate Python & Node toolchains
REM ----------------------------------------------------------
set "PYTHON_CMD="
where py >nul 2>&1
if %ERRORLEVEL%==0 (
    py -3 --version >nul 2>&1 && set "PYTHON_CMD=py -3"
)
if not defined PYTHON_CMD (
    where python >nul 2>&1
    if %ERRORLEVEL%==0 set "PYTHON_CMD=python"
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js was not found in PATH.
    goto fail
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found in PATH.
    goto fail
)

REM ----------------------------------------------------------
REM 2. Locate or bootstrap Backend Python environment
REM Priority: backend\.venv -> root venv -> root .venv -> create backend\.venv
REM ----------------------------------------------------------
set "BACKEND_PYTHON="
if exist "%BACKEND_DIR%\.venv\Scripts\python.exe" set "BACKEND_PYTHON=%BACKEND_DIR%\.venv\Scripts\python.exe"
if not defined BACKEND_PYTHON if exist "%ROOT_DIR%\venv\Scripts\python.exe" set "BACKEND_PYTHON=%ROOT_DIR%\venv\Scripts\python.exe"
if not defined BACKEND_PYTHON if exist "%ROOT_DIR%\.venv\Scripts\python.exe" set "BACKEND_PYTHON=%ROOT_DIR%\.venv\Scripts\python.exe"

if not defined BACKEND_PYTHON (
    if not defined PYTHON_CMD (
        echo [ERROR] Python 3.12+ was not found in PATH and no existing virtual environment exists.
        goto fail
    )
    echo [Backend] Creating virtual environment in backend\.venv ...
    %PYTHON_CMD% -m venv "%BACKEND_DIR%\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create backend\.venv.
        goto fail
    )
    set "BACKEND_PYTHON=%BACKEND_DIR%\.venv\Scripts\python.exe"
)

"%BACKEND_PYTHON%" -c "import uvicorn, alembic, fastapi, sqlalchemy" >nul 2>&1
if errorlevel 1 (
    echo [Backend] Installing backend dependencies from backend\requirements.txt ...
    "%BACKEND_PYTHON%" -m pip install --upgrade pip
    "%BACKEND_PYTHON%" -m pip install -r "%BACKEND_DIR%\requirements.txt"
    if errorlevel 1 (
        echo [ERROR] Failed to install backend Python dependencies.
        goto fail
    )
)

REM ----------------------------------------------------------
REM 3. Locate or bootstrap Compiler Python environment
REM Priority: root venv -> root .venv -> backend\.venv -> create .venv
REM ----------------------------------------------------------
set "COMPILER_PYTHON="
if exist "%ROOT_DIR%\venv\Scripts\python.exe" set "COMPILER_PYTHON=%ROOT_DIR%\venv\Scripts\python.exe"
if not defined COMPILER_PYTHON if exist "%ROOT_DIR%\.venv\Scripts\python.exe" set "COMPILER_PYTHON=%ROOT_DIR%\.venv\Scripts\python.exe"
if not defined COMPILER_PYTHON if exist "%BACKEND_DIR%\.venv\Scripts\python.exe" set "COMPILER_PYTHON=%BACKEND_DIR%\.venv\Scripts\python.exe"

if not defined COMPILER_PYTHON (
    if not defined PYTHON_CMD (
        echo [ERROR] Python 3.12+ was not found in PATH.
        goto fail
    )
    echo [Compiler] Creating virtual environment in .venv ...
    %PYTHON_CMD% -m venv "%ROOT_DIR%\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create compiler .venv.
        goto fail
    )
    set "COMPILER_PYTHON=%ROOT_DIR%\.venv\Scripts\python.exe"
)

"%COMPILER_PYTHON%" -c "import uvicorn, fastapi, pydantic" >nul 2>&1
if errorlevel 1 (
    echo [Compiler] Installing compiler dependencies from requirements.txt ...
    "%COMPILER_PYTHON%" -m pip install --upgrade pip
    "%COMPILER_PYTHON%" -m pip install -r "%ROOT_DIR%\requirements.txt"
    if errorlevel 1 (
        echo [ERROR] Failed to install compiler Python dependencies.
        goto fail
    )
)

REM ----------------------------------------------------------
REM 4. Ensure Frontend Node dependencies exist
REM ----------------------------------------------------------
if exist "%FRONTEND_DIR%\node_modules\vite" goto node_deps_ok
if exist "%ROOT_DIR%\node_modules\vite" goto node_deps_ok
echo [Frontend] Installing npm dependencies ...
pushd "%FRONTEND_DIR%"
call npm ci --no-audit --no-fund
set "NPM_ERR=!ERRORLEVEL!"
popd
if not "!NPM_ERR!"=="0" (
    echo [ERROR] Failed to install frontend npm dependencies.
    goto fail
)
:node_deps_ok

REM ----------------------------------------------------------
REM 5. Ensure local .env files exist (never overwrites existing .env)
REM ----------------------------------------------------------
if not exist "%BACKEND_DIR%\.env" (
    if exist "%BACKEND_DIR%\.env.example" (
        echo [Backend] Creating backend\.env from backend\.env.example ...
        copy /Y "%BACKEND_DIR%\.env.example" "%BACKEND_DIR%\.env" >nul
    )
)

if not exist "%FRONTEND_DIR%\.env" (
    echo [Frontend] Creating default frontend\.env ...
    (
        echo VITE_API_BASE_URL=http://localhost:8000
        echo VITE_COMPILER_API_BASE_URL=http://localhost:8001
    ) > "%FRONTEND_DIR%\.env"
)

REM ----------------------------------------------------------
REM 6. Locate Docker CLI & Start Docker Desktop / PostgreSQL
REM ----------------------------------------------------------
set "DOCKER_EXE="
for /f "delims=" %%D in ('where docker 2^>nul') do (
    if not defined DOCKER_EXE set "DOCKER_EXE=%%D"
)
if not defined DOCKER_EXE if exist "%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe" (
    set "DOCKER_EXE=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe"
)
if not defined DOCKER_EXE if exist "%ProgramFiles%\Docker\Docker\resources\bin\docker.exe" (
    set "DOCKER_EXE=%ProgramFiles%\Docker\Docker\resources\bin\docker.exe"
)

if defined DOCKER_EXE (
    for %%P in ("%DOCKER_EXE%") do set "PATH=%%~dpP;!PATH!"
)

if "%SKIP_DB%"=="1" goto after_db

if not defined DOCKER_EXE (
    echo [ERROR] Docker CLI not found. Install Docker Desktop or run with --no-db.
    goto fail
)

"%DOCKER_EXE%" info >nul 2>&1
if not errorlevel 1 goto docker_ready_done

echo [Docker] Docker daemon is not running yet. Starting Docker Desktop ...
"%DOCKER_EXE%" desktop --help >nul 2>&1
if not errorlevel 1 (
    "%DOCKER_EXE%" desktop start --timeout 150
    "%DOCKER_EXE%" info >nul 2>&1
    if not errorlevel 1 goto docker_ready_done
)

set "DOCKER_DESKTOP_EXE="
if exist "%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe" (
    set "DOCKER_DESKTOP_EXE=%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe"
) else if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
    set "DOCKER_DESKTOP_EXE=%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
)
if defined DOCKER_DESKTOP_EXE (
    start "" "%DOCKER_DESKTOP_EXE%"
) else (
    echo [ERROR] Docker Desktop.exe could not be found. Start Docker Desktop manually and retry.
    goto fail
)

echo [Docker] Waiting for Docker Engine readiness ^(up to 120s^)...
set "DOCKER_READY=0"
for /L %%i in (1,1,60) do (
    "%DOCKER_EXE%" info >nul 2>&1
    if !ERRORLEVEL!==0 (
        set "DOCKER_READY=1"
        goto docker_poll_end
    )
    ping -n 3 127.0.0.1 >nul
)
:docker_poll_end
if not "!DOCKER_READY!"=="1" (
    echo [ERROR] Docker Engine did not become ready. Open Docker Desktop and retry.
    echo [HINT] If Docker Desktop shows "Shared folder invalid", click "Remove from configuration".
    goto fail
)

:docker_ready_done
echo [Docker] Docker Engine is running.

echo [PostgreSQL] Starting postgres container ...
pushd "%BACKEND_DIR%"
"%DOCKER_EXE%" compose up -d postgres
if errorlevel 1 (
    popd
    echo [ERROR] Failed to start PostgreSQL container.
    goto fail
)

echo [PostgreSQL] Waiting for database readiness ...
set "PG_READY=0"
for /L %%i in (1,1,30) do (
    "%DOCKER_EXE%" exec coding_platform_postgres pg_isready -U platform_user -d coding_platform >nul 2>&1
    if !ERRORLEVEL!==0 (
        set "PG_READY=1"
        goto pg_ready_done
    )
    ping -n 2 127.0.0.1 >nul
)
:pg_ready_done
if not "!PG_READY!"=="1" (
    popd
    echo [ERROR] PostgreSQL did not become ready within 30s.
    goto fail
)

echo [Backend] Running Alembic migrations ...
set "PYTHONPATH=."
"%BACKEND_PYTHON%" -m alembic upgrade head
set "ALEMBIC_ERR=!ERRORLEVEL!"
set "PYTHONPATH="
popd
if not "!ALEMBIC_ERR!"=="0" (
    echo [ERROR] Alembic migration failed.
    goto fail
)

if "%PULL_IMAGES%"=="1" (
    echo [Compiler] Pulling core runtime Docker images ...
    for %%I in (python:3.13-slim gcc:14 eclipse-temurin:21-jdk node:24-bookworm-slim) do (
        "%DOCKER_EXE%" image inspect %%I >nul 2>&1
        if errorlevel 1 (
            echo [Compiler] Pulling %%I ...
            "%DOCKER_EXE%" pull %%I
        )
    )
) else (
    set "MISSING_RUNTIME=0"
    for %%I in (python:3.13-slim gcc:14 eclipse-temurin:21-jdk) do (
        "%DOCKER_EXE%" image inspect %%I >nul 2>&1
        if errorlevel 1 set "MISSING_RUNTIME=1"
    )
    if "!MISSING_RUNTIME!"=="1" (
        echo [Compiler] Info: Core sandbox images not yet cached locally. Run with --pull-images to pull them.
    )
)

:after_db

REM ----------------------------------------------------------
REM 7. Launch services only if their ports are not already listening
REM ----------------------------------------------------------
powershell -NoProfile -Command "if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 8000) { exit 0 } else { exit 1 }" >nul 2>&1
if errorlevel 1 (
    echo [Backend] Launching FastAPI Backend on http://localhost:8000 ...
    start "CodeSpacce - Backend (:8000)" /D "%BACKEND_DIR%" cmd /k "set PYTHONDONTWRITEBYTECODE=1&& set PYTHONPATH=.&& "%BACKEND_PYTHON%" -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload"
) else (
    echo [Backend] Already listening on http://localhost:8000 ^(skipping duplicate start^).
)

powershell -NoProfile -Command "if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 8001) { exit 0 } else { exit 1 }" >nul 2>&1
if errorlevel 1 (
    if not defined COMPILER_INTERNAL_TOKEN if exist "%BACKEND_DIR%\.env" (
        for /f "usebackq delims=" %%T in (`powershell -NoProfile -Command "$l = Get-Content -LiteralPath '%BACKEND_DIR%\.env' | Where-Object { $_ -match '^COMPILER_INTERNAL_TOKEN=' } | Select-Object -Last 1; if ($l) { ($l -split '=', 2)[1].Trim().Trim([char]34, [char]39) }"`) do (
            set "COMPILER_INTERNAL_TOKEN=%%T"
        )
    )
    echo [Compiler] Launching Compiler Engine on http://localhost:8001 ...
    start "CodeSpacce - Compiler (:8001)" /D "%ROOT_DIR%" cmd /k "set PYTHONDONTWRITEBYTECODE=1&& set PYTHONPATH=.&& "%COMPILER_PYTHON%" -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload"
) else (
    echo [Compiler] Already listening on http://localhost:8001 ^(skipping duplicate start^).
)

powershell -NoProfile -Command "if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 5173) { exit 0 } else { exit 1 }" >nul 2>&1
if errorlevel 1 (
    echo [Frontend] Launching Vite Frontend on http://localhost:5173 ...
    start "CodeSpacce - Frontend (:5173)" /D "%FRONTEND_DIR%" cmd /k "npm run dev -- --host localhost --port 5173"
) else (
    echo [Frontend] Already listening on http://localhost:5173 ^(skipping duplicate start^).
)

REM ----------------------------------------------------------
REM 8. Wait for readiness and open browser
REM ----------------------------------------------------------
echo [App] Waiting for local services to respond ...
powershell -NoProfile -Command "$checks=@(@('http://127.0.0.1:8000/health'),@('http://127.0.0.1:8001/health'),@('http://localhost:5173','http://127.0.0.1:5173')); for ($i=0; $i -lt 25; $i++) { $allOk=$true; foreach ($urls in $checks) { $hit=$false; foreach ($u in $urls) { try { $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $hit=$true; break } } catch {} }; if (-not $hit) { $allOk=$false; break } }; if ($allOk) { exit 0 }; Start-Sleep -Seconds 1 }; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [WARN] Services were launched, though one or more health checks took longer than 25s. Check the service windows.
) else (
    echo [OK] Frontend, Backend, and Compiler Engine are responding!
)

if "%NO_BROWSER%"=="0" (
    echo [App] Opening http://localhost:5173 ...
    start "" "http://localhost:5173"
)

echo.
echo ==========================================================
echo  CodeSpacce Services Running:
echo    App UI   : http://localhost:5173
echo    Backend  : http://localhost:8000/docs
echo    Compiler : http://localhost:8001/docs
echo    Postgres : localhost:5432 ^(Docker: coding_platform_postgres^)
echo  Close the individual service windows to stop them.
echo ==========================================================
ping -n 3 127.0.0.1 >nul
endlocal
exit /b 0

:fail
if "%NO_PAUSE%"=="0" pause
endlocal
exit /b 1
