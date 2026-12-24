# CodeSpacce — Integrated Workspace Monorepo

This repository branch (`integration/all-developers`) integrates all four developers' components into a single unified layout:

| Directory | Component | Source Branch | Owner |
| :--- | :--- | :--- | :--- |
| `frontend/` | React + TypeScript + Vite + Tailwind IDE UI | `origin/dhairya` (`frontend-final`) | Developer 1 |
| `backend/` | FastAPI Core Backend (Auth, PostgreSQL, Projects, Folders, Files) + Developer 4 Extensions (Downloads, ZIP Exports, GitHub Integration, Sharing/RBAC, Concurrency) | `origin/Backend` + `developer-4` | Developer 2 & Developer 4 |
| `app/` & `tests/` | Local Docker-Sandboxed Compiler Engine | `origin/compiler-execution-engine` | Developer 3 |

## Component Guides

- **Frontend (`frontend/`)**: See [frontend/README.md](frontend/README.md) for UI routes, npm scripts, and Vite configuration.
- **Backend (`backend/`)**: FastAPI + SQLAlchemy + Alembic service. Note that both `backend/app/` and root `app/` use top-level package name `app`; run backend commands from `backend/` (`PYTHONPATH=.`) and compiler commands from repo root (`PYTHONPATH=.`). See [DEVELOPER4-COMPLETION-REPORT.md](DEVELOPER4-COMPLETION-REPORT.md), [API-CONTRACTS.md](API-CONTRACTS.md), and [RELEASE-READINESS.md](RELEASE-READINESS.md) for runtime wiring and migration details.
- **Compiler Engine (`app/` & `tests/`)**: Documented in full below.

---

# Local Compiler Engine

A self-hosted, local Docker-sandboxed code compilation and execution service built with FastAPI and Pydantic for an online coding workspace.

---

## 1. Project Overview

The Local Compiler Engine exposes an HTTP JSON API (`POST /execute`) that compiles (where applicable) and executes user-submitted source code inside isolated, ephemeral Docker containers and returns structured results (`status`, `stdout`, `stderr`, `compile_output`, `time`, `memory`).

## 2. Scope and Responsibilities

This directory covers **only the Compiler Engine (Developer 3)**:

- Language-specific compilation and execution orchestration inside Docker.
- Request validation and consistent response serialization.
- Container-level isolation, resource limits, timeouts, concurrency bounding, and temporary workspace cleanup.

Out of scope: frontend UI, user authentication, persistent databases, GitHub integration, cloud storage, or remote deployment.

## 3. Architecture

1. **API Layer** ([app/main.py](app/main.py), [app/routes/execution.py](app/routes/execution.py)): FastAPI app with health/metadata routes (`GET /languages` returns operational languages per service policy) and `POST /execute` dispatch (`normalize_language` -> `strip().lower()`).
2. **Schema Layer** ([app/schemas/execution.py](app/schemas/execution.py)): Pydantic `ExecutionRequest` and `ExecutionResponse` models enforcing field presence, whitespace rejection, and input bounds.
3. **Language Registry & Execution Layer** ([app/services/languages.py](app/services/languages.py), [app/services/executor.py](app/services/executor.py)):
   - Centralized `LANGUAGE_REGISTRY` (`LanguageSpec`) defines canonical IDs, filenames, images, commands, memory caps, `tmpfs` sizes, environment variables, supported multi-file entry extensions, and shared deadlines.
   - Supports mutually exclusive **single-file mode** (`source_code`) and **multi-file mode** (`entry_point` + `files` validated by [app/services/project_workspace.py](app/services/project_workspace.py)).
   - Acquires a concurrency slot (`threading.BoundedSemaphore(4)`, 30s acquire timeout) and creates an isolated temporary host directory (`tempfile.mkdtemp(prefix="compiler_")`, `0o700`) materialized safely via `dir_fd` + `O_NOFOLLOW` + `O_EXCL` and mounted at `/workspace` (deferring deletion cleanly if container removal cannot be confirmed).
   - **Interpreted (`python`, `javascript`, `php`, `ruby`)**: Single ephemeral Docker container (`--pull never`). Syntax and parse errors classify as `runtime_error`.
   - **Compiled (`c`, `cpp`, `java`, `go`)**: Two distinct ephemeral Docker containers (`-compile` then `-run`) sharing `/workspace` (outputs isolated in `/workspace/__codespacce_build__`) and a single shared wall-clock deadline (`5s` C/C++, `8s` Java, `50s` Go).

