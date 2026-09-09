# Bulk Rename

Rename a numbered sequence of files and download them as a zip. Everything runs
in the browser — no server, no upload, no tracking.

Built for renaming animation frame exports (`Animation0001.png` →
`ot_bt_cc_animation_01.png`), but the pattern is generic.

## Deploy to Vercel

This is a static site with no build step and no dependencies to install.

**Drag and drop** — go to [vercel.com/new](https://vercel.com/new), drop this
folder in. Done.

**Or from the CLI:**

```bash
npm i -g vercel
cd bulk-rename-site
vercel        # preview
vercel --prod # production
```

Vercel serves it as-is. `vercel.json` only sets cache and security headers —
if you delete it the site still works.

**Or any other static host** — Netlify, Cloudflare Pages, GitHub Pages, S3.
It's plain files.

## Run locally

Needs to be served over HTTP, not opened as a `file://` path, because `app.js`
is an ES module.

```bash
npx serve .
# or
python3 -m http.server 8000
```

## What it does

- Reads a `.zip` or a set of loose files
- Sorts **naturally**, so `frame9` comes before `frame10` — plain alphabetical
  sorting silently scrambles frame order, which is the whole reason this exists
- Prefix / separator / start number / zero-padding, with a live before-and-after
  table for every row
- Strips `__MACOSX`, `.DS_Store` and `._` shadow files
- Flags files far smaller than the median — usually a dropped or misexported
  frame
- Preserves each file's original extension
- Re-zips at DEFLATE level 1 (fast; flat-colour PNGs still compress hard)

## Limits

- **Memory.** Files are held in browser memory. ~250 MB is comfortable; past
  roughly 1 GB the tab will run out. Batch if you hit it.
- **Fonts.** Inter loads from Google Fonts, with a system-font fallback. To go
  fully offline, self-host Inter and drop the `<link>` tags in `index.html`.
- **Order comes from filenames.** If your source files aren't numbered, they
  sort alphabetically — check the preview table before downloading.

## Files

```
index.html       markup
styles.css       design tokens, surface/shadow ladder, motion tiers
app.js           intake, naming, preview, zip
fluid-hover.js   nearest-center hover highlight
vendor/jszip.min.js
vercel.json      headers only
```

## Credits

UI follows [Fluid Functionalism](https://github.com/mickadesign/fluid-functionalism)
by Micka Touillaud (MIT) — its design tokens, surface and shadow ladders, motion
tiers, and the fluid hover pattern.

Note this is a **vanilla reimplementation** of that design language, not an
install of the component library. The real thing is React + Tailwind v4 +
Framer Motion:

```bash
npx shadcn@latest registry add @fluid
npx shadcn@latest add @fluid/button
```

Zipping by [JSZip](https://stuk.github.io/jszip/) (MIT), vendored in `vendor/`.
