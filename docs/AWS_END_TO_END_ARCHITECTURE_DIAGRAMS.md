# CodeSpacce — Complete End-to-End AWS Architecture Diagrams (All 3 Cases)

- **Audited Baseline Codebase:** `integration/all-developers` (`f06af6b`)
- **Companion Guidance Document:** [AWS_CLOUD_USAGE_GUIDE.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/docs/AWS_CLOUD_USAGE_GUIDE.md)
- **Scope:** Full end-to-end architecture visualization showing **Developer Browser -> Edge/DNS/CDN -> Frontend -> Backend Auth/CRUD/GitHub/Sharing/Exports -> Database/Cache/S3/Secrets -> Compiler Execution Engine & Ephemeral Containers -> External OAuth/GitHub/SMTP -> CI/CD & Monitoring** across **all 3 AWS approaches**, plus the **Current Local State** and **End-to-End Request Lifecycle**.

---

## 0. Baseline Reference: Current Local Repository State (`f06af6b`)

Why cloud deployment first requires resolving P0 integration gaps in [INTEGRATION_GAP_REPORT.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/audit/INTEGRATION_GAP_REPORT.md):

```mermaid
flowchart LR
    U["Developer Browser - Vite :5173"] -->|"/auth/* Connected"| BE["FastAPI Backend :8000"]
    U -.->|"localStorage Only - No Bearer Token"| LS["Browser localStorage - proj-* / file-*"]
    U -.->|"PUT /workspace/files/:id -> 404"| BE
    U -.->|"Direct Unauth POST :8001/execute"| COMP["Compiler Engine :8001"]
    U -.->|"Node Simulated Mock"| MOCK["In-Browser JS Mock"]
    BE -->|"SQLAlchemy / Alembic - Stopped :5432"| PG[("Local Postgres 16")]
    BE -.-|"Unmounted RuntimeError Stubs"| D4["Dev 4 Modules - GitHub / Exports / Sharing"]
    COMP -.->|"Blocked Docker / Windows POSIX Fail"| DK["7 Language Runtime Containers"]
```

---

## Case 1 — AWS EC2 + Docker Compose ("Lift-and-Shift MVP / Demo Architecture")

Complete end-to-end topology splitting **App Host EC2** (Frontend Nginx + Backend FastAPI `:8000`) from an **Isolated Compiler EC2** (`:8001` Docker host), backed by **RDS PostgreSQL**, **Amazon S3**, **SES**, **Secrets Manager**, and **CloudWatch**.

```mermaid
flowchart TB
    subgraph CLIENT["End-User & Developer Clients"]
        BR["User Browser - Monaco IDE + React 19"]
        GHUSER["Developer Git Push / PR"]
    end

    subgraph DNS_EDGE["AWS Edge & TLS Termination"]
        R53["Amazon Route 53 DNS"]
        ACM["AWS Certificate Manager TLS"]
        ALB["Application Load Balancer HTTPS :443"]
    end

    subgraph VPC["Amazon VPC - 10.0.0.0/16"]
        subgraph PUB_NET["App Tier Subnet - Security Group SG-APP"]
            EC2_APP["App EC2 Instance - Ubuntu Linux"]
            NGINX["Container: Frontend Nginx Dist :80"]
            API["Container: Backend FastAPI :8000\nAuth + Projects + Folders + Files\n+ Mounted Dev 4 + Compiler Proxy"]
            EC2_APP --> NGINX
            EC2_APP --> API
        end

        subgraph COMP_NET["Isolated Sandbox Subnet - Security Group SG-COMPILER"]
            EC2_COMP["Compiler EC2 Instance - Restricted IAM"]
            COMP_API["Compiler FastAPI Engine :8001"]
            DK_SOCK["Host Docker Engine + Disk Quota"]
            SANDBOX["Ephemeral Sandboxes --network none\nPy 3.13 / GCC 14 / JDK 21 / Node 24\nPHP 8.4 / Ruby 3.4 / Go 1.26"]
            EC2_COMP --> COMP_API --> DK_SOCK --> SANDBOX
        end

        subgraph DATA_NET["Private Data Subnet - SG-DATA"]
            RDS[("Amazon RDS PostgreSQL 16\nUsers + AuthSessions + OTPs\nProjects + Folders + Files + ShareLinks\nGitHubConnections + RepoLinks")]
        end
    end

    subgraph AWS_SHARED["AWS Managed Storage, Security, Email & Registry"]
        S3[("Amazon S3\nZIP Exports + DB pg_dump Backups")]
        SM["AWS Secrets Manager + KMS\nJWT / Fernet / OAuth / DB Secrets"]
        SES["Amazon SES\nOTP & Password Reset Emails"]
        ECR["Amazon ECR\nApp & 7 Compiler Base Images"]
        CW["Amazon CloudWatch\nContainer Logs + Health Alarms"]
    end

    subgraph EXT["External OAuth & Git Providers"]
        GOOG["Google OAuth 2.0 / OIDC"]
        GH["GitHub OAuth & Git Data APIs"]
        GHA["GitHub Actions CI/CD Runner"]
    end

    BR -->|"HTTPS :443"| R53 --> ALB
    ACM -.-> ALB
    ALB -->|"/* Static Routes"| NGINX
    ALB -->|"/api/* Auth, CRUD, Compiler Proxy"| API

    API -->|"SG-APP Only -> :8001/execute"| COMP_API
    API -->|"TCP :5432 TLS"| RDS
    API -->|"boto3 Put/Get Presigned ZIP"| S3
    API -->|"Fetch Secrets at Boot"| SM
    API -->|"SMTP :587 TLS"| SES
    API <-->|"Verify ID Token / State Cookie"| GOOG
    API <-->|"Encrypted PAT REST/Git Sync"| GH
    SES -->|"OTP / Reset Email"| BR

    ECR -->|"Pull Cached Images"| EC2_APP
    ECR -->|"Pull Cached 7 Language Images"| EC2_COMP
    EC2_APP -->|"Logs & Metrics"| CW
    EC2_COMP -->|"Container/Timeout Metrics"| CW

    GHUSER --> GHA -->|"Build & Push Images + SSH/SSM Deploy"| ECR
```