## 4. Project Structure

```text
compiler-engine/
├── app/
│   ├── main.py                  # FastAPI application and /, /health, /languages routes
│   ├── routes/
│   │   └── execution.py         # POST /execute single-file & multi-file routing
│   ├── schemas/
│   │   └── execution.py         # Pydantic ProjectFile, ExecutionRequest, ExecutionResponse schemas
│   └── services/
│       ├── debugger.py        # Sandboxed Python bdb breakpoint/trace debugger (4.H)
│       ├── executor.py        # Sandboxed Docker execution, quotas, memory telemetry & cleanup
│       ├── job_queue.py       # Bounded async job queue, batch execution & worker health (4.D/4.G)
│       ├── languages.py       # Centralized LanguageSpec registry, digests & policy (SEC-07)
│       ├── orphan_recovery.py # Docker label ownership & startup orphan reaper (SEC-05)
│       ├── project_workspace.py # Path validation, project limits & dir_fd materialization
│       └── telemetry.py       # Structured JSON logs, metrics & cgroup v2 peak memory (4.I)
├── tests/
│   ├── test_bounded_capture.py       # Bounded stream capture, stdin & thread cleanup tests
│   ├── test_cleanup_lifecycle.py     # Deterministic container cleanup & inspect tests
│   ├── test_cross_service_e2e.py     # Live backend (:8000) -> compiler (:8001) -> Docker E2E test
│   ├── test_execution_api.py         # Real Docker single-file API integration tests (@pytest.mark.docker)
│   ├── test_new_languages_docker.py  # Real Docker tests for JS/PHP/Ruby/Go & mixed concurrency
│   ├── test_multifile_docker.py      # Real Docker multi-file tests across all 8 languages
│   ├── test_docker_integration.py    # Real Docker security, limit, cleanup & concurrency tests
│   ├── test_execution_route.py       # Route dispatch unit tests (mocked)
│   ├── test_execution_validation.py  # Endpoint & schema validation unit tests
│   ├── test_executor_failures.py     # Executor failure, deadline, concurrency & flag unit tests
│   ├── test_languages_phase4.py      # Unit tests for JS/PHP/Ruby/Go specs, isolation & concurrency
│   ├── test_load_and_scale.py        # Concurrency burst & Docker load tests
│   ├── test_multifile_validation.py  # Multi-file path, collision, size & workspace security tests
│   ├── test_phase8a_security.py      # Phase 8A ASGI body cap, UTF-8 byte, digest, RO & orphan tests
│   └── test_queue_debug_monitoring.py # Async queue, batch, metrics, health & debugger tests
├── pytest.ini                   # Pytest pythonpath and marker configuration
├── requirements.txt             # Python dependencies
└── README.md
```

## 5. Supported Languages and Runtime Status

Canonical IDs are strict (`language.strip().lower()`); no shorthand aliases (`js`, `py`, `rb`, `golang`, `c++`) are accepted.

| Language | Request Key | Docker Image | Verified Runtime Version | Memory Limit | Shared Timeout | Local Verification Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Python | `python` | `python:3.13-slim` | Python 3.13.18 | `256m` | `5s` | **Verified locally** (Docker + Unit) |
| C | `c` | `gcc:14` | GCC 14.4.0 (`gcc main.c -O2 -o main`) | `256m` | `5s` | **Verified locally** (Docker + Unit) |
| C++ | `cpp` | `gcc:14` | G++ 14.4.0 (`g++ main.cpp -O2 -o main`) | `256m` | `5s` | **Verified locally** (Docker + Unit) |
| Java | `java` | `eclipse-temurin:21-jdk` | OpenJDK 21.0.13.1 LTS (`javac Main.java`) | `512m` | `8s` | **Verified locally** (Docker + Unit) |
| JavaScript | `javascript` | `node:24-bookworm-slim` | Node.js v24.24.0 (`node /workspace/main.js`) | `256m` | `5s` | **Verified locally** (Docker + Unit) |
| PHP | `php` | `php:8.4-cli` | PHP 8.4.29 CLI (`php /workspace/main.php`) | `256m` | `5s` | **Verified locally** (Docker + Unit) |
| Ruby | `ruby` | `ruby:3.4-slim` | Ruby 3.4.13 (`ruby /workspace/main.rb`) | `256m` | `5s` | **Verified locally** (Docker + Unit) |
| Go | `go` | `golang:1.26-bookworm` | Go 1.26.12 (`go build -o /workspace/main /workspace/main.go`) | `512m` | `50s` | **Verified locally** (Docker + Unit) |

