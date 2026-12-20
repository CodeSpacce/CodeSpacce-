---
name: database-migrations
description: >-
  Coordinate schema changes and Alembic migrations with Developer 2 for
  CodeSpacce PostgreSQL/SQLAlchemy models without causing ownership conflicts or
  unsafe production migrations.
---

# Database Migrations Skill

Use whenever a Developer 4 feature (GitHub connections, repository links, share tokens, project memberships) may require database tables or column changes.

## Rules and Steps

1. **Confirm ownership first**:
   - Developer 2 owns the shared database foundation (`origin/Backend` uses SQLAlchemy 2.0 + PostgreSQL + Alembic under `backend/alembic/`).
   - Inspect existing models (`user`, `auth_session`, `project`, `folder`, `file` in `origin/Backend` once merged) before proposing new tables or columns.
   - Obtain Developer 2's review and approval before creating or altering Alembic revisions.
2. **Design safe migrations**:
   - Keep schema changes additive and backward-compatible where possible.
   - Include working `upgrade()` and `downgrade()` paths.
   - Never store plaintext OAuth/PAT tokens or raw share secrets without approved encryption/hashing.
3. **Verification**:
   - Never run destructive migrations or production database commands without explicit user approval.
   - Test migrations against a disposable local/test database and verify transaction rollback behavior on multi-step operations.
