# Toolbox

A collection of small tools that run entirely in the browser. Static site, no
build step, no backend, no dependencies to install.

Live at `/`, each tool at its own folder — `/bulk-rename/`, and so on.

## Layout

```
index.html            the hub
tools.json            the tool list the hub reads
vercel.json           headers only
assets/
  styles.css          design tokens, components, motion — shared by every tool
  fluid-hover.js      nearest-center hover highlight
  theme.js            light / system / dark toggle
  favicon.svg
vendor/
  jszip.min.js        used by bulk-rename
_template/            starter for a new tool (never listed on the hub)
bulk-rename/
  index.html
  app.js
```

Brand colors and the button rules are in [BRAND.md](BRAND.md). The rules every
tool must follow are in [CLAUDE.md](CLAUDE.md).

Everything visual lives in `assets/styles.css`. Change a token there and every
tool follows.

## Deploy

**IMPORTANT: these files must sit at the repo root.** If your repo has a
wrapper folder, `index.html` isn't at the root and Vercel returns 404. Either
move the files up, or set Vercel → Settings → Build and Deployment → Root
Directory to the folder name.

Framework Preset should be **Other**. There is no build command and no install
step.

```bash
npm i -g vercel
vercel --prod
```

Any static host works — Netlify, Cloudflare Pages, GitHub Pages, S3.

## Run locally

Must be served over HTTP, not opened as `file://` — the pages use ES modules
and the hub `fetch`es `tools.json`.

```bash
npx serve .
# or
python3 -m http.server 8000
```

## Adding a tool

1. `cp -r _template my-tool` — the folder name becomes the URL.
2. Edit its `index.html`: title, heading, description, and the tool itself.
3. Add an entry to `tools.json`:

```json
{
  "name": "My Tool",
  "path": "my-tool/",
  "glyph": "✂",
  "description": "One sentence on what it does.",
  "tags": ["files"],
  "status": "live"
}
```

`status: "soon"` renders a dimmed, unclickable card — useful for signalling
what's planned. `glyph` is any short string or emoji.

Nothing else to wire up. The hub renders whatever `tools.json` lists.

## Components available to every tool

From `assets/styles.css`, no imports needed:

`.card` `.card-head` · `.btn` `.btn.ghost` · `.input` `.input.mono` ·
`.field-grid` with `.field.span-3/4/5/12` · `.segmented` (sliding indicator) ·
`.switch-row` + `.switch` · `.badge` `.badge.warn` · `.callout` · `.dropzone` ·
`.table-frame` + `.table-scroll` · `.progress` · `.stat-row` · `.reveal` ·
`.crumb` · `.status[data-tone]`

For hover highlighting on a list or grid:

```js
import { createFluidHover } from '../assets/fluid-hover.js';
createFluidHover(container, { axis: 'y' });   // 'x' for strips, 'xy' for grids
```

Rows opt in with a `data-fluid-item` attribute.

## Tools

| Tool | What it does |
|---|---|
| [Bulk Rename](bulk-rename/) | Rename a numbered file sequence and re-zip it. Natural sort, live preview, junk stripping, size-outlier detection. |
| [Tix GIF & Webp Optimizer](gif-webp-optimizer/) | Turn WebM, Lottie, GIF and WebP into small animated WebP or GIF. Compare sizes and save the best one. |
| [Caesium Web](caesium-web/) | Compress and resize many JPG, PNG and WebP images at once, with a target size and a zip download. |

## Credits

UI follows [Fluid Functionalism](https://github.com/mickadesign/fluid-functionalism)
by Micka Touillaud (MIT) — its tokens, surface and shadow ladders, motion tiers,
and the fluid hover pattern. This is a vanilla reimplementation of that design
language, not an install of the React component library.

[JSZip](https://stuk.github.io/jszip/) (MIT), vendored in `vendor/`.
[oxipng](https://github.com/shssoichiro/oxipng) (MIT) as WASM via [jSquash](https://github.com/jamsinclair/jSquash) (Apache-2.0), vendored in `vendor/oxipng/`. Used by Caesium Web for lossless PNG optimisation.
