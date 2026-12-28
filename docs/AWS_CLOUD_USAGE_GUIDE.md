# CodeSpacce — Independent AWS Cloud Usage Guidance

- **Project:** CodeSpacce (React 19/Vite/Monaco Frontend + FastAPI `:8000` Backend & Dev 4 GitHub/Sharing/Exports + PostgreSQL 16 + FastAPI/Docker Compiler Engine `:8001`)
- **Purpose:** Standalone technical blueprint explaining **exact places to use AWS Cloud**, **which AWS services map to each module**, **3 complete deployment ways (MVP / Balanced Production / Enterprise)**, security rules, and step-by-step migration from the current repository.

---

## 1. Where CodeSpacce Should Use AWS Cloud (Service-by-Module Map)

Every component in the current monorepo maps cleanly to an AWS service, eliminating local-only bottlenecks (`localStorage`, unconfigured local SMTP, manual Docker image pulls, `.env` credential leaks, and Windows compiler incompatibilities):

| CodeSpacce Module & Current State | AWS Service(s) to Use | Exact Problem Solved on AWS | Code Change Needed in Repo |
|---|---|---|---|
| **1. Frontend SPA (`frontend/`)**<br>[frontend/Dockerfile](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/Dockerfile), `dist/` (`monaco-core` `4.07 MB`, `ts.worker` `6.96 MB`) | **Amazon S3** + **Amazon CloudFront** + **Route 53** + **ACM** | Serves multi-MB Monaco JS/worker chunks globally over edge CDN with Brotli/Gzip compression and HTTPS TLS (`443`) without Nginx server upkeep (Way 2 & 3). | Configure CloudFront custom `403`/`404` -> `/index.html` SPA rewrite; set `VITE_API_BASE_URL=https://api.<domain>` in build env. |
| **2. Core Backend API (`backend/`)**<br>[backend/Dockerfile](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/Dockerfile), FastAPI `:8000` + Dev 4 routes | **EC2** (Way 1) / **ECS Fargate** (Way 2) / **EKS** (Way 3) + **ALB** | Runs stateless Uvicorn/FastAPI APIs (`/auth/*`, `/projects/*`, `/github/*`, `/sharing/*`, `/compiler/*`) behind HTTPS Application Load Balancer with auto-scaling. | Add authenticated `POST /compiler/execute` proxy route; mount Dev 4 routers & DB repo in [backend/app/main.py](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/app/main.py). |
| **3. Compiler Engine (`app/`, `Dockerfile.compiler`)**<br>[executor.py](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/app/services/executor.py) spawns ephemeral Docker containers | **EC2 Docker Host** (Way 1) / **ECS on EC2 ASG** (Way 2) / **EKS + Sysbox/Kata** (Way 3) | **CRITICAL AWS CONSTRAINT:** AWS Lambda and AWS ECS Fargate **cannot** expose `/var/run/docker.sock` or spawn nested language containers cleanly. Compiler workers MUST run on Linux EC2-backed nodes (solves all `15` Windows POSIX test failures AND isolates untrusted code on dedicated Linux VMs!). | Set `COMPILER_SERVICE_URL` to internal private ALB/VPC DNS (`http://compiler.internal:8001`); never expose `:8001` publicly (`SEC-01`). |
| **4. Compiler Runtime & App Images**<br>3 App images + **7** Language images (`python:3.13`, `gcc:14`, `temurin:21`, `node:24`, `php:8.4`, `ruby:3.4`, `golang:1.26`) | **Amazon ECR (Elastic Container Registry)** | Pre-mirrors all 7 compiler runtime images inside your AWS region so instances pull in seconds with `@sha256` immutable digests (`SEC-07`), avoiding Docker Hub rate limits. | Replace [.github/workflows/cd.yml](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/.github/workflows/cd.yml) GHCR login/push with AWS ECR OIDC login (or mirror runtime images on AMI boot). |
| **5. Relational Database**<br>[backend/docker-compose.yml](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/docker-compose.yml) `postgres:16-alpine` | **Amazon RDS for PostgreSQL 16** (Way 1–2) or **Amazon Aurora PostgreSQL** (Way 3) | Replaces container Postgres with managed Multi-AZ HA, automated daily backups/point-in-time recovery, encrypted EBS volumes, and private VPC isolation. | Point `DATABASE_URL` secret to RDS endpoint (`postgresql+psycopg://...`); run `alembic upgrade head`. |
| **6. File Blobs, Project ZIPs & Artifacts**<br>[file.py](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/app/models/file.py) (`Text` DB) + [exports.py](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/app/routes/exports.py) | **Amazon S3** (Private Bucket + KMS Encryption + Presigned URLs) | Offloads large user files, generated project ZIP exports, and backups out of PostgreSQL rows; provides durable versioning and instant CDN/presigned downloads. | Keep lightweight file metadata in RDS; store heavy payloads/ZIP exports in S3 via `boto3` storage adapter. |
| **7. Secrets & Token Encryption Keys**<br>Currently vulnerable in [backend/.env.example](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/.env.example#L20-L21) | **AWS Secrets Manager** + **AWS KMS** | Eliminates plaintext secrets in Git/hosts: manages `JWT_SECRET_KEY`, `DATABASE_URL`, Google/GitHub OAuth `CLIENT_SECRET`, and rotates `TokenCrypto` Fernet / envelope keys via KMS. | Inject secrets via ECS/EKS Secret environment bindings or startup fetch; scrub `.env.example`. |
| **8. Email Delivery (OTP & Reset Links)**<br>[email_service.py](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/app/services/email_service.py) | **Amazon SES (Simple Email Service)** | Gives CodeSpacce reliable production SMTP credentials (`SMTP_HOST=email-smtp.<region>.amazonaws.com`, port `587`, TLS) for registration OTP verification and password resets. | Populate `SMTP_*` env vars from Secrets Manager SES SMTP credentials. |
| **9. Rate Limiting & Async Compiler Queue**<br>In-memory `BoundedSemaphore(4)` (`--workers 1` limit) | **Amazon ElastiCache (Redis)** + **Amazon SQS** (Way 2/3) | Enables global IP/account HTTP rate limiting (`slowapi` + Redis) across backend replicas and queues heavy Go/Java builds without blocking API threads. | Optional Phase-B upgrade: add Redis dependency in `backend/` and Celery/RQ worker consumer. |
| **10. Security, Logs, Monitoring & CI/CD** | **AWS WAF**, **CloudWatch**, **SNS**, **IAM OIDC** | Blocks abusive/bot traffic at CDN edge; aggregates Uvicorn + container stdout logs, CPU/RAM/`/tmp` alarms; authenticates `.github/workflows/cd.yml` via passwordless IAM OIDC. | Set structured JSON logs in Uvicorn and add CloudWatch alarms for `:8000` `5xx`, RDS storage, and compiler timeout spikes. |
| **11. AI Coding Assistant *(Optional Upgrade)***<br>Currently stubbed in [AIAssistant.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/AIAssistant.tsx#L50) | **Amazon Bedrock** | Replaces placeholder text `'UI-only placeholder...'` with real contextual code hints/explanations via IAM-authenticated LLM API (`POST /ai/hint` on `:8000`). | Add backend `/ai/assist` endpoint invoking `bedrock-runtime` when ready for Phase 2. |

---

## 2. Three Ways to Deploy & Use AWS Cloud for CodeSpacce

Choose the option matching your current stage, budget, and operational bandwidth. *(Do NOT attempt to run `app/services/executor.py` on AWS Lambda or Fargate without VM/microVM sandboxing because it invokes `/var/run/docker.sock` via CLI.)*

---

### Way 1 — AWS EC2 + Docker Compose ("Fastest Student / Demo MVP")

Run CodeSpacce's existing containers on Linux **EC2** using Docker Compose, optionally pairing with **RDS PostgreSQL** and **S3/SES**.

- **Architecture Core:**
  - **1–2 Linux EC2 instances** (Amazon Linux 2023 or Ubuntu 24.04):
    - *Recommended split:* `t3.small`/`t3.medium` App EC2 (`nginx`/`frontend`, `backend` `:8000`, `postgres` or RDS) + **separate private `t3.medium` Compiler EC2** (`compiler` `:8001` with Docker daemon + all 7 pre-pulled compiler images, reachable **only** from the App EC2 Security Group on port `8001`). *(Using a separate EC2 for compiler isolates untrusted user code execution away from DB credentials!)*
  - **ALB or Nginx + Let's Encrypt/ACM** terminates HTTPS (`443`) so Google OAuth (`COOKIE_SECURE=true`) and GitHub OAuth callbacks work identically to production.
  - **Amazon S3** stores automated `pg_dump` backups & project ZIP archives; **Amazon SES** sends OTP emails.
- **Estimated AWS Cost:** `~$25–$65 / month` (lower with AWS Free Tier `t2/t3.micro` for DB/single host during demos).
- **Pros:**
  - Zero code architecture rewrite; works directly with existing [backend/Dockerfile](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/Dockerfile), [frontend/Dockerfile](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/Dockerfile), and [Dockerfile.compiler](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/Dockerfile.compiler).
  - Solves Windows `os.killpg` / `os.O_DIRECTORY` failures immediately by running on native Linux EC2.
  - Shortest path from local broken `.bat` setup to a live HTTPS demo URL.
- **Cons:**
  - Manual OS patching and vertical-only scaling unless configured with Auto Scaling Groups.
  - Still shares a single EC2 host among concurrent executions per compiler instance (`BoundedSemaphore(4)`).
- **Best For:** Immediate **MVP Demo**, university project evaluation, and staging integration tests.

---

### Way 2 — Managed Cloud-Native Hybrid ("Recommended Balanced Production")

Split static frontend delivery, serverless backend APIs, managed PostgreSQL, and **EC2-backed auto-scaling compiler sandboxes**.

- **Architecture Core:**
  - **Edge & Frontend:** **Route 53** -> **CloudFront + WAF + ACM TLS** -> **S3 Bucket** serving built Vite SPA (`frontend/dist`), removing Frontend container server maintenance entirely.
  - **API Tier (Private Subnet):** **Application Load Balancer (ALB)** -> **Amazon ECS (AWS Fargate)** running `backend` (`:8000`) with zero EC2 management, auto-scaling `2–10` tasks across 2 AZs.
  - **Compiler Sandbox Tier (Isolated Private Subnet):** **ECS Cluster backed by EC2 Launch Type (Auto Scaling Group of `c6i.large` / `m6i.large` instances)** mounting hardened container daemon / ECR-cached runtime images. Backend Fargate calls internal ALB `http://compiler.internal:8001/execute` authenticated via VPC Security Group + shared internal service secret.
  - **Data, Cache & Security:** **RDS PostgreSQL 16 (Multi-AZ)**, **ElastiCache Redis** (global API rate limits + OTP throttling), **S3** (file blobs/ZIP exports + `pg_dump`), **Secrets Manager + KMS** (`JWT_SECRET_KEY`, `TokenCrypto` keys, OAuth creds), **Amazon SES** (SMTP), **Amazon ECR** (all 10 container images), **CloudWatch + SNS**.
- **Estimated AWS Cost:** `~$110–$240 / month` (scales down cleanly in staging with single-AZ RDS + Spot compiler EC2s `~$60/mo`).
- **Pros:**
  - **True Defense-in-Depth (`SEC-01`, `SEC-02`):** Even if malicious code compromises a compiler worker EC2, it sits inside an **isolated subnet with zero IAM roles for RDS/S3/Secrets Manager** and `--network none` on execution containers.
  - Fargate runs APIs serverlessly; S3 + CloudFront accelerates multi-MB Monaco bundles globally; RDS handles backups & failover automatically.
  - Zero Kubernetes control-plane management overhead.
- **Cons:**
  - Requires wiring Backend -> Compiler proxy + Secrets Manager/S3 integration (`P0-04`, `P0-06`, `AWS-06`).
  - Monthly baseline cost higher than single EC2 due to Multi-AZ NAT Gateways/RDS/ALB.
- **Best For:** **Public Beta & Production Launch** for real developers and classrooms.

---

### Way 3 — High-Scale EKS Microservices & Micro-VM Sandboxing ("Enterprise / Multi-Tenant Scale")

Full **Amazon EKS (Kubernetes)** architecture with **Karpenter node autoscaling**, async **SQS/Redis worker decoupling**, and **hardware/kernel-isolated compiler sandboxes (Kata / Firecracker / gVisor / Sysbox)**.

- **Architecture Core:**
  - **Edge & Frontend:** **Route 53 + AWS Shield/WAF + CloudFront + S3**.
  - **EKS Compute (`Kubernetes`):**
    - *System & API NodeGroup:* Runs `backend` (`:8000`) pods (`HorizontalPodAutoscaler` + ALB Ingress Controller), async Execution Dispatcher workers, and optional GitHub Sync/Webhook workers.
    - *Isolated Sandbox NodeGroup (Tainted + `Karpenter` Provisioned):* Dedicated bare-metal/Nitro EC2 nodes running **Sysbox / gVisor / Kata Containers (Firecracker Micro-VMs)** for Compiler Engine `:8001` worker pools—replacing shared Docker socket risks (`SEC-02`) with strong VM/user-namespace isolation per execution.
  - **Async Execution Pipeline:** Backend `:8000` enqueues compile/run jobs into **Amazon SQS / ElastiCache Redis**, returning job IDs (`202 Accepted`) to React frontend polling/WebSocket gateway (`D3-D4`/`D3-D16`), scaling workers automatically with queue depth.
  - **Data & Platform Services:** **Amazon Aurora PostgreSQL** (Reader + Writer replicas), **ElastiCache Redis Cluster**, **S3 + KMS Envelope Encryption**, **Amazon Bedrock** (AI Coding Assistant), **ECR**, **Managed Prometheus/Grafana + CloudWatch + CloudTrail**, GitHub Actions OIDC -> ArgoCD/Helm deploys.
- **Estimated AWS Cost:** `~$380–$950+ / month` (`$73/mo` EKS control plane + NAT + Aurora + multi-node pools).
- **Pros:**
  - Handles massive concurrent bursts (e.g., 500 students submitting C++/Java assignments simultaneously) via SQS + Karpenter autoscaling.
  - Resolves every `SEC-01..SEC-07` & Phase 3/4 enterprise scaling gap natively (multi-region, isolated Micro-VMs, audit compliance).
- **Cons:**
  - High engineering complexity (Helm/Terraform, Karpenter, async refactor of synchronous `:8001` contract, Kubernetes ops expertise).
- **Best For:** **Institutional / University SaaS**, coding bootcamps, and high-concurrency production scale *(Phases 3–4)*.

---

## 3. Side-by-Side Comparison Matrix

| Decision Factor | Way 1: EC2 + Docker Compose | Way 2: Hybrid ECS (Recommended) | Way 3: EKS + Micro-VM Workers |
|---|---|---|---|
| **Best Stage** | MVP / Staging / University Demo | Production Beta / SaaS Launch | Enterprise / Large Campus Scale |
| **Frontend Hosting** | Nginx container on App EC2 | S3 + CloudFront (Global CDN) | S3 + CloudFront + AWS WAF |
| **Backend API (`:8000`)** | Docker container on App EC2 | ECS Fargate Serverless | EKS Pods + HPA |
| **Compiler Sandbox (`:8001`)** | Separate EC2 Docker Host | ECS-on-EC2 Isolated Worker ASG | EKS Karpenter + Sysbox / Kata / gVisor |
| **Database** | RDS PostgreSQL (or container) | RDS PostgreSQL Multi-AZ | Aurora PostgreSQL (Writer/Reader) |
| **Storage & Exports** | EC2 EBS + S3 Backups | S3 (`boto3` + Presigned URLs) | S3 + KMS Envelope Encryption |
| **Rate Limit & Queue** | FastAPI in-memory / local | ElastiCache Redis | ElastiCache Redis + SQS Async Workers |
| **Ops Effort** | Low | Medium (No Kubernetes) | High (K8s + IaC) |
| **Blast-Radius Security** | Medium (use 2 EC2s + SGs!) | High (VPC Subnet + IAM Isolation) | Maximum (Nitro/Kata Micro-VMs) |
| **Repo Refactor Required** | Minimal (`.bat`->Compose + P0 fixes) | Moderate (P0 fixes + S3/SES/Secrets) | Major (Async SQS + K8s manifests + Micro-VMs) |

---

## 4. Essential Security Rules When Deploying CodeSpacce on AWS

1. **NEVER run Compiler Engine `:8001` on AWS Fargate or Lambda with raw `docker.sock` assumptions:** It uses `docker run` CLI subprocesses — run `:8001` ONLY inside Linux EC2 / ECS-on-EC2 / EKS worker VMs in an **isolated private subnet**.
2. **Strip Instance IAM Permissions on Compiler Worker EC2 Nodes:** Compiler EC2 instance profiles must have **ONLY `ecr:GetAuthorizationToken` / `ecr:BatchGetImage` (Read-Only for runtime images)** — **ZERO access** to Secrets Manager, S3 user buckets, or RDS!
3. **Never Expose Port `8001` to the Internet (`0.0.0.0/0`):** Only the Security Group of Backend `:8000` (and ALB -> Backend) should reach `:8001` inside the VPC.
4. **Fix [backend/.env.example](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/.env.example#L20-L21) First:** Rotate leaked GitHub OAuth credentials, store real keys in **AWS Secrets Manager**, and set `COOKIE_SECURE=true`, `FRONTEND_URL=https://app.<domain>`, `GOOGLE_REDIRECT_URI=https://api.<domain>/auth/google/callback`, `GITHUB_REDIRECT_URI=https://api.<domain>/github/callback`.
5. **Enforce Host Disk & Tmpfs Bounds (`SEC-03`):** Mount dedicated `/var/lib/codespacce-tmp` XFS/ext4 quota volumes on Compiler EC2 hosts so user programs cannot fill root EBS volumes.
6. **Complete Code P0 Integration Before Cloud Go-Live:** AWS cannot fix `localStorage`-only Frontend persistence (`P0-03`), missing Backend->Compiler proxy (`P0-04`), or unmounted Dev 4 routes (`P0-06`) — execute [PENDING_WORK_MASTER_PLAN.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/audit/PENDING_WORK_MASTER_PLAN.md) alongside AWS setup.
