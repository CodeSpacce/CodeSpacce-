# Phase 2 Design System

## Direction

The interface uses a dark graphite palette based on the supplied workspace
references: neutral surfaces, restrained borders, muted blue actions, and
monospace code content. The visual language is deliberately quiet so the code
surface remains the focus.

## Tokens

Tokens are centralized in `src/styles/index.css` and mirrored where useful in
`tailwind.config.js`.

| Token | Value | Use |
| --- | --- | --- |
| `--bg-main` | `#171A21` | Page and application background |
| `--bg-secondary` | `#1E232B` | Auth form and navigation surfaces |
| `--bg-panel` | `#252B34` | Panels and cards |
| `--bg-elevated` | `#2C333D` | Menus, controls, active surfaces |
| `--border` | `#363E49` | Dividers and control borders |
| `--text-primary` | `#E6EAF0` | Headings and primary content |
| `--text-secondary` | `#9AA4B2` | Supporting content |
| `--text-muted` | `#707B89` | Labels and inactive states |
| `--accent` | `#7896B5` | Primary action and selected states |
| `--accent-strong` | `#90ADCA` | Hover and emphasis |
| `--success` | `#7EAA8A` | Successful registration state |
| `--error` | `#C77D83` | Reserved validation/error state |

The token layer is ready for a future light theme by adding a light-theme
selector that overrides the same variable names. The initial application stays
dark by default.

## Typography and spacing

- UI text uses Inter with a system sans-serif fallback.
- Code and editor metadata use JetBrains Mono with a system monospace fallback.
- Body text is generally 12–14px; headings use a restrained 24–36px scale.
- Controls use 6px rounding; larger cards and dialogs may use 10px rounding.
- Borders are preferred over heavy shadows. Shadows are limited to menus and the
  floating assistant panel.
- Tailwind utilities provide layout and spacing; CSS variables provide semantic
  colors and future theme values.

## Responsive rules

- Authentication is a 60:40 split on large screens and stacks vertically below
  the `lg` breakpoint.
- The workspace keeps the language rail on desktop and exposes it as a compact
  drawer on mobile.
- Editor and compiler panels stack below the `lg` breakpoint.
- Header menu labels collapse on smaller screens while icon actions remain
  available.
- The AI button remains fixed but its panel is width-constrained to the viewport.

## Accessibility baseline

- Form controls have visible focus styling.
- Password visibility and AI controls have accessible labels.
- OTP boxes are individually labelled and support keyboard traversal, delete,
  and paste.
- Disabled backend actions are visibly muted and labelled with their current
  API/demo status.