Verified Phase 4 image digests (`linux/amd64`; recorded for auditability, mutable tags remain open under `SEC-07`):
- `node:24-bookworm-slim`: `node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202` (`333 MB` local disk usage)
- `php:8.4-cli`: `php@sha256:cc6198488c02913c0d13f530f3033180d5754c4da03f232d79432483f418add3` (`763 MB` local disk usage)
- `ruby:3.4-slim`: `ruby@sha256:b52345aadece7434239b7d331ac4e812e79ebbb1d27b9180b2c2685e880fdd8d` (`253 MB` local disk usage)
- `golang:1.26-bookworm`: `golang@sha256:d82c8c8dab5c865232fec0667bc1d1e7796800739ec1cac0c9ba88dd744adeb0` (`1.24 GB` local disk usage)

Notes & constraints per runtime:
- **Java**: Classes must define `Main.main(String[] args)` in `Main.java`.
- **PHP**: Source is written verbatim to `main.php`; user submissions must include the opening `<?php` tag. Web servers (Apache/Nginx/FPM) and Composer packages are not supported.
- **JavaScript / Ruby / Go**: Standard library only — `npm`, `gem`, external Go module fetches (`GOPROXY=off`, `GOSUMDB=off`, `GOTOOLCHAIN=local`, `CGO_ENABLED=0`), browser DOM APIs, and network access are unsupported/disabled.
- **Go cold builds**: Because Go 1.26 ships without precompiled stdlib `.a` archives and sandbox isolation forbids shared host caches, each cold `go build` compiles stdlib packages into ephemeral `/tmp/go-build` (`34–41 MB` observed on `128m` tmpfs; `18.3s`–`39.1s` on `1` CPU), justifying the `50s` Go shared deadline.
- **Operational vs Recognized (`GET /languages`) Policy**: `POST /execute` recognizes all 8 canonical IDs. `GET /languages` advertises only runtimes that are configured, verified (`runtime_verified=True`), permitted by `COMPILER_OPERATIONAL_LANGUAGES` (if set, ignoring unknown IDs), and locally available via bounded `docker image inspect` (`is_docker_image_local`, failing closed if Docker is unavailable).

## 6. Prerequisites

- Linux host (verified on Ubuntu 26.04.1 LTS / Kubuntu)
- Python 3.12+ for the Compiler API `.venv` (verified on Python 3.12.15; user-code Python container runtime is Python 3.13.18 via `python:3.13-slim`)
- Docker Engine (verified on Docker 29.10.1) with the current user permitted to run `docker` commands

## 7. Installation

```bash
cd /path/to/CodeSpacce-
```

## 8. Virtual Environment Setup

Create and activate `.venv` (if not already present):

```bash
python3 -m venv .venv
source .venv/bin/activate
```

## 9. Dependency Installation

```bash
.venv/bin/pip install -r requirements.txt
```

Direct dependencies in [requirements.txt](requirements.txt): `fastapi`, `uvicorn`, `pydantic`, `pytest`, `httpx`.

## 10. Docker Setup and Image Requirements

Ensure the Docker daemon is running and pull the verified core images locally:

```bash
docker pull python:3.13-slim
docker pull gcc:14
docker pull eclipse-temurin:21-jdk
```

Optional runtime images for Phase 4 languages (not pulled by default; `--pull never` prevents automatic background pulls at execution time):

```bash
docker pull node:24-bookworm-slim
docker pull php:8.4-cli
docker pull ruby:3.4-slim
docker pull golang:1.26-bookworm
```

