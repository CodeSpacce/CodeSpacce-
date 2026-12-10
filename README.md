# CodeSpacce-

## Repository status

CodeSpacce is an online multi-language coding workspace. Phase 2 establishes a
runnable React frontend foundation on the `frontend` branch.

See [docs/FRONTEND_PHASE_1.md](docs/FRONTEND_PHASE_1.md) for the repository
audit, proposed architecture, setup plan, dependencies, and implementation
roadmap.

## Frontend setup

Requirements: Node.js 20+ and npm.

```powershell
npm install
npm run dev
```

Useful validation commands:

```powershell
npm run lint
npm run build
npm run preview
```

The Phase 2 frontend is intentionally a mock UI foundation. Authentication,
OTP delivery, code execution, cloud saving, GitHub synchronization, and AI
responses are not connected to backend services yet.

Light mode is the default theme and can be switched from the auth pages or
workspace header. The choice persists across refreshes. Demo login credentials
and the OTP code are documented in [FRONTEND_TEST_CREDENTIALS.md](docs/FRONTEND_TEST_CREDENTIALS.md).

Routes currently available:

- `/login`
- `/register`
- `/verify-otp`
- `/register-success`
- `/workspace`

See [docs/PHASE_2_DESIGN_SYSTEM.md](docs/PHASE_2_DESIGN_SYSTEM.md) and
[docs/PHASE_2_COMPONENTS.md](docs/PHASE_2_COMPONENTS.md) for the design system,
component architecture, and integration notes.

Authentication details are documented in [AUTHENTICATION_IMPLEMENTATION.md](docs/AUTHENTICATION_IMPLEMENTATION.md),
and theme tokens are documented in [THEME_DESIGN_SYSTEM.md](docs/THEME_DESIGN_SYSTEM.md).
