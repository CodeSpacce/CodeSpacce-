# CodeSpacce Production Deployment, Security & Operations Runbook

## 1. Security Architecture & Docker Socket Risk Model (`SEC-02`)

CodeSpacce executes untrusted user programs inside ephemeral per-execution Docker containers (`app/services/executor.py`).

### Defense-in-Depth Enforced Inside Execution Containers
- `--network none` (blocks IPv4 TCP/UDP, IPv6, DNS, and raw sockets)
- `--read-only` root filesystem + `:ro` `/workspace` at runtime + `:ro` `/workspace/__codespacce_build__`
- `--cap-drop ALL` (`CapEff=0000000000000000`) + `--security-opt no-new-privileges` (`NoNewPrivs=1`)
- Non-root `--user` UID/GID (`65534:65534` fallback when API runs as UID 0)
- `--pids-limit 64`, `--memory` = `--memory-swap` (swap disabled), `--cpus 1`, `--tmpfs /tmp:rw,nosuid,nodev,size=64m`
- `--pull never` + SHA-256 `linux/amd64` digest inspection (`COMPILER_VERIFY_IMAGE_DIGESTS=true`)
- `com.codespacce.*` container ownership labels and startup orphan reconciliation (`app/services/orphan_recovery.py`)
- Per-process `COMPILER_INTERNAL_TOKEN` shared-secret enforcement on `:8001` (`X-Compiler-Internal-Token`), never exposing `:8001` outside private networks

### Critical Socket Risk & Mandatory Production Mitigation
Whoever owns a rootful Docker daemon socket effectively holds root-equivalent privilege on that host. CodeSpacce therefore eliminates Docker socket access from the Application Control Plane (`backend`, `postgres`, `frontend`, OAuth/JWT secrets) and isolates execution containers onto a dedicated Worker VM.

**Implemented Production Architecture (Two-Node Control-Plane / Execution-Worker Split):**
1. **Control-Plane VM ([deploy/docker-compose.control-plane.yml](deploy/docker-compose.control-plane.yml))**:
   - Runs ONLY `nginx`, `frontend`, `backend`, and `postgres`.
   - **Zero** Docker socket mounts (`docker.sock` absent) and **zero** local compiler runtime.
   - `backend` enforces HTTP/HTTPS URL validation on `COMPILER_SERVICE_URL` in [backend/app/database/config.py](backend/app/database/config.py) (rejecting `unix://` socket paths), runs read-only (`read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`), and talks to the remote worker over HTTPS/TLS with `X-Compiler-Internal-Token`.
2. **Dedicated Isolated Execution-Worker VM ([deploy/docker-compose.worker.yml](deploy/docker-compose.worker.yml), [deploy/nginx.worker.tls.conf](deploy/nginx.worker.tls.conf), [deploy/worker-firewall.nft.example](deploy/worker-firewall.nft.example))**:
   - Contains **zero** PostgreSQL, **zero** JWT/OAuth/SMTP secrets, and **zero** public internet exposure (`worker-ingress` listens on `8443/tcp` strictly allow-listed to `CONTROL_PLANE_CIDR`, reinforced by nftables blocking cloud metadata `169.254.169.254` and DB port `5432`).
   - The FastAPI `compiler` service runs as non-root `appuser` (`10001:10001`, `cap_drop: [ALL]`) and **never** mounts `/var/run/docker.sock` directly; it talks over an internal network (`socket_net`) via `DOCKER_HOST=tcp://docker-policy-proxy:2375` ([deploy/docker_policy_proxy.py](deploy/docker_policy_proxy.py) / [deploy/Dockerfile.policy-proxy](deploy/Dockerfile.policy-proxy)).
   - Unlike URL-only proxies such as `tecnativa/docker-socket-proxy` (which cannot inspect JSON container-creation parameters), `DockerPolicyBroker` is a fail-closed HTTP/1.1 + `101 Upgrade` policy broker that strictly validates every `POST /containers/create` JSON body (`Image` allowlist, non-root numeric `User`, `NetworkMode="none"`, `ReadonlyRootfs=true`, `CapDrop` includes `"ALL"`, empty `CapAdd`/`Devices`/`Binds`/`GroupAdd`/`Sysctls`, `SecurityOpt` limited to `no-new-privileges`, `PidMode`/`IpcMode`/`UsernsMode`/`UTSMode`/`CgroupnsMode` not `"host"`, no `MaskedPaths`/`ReadonlyPaths` overrides, memory `<= 512 MiB` with swap disabled, `PidsLimit <= 64`, `NanoCpus <= 1`, `/tmp` tmpfs `nosuid,nodev <= 128m`, and `Mounts` restricted strictly to `/tmp/compiler_* -> /workspace[__codespacce_build__]`), denies `/exec`, `/build`, `/commit`, `/images/create`, `/volumes`, `/secrets`, and `/networks`, and scopes container `attach`/`start`/`wait`/`kill`/`inspect`/`DELETE` & `/containers/json` strictly to verified `com.codespacce.managed=true` `compiler-*` containers.
   - Single-host staging ([deploy/docker-compose.prod.yml](deploy/docker-compose.prod.yml)) also isolates `compiler` behind `docker-policy-proxy` using non-root `10001:10001`.