Verify Docker access and images:

```bash
docker images --format "{{.Repository}}:{{.Tag}}\t{{.Size}}"
```

## 11. Starting the FastAPI Server

```bash
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Interactive OpenAPI docs are available at `http://127.0.0.1:8001/docs` while running (recommended port `8001` when running alongside `backend/` on port `8000`).

## 12. API Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Service banner (`{"message": "Local Compiler Engine is running"}`) |
| `GET` | `/health` | Basic liveness health check (`{"status": "healthy", "service": "compiler-engine"}`) |
| `GET` | `/health/workers` | Deep worker health check (Docker daemon reachability, operational languages, queue stats) |
| `GET` | `/languages` | Operational language list (all `8` when verified images are present locally) |
| `GET` | `/queue/status` | In-process queue depth, active slots, and retained job metrics |
| `GET` | `/metrics` | Structured JSON execution/latency/failure telemetry (or Prometheus text with `?format=prometheus`) |
| `POST` | `/execute` | Synchronous compile and execute in isolated Docker sandbox |
| `POST` | `/execute/async` | Submit asynchronous execution job (`202 Accepted` with `job_id`) |
| `GET` | `/executions/{job_id}` | Poll asynchronous job status (`queued` / `running` / `completed` / `failed`) |
| `POST` | `/execute/batch` | Execute a bounded batch (`1..10`) of requests with optional `fail_fast` |
| `POST` | `/debug` | Sandboxed Python `bdb` scripted breakpoint/variable inspection MVP |

- **Additional Language Evaluation (`4.C`)**: Evaluated **Rust**, **TypeScript**, **Kotlin**, and **C#** (`.NET`). Deferred from MVP due to large container footprints (`1–2 GB+` toolchains), slow cold AOT/VM compilation budgets relative to `5–8s` interactive ceilings (`rustc`/`kotlinc`/`dotnet restore` offline package caches), and TypeScript/Node transpilation pipeline scope.
- **Debugging Scope (`4.H`)**: Non-interactive Python `bdb` line-breakpoint variable tracing (`POST /debug`) executes inside the standard `--network none --read-only` sandbox; interactive multi-language WebSocket DAP/GDB/PTY debugging remains post-MVP (`gcc:14` does not ship `gdb`).
- **Queue Architecture (`4.B` / `4.G`)**: Chose a direct Docker + in-process `ThreadPoolExecutor` / `BoundedSemaphore(4)` queue (`MAX_QUEUE_DEPTH=32`) over Judge0 + Redis to eliminate multi-container broker overhead and keep local & CI workflows zero-dependency; horizontal multi-replica scaling later requires Redis behind the `ExecutionJobQueue` abstraction.

### `ExecutionRequest` Constraints

Single-file and multi-file modes are mutually exclusive:

- **Shared**:
  - `language` (`str`, required): `min_length=1`, `max_length=50`, non-whitespace.
  - `stdin` (`Optional[str]`, default `""`): `max_length=1048576` (1 MiB chars).
- **Single-file mode**:
  - `source_code` (`str`, required): `min_length=1`, `max_length=1048576` (1 MiB chars), non-whitespace.
  - `files` and `entry_point` must be omitted (`None`). Extra top-level client fields are ignored (`extra="ignore"`) for legacy compatibility and never stored on the schema or passed to execution.
