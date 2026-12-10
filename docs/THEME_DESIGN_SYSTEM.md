# Theme Design System

Light mode is the default. `ThemeProvider` applies `theme-light` or
`theme-dark` to the document root and persists the selection as
`codespacce-theme`. `ThemeToggle` is available on authentication pages and in
the workspace header.

## Light tokens

- Main background: `#F5F5F2`
- Surface: `#FFFFFF`
- Elevated surface: `#E8E8E5`
- Border: `#DDDDD8`
- Text: `#222222`
- Secondary text: `#777777`

## Dark tokens

- Main background: `#202020`
- Surface: `#292929`
- Input/elevated surface: `#353535`
- Border: `#414141`
- Text: `#F5F5F5`
- Secondary text: `#AAAAAA`

Tokens are defined in `src/styles/index.css` and consumed by the graphite
Tailwind color aliases. The interface avoids colored gradients and uses neutral
borders, restrained shadows, and consistent rounded controls.
