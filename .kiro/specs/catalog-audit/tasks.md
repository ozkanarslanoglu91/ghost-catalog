# Tasks: Catalog Audit

## T1 — Project scaffold

- Create `public/index.html` with semantic landmarks: `<header>`, `<main>` containing `.toolbar` and `.grid` sections, `<footer>`.
- Link `styles.css` and `app.js`.
- Add `<div role="status">` live region in toolbar.
- Status: **done in implementation**

## T2 — Stylesheet

- Define CSS custom properties for palette and typography.
- Implement responsive grid for product cards.
- Style card base, `card--ok`, and `card--ghost` states.
- Style toolbar buttons (primary, secondary, tertiary) with `:focus-visible`.
- Style fix thumbnail strip and selected state.
- Status: **done in implementation**

## T3 — Data layer (app.js)

- `fetchCatalog()` — GET `/catalog.json`, build `state.origin`, `state.catalog`, `state.fixes`.
- `audit()` — filter catalog for null images, return array.
- `applyFix(sku, imagePath)` — patch working copy.
- `reset()` — restore working copy from origin, clear selection.
- Status: **done in implementation**

## T4 — Card rendering (app.js)

- `renderCards(scanned)` — iterate catalog, emit Product Card or Ghost Card based on image presence and scanned flag.
- Ghost Card includes fix thumbnail `<button>` with correct `alt`, `aria-pressed`.
- Product Card image has `onerror` fallback to placeholder.
- Status: **done in implementation**

## T5 — Toolbar wiring (app.js)

- Scan button: run audit, render cards scanned, update status live region.
- Apply button: call `applyFix`, clear selection, re-audit, re-render, update status.
- Reset button: call `reset`, render cards unscanned, clear status.
- Apply button disabled state tied to `state.selected`.
- Status: **done in implementation**

## T6 — Accessibility pass

- Confirm all buttons have accessible names.
- Confirm live region announces count after scan and after apply.
- Confirm keyboard tab order is logical (toolbar → cards).
- Confirm no horizontal overflow at 320 px.
- Status: **done in implementation**

## T7 — README update

- Add "Run the demo" section with `npm start` command and URL.
- Status: **done in implementation**