- **Multi-file mode**:
  - `entry_point` (`str`, required): relative POSIX path matching one submitted file and the language's entry rules (Python `.py`; C `.c`; C++ `.cpp`/`.cc`/`.cxx`; Java `.java` matching package/public-class rules; JS `.js`/`.mjs`/`.cjs`; PHP `.php`; Ruby `.rb`; Go `.go`).
  - `files` (`list[ProjectFile]`, required, `1..32` files): each `{ "path": str, "content": str }` (`ProjectFile` uses `extra="forbid"`, and unsupported top-level fields are rejected with `422` in multi-file mode).
  - **Size & depth bounds**: `<= 32` files, `<= 1,048,576` UTF-8 bytes per file, `<= 4,194,304` UTF-8 bytes total, `<= 240` UTF-8 path bytes, directory depth `<= 5`.
  - **Path security & portable comparison rules**: relative POSIX `/` paths only; compares full paths, intermediate directories, file/directory prefixes, leaf names, and reserved names (`__codespacce_build__`, `.git`, `.hg`, `.svn`, Windows DOS devices) using a centralized `NFC -> casefold -> NFC` key without rewriting valid spellings. Protects against case and NFC/NFD collisions (not visual Unicode homoglyphs/confusables or every host-OS edge case), as well as traversal, backslashes, `C:` drives, UNC `//`, NUL/control chars, empty/trailing `/` segments, and leading `-` segments.
  - **Language-specific multi-file rules**: Java verifies optional `package` path consistency and `public class` filename match (compiled via `javac -d /workspace/__codespacce_build__`, executed via `java -cp`); Go supports same-directory `.go` files or root `go.mod` offline packages (`module` + `go` directives only; external `require`/`replace`/`toolchain` rejected); JS `package.json` allows pure metadata only (`scripts`/dependencies rejected).

### Error HTTP Status Codes

- `400 Bad Request`: Unsupported language (`{"detail": "Currently supported languages: Python, C, C++, Java, JavaScript, PHP, Ruby, Go"}`).
- `422 Unprocessable Entity`: Invalid JSON, mixed/missing request modes, invalid project paths/limits/collisions, incompatible `entry_point`, or fields exceeding bounds.

## 13. Request Examples

### Python with `stdin`

```bash
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{
    "language": "python",
    "source_code": "name = input()\nprint(\"Hello\", name)",
    "stdin": "Neel\n"
  }'
```

### C++

```bash
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{
    "language": "cpp",
    "source_code": "#include <iostream>\nint main(){ int x; std::cin >> x; std::cout << x * 2; }",
    "stdin": "21\n"
  }'
```

### Java

```bash
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{
    "language": "java",
    "source_code": "public class Main { public static void main(String[] args) { System.out.println(\"Hello\"); } }",
    "stdin": ""
  }'
```

### JavaScript / PHP / Ruby / Go (requires local runtime image)

```bash
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{"language": "javascript", "source_code": "console.log(\"Hello\")", "stdin": ""}'

curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{"language": "php", "source_code": "<?php echo \"Hello\\n\";", "stdin": ""}'

curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{"language": "ruby", "source_code": "puts \"Hello\"", "stdin": ""}'

curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{"language": "go", "source_code": "package main\nimport \"fmt\"\nfunc main(){ fmt.Println(\"Hello\") }", "stdin": ""}'
```

### Multi-File Project Examples (`POST /execute`)

```bash
# Python nested package
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{
    "language": "python",
    "entry_point": "main.py",
    "files": [
      {"path": "main.py", "content": "from modules.math_utils import add\nprint(add(5, 3))"},
      {"path": "modules/__init__.py", "content": ""},
      {"path": "modules/math_utils.py", "content": "def add(a, b): return a + b"}
    ],
    "stdin": ""
  }'

# C multi-file translation units + header
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{
    "language": "c",
    "entry_point": "main.c",
    "files": [
      {"path": "main.c", "content": "#include <stdio.h>\n#include \"math_utils.h\"\nint main(){ printf(\"%d\\n\", add(5, 3)); }"},
      {"path": "math_utils.h", "content": "int add(int a, int b);"},
      {"path": "math_utils.c", "content": "int add(int a, int b){ return a + b; }"}
    ],
    "stdin": ""
  }'

# Packaged Java classes
curl -s -X POST http://127.0.0.1:8001/execute \
  -H "Content-Type: application/json" \
  -d '{
    "language": "java",
    "entry_point": "src/com/example/Main.java",
    "files": [
      {"path": "src/com/example/Main.java", "content": "package com.example;\nimport com.example.utils.Calc;\npublic class Main { public static void main(String[] a){ System.out.println(Calc.add(5,3)); } }"},
      {"path": "src/com/example/utils/Calc.java", "content": "package com.example.utils;\npublic class Calc { public static int add(int a,int b){ return a+b; } }"}
    ],
    "stdin": ""
  }'
```

## 14. Response Examples

### Accepted

