# Brand colors (tiket.com)

Source of truth for color in this repo. The values live as `--brand*` tokens in
`assets/styles.css`; use the tokens, never hard-code the hex.

| Token | Hex | Use |
|---|---|---|
| `--brand` | `#007bff` | Primary blue: buttons, active borders, highlights |
| `--brand-bg` | `#f8f9fd` | Main content area background |
| `--brand-white` | `#ffffff` | Cards, sidebar |
| `--brand-text` | `#303135` | Headings, body text |
| `--brand-text-2` | `#71747d` | Labels, placeholders |
| `--brand-border` | `#e8eaee` | Dividers, card borders |
| `--brand-yellow` | `#FFCD00` | tiket.com logo only |
| `--brand-error` | `#dc2626` | Delete / destructive button |

## Rules for future updates

- Every solid button is `--brand` blue with white text (`.btn`, `.btn.primary`).
  Ghost and icon buttons stay transparent with a neutral label.
- Destructive buttons use `--brand-error`, not blue.
- Yellow is for the logo only, not for UI controls.
- New tools reuse `.btn` from `assets/styles.css` rather than defining their own button color.
- Keep light and dark mode both working: check a change in each.
- Toggles, sliders, progress, focus rings and hover accents all use `--brand` (`--focus-ring` aliases it). No other blue.
