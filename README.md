# Ghost Catalog

A product with a missing or unreadable photo becomes a ghost card. Restore its photo before a shopper sees the listing.

**Try it in 60 seconds.** Open [the sample CSV](https://ozkanarslanoglu91.github.io/ghost-catalog/import.html?sample), repair Wisp Lantern and Belfry Key, then select **Verify exported CSV**. The reopened file should show **3 products · 0 image issues**. You can also audit a personal CSV and photo folder entirely in your browser.

**One Kiro requirement you can test.** The [image-loading spec](.kiro/specs/catalog-audit/image-loading.md) requires a replacement to decode successfully. In the sample, select `damaged.jpg` and watch the issue stay open. Pick the matching readable photo and apply the repair to clear it.

[Try the live demo](https://ozkanarslanoglu91.github.io/ghost-catalog/) · [Try a broken image link](https://ozkanarslanoglu91.github.io/ghost-catalog/?example=broken-link)

## Run the demo

From this folder, with Node.js installed, run `npm start` and open [Ghost Catalog](http://127.0.0.1:4173/). The server listens on the loopback interface and uses only Node's built-in modules. No package installation is needed.

Click **Scan catalog**, select the lantern thumbnail, then click **Apply fix**. The counter drops from 1 to 0. Click **Reset demo** and scan again to recover the original issue.

Choose **Try the broken-link example** to load a second scenario. Wisp Lantern has an image path, but the file is unavailable. The audit labels it **Broken image link**. A replacement closes the issue only after the browser decodes the new photo.

For a static host, run `npm run build` and publish the contents of `dist/`. Relative asset paths support hosting under a project subdirectory.

## Try the CSV repair in one click

Open [the sample CSV](https://ozkanarslanoglu91.github.io/ghost-catalog/import.html?sample) to audit three fictional products. Repair Wisp Lantern with `wisp-lantern.jpg` and Belfry Key with `belfry-key.jpg`. Selecting `damaged.jpg` demonstrates how the app rejects an unreadable replacement. After both repairs, **Verify exported CSV** serializes the catalog, reopens those bytes and checks all photos again. **Download updated CSV** saves the same content.

## Audit a local CSV

Choose **Use my CSV** on the demo or open `import.html`. Select a UTF-8 CSV or TSV and a folder containing your product photos. Ghost Catalog automatically detects headers for **Standard (`name`, `sku`, `image`)**, **Shopify**, **WooCommerce**, **Trendyol**, **Amazon**, and **Etsy**, and lets you override the **Name**, **SKU**, and **Image** column mappings before scanning without modifying extra columns.

During the audit, Ghost Catalog separates **blocking image errors** (`Missing image`, `Not in folder`, `Ambiguous filename`, `Unreadable image`) from **non-blocking quality warnings** (such as images below platform minimum pixel dimensions, recommended zoom width, or aspect ratio). Use **Show only issues & warnings** to focus on rows needing attention.

For a flagged row, choose **Repair**, select a local photo, check its preview and pixel dimensions, and choose **Apply fix**. Or select **Start guided repair** to step through unresolved rows one at a time, with **Skip row** and **Stop guided repair** controls that leave the CSV untouched unless you apply a decoded photo. Choose **Verify exported CSV** (or **Re-verify exported CSV** after additional repairs) to serialize the current CSV, reopen those exact bytes against a fresh photo folder check, and verify either partial or full repairs while preserving the original filename, column mapping, and report baseline. **Download report (.json)** exports a local issue/repair summary distinguishing `applied` repairs from independently `verified` repairs, alongside pre-flight quality warnings and fixed/open totals. An optional collapsed **Google tools** section lets you download a locally built `.xlsx` workbook (`Summary`, `Issues`, and optional `Warnings` tabs with literal text cells for SKUs and formula-like names) for manual upload to Google Sheets or Google Drive (with an optional **Share workbook** button on supported devices), or review and copy an aggregate-only brief (counts and built-in issue labels only; never names, SKUs, paths, or filenames) for Gemini (with **Run Gemini on this device** when Chrome built-in Gemini Nano is already available). **Download updated CSV** saves a new file. Reopening that file with the same folder verifies the repairs. Changes affect only the image cells you repair. Extra columns, leading zeros, quoted data, blank records, UTF-8 BOM and record line endings survive export. The browser reads the selected files locally.

## Node CLI & CI Automation

Run headless catalog and image pre-flight checks directly in your terminal or CI/CD pipeline with zero dependencies:

```bash
node cli/ghost-catalog.mjs --csv ./catalog.csv --photos ./images --preset auto --json ./audit.json --xlsx ./audit.xlsx
```

CLI options:
- `--csv <path>`: Path to UTF-8 CSV or TSV catalog (required)
- `--photos <dir>`: Path to local photo directory (required)
- `--preset <id>`: `auto` (default), `generic`, `shopify`, `woocommerce`, `trendyol`, `amazon`, `etsy`
- `--col-name`, `--col-sku`, `--col-image`: Override column by header name or 0-based index
- `--json <path>`: Write local JSON issue & pre-flight report
- `--xlsx <path>`: Write local Excel/Google Sheets `.xlsx` workbook
- `--strict`: Exit with code `1` if quality warnings exist even when blocking errors are `0`

Exit codes: `0` (clean), `1` (blocking issues found, or warnings in `--strict` mode), `2` (usage or parse error).

## Support & Sponsorship

Ghost Catalog is 100% open source, dependency-free, and runs locally with zero tracking. If it saves your store, team, or agency time before marketplace imports, consider supporting ongoing development:

- **One-time or monthly sponsorship**: [Sponsor on GitHub Sponsors](https://github.com/sponsors/ozkanarslanoglu91)
- **Monthly Supporter ($5–$10/mo)**: Supports ongoing maintenance, browser compatibility tests, and community bug fixes.
- **Store / Team Backer ($25–$50/mo)**: Priority review for marketplace preset updates (Shopify, WooCommerce, Trendyol, Amazon, Etsy) and CLI automation features.
- **Agency / Custom Preset Sponsor ($150+/mo or one-time)**: Custom marketplace CSV dialect & pre-flight validation presets tailored to your team's ERP or feed workflow.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) for architecture and privacy details.

Kiro CLI drafted the [CSV import spec](.kiro/specs/local-csv-catalog/requirements.md) and CSV parsing and serialization code. Codex integrated the local photo checks and repair interface and refined the parser for round-trip fidelity.

## The sample catalog

`catalog.json` contains six fictional products with unique SKUs. Each image path is relative to the project root. Wisp Lantern (GC-103) starts with a null image. Its replacement photo is bundled locally and listed under `sampleFixes`.

## The first feature

| Action | Expected result |
| --- | --- |
| Open the demo | All six listings are available. **Scan catalog** starts the audit. |
| Scan catalog | Wisp Lantern becomes a ghost card labeled **Missing image**. The issue count is **1**. |
| Select the lantern photo | Its preview is selected. The issue stays open until the user applies the fix. |
| Apply fix | Assign the photo to the listing in memory and scan again. Wisp Lantern shows its photo as a normal card. The issue count is **0**. |
| Reset demo, then scan again | Reset restores the original six listings and clears the selection. Scanning finds the same missing image and the count returns to **1**. |

## Built with Kiro

We used Kiro CLI 3.8.1 locally. In Spec mode, Kiro read the sample catalog and project brief, then worked through the audit requirements. The same Kiro session produced the [requirements](.kiro/specs/catalog-audit/requirements.md), [design](.kiro/specs/catalog-audit/design.md), [tasks](.kiro/specs/catalog-audit/tasks.md) and the HTML, CSS and JavaScript that implement the feature. Kiro returned the files as text when its headless session required approval to write them. Codex saved them, supplied the local server and seed assets, and refined the layout and keyboard flow during browser testing.

Kiro also drafted the [image-loading spec](.kiro/specs/catalog-audit/image-loading.md) and the [browser image validator](public/image-audit.js). Codex integrated the validator, reviewed URL handling, and added the second demo scenario.

Gemini reviewed measured mobile layouts and suggested checking whether the replacement button is visible after a scan. We verified the change with touch and keyboard input at 320 and 390 pixels wide.

Microsoft Copilot reviewed the focus logic. In a delayed image check we reproduced focus moving away from Reset after applying a repair. The demo now preserves the control the reviewer moved to and its scroll position.

<details>
<summary>Product artwork credits and prompts</summary>

The six product photos were generated with the built-in ImageGen tool and saved as JPEGs in `images/`. Each row supplies the name and subject used with the prompt below.

| File | Name | Subject |
| --- | --- | --- |
| `mothwick-candle.jpg` | Mothwick Candle | a low hexagonal amber glass candle vessel containing ivory wax with one small glowing wick, an embossed moth in the glass |
| `belfry-key.jpg` | Belfry Key | one ornate antique brass skeleton key with its bow shaped like a tiny Gothic trefoil, lying diagonally on the surface |
| `vesper-mirror.jpg` | Vesper Mirror | one vanity hand mirror in dark oxidized silver, crescent-shaped frame details, lying diagonally, glass reflecting diffuse silvery light |
| `hollowbell.jpg` | Hollowbell | a small bronze service handbell, standing upright with a black turned wooden handle and subtle concentric grooves in the bronze |
| `nightjar-ink.jpg` | Nightjar Ink | a squat faceted midnight blue glass inkwell with a fitted brass screw cap and one small embossed star |
| `wisp-lantern.jpg` | Wisp Lantern | one antique miniature storm lantern in dark aged metal and ribbed aquamarine glass, warm wick glowing inside, curved carrying handle up |

```text
Use case: product-mockup. Single square ecommerce still life photograph for Ghost Catalog's fictional curiosities merchant. Subject: {subject}. One object isolated, entirely in frame, fills about 62% of the square with comfortable margins. Neutral muted mauve-grey seamless matte tabletop and backdrop, warm cinematic side light from upper left, long soft contact shadow to lower right. Real materials with tactile patina, understated vintage auction-house art direction. Three-quarter elevated camera view. Highly legible silhouette in a small thumbnail. No letters, no words or numbers, no brand marks, no hands, no other props, no border. The product's name is {name}, for context only.
```

</details>
