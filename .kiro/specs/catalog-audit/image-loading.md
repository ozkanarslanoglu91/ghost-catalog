# Image Loading Spec Addendum

## Purpose

The initial audit spec covers missing images — fields that are null, undefined, or empty. This addendum extends the audit to cover the second failure mode: a nonempty path whose image file cannot be loaded or decoded in the browser.

---

## Two Distinct Failure Modes

### Missing image
The `image` field is absent or blank: `null`, `undefined`, any non-string value, or a string that is empty or contains only whitespace. These require no network or decode attempt. Report reason: `"Missing image"`.

### Broken image link
The `image` field is a nonempty string that passes the missing check, but the browser cannot load or decode the file at that path. This covers 404s, corrupt files, truncated downloads, and format errors. Report reason: `"Broken image link"`.

The two categories are mutually exclusive. A path that passes the missing check is either broken or valid; it cannot be both.

---

## What Counts as Valid

An image is valid when:
- The path resolves to a resource the browser can load.
- `Image.decode()` completes without error.
- The resulting natural dimensions are both positive integers (width ≥ 1, height ≥ 1).

If all three conditions hold, no entry appears in the result map for that SKU.

---

## URL Resolution

Paths in `catalog.json` are relative (e.g., `images/mothwick-candle.jpg`). Resolve them against `document.baseURI` so the app works when served under a subpath such as `/ghost-catalog/`. Do not construct URLs by concatenating `/` or `location.origin` manually.

```
new URL(relativePath, document.baseURI).href
```

At `https://example.com/ghost-catalog/`, both the card renderer and the audit resolve `images/foo.jpg` to `https://example.com/ghost-catalog/images/foo.jpg` with the same helper.

---

## Scope: Local Paths Only

The module checks only local, same-origin image paths. It must not attempt to load:
- Absolute URLs with a remote origin (`http://`, `https://` pointing elsewhere).
- `data:` URLs.
- `blob:` URLs.

Reject malformed URLs, non-HTTP(S) schemes and remote origins as unusable local image links. Report `Broken image link` without requesting them.

---

## Timeout

Each image check must complete within a bounded time. If the browser has not resolved the load within **8 seconds**, treat the image as broken (`"Broken image link"`). This prevents a stalled image from blocking the whole audit indefinitely. The timeout is per-image, not per-audit.

---

## Deduplication Within One Audit

If the same resolved URL appears on more than one product, run the load/decode check only once per URL per audit call. Share the result across all SKUs that reference that URL. This avoids redundant network requests inside a single scan.

Do not cache results across separate `inspectCatalog()` calls. Each call starts fresh. This ensures a re-scan after a fix reflects the current state of the server without stale data.

---

## Concurrency and Reset Safety

All image checks run concurrently (a single `Promise.all` over the deduplicated URLs). A failure on one URL must not reject the whole audit; use `.catch` per individual check.

The module returns a map of issues. The UI increments a generation counter on scan and reset. It only displays a result if the generation still matches.

---

## Seed Data Requirement

The catalog must retain exactly one product with a missing image (`null`) as a permanent test seed. That product is Wisp Lantern (GC-103). No automated process should remove or replace this entry. The `sampleFixes` entry for GC-103 provides the apply-fix path and must remain in place.

---

## Reset Behavior

Reset restores the selected example to its starting state, clears the selected replacement and hides the audit result. A slow audit must not redisplay an old result after reset.

---

## Valid and Invalid Fixes

### Valid fix
A fix is valid when it supplies a nonempty string path that resolves to a loadable, decodable image with positive natural dimensions. After `applyFix()` and a re-scan, the product must no longer appear in the audit result.

### Invalid fix
A fix is invalid when:
- The path is null, undefined, or whitespace (this is a missing image, not a fix).
- The path points to a file that returns a non-image response, a 404, or a corrupt file (broken image link).
- The image decodes but reports zero or negative natural dimensions.

Validate the proposed catalog with the replacement in place. If the replacement cannot be decoded, keep the original listing, rescan it, and show that the replacement failed.

---

## Module Interface

```js
// image-audit.js
export async function inspectCatalog(products) → Map<string, string>
```

- **Input**: array of product objects, each with at least `sku` (string) and `image` (any).
- **Output**: `Map` from SKU string to reason string. Only problematic products appear in the map. Products with valid images are absent.
- **Reason strings**: exactly `"Missing image"` or `"Broken image link"` (no other values).