---

## Case 2 — AWS Managed Cloud-Native Hybrid ("Recommended Balanced Production")

Complete end-to-end production topology using **S3 + CloudFront** for zero-server Monaco asset delivery, **ECS Fargate** for serverless API compute, **Auto-Scaling ECS-on-EC2 Compiler Workers** for safe Docker isolation, **RDS Multi-AZ**, **ElastiCache Redis**, **Secrets Manager + KMS**, **SES**, **ECR**, and **WAF**.

```mermaid
flowchart TB
    subgraph USERS["Users & Browsers"]
        USER["Developer Browser - CodeSpacce Monaco IDE"]
        INBOX["User Email Client"]
    end

    subgraph EDGE["AWS Global Edge & Security Perimeter"]
        R53["Amazon Route 53\napp.codespacce.dev & api.codespacce.dev"]
        WAF["AWS WAF - Rate & OWASP Rules"]
        CF["Amazon CloudFront CDN + ACM TLS"]
        S3_WEB[("Amazon S3 Bucket\nVite Built SPA + Monaco Workers Dist")]
    end

    subgraph VPC["Amazon VPC - Multi-AZ"]
        subgraph PUB_SUB["Public Subnets AZ-A / AZ-B"]
            ALB_PUB["Public Application Load Balancer HTTPS :443"]
            NAT["NAT Gateways - Controlled Outbound Only"]
        end

        subgraph APP_SUB["Private App Subnet - ECS Fargate"]
            FARGATE["ECS Fargate Service - Auto Scaling 2..10\nFastAPI Backend :8000\nAuth + Dev 2 CRUD + Dev 4 GitHub/Sharing/Exports\n+ /compiler/execute Authenticated Proxy"]
        end

        subgraph SANDBOX_SUB["Isolated Compiler Subnet - No Public IP / Minimal IAM"]
            ALB_INT["Internal ALB\nhttp://compiler.internal:8001"]
            ECS_EC2["ECS-on-EC2 Worker ASG Linux Hosts"]
            COMP_SVC["Compiler FastAPI Container :8001"]
            SANDBOX_CON["Hardened Execution Containers\n--read-only --network none --cap-drop ALL\n--pids-limit 64 --user 1000:1000"]
            ALB_INT --> ECS_EC2 --> COMP_SVC --> SANDBOX_CON
        end

        subgraph DATA_SUB["Private Data & Cache Subnets"]
            RDS[("Amazon RDS PostgreSQL 16 Multi-AZ\nPrimary + Standby + Automated Snapshots")]
            REDIS[("Amazon ElastiCache Redis\nHTTP Rate Limits + Session/OTP Throttles")]
        end
    end

    subgraph SHARED_AWS["AWS Security, Object Storage, Registry & Ops"]
        S3_DATA[("Amazon S3 Private Bucket\nLarge Code Files + Streaming ZIP Exports")]
        SM["AWS Secrets Manager\nDB / JWT / Google / GitHub / SMTP Keys"]
        KMS["AWS KMS CMK\nTokenCrypto Envelope + EBS/RDS/S3 Keys"]
        SES["Amazon SES\nVerified Domain DKIM/SPF SMTP"]
        ECR["Amazon ECR Private Registry\nBackend, Compiler & 7 Language Runtimes"]
        CW["CloudWatch Logs, Dashboards & SNS Alerts"]
    end

    subgraph EXT_CICD["External Identity, GitHub & GitOps Pipeline"]
        GOOGLE["Google OAuth 2.0 / OIDC"]
        GITHUB["GitHub OAuth & Repository APIs"]
        CI["GitHub Actions + IAM OIDC Role\nTests -> Build -> Push ECR -> Rollout ECS"]
    end

    USER --> R53 --> WAF --> CF
    CF -->|"Static SPA & Monaco Chunks"| S3_WEB
    CF -->|"/api/* API Origin"| ALB_PUB --> FARGATE

    FARGATE -->|"JWT Checked + Per-User Limit"| ALB_INT
    FARGATE -->|"TLS SQLAlchemy Pool :5432"| RDS
    FARGATE -->|"Rate Limits & Locks :6379"| REDIS
    FARGATE -->|"boto3 Presigned Downloads/Uploads"| S3_DATA
    FARGATE -->|"Task Env Secret Injection"| SM
    SM -.-> KMS
    FARGATE -->|"Send OTP & Reset Mail via VPC/NAT"| SES --> INBOX
    FARGATE <-->|"OAuth Callbacks & Repo Sync via NAT"| GITHUB
    FARGATE <-->|"Google ID Token Verification via NAT"| GOOGLE

    ECR -->|"Image Pulls"| FARGATE
    ECR -->|"Fast Cached Runtime Pulls"| ECS_EC2
    FARGATE -->|"JSON App & Audit Logs"| CW
    ECS_EC2 -->|"Execution Metrics & Timeouts"| CW

    CI -->|"OIDC AssumeRole - Zero Static Keys"| ECR
    CI -->|"Deploy Frontend Sync"| S3_WEB
    CI -->|"Update ECS Task Definitions"| FARGATE
    CI -->|"Update Compiler Worker ASG/ECS"| ECS_EC2
```