```json
{
  "status": "accepted",
  "stdout": "Hello Neel\n",
  "stderr": "",
  "compile_output": "",
  "time": 0.242,
  "memory": null
}
```

### Compilation Error

```json
{
  "status": "compilation_error",
  "stdout": "",
  "stderr": "",
  "compile_output": "main.c:1:11: error: expected declaration specifiers or '...' before '{' token\n    1 | int main( { return 0; }\n      |           ^\n",
  "time": 0.35,
  "memory": null
}
```

### Runtime Error

```json
{
  "status": "runtime_error",
  "stdout": "",
  "stderr": "Aborted (core dumped)\n",
  "compile_output": "",
  "time": 0.62,
  "memory": null
}
```

### Time Limit Exceeded

```json
{
  "status": "time_limit_exceeded",
  "stdout": "",
  "stderr": "Execution time limit exceeded",
  "compile_output": "",
  "time": 5.0,
  "memory": null
}
```

## 15. Execution Statuses

| Status | Meaning | `time` | `memory` |
| :--- | :--- | :--- | :--- |
| `accepted` | Program compiled (if applicable) and exited with code `0` | Elapsed seconds (float) | `null` |
| `compilation_error` | Compiler exited non-zero (excluding Docker codes `125`/`126`/`127`) | Elapsed seconds (float) | `null` |
| `runtime_error` | Program exited with any non-zero exit code (including `10`) or crashed/OOM | Elapsed seconds (float) | `null` |
| `time_limit_exceeded` | Execution (or compile+execution combined) exceeded deadline | `5.0`, `8.0`, or `50.0` | `null` |
| `docker_unavailable` | `docker` CLI missing or daemon unreachable | `null` | `null` |
| `internal_error` | Missing runtime image, Docker permission/config error, invocation failure (`125`/`126`/`127`), queue busy, or unexpected exception | `null` | `null` |

`memory` is always returned as `null` because per-container peak memory is not metered.

## 16. Compilation and Runtime Errors

- C, C++, and Go compile in a dedicated container (`-compile`) before running in a second container (`-run`), matching Java (`javac`/`java`).
- Compilation failure is determined solely from the compiler invocation's return code—never via a reserved exit code—so valid user programs returning exit code `10` are accurately classified as `runtime_error` with `compile_output == ""`.
- Docker invocation failures (`125`/`126`/`127` on compile or Python/JS/PHP/Ruby, `125` on compiled run) are classified strictly via `_docker_invocation_error_result`: unreachable daemon (`docker_unavailable`), missing local image (`internal_error`: `"Runtime image for <Language> is not installed locally."`), permission failures, invalid configuration, and generic invocation failures with socket/host-path sanitization.
- `stdout`, `stderr`, and `compile_output` are read incrementally via bounded binary pipes (`16 KiB` chunks, `1,048,576` bytes max retained per stream while draining excess output to EOF), decoded once with UTF-8 replacement (`errors="replace"`), and truncated to `262,144` characters (`...[output truncated]`). `ExecutionRequest` `source_code` and `stdin` `max_length` limits (`1,048,576`) are measured in characters rather than encoded UTF-8 bytes (`SEC-06`).

## 17. Resource Limits

- **Memory + Swap**: `--memory 256m --memory-swap 256m` (Python, C, C++, JavaScript, PHP, Ruby) and `--memory 512m --memory-swap 512m` (Java, Go), preventing swap spillover.
- **CPU**: `--cpus 1`.
- **Processes/Threads**: `--pids-limit 64`.
- **Temporary Storage**: `--tmpfs /tmp:rw,nosuid,nodev,size=64m` (`size=128m` for Go compile+run with ephemeral `GOCACHE=/tmp/go-build`, `TMPDIR=/tmp`, `GOTMPDIR=/tmp`, `HOME=/tmp`; isolated per container and wiped on `--rm`).
- **Concurrency**: `threading.BoundedSemaphore(4)` limits active executions to 4 concurrent requests (`30s` acquire wait timeout).

## 18. Docker Security Model

Every container invocation applies:

