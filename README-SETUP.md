# Developer 4 Engineering Kit

This is a documentation-first governance scaffold for the coding-platform repository.
It is intentionally repository-agnostic: merge it into the existing project after reviewing current files.

## Included
- Root engineering registers: `AGENTS.md`, `PENDING.md`, `PLANNING.md`, `MEMORY.md`, `DECISIONS.md`, `WORKFLOWS.md`
- Antigravity-compatible workspace rules, workflows and skill stubs under `.agents/`
- MCP configuration example (not activated)
- Kubuntu setup helper for RTK and Ponytail

## Safe installation
1. Back up or commit your current repository.
2. Extract this archive outside the repository first.
3. Review every file and compare with existing files. Do not overwrite existing `AGENTS.md`, README, rules or config without merging.
4. Copy the root markdown files and `.agents/` directory into the repository root.
5. Keep `.agents/mcp_config.example.json` as an example. Do not rename it to an active MCP config until you have reviewed server commands, permissions and secrets.
6. Run `bash scripts/install-agent-tools.sh` only after reviewing the script. It downloads software from the official RTK and Ponytail repositories.
7. Restart Antigravity and inspect its MCP panel.

## Important
- No source code, existing project files, credentials, MCP servers or GitHub permissions were changed by creating this kit.
- The kit does not assume the existing frontend/backend structure.
- `PENDING.md` is the source of truth for open work; `DECISIONS.md` records accepted decisions.
- Update `MEMORY.md` only with stable, verified project facts. Do not use it as a daily activity log.