---

## Case 3 — Enterprise AWS EKS + Async Queue + Micro-VM Sandboxing ("Institutional / High-Scale")

Complete end-to-end enterprise architecture using **Amazon EKS**, **Karpenter**, **SQS/Redis async compilation dispatch**, **Kata/Firecracker/Sysbox sandboxed pods**, **Aurora PostgreSQL**, **Amazon Bedrock AI Assistant**, and full GitOps/Telemetry.

```mermaid
flowchart TB
    subgraph CLIENTS["Students, Instructors & Developer Teams"]
        BROWSER["Browser Clients - Multi-Tab IDE + Live Problem Diagnostics"]
    end

    subgraph EDGE["Global CDN & Security Layer"]
        R53["Route 53 + AWS Shield"]
        WAF["AWS WAF Managed Rules + Bot Control"]
        CF["CloudFront CDN + ACM TLS"]
        S3_SPA[("S3 Static Origin\nReact 19 + Monaco")]
    end

    subgraph EKS["Amazon EKS Cluster - Kubernetes Multi-AZ"]
        ING["AWS Load Balancer Controller Ingress"]

        subgraph SYS_POOL["Core API & Worker NodeGroup - Managed EC2"]
            BE_PODS["Backend API Pods :8000 HPA\nAuth + Projects + RBAC Sharing\n+ GitHub Sync + ZIP Stream + Job Submit"]
            DISPATCH_PODS["Async Result & GitHub Sync Workers"]
            AI_SVC["AI Hint Gateway Endpoint /ai/assist"]
        end

        subgraph SANDBOX_POOL["Tainted Sandbox NodeGroup - Karpenter Nitro Nodes"]
            COMP_PODS["Compiler Worker Pods - SQS Consumer\nSysbox / Kata Firecracker / gVisor Runtime"]
            EXEC_VMS["Kernel-Isolated Ephemeral Micro-VMs\n8 Languages + Multi-File Workspaces\nPeak RSS Memory + CPU/Time Telemetry"]
            COMP_PODS --> EXEC_VMS
        end

        subgraph OBS_PODS["In-Cluster Observability"]
            OTEL["OpenTelemetry Collector + Prometheus"]
        end
    end

    subgraph DATA_QUEUE["Enterprise Data, Async Messaging & AI"]
        AURORA[("Amazon Aurora PostgreSQL Cluster\nWriter Node + Auto-Scaling Read Replicas\n+ FileVersions + ExecutionHistory + AuditLogs")]
        REDIS_C[("ElastiCache Redis Cluster\nRate Limit + Job Status Cache + Session")]
        SQS["Amazon SQS + DLQ\nAsync Code Execution Queue"]
        S3_ENT[("Amazon S3 Versioned + KMS\nProject Snapshots, ZIPs & Backups")]
        SM_KMS["AWS Secrets Manager + KMS Auto-Rotation"]
        SES_ENT["Amazon SES"]
        BEDROCK["Amazon Bedrock\nManaged LLM Explanations & Hints"]
        ECR_ENT["Amazon ECR Cross-Region Replication"]
    end

    subgraph EXT["External SaaS & GitOps Delivery"]
        OAUTH_GH["Google OAuth & GitHub REST/Git APIs"]
        ARGO_CI["GitHub Actions OIDC -> ECR -> Helm / ArgoCD"]
        CLOUDWATCH["Amazon CloudWatch + Managed Grafana + PagerDuty/SNS"]
    end

    BROWSER --> R53 --> WAF --> CF
    CF --> S3_SPA
    CF -->|"HTTPS API & Status Polling / WebSockets"| ING
    ING --> BE_PODS
    ING --> AI_SVC

    BE_PODS -->|"Enqueue Execution Job - 202 job_id"| SQS
    SQS -->|"Long-Poll Jobs & Scale Karpenter"| COMP_PODS
    COMP_PODS -->|"Write Status, Exit Code, RSS Memory"| REDIS_C
    BE_PODS <-->|"Read/Write Core, RBAC & History"| AURORA
    BE_PODS <-->|"Throttle, Cache & Poll Result"| REDIS_C
    BE_PODS -->|"Object Blobs & ZIP Presign"| S3_ENT
    BE_PODS -->|"Email OTP / Reset"| SES_ENT
    BE_PODS -->|"Read Secrets / KMS Encrypt"| SM_KMS
    BE_PODS <-->|"OAuth + Git Push/Pull"| OAUTH_GH

    AI_SVC -->|"IAM InvokeModel - Replaces UI Stub"| BEDROCK
    BE_PODS --> OTEL
    COMP_PODS --> OTEL
    OTEL --> CLOUDWATCH

    ECR_ENT --> SYS_POOL
    ECR_ENT --> SANDBOX_POOL
    ARGO_CI --> ECR_ENT
    ARGO_CI --> EKS
```

