# Contributing to Ghost Catalog

Thank you for helping improve Ghost Catalog! Because merchants and agencies run this tool on private product feeds, please keep every contribution **dependency-free**, **local-only**, and covered by automated tests.

## Core Principles

1. **Zero npm dependencies**: Use standard browser APIs and Node.js built-in modules (`node:*`).
2. **Strict local-only privacy**: Keep `connect-src 'none'` intact in `public/import.html`. No telemetry, analytics, external CDNs, or background uploads.
3. **Round-trip CSV fidelity**: Never alter header order, delimiters, BOM, quotes, unrelated columns, or leading zeros in SKUs unless explicitly applied during photo repair.

## Local Development

```bash
npm test      # Run Node unit and CLI integration tests
npm run lint  # Syntax-check all browser, server, build, CLI, and test modules
npm run build # Build static output into dist/
npm start     # Start local server on port 3000
```

## Adding or Updating a Platform Preset

1. Inspect `public/catalog-presets.js`.
2. Add or refine the preset in `PLATFORM_PRESETS` with accurate `aliases` (`name`, `sku`, `image`) and pre-flight dimension/aspect `rules`.
3. Add unit tests in `test/local-catalog.test.js` verifying auto-detection, manual override, and quality warnings.
4. Ensure `npm test`, `npm run lint`, and `npm run build` all pass cleanly.