- `--rm` (auto-removal on container exit)
- `--pull never` (never downloads unapproved images implicitly during execution)
- `--log-driver none` (disables redundant Docker daemon `json-file` log copies while preserving attached stdout/stderr)
- `--network none` (network disabled)
- `--read-only` (root filesystem read-only; only `/tmp` tmpfs and `/workspace` bind mount are writable)
- `--cap-drop ALL` (zero Linux capabilities)
- `--security-opt no-new-privileges` (`NoNewPrivs: 1`)
- `--user <host_uid>:<host_gid>` (non-root execution)
- `--mount type=bind,src=<workdir>,dst=/workspace` (isolated per-request temporary directory only)
- Unique container names (`compiler-<uuid>` for Python; `compiler-<uuid>-compile` and `compiler-<uuid>-run` for compiled languages)

## 19. Timeout Behavior

- **Python, JavaScript, PHP, Ruby**: `5s` total timeout.
- **C / C++**: `5s` shared deadline across compile + run.
- **Java**: `8s` shared deadline across compile + run.
- **Go**: `50s` shared compile+run execution budget (`go build` + `/workspace/main`). Request stages operate sequentially: validation (pre-admission) -> semaphore admission (`<= 30s`) -> workspace materialization (`~0.06ms` median) -> compile+run execution (`<= 5/8/50s` via `time.perf_counter()` / `time.monotonic()`) -> post-timeout Docker cleanup (`3s` budget) + worker-thread joins (`<= 2s` per alive thread) -> host workspace teardown. Because validation, materialization, thread joins, and host teardown sit outside the `5/8/50s` execution clock, the `44s / 47s / 89s` figure is a stage-sum estimate rather than a single global wall-clock hard cap; future Phase 2B backend proxy `httpx` read timeouts should allow `>= 95s` (assuming Go shares the same endpoint).
- Before the run stage begins, remaining time is computed as `deadline - time.perf_counter()`. If `<= 0`, the run container is never launched and `time_limit_exceeded` is returned immediately.
- When `subprocess.TimeoutExpired` fires (or stream joins exceed the monotonic deadline), `_kill_container_best_effort` runs `docker kill <active_container>` (`timeout=3`), terminates the local CLI process group (`SIGKILL`), joins bounded reader/writer threads, and closes owned pipes without masking the `time_limit_exceeded` response.

## 20. Measured Benchmarks (1 Warm-Up + 5 Runs)

Single-file (`Hello 5`) vs Multi-file (`add(5, 3)`):

| Language | Single-File Wall (Min / Med / Max) | Multi-File Wall (Min / Med / Max) | Workspace Materialization (Median) |
| :--- | :--- | :--- | :--- |
| `python` | `0.518s / 0.568s / 0.569s` | `0.265s / 0.265s / 0.266s` | `0.067ms` |
| `c` | `1.135s / 1.136s / 1.186s` | `0.530s / 0.581s / 0.581s` | `0.098ms` |
| `cpp` | `1.938s / 1.989s / 2.039s` | `0.881s / 0.931s / 0.932s` | `0.093ms` |
| `java` | `3.298s / 3.349s / 3.400s` | `1.332s / 1.332s / 1.382s` | `0.061ms` |
| `javascript` | `0.568s / 0.569s / 0.669s` | `0.265s / 0.265s / 0.265s` | `0.052ms` |
| `php` | `0.518s / 0.568s / 0.569s` | `0.265s / 0.265s / 0.265s` | `0.056ms` |
| `ruby` | `0.668s / 0.668s / 0.669s` | `0.315s / 0.315s / 0.316s` | `0.054ms` |
| `go` | `33.353s / 33.806s / 34.145s` | `12.055s / 12.206s / 12.358s` | `0.059ms` |

*(Timeout cleanup overhead: `0.275s` single-file Python, `0.114s` multi-file Python.)*

## 21. Running Unit and Docker Integration Tests

Unit tests use `FakePopen` and deterministic local fixtures (`212` tests, no Docker required):

```bash
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. .venv/bin/python -m pytest tests -v -p no:cacheprovider -m "not docker"
```

Real Docker integration, Phase 8A security, load burst, and cross-service E2E tests require a running Docker daemon and all seven verified images (`python:3.13-slim`, `gcc:14`, `eclipse-temurin:21-jdk`, `node:24-bookworm-slim`, `php:8.4-cli`, `ruby:3.4-slim`, `golang:1.26-bookworm`; `100` tests):

