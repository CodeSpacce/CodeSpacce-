# Architecture Decision Records (ADR) and Iteration Log

Record accepted decisions only. Proposed choices remain proposals until reviewed.

## Decision index
- ADR-0001: Documentation-first workflow — ACCEPTED.
- ADR-0002: GitHub integration architecture — PENDING.
- ADR-0003: File/project storage ownership — PENDING.
- ADR-0004: Sharing roles and authorization — PENDING.
- ADR-0005: GitHub OAuth vs GitHub App — PENDING.
- ADR-0006: Developer 4 Antigravity environment, RTK, Ponytail, and MCP governance — ACCEPTED.

---

## ADR-0001 — Documentation-first engineering workflow
- **Status:** ACCEPTED
- **Date:** 2026-12-20
- **Context:** Multiple developers are building frontend, backend, compiler and collaboration modules concurrently.
- **Decision:** Inspect before editing; plan and agree contracts; make small changes; test; review; update registers.
- **Consequences:** More upfront discovery, fewer duplicate systems and integration surprises.

## ADR-0006 — Developer 4 Antigravity environment, RTK, Ponytail, and MCP governance
- **Status:** ACCEPTED
- **Date:** 2026-12-20
- **Owners/reviewers:** Developer 4
- **Context and problem:** Setting up Developer 4's engineering environment on Kubuntu + Antigravity while preserving `main` and unmerged teammate branches (`origin/Backend`, `origin/frontend-final`, `origin/compiler-execution-engine`).
- **Decision:**
  1. Integrate `developer4-engineering-kit` files into `developer-4` and add YAML frontmatter to `.agents/skills/*/SKILL.md` plus project-specific skills (`security-review`, `integration-testing`, `database-migrations`).
  2. Install RTK (`v1.4.0`) via SHA-256-verified official installer with telemetry disabled, and initialize `.agents/plugins/rtk/` without overwriting `AGENTS.md` or `.agents/rules/`.
  3. Install only Ponytail's portable `.agents/skills/ponytail/SKILL.md` (MIT) without unsupported hooks or plugins.
  4. Keep `.agents/mcp_config.example.json` disabled and untracked/unactivated in `~/.gemini/config/mcp_config.json` until explicit user authorization and read-only credentials are provided.
  5. Defer creating a root `.gitignore` file on `developer-4` (keeping `.gitignore.agent-tools.example`) to avoid merge conflicts with `.gitignore` files already present on `origin/compiler-execution-engine` and `origin/frontend-final`.
- **Security/privacy implications:** Zero credentials committed; RTK telemetry disabled; MCP servers remain inactive until explicitly authorized.
- **Consequences/trade-offs:** GitHub MCP, PostgreSQL MCP, and CodeRabbit PR tools remain inactive until the user authorizes tokens/sign-in; `rtk` requires restarting Antigravity for hook activation.

## ADR template
### ADR-NNNN — Title
- **Status:** PROPOSED / ACCEPTED / REJECTED / SUPERSEDED
- **Date:**
- **Owners/reviewers:**
- **Context and problem:**
- **Options considered:**
- **Decision:**
- **Security/privacy implications:**
- **Consequences/trade-offs:**
- **Related tasks/PRs:**

## Iteration log
### 2026-12-20 — Developer 4 engineering setup and repository audit
- **Goal:** Establish Developer 4's Antigravity configuration, skills, RTK/Ponytail tooling, MCP safety posture, and verified repository memory on branch `developer-4`.
- **Changes:** Merged engineering kit; added Antigravity frontmatter to 4 kit skills; added `security-review`, `integration-testing`, and `database-migrations` skills; installed RTK `1.4.0` (`.agents/plugins/rtk/`); staged Ponytail portable skill (`.agents/skills/ponytail/SKILL.md`); updated `AGENTS.md`, `MEMORY.md`, `PENDING.md`, `PLANNING.md`, `DECISIONS.md`, and `WORKFLOWS.md`.
- **Tests and evidence:** Verified `git status`, `git branch`, skill frontmatter/JSON validity, RTK version (`1.4.0`) and plugin files. `pytest` not run (not installed in system Python 3.14; no application source files modified).
- **Decision references:** ADR-0001, ADR-0006.
- **Risks / follow-ups:** `origin/Backend` and `origin/frontend-final` are unmerged into `main`/`developer-4`; Python `.venv` with `pytest` and explicit MCP authorizations remain pending.
