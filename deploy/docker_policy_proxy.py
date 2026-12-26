"""Fail-closed policy-enforcing Docker Socket HTTP/Upgrade proxy (SEC-02)."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from pathlib import Path
import posixpath
import re
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

logger = logging.getLogger("docker_policy_proxy")

CONTAINER_NAME_RE = re.compile(r"^compiler-[A-Za-z0-9_-]{8,80}$")
CONTAINER_ID_RE = re.compile(r"^[a-f0-9]{64}$")
VERSION_PREFIX_RE = re.compile(r"^/v\d+(?:\.\d+)?(?=/|$)")
CONTAINER_OP_RE = re.compile(
    r"^/containers/(?P<cid>[A-Za-z0-9_-]+)(?:/(?P<op>attach|start|wait|kill|json))?$"
)
IMAGE_INSPECT_RE = re.compile(r"^/images/(?P<ref>[^/]+)/json$")
SANDBOX_FALLBACK_INSPECT_RE = re.compile(
    r"^/(?:images|networks|volumes|plugins)/(?P<ref>compiler-[A-Za-z0-9_-]{8,80})(?:/json)?$"
)

ALLOWED_RUNTIME_IMAGES = frozenset(
    {
        "python:3.13-slim",
        "gcc:14",
        "eclipse-temurin:21-jdk",
        "node:24-bookworm-slim",
        "php:8.4-cli",
        "ruby:3.4-slim",
        "golang:1.26-bookworm",
    }
)
ALLOWED_MOUNT_TARGETS = frozenset({"/workspace", "/workspace/__codespacce_build__"})
ALLOWED_SECURITY_OPTS = frozenset({"no-new-privileges", "no-new-privileges:true"})
ALLOWED_NAMESPACE_MODES = frozenset({"", "private"})

MAX_HEADER_BYTES = 64 * 1024
MAX_BODY_BYTES = 2 * 1024 * 1024
MAX_MEMORY_BYTES = 512 * 1024 * 1024
MAX_PIDS_LIMIT = 64
MAX_NANO_CPUS = 1_000_000_000
MAX_TMPFS_BYTES = 128 * 1024 * 1024


class PolicyViolationError(Exception):
    """Raised when a Docker API request violates the sandbox security policy."""


class SyntheticNotFoundResponse(Exception):
    """Raised to return a safe 404 for absent compiler-* fallback lookups."""


def strip_api_version(path: str) -> str:
    stripped = VERSION_PREFIX_RE.sub("", path)
    return stripped or "/"


def _parse_tmpfs_size_bytes(spec: str) -> int | None:
    for part in spec.split(","):
        token = part.strip().lower()
        if token.startswith("size="):
            val = token[5:]
            mult = 1
            if val.endswith("k"):
                mult, val = 1024, val[:-1]
            elif val.endswith("m"):
                mult, val = 1024 * 1024, val[:-1]
            elif val.endswith("g"):
                mult, val = 1024 * 1024 * 1024, val[:-1]
            if not val.isdigit():
                return None
            return int(val) * mult
    return None


def _is_nonroot_user(user_val: Any) -> bool:
    if not isinstance(user_val, str) or not user_val.strip():
        return False
    cleaned = user_val.strip()
    parts = cleaned.split(":")
    if len(parts) > 2:
        return False
    uid_part = parts[0].strip()
    gid_part = parts[1].strip() if len(parts) == 2 else None
    if uid_part in {"0", "root"} or not uid_part.isdigit():
        return False
    if int(uid_part) <= 0:
        return False
    if gid_part is not None:
        if gid_part in {"0", "root"} or not gid_part.isdigit() or int(gid_part) <= 0:
            return False
    return True


def _is_strict_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def _validate_workspace_mount_source(src: Any) -> bool:
    if not isinstance(src, str) or not src.startswith("/tmp/compiler_") or "\x00" in src:
        return False
    if ".." in Path(src).parts:
        return False
    normalized = posixpath.normpath(src)
    if not normalized.startswith("/tmp/compiler_") or "/var/run/docker.sock" in normalized:
        return False
    # Reject symlinks inside /tmp when visible to proxy (stops symlink-to-/etc mount races)
    if os.path.lexists(normalized):
        if os.path.islink(normalized):
            return False
        parent_dir = os.path.dirname(normalized)
        if os.path.islink(parent_dir) and not parent_dir == "/tmp":
            return False
        if not os.path.realpath(normalized).startswith("/tmp/compiler_"):
            return False
    return True


def validate_container_create_payload(query: str, body: bytes) -> None:
    """Strictly validate POST /containers/create parameters against sandbox policy."""
    params = parse_qs(query, keep_blank_values=True)
    names = params.get("name", [])
    if len(names) != 1 or not CONTAINER_NAME_RE.match(names[0]):
        raise PolicyViolationError("Container name must match ^compiler-[A-Za-z0-9_-]{8,80}$")

    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise PolicyViolationError("Malformed JSON container create payload") from exc
    if not isinstance(payload, dict):
        raise PolicyViolationError("Container create payload must be a JSON object")

    image = payload.get("Image")
    if not isinstance(image, str) or image not in ALLOWED_RUNTIME_IMAGES:
        raise PolicyViolationError(f"Disallowed container image: {image!r}")

    labels = payload.get("Labels")
    if not isinstance(labels, dict) or (
        labels.get("com.codespacce.managed") != "true"
        or labels.get("com.codespacce.component") != "compiler-engine"
    ):
        raise PolicyViolationError("Missing required CodeSpacce management labels")

    if not _is_nonroot_user(payload.get("User")):
        raise PolicyViolationError("Execution containers must run as explicit non-root numeric UID/GID")

    if payload.get("Volumes"):
        raise PolicyViolationError("Top-level container Volumes must be empty")
    if payload.get("WorkingDir") not in (None, "/workspace"):
        raise PolicyViolationError("WorkingDir must be '/workspace'")
    for env_entry in payload.get("Env") or []:
        if not isinstance(env_entry, str) or env_entry.startswith(("DOCKER_HOST=", "LD_PRELOAD=")):
            raise PolicyViolationError("Disallowed environment variable inside sandbox")

    hc = payload.get("HostConfig")
    if not isinstance(hc, dict):
        raise PolicyViolationError("HostConfig must be provided")

    if hc.get("Privileged"):
        raise PolicyViolationError("Privileged containers are strictly forbidden")
    if hc.get("NetworkMode") != "none":
        raise PolicyViolationError("NetworkMode must be 'none'")
    if hc.get("ReadonlyRootfs") is not True:
        raise PolicyViolationError("ReadonlyRootfs must be true")
    if hc.get("OomKillDisable"):
        raise PolicyViolationError("OomKillDisable must not be enabled")
    if hc.get("VolumesFrom") or hc.get("ExtraHosts") or hc.get("Dns") or hc.get("CgroupParent"):
        raise PolicyViolationError("Disallowed HostConfig escape/network override")

    for ns_key in ("PidMode", "IpcMode", "UsernsMode", "UTSMode", "CgroupnsMode"):
        mode_val = hc.get(ns_key) or ""
        if not isinstance(mode_val, str) or mode_val not in ALLOWED_NAMESPACE_MODES:
            raise PolicyViolationError(f"Disallowed {ns_key}: {mode_val!r}")

    if hc.get("CapAdd"):
        raise PolicyViolationError("CapAdd must be empty")
    cap_drop = hc.get("CapDrop")
    if not isinstance(cap_drop, list) or "ALL" not in cap_drop:
        raise PolicyViolationError("CapDrop must include 'ALL'")

    sec_opts = hc.get("SecurityOpt")
    if not isinstance(sec_opts, list) or not any(opt in ALLOWED_SECURITY_OPTS for opt in sec_opts):
        raise PolicyViolationError("SecurityOpt must enforce no-new-privileges")
    for opt in sec_opts:
        if not isinstance(opt, str) or opt not in ALLOWED_SECURITY_OPTS:
            raise PolicyViolationError(f"Disallowed SecurityOpt: {opt!r}")

    if hc.get("Devices") or hc.get("DeviceCgroupRules"):
        raise PolicyViolationError("Host device passthrough is strictly forbidden")
    if hc.get("GroupAdd"):
        raise PolicyViolationError("HostConfig.GroupAdd is forbidden")
    if hc.get("Sysctls"):
        raise PolicyViolationError("HostConfig.Sysctls overrides are forbidden")
    if hc.get("Links") or hc.get("PortBindings") or hc.get("PublishAllPorts"):
        raise PolicyViolationError("Network port publishing and container links are forbidden")
    if hc.get("MaskedPaths") is not None or hc.get("ReadonlyPaths") is not None:
        raise PolicyViolationError("Custom MaskedPaths/ReadonlyPaths overrides are forbidden")
    if hc.get("Binds"):
        raise PolicyViolationError("Legacy HostConfig.Binds are forbidden; use scoped Mounts")

    mounts = hc.get("Mounts")
    if not isinstance(mounts, list) or not mounts or len(mounts) > 2:
        raise PolicyViolationError("Mounts must contain 1-2 scoped /tmp/compiler_* bind mounts")
    for mount in mounts:
        if not isinstance(mount, dict):
            raise PolicyViolationError("Invalid mount specification")
        if mount.get("Type") != "bind":
            raise PolicyViolationError("Only bind mounts into /tmp/compiler_* are permitted")
        if mount.get("Target") not in ALLOWED_MOUNT_TARGETS:
            raise PolicyViolationError(f"Disallowed mount target: {mount.get('Target')!r}")
        if not _validate_workspace_mount_source(mount.get("Source")):
            raise PolicyViolationError(f"Disallowed mount source: {mount.get('Source')!r}")
        bind_opts = mount.get("BindOptions")
        if isinstance(bind_opts, dict) and bind_opts.get("Propagation") not in (None, "", "rprivate", "private"):
            raise PolicyViolationError("Disallowed bind mount propagation")

    tmpfs = hc.get("Tmpfs")
    if not isinstance(tmpfs, dict) or set(tmpfs.keys()) != {"/tmp"}:
        raise PolicyViolationError("Tmpfs must configure only /tmp")
    tmpfs_spec = tmpfs["/tmp"]
    if not isinstance(tmpfs_spec, str) or "nosuid" not in tmpfs_spec or "nodev" not in tmpfs_spec:
        raise PolicyViolationError("Tmpfs /tmp must include nosuid and nodev")
    tmpfs_bytes = _parse_tmpfs_size_bytes(tmpfs_spec)
    if tmpfs_bytes is None or tmpfs_bytes <= 0 or tmpfs_bytes > MAX_TMPFS_BYTES:
        raise PolicyViolationError("Tmpfs /tmp size must be bounded <= 128m")

    memory = hc.get("Memory")
    memory_swap = hc.get("MemorySwap")
    if not _is_strict_int(memory) or memory <= 0 or memory > MAX_MEMORY_BYTES:
        raise PolicyViolationError("HostConfig.Memory must be bounded <= 512 MiB")
    if not _is_strict_int(memory_swap) or memory_swap != memory:
        raise PolicyViolationError("HostConfig.MemorySwap must equal Memory (swap disabled)")

    pids_limit = hc.get("PidsLimit")
    if not _is_strict_int(pids_limit) or pids_limit <= 0 or pids_limit > MAX_PIDS_LIMIT:
        raise PolicyViolationError("HostConfig.PidsLimit must be bounded <= 64")

    nano_cpus = hc.get("NanoCpus")
    if not _is_strict_int(nano_cpus) or nano_cpus <= 0 or nano_cpus > MAX_NANO_CPUS:
        raise PolicyViolationError("HostConfig.NanoCpus must be bounded <= 1 CPU")

    log_cfg = hc.get("LogConfig")
    if isinstance(log_cfg, dict) and log_cfg.get("Type") not in (None, "none"):
        raise PolicyViolationError("LogConfig.Type must be 'none'")


def _is_managed_container_json(data: Any) -> bool:
    if not isinstance(data, dict):
        return False
    name = data.get("Name") or ""
    if not name.startswith("/compiler-"):
        return False
    cfg = data.get("Config") or {}
    labels = cfg.get("Labels") or {}
    return (
        labels.get("com.codespacce.managed") == "true"
        and labels.get("com.codespacce.component") == "compiler-engine"
    )


def _decode_chunked_body(raw: bytes) -> bytes:
    """Decode HTTP/1.1 Transfer-Encoding: chunked body bytes cleanly."""
    out = bytearray()
    pos = 0
    while pos < len(raw):
        line_end = raw.find(b"\r\n", pos)
        if line_end < 0:
            break
        size_hex = raw[pos:line_end].split(b";", 1)[0].strip()
        size = int(size_hex, 16)
        pos = line_end + 2
        if size == 0:
            break
        out.extend(raw[pos : pos + size])
        pos += size + 2
    return bytes(out)


async def _read_line(reader: asyncio.StreamReader) -> bytes:
    line = await reader.readline()
    if not line:
        raise EOFError("Unexpected EOF while reading HTTP line")
    return line


async def _read_chunked_stream(reader: asyncio.StreamReader) -> tuple[bytes, bytes]:
    raw_wire = bytearray()
    decoded = bytearray()
    while True:
        size_line = await _read_line(reader)
        raw_wire.extend(size_line)
        size_token = size_line.split(b";", 1)[0].strip()
        chunk_size = int(size_token, 16)
        if chunk_size < 0 or len(decoded) + chunk_size > MAX_BODY_BYTES:
            raise PolicyViolationError("Request chunked body exceeds policy size limit")
        if chunk_size == 0:
            while True:
                trailer = await _read_line(reader)
                raw_wire.extend(trailer)
                if trailer == b"\r\n":
                    return bytes(raw_wire), bytes(decoded)
        data = await reader.readexactly(chunk_size)
        crlf = await reader.readexactly(2)
        raw_wire.extend(data)
        raw_wire.extend(crlf)
        decoded.extend(data)


async def _read_http_headers_only(
    reader: asyncio.StreamReader,
) -> tuple[bytes, str, dict[str, str]]:
    raw_headers = bytearray()
    start_line = await reader.readline()
    if not start_line:
        raise EOFError("EOF")
    raw_headers.extend(start_line)
    start_str = start_line.decode("latin-1").rstrip("\r\n")

    headers: dict[str, str] = {}
    while True:
        line = await _read_line(reader)
        raw_headers.extend(line)
        if len(raw_headers) > MAX_HEADER_BYTES:
            raise PolicyViolationError("HTTP headers exceed maximum size")
        if line == b"\r\n":
            break
        decoded_line = line.decode("latin-1").rstrip("\r\n")
        if ":" in decoded_line:
            k, v = decoded_line.split(":", 1)
            headers[k.strip().lower()] = v.strip()

    return bytes(raw_headers), start_str, headers


async def _stream_http_body(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    headers: dict[str, str],
) -> None:
    """Stream HTTP body chunks immediately (essential for Docker POST /wait headers-first)."""
    te = headers.get("transfer-encoding", "").lower()
    if "chunked" in te:
        while True:
            size_line = await _read_line(reader)
            writer.write(size_line)
            await writer.drain()
            size_token = size_line.split(b";", 1)[0].strip()
            chunk_size = int(size_token, 16)
            if chunk_size == 0:
                while True:
                    trailer = await _read_line(reader)
                    writer.write(trailer)
                    await writer.drain()
                    if trailer == b"\r\n":
                        return
            remaining = chunk_size + 2
            while remaining > 0:
                buf = await reader.read(min(65536, remaining))
                if not buf:
                    raise EOFError("EOF mid-chunk")
                writer.write(buf)
                await writer.drain()
                remaining -= len(buf)
    elif "content-length" in headers:
        remaining = int(headers["content-length"])
        while remaining > 0:
            buf = await reader.read(min(65536, remaining))
            if not buf:
                raise EOFError("EOF mid-body")
            writer.write(buf)
            await writer.drain()
            remaining -= len(buf)
    else:
        while True:
            buf = await reader.read(65536)
            if not buf:
                return
            writer.write(buf)
            await writer.drain()


async def _read_http_message(
    reader: asyncio.StreamReader,
    *,
    is_request: bool,
    method: str = "",
) -> tuple[bytes, str, dict[str, str], bytes]:
    """Read raw start line, headers, and optional body framing."""
    raw_headers = bytearray()
    start_line = await reader.readline()
    if not start_line:
        raise EOFError("EOF")
    raw_headers.extend(start_line)
    start_str = start_line.decode("latin-1").rstrip("\r\n")

    headers: dict[str, str] = {}
    content_lengths: list[str] = []
    transfer_encodings: list[str] = []
    while True:
        line = await _read_line(reader)
        raw_headers.extend(line)
        if len(raw_headers) > MAX_HEADER_BYTES:
            raise PolicyViolationError("HTTP headers exceed maximum size")
        if line == b"\r\n":
            break
        decoded_line = line.decode("latin-1").rstrip("\r\n")
        if ":" in decoded_line:
            k, v = decoded_line.split(":", 1)
            key = k.strip().lower()
            val = v.strip()
            if is_request:
                if key == "content-length":
                    content_lengths.append(val)
                elif key == "transfer-encoding":
                    transfer_encodings.append(val.lower())
            headers[key] = val

    if is_request:
        if content_lengths and transfer_encodings:
            raise PolicyViolationError("Ambiguous Content-Length and Transfer-Encoding headers")
        if len(content_lengths) > 1:
            raise PolicyViolationError("Duplicate Content-Length headers are forbidden")
        if transfer_encodings and any(te_val != "chunked" for te_val in transfer_encodings):
            raise PolicyViolationError("Unsupported Transfer-Encoding value")

    status_code = 0
    if not is_request:
        parts = start_str.split(" ", 2)
        status_code = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 0

    raw_body = b""
    no_body_resp = not is_request and (
        method.upper() == "HEAD" or (100 <= status_code < 200) or status_code in (204, 304)
    )
    te = headers.get("transfer-encoding", "").lower()
    if not no_body_resp:
        if te == "chunked":
            raw_wire, _decoded = await _read_chunked_stream(reader)
            raw_body = raw_wire
        elif "content-length" in headers:
            cl_raw = headers["content-length"]
            if not cl_raw.isdigit():
                raise PolicyViolationError("Invalid Content-Length header")
            cl = int(cl_raw)
            if cl < 0 or cl > MAX_BODY_BYTES:
                raise PolicyViolationError("Content-Length exceeds policy size limit")
            if cl > 0:
                raw_body = await reader.readexactly(cl)
        elif not is_request:
            # Close-delimited upstream response
            raw_body = await reader.read()

    return bytes(raw_headers), start_str, headers, raw_body


class DockerPolicyBroker:
    """Validates every Docker Engine request before forwarding over Unix socket."""

    def __init__(self, unix_socket_path: str = "/var/run/docker.sock") -> None:
        self._unix_socket_path = unix_socket_path

    async def _query_upstream_json(self, path: str) -> tuple[int, Any]:
        reader, writer = await asyncio.open_unix_connection(self._unix_socket_path)
        try:
            req = (
                f"GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
            ).encode("ascii")
            writer.write(req)
            await writer.drain()
            _, start_str, headers, raw_body = await _read_http_message(
                reader, is_request=False, method="GET"
            )
            status_code = int(start_str.split(" ", 2)[1])
            body = (
                _decode_chunked_body(raw_body)
                if "chunked" in headers.get("transfer-encoding", "").lower()
                else raw_body
            )
            parsed = json.loads(body.decode("utf-8")) if body else None
            return status_code, parsed
        finally:
            writer.close()
            await writer.wait_closed()

    async def _verify_managed_container(self, cid: str, *, method: str, op: str | None) -> None:
        if not (CONTAINER_NAME_RE.match(cid) or CONTAINER_ID_RE.match(cid)):
            raise PolicyViolationError(f"Invalid sandbox container identifier: {cid!r}")
        status_code, data = await self._query_upstream_json(f"/containers/{cid}/json")
        if status_code == 404:
            # Only GET inspect / DELETE / kill cleanup need clean 404 for exited ephemeral (--rm) containers
            if (method.upper() == "GET" and op == "json") or (
                method.upper() == "POST" and op == "kill"
            ) or (method.upper() == "DELETE" and op is None):
                raise SyntheticNotFoundResponse(f"No such container: {cid}")
            raise PolicyViolationError(f"Container {cid!r} does not exist or is unmanaged")
        if status_code != 200 or not _is_managed_container_json(data):
            raise PolicyViolationError(
                f"Access denied: container {cid!r} is outside CodeSpacce managed sandbox scope"
            )

    async def check_and_rewrite_request(
        self,
        method: str,
        raw_target: str,
        headers: dict[str, str],
        raw_body: bytes,
    ) -> tuple[str, dict[str, str], bytes]:
        """Authorize request and enforce JSON policies; raises PolicyViolationError on deny."""
        if "\x00" in raw_target or "\\" in raw_target:
            raise PolicyViolationError("Invalid characters in request target")
        parsed = urlparse(raw_target)
        raw_path = parsed.path
        if ".." in raw_path or "//" in raw_path:
            raise PolicyViolationError("Path traversal segments are forbidden in request target")
        decoded_path = unquote(raw_path)
        if ".." in decoded_path or "//" in decoded_path or "\\" in decoded_path or "\x00" in decoded_path:
            raise PolicyViolationError("Encoded path traversal is forbidden in request target")
        norm_path = strip_api_version(decoded_path)
        upper_method = method.upper()

        if upper_method in {"GET", "HEAD"} and norm_path == "/_ping":
            return raw_target, headers, raw_body
        if upper_method == "GET" and norm_path == "/info":
            return raw_target, headers, raw_body

        # Read-only image metadata check scoped strictly to allowlisted images
        img_match = IMAGE_INSPECT_RE.match(norm_path)
        if upper_method == "GET" and img_match:
            img_ref = unquote(img_match.group("ref"))
            if img_ref in ALLOWED_RUNTIME_IMAGES:
                return raw_target, headers, raw_body
            # docker inspect <compiler-*> falls back to /images/<name>/json when container is absent
            if CONTAINER_NAME_RE.match(img_ref):
                raise SyntheticNotFoundResponse(f"No such image: {img_ref}")
            raise PolicyViolationError(f"Disallowed image inspect: {img_ref!r}")

        # docker inspect (without --type container) also probes /networks/<name>, /volumes/<name>, etc.
        if upper_method == "GET" and SANDBOX_FALLBACK_INSPECT_RE.match(norm_path):
            raise SyntheticNotFoundResponse(f"No such object: {norm_path}")

        # Scoped ps listing (injects label filter so unmanaged containers are never listed)
        if upper_method == "GET" and norm_path == "/containers/json":
            return raw_target, headers, raw_body

        if upper_method == "POST" and norm_path == "/containers/create":
            decoded_body = (
                _decode_chunked_body(raw_body)
                if "chunked" in headers.get("transfer-encoding", "").lower()
                else raw_body
            )
            validate_container_create_payload(parsed.query, decoded_body)
            return raw_target, headers, raw_body

        op_match = CONTAINER_OP_RE.match(norm_path)
        if op_match:
            cid = op_match.group("cid")
            op = op_match.group("op")
            if op == "attach" and upper_method == "POST":
                await self._verify_managed_container(cid, method=upper_method, op=op)
                return raw_target, headers, raw_body
            if op in {"start", "wait", "kill"} and upper_method == "POST":
                await self._verify_managed_container(cid, method=upper_method, op=op)
                return raw_target, headers, raw_body
            if op == "json" and upper_method == "GET":
                await self._verify_managed_container(cid, method=upper_method, op=op)
                return raw_target, headers, raw_body
            if op is None and upper_method == "DELETE":
                await self._verify_managed_container(cid, method=upper_method, op=op)
                return raw_target, headers, raw_body

        raise PolicyViolationError(f"Forbidden Docker API operation: {upper_method} {norm_path}")

    @staticmethod
    async def _send_error_json(writer: asyncio.StreamWriter, status_line: str, reason: str) -> None:
        payload = json.dumps({"message": reason}).encode("utf-8")
        resp = (
            f"HTTP/1.1 {status_line}\r\n"
            f"Content-Type: application/json\r\n"
            f"Connection: close\r\n"
            f"Content-Length: {len(payload)}\r\n\r\n"
        ).encode("ascii") + payload
        writer.write(resp)
        await writer.drain()

    @staticmethod
    async def _send_forbidden(writer: asyncio.StreamWriter, reason: str) -> None:
        await DockerPolicyBroker._send_error_json(writer, "403 Forbidden", reason)

    @staticmethod
    async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            while True:
                chunk = await reader.read(65536)
                if not chunk:
                    break
                writer.write(chunk)
                await writer.drain()
        except Exception:
            pass
        finally:
            try:
                if writer.can_write_eof():
                    writer.write_eof()
            except Exception:
                pass

    async def handle_client(
        self, client_reader: asyncio.StreamReader, client_writer: asyncio.StreamWriter
    ) -> None:
        upstream_reader: asyncio.StreamReader | None = None
        upstream_writer: asyncio.StreamWriter | None = None
        try:
            upstream_reader, upstream_writer = await asyncio.open_unix_connection(
                self._unix_socket_path
            )
            while True:
                try:
                    raw_req_hdr, start_str, req_headers, raw_req_body = await _read_http_message(
                        client_reader, is_request=True
                    )
                except EOFError:
                    break
                except PolicyViolationError as exc:
                    logger.warning("Blocked malformed Docker API request: %s", exc)
                    await self._send_forbidden(client_writer, str(exc))
                    break

                parts = start_str.split(" ", 2)
                if len(parts) < 3 or parts[2] not in {"HTTP/1.1", "HTTP/1.0"}:
                    await self._send_forbidden(client_writer, "Malformed HTTP request line")
                    break
                method, raw_target = parts[0], parts[1]

                try:
                    await self.check_and_rewrite_request(
                        method, raw_target, req_headers, raw_req_body
                    )
                except SyntheticNotFoundResponse as exc:
                    await self._send_error_json(client_writer, "404 Not Found", str(exc))
                    break
                except PolicyViolationError as exc:
                    logger.warning("Blocked Docker API request %s %s: %s", method, raw_target, exc)
                    await self._send_forbidden(client_writer, str(exc))
                    break

                upstream_writer.write(raw_req_hdr)
                if raw_req_body:
                    upstream_writer.write(raw_req_body)
                await upstream_writer.drain()

                norm_path = strip_api_version(unquote(urlparse(raw_target).path))
                if method.upper() == "GET" and norm_path == "/containers/json":
                    raw_resp_hdr, resp_start, resp_headers, raw_resp_body = await _read_http_message(
                        upstream_reader, is_request=False, method=method
                    )
                    resp_status = resp_start.split(" ", 2)[1] if " " in resp_start else ""
                    if resp_status == "200":
                        is_chunked = "chunked" in resp_headers.get("transfer-encoding", "").lower()
                        body_bytes = _decode_chunked_body(raw_resp_body) if is_chunked else raw_resp_body
                        try:
                            containers = json.loads(body_bytes.decode("utf-8"))
                            if isinstance(containers, list):
                                filtered = [
                                    c
                                    for c in containers
                                    if any(n.startswith("/compiler-") for n in (c.get("Names") or []))
                                    and (c.get("Labels") or {}).get("com.codespacce.managed") == "true"
                                ]
                                new_body = json.dumps(filtered).encode("utf-8")
                                rebuilt_hdr = (
                                    f"{resp_start}\r\n"
                                    f"Content-Type: application/json\r\n"
                                    f"Content-Length: {len(new_body)}\r\n\r\n"
                                ).encode("latin-1")
                                client_writer.write(rebuilt_hdr + new_body)
                                await client_writer.drain()
                                if req_headers.get("connection", "").lower() == "close":
                                    break
                                continue
                        except Exception:
                            pass
                    client_writer.write(raw_resp_hdr)
                    if raw_resp_body:
                        client_writer.write(raw_resp_body)
                    await client_writer.drain()
                    if (
                        req_headers.get("connection", "").lower() == "close"
                        or resp_headers.get("connection", "").lower() == "close"
                    ):
                        break
                    continue

                raw_resp_hdr, resp_start, resp_headers = await _read_http_headers_only(upstream_reader)
                resp_status_str = resp_start.split(" ", 2)[1] if " " in resp_start else ""
                status_code = int(resp_status_str) if resp_status_str.isdigit() else 0

                client_writer.write(raw_resp_hdr)
                await client_writer.drain()

                if status_code == 101:
                    c2u_task = asyncio.create_task(self._pipe(client_reader, upstream_writer))
                    u2u_task = asyncio.create_task(self._pipe(upstream_reader, client_writer))
                    done, pending = await asyncio.wait(
                        {c2u_task, u2u_task},
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    if u2u_task in done and c2u_task in pending:
                        # Upstream container stream reached EOF; drain briefly then close write-half
                        await asyncio.wait({c2u_task}, timeout=0.2)
                        if not c2u_task.done():
                            c2u_task.cancel()
                            await asyncio.gather(c2u_task, return_exceptions=True)
                    elif pending:
                        await asyncio.gather(*pending, return_exceptions=True)
                    break

                no_body_resp = (
                    method.upper() == "HEAD" or (100 <= status_code < 200) or status_code in (204, 304)
                )
                if not no_body_resp:
                    await _stream_http_body(upstream_reader, client_writer, resp_headers)

                if (
                    req_headers.get("connection", "").lower() == "close"
                    or resp_headers.get("connection", "").lower() == "close"
                ):
                    break
        except Exception as exc:
            logger.debug("Proxy session ended: %s", type(exc).__name__)
        finally:
            for w in (upstream_writer, client_writer):
                if w is not None:
                    try:
                        w.close()
                    except Exception:
                        pass


async def serve(
    host: str | None = None,
    port: int | None = None,
    unix_socket_path: str | None = None,
) -> None:
    bind_host = host or os.getenv("POLICY_PROXY_HOST", "0.0.0.0")
    bind_port = int(os.getenv("POLICY_PROXY_PORT", "2375")) if port is None else port
    sock_path = unix_socket_path or os.getenv("DOCKER_UNIX_SOCKET", "/var/run/docker.sock")
    broker = DockerPolicyBroker(unix_socket_path=sock_path)
    server = await asyncio.start_server(broker.handle_client, bind_host, bind_port)
    actual_port = server.sockets[0].getsockname()[1]
    print(f"POLICY_PROXY_LISTENING {actual_port}", flush=True)
    logger.info("DockerPolicyBroker listening on %s:%s -> %s", bind_host, actual_port, sock_path)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(serve())
