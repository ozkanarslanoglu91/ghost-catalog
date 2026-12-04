# Requirements: Catalog Audit

## Introduction

A shopkeeper opens a local browser tool, scans six product listings for missing images, previews a bundled replacement, applies it, and resets. All state is in-memory; the server is read-only.

## Glossary

- **Catalog** – in-memory working copy of products, seeded from `catalog.json`
- **Product Card** – UI element showing one product's name, SKU, and image
- **Ghost Card** – card rendered when a product's image is null; labeled "Missing image"
- **Issue Count** – number of products with a null image in the working copy
- **Sample Fix** – replacement image path from `sampleFixes` for a specific SKU
- **Fix Thumbnail** – clickable preview of a Sample Fix shown on the Ghost Card
- **Selected Fix** – a Fix Thumbnail the user has activated but not yet applied
- **Audit** – scanning the working copy and updating Ghost Cards and Issue Count

## Requirements

### R1 — Initial display

WHEN the page loads, the UI SHALL fetch `catalog.json`, build the working copy, and render one Product Card per product showing name and SKU. It SHALL NOT run an Audit automatically.

### R2 — Scan catalog

WHEN the user activates "Scan catalog", the UI SHALL audit the working copy, render Ghost Cards for every null-image product, and display the Issue Count. The audit SHALL complete within 15 seconds.

### R3 — Ghost card and sample fix

WHEN a Ghost Card is rendered for GC-103, the UI SHALL display the Fix Thumbnail from `sampleFixes` with an accessible name. Activating the thumbnail SHALL mark it as the Selected Fix only; it SHALL NOT modify the working copy.

### R4 — Apply fix

WHEN "Apply fix" is activated while a Selected Fix exists, the UI SHALL assign the fix's image path to the product in the working copy, re-run the audit, restore the product as a normal Product Card, and display an Issue Count of 0.

THE "Apply fix" control SHALL be disabled when no Selected Fix exists.

### R5 — Reset demo

WHEN "Reset demo" is activated, the UI SHALL discard the working copy, clear the Selected Fix, clear audit results, and restore the original catalog data. A subsequent Audit SHALL report Issue Count 1.

### R6 — Repeated use

The sequence Scan → Apply fix → Scan SHALL report 0 after the second scan. The sequence Scan → Apply fix → Reset → Scan SHALL report 1 after the final scan. Multiple consecutive scans without applying a fix SHALL report the same count each time.

### R7 — Accessibility

Every interactive control SHALL be keyboard-operable with visible focus indicators. The Issue Count SHALL be announced to assistive technology. The layout SHALL function without horizontal overflow from 320 px to desktop widths.

### R8 — Assets and style

All fonts, styles, scripts, and images SHALL be served from local files only. The visual style SHALL be a restrained Halloween curio-shop aesthetic. Labels SHALL be in English with no filler copy.