```bash
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. .venv/bin/python -m pytest tests -v -p no:cacheprovider -m docker
```

Run the complete compiler test suite (`312` tests across unit + Docker integration):

```bash
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. .venv/bin/python -m pytest tests -v -p no:cacheprovider
```

## 22. Security Hardening & Residual Limitations (Phase 8A)

- **API output capture vs container peak memory telemetry**: Host pipe retention is capped at `1,048,576` bytes (`1 MiB`) per stream and `262,144` chars returned (`MAX_OUTPUT_CHARS`), while container runtime RAM is capped at `256m`/`512m` with `--memory-swap` equal to `--memory`. Peak container memory (`memory` in KiB) is sampled non-intrusively via host cgroup v2 (`memory.peak`) when running real Docker containers.
- **Internal proxy authentication & per-user quotas (`SEC-01`)**: Standalone Compiler Engine enforces `X-Compiler-Internal-Token` when `COMPILER_INTERNAL_TOKEN` is set. Authenticated Backend (`:8000`) routes under `/compiler/*` enforce JWT `get_current_user`, project ownership, per-user rate/concurrency limits (`429`), and a `95s` `httpx` timeout forwarding to `:8001`.
- **Pre-parse HTTP JSON body cap (`MF-007`) & legacy UTF-8 byte limits (`SEC-06`)**: `MaxBodySizeMiddleware` enforces a strict `16 MiB` (`COMPILER_MAX_REQUEST_BODY_BYTES`) ASGI request-body cap before JSON parsing (`413` on oversized `Content-Length` or chunked streams; `400` on invalid headers), and `ExecutionRequest` enforces strict `1 MiB` UTF-8 byte caps on single-file `source_code` and `stdin`.
- **Read-only `/workspace` & bounded build quotas (`SEC-03`, `MF-004`)**: Source workspaces mount read-only (`COMPILER_READONLY_WORKSPACE=true`), compiled stages isolate outputs into `/workspace/__codespacce_build__` (capped at `32 MiB` / `256` files, non-symlink verified, and mounted read-only during `-run`), and sandbox UID falls back to `65534:65534` if the host/API process runs as UID `0`.
- **Startup orphan recovery (`SEC-05`) & digest metadata (`SEC-07`)**: Containers receive `com.codespacce.*` ownership labels and `lifespan` runs `reconcile_orphans()` safely on startup; `LANGUAGE_REGISTRY` records `linux/amd64` `docker_digest` pins (verifiable via `COMPILER_VERIFY_IMAGE_DIGESTS=true`) and `requirements.txt` pins exact tested versions.
- **Docker socket trust boundary (`SEC-02`)**: Containerized `Dockerfile.compiler` invoking `/var/run/docker.sock` still requires dedicated worker-host or rootless Docker isolation for untrusted multi-tenant production clusters.
- **Two-container startup overhead & single-process concurrency**: Compiled languages incur two `docker run` invocations within the shared deadline, and `BoundedSemaphore(4)` applies per Uvicorn worker (`--workers 1`).

## 23. Troubleshooting

- **`status: "docker_unavailable"`**: Ensure Docker Engine is running (`sudo systemctl start docker`) and your user is in the `docker` group (`groups`, or `sudo usermod -aG docker $USER` and re-login).
- **Missing image errors (`status: "internal_error"`)**: Execution runs with `--pull never`. Ensure the core images (`python:3.13-slim`, `gcc:14`, `eclipse-temurin:21-jdk`) — and optionally `node:24-bookworm-slim`, `php:8.4-cli`, `ruby:3.4-slim`, `golang:1.26-bookworm` — are pulled locally.
- **`ModuleNotFoundError: No module named 'app'` when running `pytest`**: Run from the repository root (`~/coding-platform/compiler-engine`) so [pytest.ini](pytest.ini) (`pythonpath = .`) is loaded.
- **`status: "internal_error"` with busy message**: More than 4 concurrent executions blocked longer than 30 seconds waiting for an execution slot; retry after active requests finish.