3. **Remaining Threat-Boundary Limitations & Worker VM Hardening**:
   - Even with `docker-policy-proxy` enforcing container parameters, the `compiler` container writes temporary `/tmp/compiler_*` workspaces on the Worker VM filesystem before bind-mounting them into containers, and rootful Docker on that Worker VM still executes containers under host namespaces unless Rootless Docker or hardware-isolated microVMs (`kata-runtime` / Firecracker) are enabled on the Worker VM. Running `compiler` on a **dedicated isolated Worker VM** (zero DB, zero OAuth/JWT secrets, strict firewall) ensures even a worst-case Worker VM compromise cannot reach Control-Plane secrets or PostgreSQL.

> **Rootless Docker Investigation Record (Current Kubuntu Host):**
> - **Present:** `docker-ce-rootless-extras 5:29.10.1`, `/usr/bin/rootlesskit`, `/usr/bin/dockerd-rootless.sh`, `/etc/subuid` & `/etc/subgid` (`100000:65536`), `kernel.unprivileged_userns_clone=1`, `kernel.apparmor_restrict_unprivileged_userns=0`, and `systemd --user`.
> - **Missing (Rootless NOT Enabled):** `uidmap` (`newuidmap`/`newgidmap`), `slirp4netns`, `pasta`, and `fuse-overlayfs` are not installed, `Linger=no`, and passwordless `sudo` is unavailable (`dockerd-rootless-setuptool.sh check --force` fails on missing `uidmap`). Rootless Docker is therefore **not** claimed active on this machine; production deployments must run the isolated Worker VM topology above (and optionally install `sudo apt-get install -y uidmap slirp4netns && dockerd-rootless-setuptool.sh install && sudo loginctl enable-linger <user>` on the dedicated worker VM).

## 2. TLS / HTTPS & Edge Network Hardening

Use [deploy/nginx.tls.conf](deploy/nginx.tls.conf) and [deploy/docker-compose.prod.yml](deploy/docker-compose.prod.yml):
- Only `nginx` publishes ports `80` and `443`. HTTP automatically redirects (`301`) to HTTPS.
- `postgres` (`5432`), `backend` (`8000`), and `compiler` (`8001`) sit on internal Docker networks; `:8001` is isolated on `compiler_internal` (`internal: true`).
- `COOKIE_SECURE=true` and `COOKIE_SAMESITE=lax` protect JWT refresh cookies over HTTPS.
- `nginx` enforces `client_max_body_size 16m`, `proxy_read_timeout 105s` (above `COMPILER_TIMEOUT_SECONDS=95.0`), security headers (`HSTS`, `nosniff`, `X-Frame-Options: DENY`), and `limit_req` on `/api/compiler/`.

