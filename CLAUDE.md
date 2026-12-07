# Toolbox

Static site, no build. Every tool in this repo follows one standard. Read this
file and `BRAND.md` before adding or changing a tool.

## Standard for every tool

The UI is [Fluid Functionalism](https://www.fluidfunctionalism.com/) (tokens,
surface and shadow ladders, motion tiers, fluid hover), reimplemented in vanilla
CSS and JS in `assets/`. Never restyle it per tool.

1. **Start from `_template/`.** `cp -r _template my-tool`. The folder name is the URL.
2. **Use the shared stylesheet** `../assets/styles.css` and its components
   (`.card`, `.btn`, `.input`, `.dropzone`, `.segmented`, `.switch-row`,
   `.badge`, `.callout`, `.table-frame`, `.progress`, `.crumb`, `.theme-toggle`).
   A tool's own `tool.css` holds layout only. No new colors, shadows or easing.
3. **Use tokens, not values.** Colors, spacing roles, shadows (`--shadow-*`) and
   motion (`--spring-*`, `--exit-*`) come from `assets/styles.css`.
4. **Brand blue buttons.** Solid buttons are `--brand` (`#007bff`) with white
   text; ghost buttons stay neutral; destructive uses `--brand-error`. Details in `BRAND.md`.
5. **Keep the page frame from the template:** back crumb, `.masthead` with
   `<h1>`, one sentence of description, the light/system/dark `.theme-toggle`,
   and the Fluid Functionalism footnote. Call `initTheme()` from `assets/theme.js`.
6. **Hover on lists and grids** uses `createFluidHover` from
   `assets/fluid-hover.js` (rows opt in with `data-fluid-item`).
7. **Fonts:** Inter only. **Copy:** English, short, plain.
8. **Runs in the browser, nothing uploaded.** No backend, no build, no npm
   install, no CDN `<script>`. Third-party libraries are vendored in `vendor/`.
9. **Accessible:** real `<button>` and `<label>`, visible focus, respects
   `prefers-reduced-motion`.
10. **Register it** with one entry in `tools.json`, add a row to the Tools table
    in `README.md`, and keep this list in sync if the standard changes.
11. **Check both light and dark mode, and a narrow (mobile) width,** after any UI change.

## Existing tools

`bulk-rename/`, `gif-webp-optimizer/`, `caesium-web/` are reference
implementations. When unsure how to build something, copy how they do it.
