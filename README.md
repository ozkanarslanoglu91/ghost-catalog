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

Choose **Use my CSV** on the demo or open `import.html`. Select a UTF-8 CSV with `name`, `sku` and `image` headers, a folder containing your product photos, and **Scan files**. The importer accepts comma, semicolon and tab separators. Image paths can include subfolders, such as `lighting/lantern.jpg`. If a bare filename matches multiple photos, choose the full path in the repair panel.

For a single row, select **Repair**, choose a photo and select **Apply fix** after the preview loads. **Start guided repair** takes you through the flagged rows in CSV order. **Skip row** leaves a row open for another pass. Press Escape or select **Stop guided repair** to leave the queue.

**Verify exported CSV** reopens the current CSV and decodes its referenced photos again. You can verify after any number of repairs. **Download report (.json)** lists the original issues, applied repairs and independently verified repairs by CSV row, including when SKUs repeat. **Download updated CSV** saves the corrected catalog. Extra columns, leading zeros, quoted data, blank records, UTF-8 BOM and record line endings survive export. All processing takes place in your browser.

### Use the report with Google tools

Open **Google tools** after a scan. **Download for Google Sheets (.xlsx)** creates a workbook with a summary and one issue per original CSV row. Open it in Google Sheets via **File → Import → Upload**, or upload it to Drive. On devices with compatible file sharing, **Share workbook** opens the device’s share menu. The workbook includes product details, so choose its destination accordingly.

For a suggested repair checklist, review the counts and issue categories in the Gemini brief. Use **Copy aggregate brief** and paste it into Gemini, or choose **Run Gemini on this device** when Chrome has its local model ready. The brief omits product names, SKUs, filenames and photos.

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
