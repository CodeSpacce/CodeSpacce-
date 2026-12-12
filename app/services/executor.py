import os
import uuid
import time
import subprocess
import tempfile


def is_docker_unavailable(result):
    error = result.stderr.lower()

    docker_errors = [
        "cannot connect to the docker daemon",
        "is the docker daemon running",
        "error during connect",
        "failed to connect to the docker api"
    ]

    return result.returncode == 125 and any(
        message in error for message in docker_errors
    )


def docker_unavailable_result():
    return {
        "status": "docker_unavailable",
        "stdout": "",
        "stderr": "Docker service is unavailable. Please try again later.",
        "compile_output": "",
        "time": None,
        "memory": None
    }


def execute_python(source_code, stdin=""):
    execution_id = str(uuid.uuid4())

    with tempfile.TemporaryDirectory(prefix="compiler_") as workdir:
        source_path = os.path.join(workdir, "main.py")

        with open(source_path, "w", encoding="utf-8") as file:
            file.write(source_code)

        command = [
            "docker", "run", "--rm", "-i",
            "--name", f"compiler-{execution_id}",
            "--network", "none",
            "--memory", "256m",
            "--cpus", "1",
            "--pids-limit", "64",
            "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m",
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--user", f"{os.getuid()}:{os.getgid()}",
            "--mount", f"type=bind,src={workdir},dst=/workspace",
            "--workdir", "/workspace",
            "python:3.13-slim",
            "python", "main.py"
        ]

        start_time = time.perf_counter()

        try:
            result = subprocess.run(
                command,
                input=stdin,
                capture_output=True,
                text=True,
                timeout=5
            )

            elapsed_time = round(time.perf_counter() - start_time, 3)

            if is_docker_unavailable(result):
                return docker_unavailable_result()

            return {
                "status": "accepted" if result.returncode == 0 else "runtime_error",
                "stdout": result.stdout,
                "stderr": result.stderr,
                "compile_output": "",
                "time": elapsed_time,
                "memory": None
            }

        except subprocess.TimeoutExpired:
            subprocess.run(
                ["docker", "kill", f"compiler-{execution_id}"],
                capture_output=True,
                timeout=3
            )

            return {
                "status": "time_limit_exceeded",
                "stdout": "",
                "stderr": "Execution time limit exceeded",
                "compile_output": "",
                "time": 5.0,
                "memory": None
            }

        except FileNotFoundError:
            return docker_unavailable_result()

        except Exception as error:
            return {
                "status": "internal_error",
                "stdout": "",
                "stderr": str(error),
                "compile_output": "",
                "time": None,
                "memory": None
            }


def _build_docker_command(container_name, memory, workdir, image, command):
    return [
        "docker", "run", "--rm", "-i",
        "--name", container_name,
        "--network", "none",
        "--memory", memory,
        "--cpus", "1",
        "--pids-limit", "64",
        "--read-only",
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--user", f"{os.getuid()}:{os.getgid()}",
        "--mount", f"type=bind,src={workdir},dst=/workspace",
        "--workdir", "/workspace",
        image,
        *command,
    ]


def _kill_container_best_effort(container_name):
    try:
        subprocess.run(
            ["docker", "kill", container_name],
            capture_output=True,
            timeout=3,
        )
    except Exception:
        pass


def _execute_compiled(
    source_code,
    stdin,
    source_filename,
    image,
    memory,
    compile_command,
    run_command,
    timeout_seconds,
):
    execution_id = str(uuid.uuid4())
    compile_container = f"compiler-{execution_id}-compile"
    run_container = f"compiler-{execution_id}-run"

    with tempfile.TemporaryDirectory(prefix="compiler_") as workdir:
        source_path = os.path.join(workdir, source_filename)

        with open(source_path, "w", encoding="utf-8") as file:
            file.write(source_code)

        compile_docker_command = _build_docker_command(
            compile_container, memory, workdir, image, compile_command
        )
        run_docker_command = _build_docker_command(
            run_container, memory, workdir, image, run_command
        )

        start_time = time.perf_counter()
        deadline = start_time + timeout_seconds
        active_container = None

        try:
            compile_timeout = deadline - time.perf_counter()
            if compile_timeout <= 0:
                raise subprocess.TimeoutExpired(compile_docker_command, timeout_seconds)

            active_container = compile_container
            compile_result = subprocess.run(
                compile_docker_command,
                input="",
                capture_output=True,
                text=True,
                timeout=compile_timeout,
            )
            active_container = None

            if is_docker_unavailable(compile_result):
                return docker_unavailable_result()

            if compile_result.returncode in (125, 126, 127):
                diagnostic = (
                    compile_result.stderr
                    or compile_result.stdout
                    or f"Docker compilation invocation failed with exit code {compile_result.returncode}"
                )
                return {
                    "status": "internal_error",
                    "stdout": "",
                    "stderr": diagnostic,
                    "compile_output": "",
                    "time": None,
                    "memory": None,
                }

            if compile_result.returncode != 0:
                elapsed_time = round(time.perf_counter() - start_time, 3)
                compile_output = compile_result.stderr or compile_result.stdout
                if compile_result.stderr and compile_result.stdout:
                    separator = "" if compile_result.stderr.endswith("\n") else "\n"
                    compile_output = (
                        f"{compile_result.stderr}{separator}{compile_result.stdout}"
                    )

                return {
                    "status": "compilation_error",
                    "stdout": "",
                    "stderr": "",
                    "compile_output": compile_output,
                    "time": elapsed_time,
                    "memory": None,
                }

            remaining_timeout = deadline - time.perf_counter()
            if remaining_timeout <= 0:
                raise subprocess.TimeoutExpired(run_docker_command, timeout_seconds)

            active_container = run_container
            run_result = subprocess.run(
                run_docker_command,
                input=stdin,
                capture_output=True,
                text=True,
                timeout=remaining_timeout,
            )
            active_container = None

            elapsed_time = round(time.perf_counter() - start_time, 3)

            if is_docker_unavailable(run_result):
                return docker_unavailable_result()

            return {
                "status": "accepted" if run_result.returncode == 0 else "runtime_error",
                "stdout": run_result.stdout,
                "stderr": run_result.stderr,
                "compile_output": "",
                "time": elapsed_time,
                "memory": None,
            }

        except subprocess.TimeoutExpired:
            if active_container is not None:
                _kill_container_best_effort(active_container)

            return {
                "status": "time_limit_exceeded",
                "stdout": "",
                "stderr": "Execution time limit exceeded",
                "compile_output": "",
                "time": float(timeout_seconds),
                "memory": None,
            }

        except FileNotFoundError:
            return docker_unavailable_result()

        except Exception as error:
            return {
                "status": "internal_error",
                "stdout": "",
                "stderr": str(error),
                "compile_output": "",
                "time": None,
                "memory": None,
            }


def execute_c(source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename="main.c",
        image="gcc:14",
        memory="256m",
        compile_command=["gcc", "main.c", "-O2", "-o", "main"],
        run_command=["sh", "-c", "./main"],
        timeout_seconds=5,
    )


def execute_cpp(source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename="main.cpp",
        image="gcc:14",
        memory="256m",
        compile_command=["g++", "main.cpp", "-O2", "-o", "main"],
        run_command=["sh", "-c", "./main"],
        timeout_seconds=5,
    )


def execute_java(source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename="Main.java",
        image="eclipse-temurin:21-jdk",
        memory="512m",
        compile_command=["javac", "Main.java"],
        run_command=["java", "Main"],
        timeout_seconds=8,
    )
