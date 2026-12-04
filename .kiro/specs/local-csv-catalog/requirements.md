# Local CSV Catalog Requirements

## Purpose
Parse and validate CSV files containing product catalog data with name, SKU, and image columns. Detect format issues, preview decoded content, repair selections, and export corrected CSV for offline reimport.

## CSV Format
- Detect delimiter (comma, semicolon, tab) from first logical header row
- Prefer delimiter yielding all three required headers (name, sku, image) before frequency fallback
- Support UTF-8 with optional BOM
- Preserve exact byte content: embedded CRLF in quoted fields, trailing newlines, line endings
- Accept multiline quoted headers and data fields
- Accept trailing field delimiters
- Preserve blank physical lines as empty rows in CSV output
- Detect row separators outside quoted fields only
- Reject data immediately after closing quote (before delimiter/newline)
- Accept arbitrary duplicate extra headers; reject duplicate required headers

## Validation
- Required columns: name, sku, image (case-insensitive, detect any position)
- Accept blank image cells so they can be repaired. Use the row position as identity, even when two products share a SKU.
- Classify invalid records: missing field, file not found, ambiguous match, corrupt format
- Explain validation errors with row number and reason

## Repair Workflow
1. Parse CSV and validate all records
2. Display decoded preview with validation status per row
3. User selects records to repair
4. User chooses a file by its full relative path, with an image preview after successful decoding. A corrupt replacement leaves the row untouched.
5. Apply the verified relative filename to that row's image cell and update the issue count.
6. Export corrected CSV preserving byte-exact content including extra columns and embedded CRLF

## Constraints
- Retain extra columns in output
- Preserve embedded CRLF and other whitespace exactly as encoded in quoted fields
- No requirement to preserve identical quote styling on export
- Output suitable for offline reimport with identical semantic content
- Match exact folder-relative paths first. For a plain filename, use a unique basename and flag multiple matches. Never fetch an image URL from the CSV.
