# Security Policy

## Privacy & Local-Only Guarantee

Ghost Catalog is designed for sensitive pre-release and merchant product catalogs:

- **Zero network requests during local CSV audits**: `public/import.html` enforces a strict Content Security Policy (`default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'`).
- **No external runtime dependencies**: Zero third-party npm packages are installed or bundled.
- **Aggregate-only Gemini brief**: The optional Gemini prompt contains only numeric counts and built-in issue category labels—never product names, SKUs, image paths, or filenames.
- **Spreadsheet formula injection protection**: CSV exports prefix operator-leading replacement paths (`=`, `+`, `-`, `@`, tab/newline), and `.xlsx` workbooks force literal string formatting (`t="inlineStr"` + text style) on SKUs, names, and image cells.

## Reporting a Vulnerability

If you discover a security or privacy issue (for example, any path where raw catalog data could leak into exports, DOM attributes, or URLs), please open a private security advisory on GitHub or report it directly to the maintainer (`ozkanarslanoglu91`) before public disclosure.
