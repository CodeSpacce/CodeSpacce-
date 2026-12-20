---
name: project-sharing
description: >-
  Design and verify CodeSpacce project share links, memberships, invitations,
  role-based access control, token hashing, and revocation/expiry rules.
---

# Project Sharing Skill

Use for share links, invitations, membership and role-based collaboration.

- Define roles and permissions before implementing UI.
- Enforce authorization on every read/write/download endpoint.
- Use cryptographically random share tokens; store only a secure hash where feasible.
- Support revocation and expiry if required by product requirements.
- Avoid leaking project existence to unauthorized users.
- Define concurrent editing and conflict behaviour; do not imply live co-editing without a real concurrency protocol.
- Test owner/editor/viewer, cross-user access, expiry and revocation.