---

## 4. End-to-End Request Lifecycle Sequence (AWS Target Flow)

How Login, Workspace Load, Cloud `Ctrl+S`, Authenticated Compilation, and GitHub/ZIP Export execute end-to-end once AWS Case 2 (and `P0-01..P0-07`) are wired:

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer Browser
    participant CF as CloudFront / S3
    participant API as Backend API :8000 (Fargate/EC2)
    participant DB as RDS PostgreSQL + S3
    participant Redis as ElastiCache Redis
    participant Comp as Compiler Worker :8001 (EC2 Docker)
    participant Ext as GitHub / Google / SES

    Dev->>CF: Load App & Monaco Chunks (HTTPS)
    CF-->>Dev: React SPA + Assets (Brotli Cached)

    Dev->>API: POST /auth/login or /auth/google/callback
    API->>Redis: Check IP/Account Rate Limit
    API->>DB: Verify User & Create AuthSession
    API-->>Dev: Access JWT + HttpOnly Refresh Cookie

    Dev->>API: GET /projects & GET /projects/{id}/files (Bearer JWT)
    API->>DB: Check ProjectMember RBAC + Fetch Files
    API-->>Dev: Real Cloud Project Tree + ETag Version

    Dev->>API: Ctrl+S -> PATCH /projects/{id}/files/{id} (If-Match ETag)
    API->>DB: Validate file_security + Update Version + Audit Log
    API-->>Dev: 200 Saved + New ETag ("All changes saved to cloud")

    Dev->>API: Run Code -> POST /compiler/execute (Bearer JWT)
    API->>Redis: Check Per-User Execution Quota
    API->>Comp: Internal VPC POST :8001/execute (Single or Multi-File)
    Comp-->>API: Ephemeral Docker Result (stdout, stderr, time, memory, status)
    API->>DB: Record execution_history
    API-->>Dev: Normalized Execution Response

    Dev->>API: GET /projects/{id}/export or POST /projects/{id}/github/push
    API->>DB: Decrypt Fernet GitHub Token (KMS-backed key) / Stream Files
    API->>Ext: Git Data API Tree + Commit + Ref Update
    API-->>Dev: Streaming ZIP or Synced Commit SHA
```
