# Design: Catalog Audit

## Architecture

Single-page, no build step. Three local files under `public/`:

```
public/
  index.html   – document shell, semantic landmarks
  styles.css   – design tokens, layout, component states
  app.js       – data model, audit logic, DOM rendering
```

The server (`server.mjs`) serves `public/index.html` at `/`, `catalog.json` at `/catalog.json`, and product images under `/images/`. No new server routes are required.

## Data model

```js
// Loaded once on startup from /catalog.json
state.origin   // Array<Product> — immutable source of truth
state.catalog  // Array<Product> — mutable working copy
state.fixes    // Map<sku, imagePath> — from sampleFixes
state.selected // { sku, image } | null — chosen but unapplied fix
```

A Product is `{ name, sku, image }` where `image` is a path string or `null`.

Audit function: filter `state.catalog` for entries where `image` is null or absent; return the array. Issue count is its length. Count is derived from data every time — never hardcoded.

## UI structure

```
<header>  — shop name, tagline
<main>
  <section.toolbar>
    <div[role=status]>  — live region: "N issue(s) found" / "No issues"
    <button#scan>       — "Scan catalog"  (primary)
    <button#apply>      — "Apply fix"     (secondary, disabled until selection)
    <button#reset>      — "Reset demo"    (tertiary)
  <section.grid>        — product cards
```

### Card states

| State | Card class | Contents |
|---|---|---|
| Unscanned | `card` | photo or placeholder, name, SKU |
| Normal (post-scan, image present) | `card card--ok` | photo, name, SKU |
| Ghost (image null) | `card card--ghost` | ghost icon, "Missing image", name, SKU, fix thumbnail strip |

Ghost card fix strip: label "Suggested fix", then one `<button>` per sample fix containing an `<img>` with `alt="Replace [name] with [filename]"`. When selected the button gains `aria-pressed="true"` and a selection ring.

### Status live region

`<div role="status" aria-live="polite" aria-atomic="true">` updated after every audit. Text: "1 issue found" / "0 issues found". Screen readers announce the change.

## Interaction model

1. **Page load** — fetch, build `state.origin` and `state.catalog`, render cards, status hidden.
2. **Scan** — run audit, re-render each card, update status text.
3. **Select fix** — set `state.selected`, toggle `aria-pressed`, enable Apply.
4. **Apply** — patch `state.catalog`, clear `state.selected`, run audit, re-render.
5. **Reset** — deep-copy `state.origin` back to `state.catalog`, clear `state.selected`, clear scan results, re-render to unscanned state.

## Visual design

**Palette**
- Background: `#1a1410` (deep ink)
- Surface: `#f5f0e8` (aged ivory)
- Surface dim: `#2a2018` (dark parchment)
- Accent: `#c17f24` (tarnished gold)
- Spectral: `#7a9e8a` (pale sage/aquamarine)
- Danger: `#8b2e2e` (dried rose)
- Text primary (on dark): `#f0ebe0`
- Text primary (on ivory): `#1a1410`

**Typography** — system serif stack: `Georgia, 'Times New Roman', serif` for headings; system sans: `system-ui, sans-serif` for body/labels. No external fonts.

**Layout** — CSS Grid, auto-fill columns with `min(240px, 100%)`, max 3 columns on wide viewports. Cards have fixed aspect for the image area, natural height below.

**Ghost card** — dashed border in spectral color, icon (Unicode ◈ or similar), muted overlay. Fix thumbnail button has a hover/focus ring in gold.

**Buttons** — primary (Scan) in gold on dark; secondary (Apply) in spectral; tertiary (Reset) text-style. All use `:focus-visible` ring.

## Acceptance test mapping

| Step | Mechanism |
|---|---|
| Scan → count 1 | Audit finds GC-103 image null; status region updated |
| Select fix | Fix button `aria-pressed` → true; Apply enabled |
| Apply fix → count 0 | Catalog patched; audit re-run; count derived from data |
| Reset | state.catalog reset; unscanned render |
| Scan → count 1 | Same audit logic; GC-103 null again |
