# Phase 2 Components and Routes

## Component conventions

Components are grouped by responsibility:

```text
src/
├── components/
│   ├── ui/          # Button, dropdown, logo, small primitives
│   ├── auth/        # Auth layout, terms, fields, OTP
│   └── workspace/   # Header, language rail, editor, output, assistant
├── pages/
│   ├── auth/        # Login, registration, OTP, success
│   └── workspace/   # Main IDE shell
└── styles/          # Global tokens and Tailwind entry point
```

Prefer small presentational components with explicit props. Route pages own
navigation and demo flow state. Backend calls must be introduced behind a
service/adaptor boundary in a future phase; components currently do not call
endpoints.

## Routes

| Route | Screen | Current behavior |
| --- | --- | --- |
| `/login` | Sign in | Mock form navigation to workspace |
| `/register` | Create account | Mock form navigation to OTP |
| `/verify-otp` | OTP verification | Six-digit local input; any six digits continue |
| `/register-success` | Success | Mock completion with return-to-login action |
| `/workspace` | IDE foundation | Language selection, menus, tabs, and AI drawer |

## Installed dependencies

Runtime:

- `react`, `react-dom`
- `react-router-dom`
- `lucide-react`

Tooling:

- `vite`, `@vitejs/plugin-react`
- `typescript`
- `tailwindcss`, `postcss`, `autoprefixer`
- `eslint`, `@typescript-eslint/parser`, `@typescript-eslint/eslint-plugin`

Monaco Editor, Zustand, Framer Motion, and a test runner were intentionally not
added in Phase 2. Monaco and execution state belong to Phase 3; shared state is
not yet complex enough to justify Zustand; and the current foundation has no
test suite configured.

## 21st.dev integration status

The requested references were inspected through their publicly indexed 21st.dev
component pages:

- [@jahed Auth UI](https://21st.dev/?preview=%2F%40jahed%2Fcomponents%2Fauth-ui&q=register&qt=sign-in)
- [@minhxthanh OTP Input](https://21st.dev/?preview=%2F%40minhxthanh%2Fcomponents%2Fotp-input&q=otp)

The exact component source and installation workflow were not retrievable in
the available environment. The authentication UI therefore uses a local,
theme-adapted component structure inspired by the requested auth reference,
without embedding 21st.dev or falsely claiming a direct component install.

`src/components/auth/OtpInput.tsx` is the local OTP replacement. It supports
numeric input, focus movement, backspace navigation, and pasting a complete
code. It is intentionally dependency-free and marked as a frontend demo in the
OTP screen.

## Mock and deferred functionality

- Authentication buttons perform local route navigation only.
- GitHub is represented as a profile connection action; no credentials are
  requested or stored.
- File menu actions are labelled as demo/API-dependent, with backend-required
  actions disabled.
- Run/debug/compiler output, cloud saving, sharing, and GitHub sync are not
  connected.
- The editor is a visual placeholder prepared for Monaco integration.
- The AI assistant shows placeholder conversation content and sends no data.