### Internal Token Handling & Zero-Downtime Rotation
- Keep `COMPILER_INTERNAL_TOKEN` set to a high-entropy random secret (`>= 32` bytes) on **both** Control-Plane (`backend`) and Worker (`compiler`). Never run `:8001` or `:8443` with an empty token in staging/production.
- **Rotation Procedure**: Generate a new secret, deploy dual-accept or update the Worker (`docker compose -f deploy/docker-compose.worker.yml up -d --force-recreate compiler`) immediately followed by the Control Plane (`docker compose -f deploy/docker-compose.control-plane.yml up -d --force-recreate backend`), then verify `/health/workers` via `GET /api/compiler/health`.

### Worker TLS Certificate Provisioning & Renewal
- **Prerequisite Status**: [deploy/nginx.tls.conf](deploy/nginx.tls.conf) and [deploy/nginx.worker.tls.conf](deploy/nginx.worker.tls.conf) define TLS 1.2/1.3 reverse proxies, but real TLS certificates have **not** been provisioned or live-tested on this local workstation.
- Provision edge certificates (Let's Encrypt / ACME) into `${TLS_CERTS_DIR}` on the Control-Plane host and internal CA / mTLS certificates (`worker.crt`, `worker.key`) into `${WORKER_TLS_CERTS_DIR}` on the Worker VM before launch, with automated renewal (`certbot renew --deploy-hook "docker compose exec nginx nginx -s reload"`).

## 3. Health Checks, Graceful Shutdown & Persistent Logging

- **Container Healthchecks**: Both `Dockerfile.compiler` (`GET /health`) and `backend/Dockerfile` (`GET /health`) define Docker `HEALTHCHECK` probes.
- **Worker Health & Metrics**:
  - `GET /health/workers` verifies live Docker daemon responsiveness (`docker info`), operational language runtimes, active queue counts, and uptime.
  - `GET /metrics?format=prometheus` (protected by `X-Compiler-Internal-Token`) exports `codespacce_executions_total`, `codespacce_execution_duration_ms_avg`, `codespacce_execution_duration_ms_max`, `codespacce_container_memory_kb_avg`, `codespacce_active_executions`, and `codespacce_queued_jobs`.
- **Alert Thresholds**:
  - Trigger **CRITICAL** alert if `/health/workers` returns `"status": "degraded"` for >2 consecutive scrapes.
  - Trigger **WARNING** if `codespacce_queued_jobs >= 24` (75% of default `32` cap) or `internal_error` rate > 2% over 5m.
- **Graceful Shutdown**: Both `backend` and `compiler` run with `--timeout-graceful-shutdown 10` (`stop_grace_period: 15s`), and `compiler` drains in-flight `JOB_QUEUE` worker futures in its ASGI shutdown lifespan before exiting.
- **Log Retention**: Production Compose uses Docker `json-file` with `max-size` + `max-file` rotation (forwardable to Loki/CloudWatch/rsyslog).

## 4. Database Backup, Migration & Rollback Procedures

### Pre-Deploy PostgreSQL Backup
```bash
docker compose -f deploy/docker-compose.prod.yml exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-platform_user}" -Fc "${POSTGRES_DB:-coding_platform}" \
  > "backup_$(date -u +%Y%m%dT%H%M%SZ).dump"
```

### Forward Migration
```bash
docker compose -f deploy/docker-compose.prod.yml run --rm backend alembic upgrade head
```

### Rollback Procedure
1. Restore previous immutable container digests/tags (`backend`, `compiler`, `frontend`) in `deploy/docker-compose.prod.yml` and run `docker compose up -d`.
2. If schema rollback is required:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml run --rm backend alembic downgrade -1
   ```
   Or restore cleanly from snapshot using `pg_restore --clean --if-exists`.
