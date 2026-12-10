#!/usr/bin/env node

import { readdir, readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { parseCatalogCsv, inspectCsvHeaders } from '../public/catalog-csv.js';
import { PLATFORM_PRESETS, normalizeHeaderName } from '../public/catalog-presets.js';
import { PhotoFolder } from '../public/local-photos.js';
import { parseImageDimensions } from '../public/image-dimensions.js';
import { RepairSession } from '../public/repair-session.js';
import { createSheetsWorkbookBytes } from '../public/google-tools.js';

const VALID_PRESETS = new Set(['auto', ...PLATFORM_PRESETS.map(p => p.id)]);

class CliPhotoFolder extends PhotoFolder {
  async checkFile(file) {
    if (!file?.fullPath) return { ok: false, width: null, height: null };
    try {
      const buf = await readFile(file.fullPath);
      file.size = buf.byteLength;
      const dims = parseImageDimensions(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      if (!dims) return { ok: false, width: null, height: null };
      return { ok: true, width: dims.width, height: dims.height };
    } catch {
      return { ok: false, width: null, height: null };
    }
  }
}

async function collectPhotoFiles(rootDir) {
  const info = await stat(rootDir);
  if (!info.isDirectory()) {
    throw new Error('Photo path is not a directory: ' + rootDir);
  }
  const rootName = path.basename(rootDir) || 'photos';
  const collected = [];

  async function walk(currentDir, relParts) {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const nextParts = [...relParts, entry.name];
      if (entry.isDirectory()) {
        await walk(fullPath, nextParts);
      } else if (entry.isFile()) {
        collected.push({
          name: entry.name,
          webkitRelativePath: [rootName, ...nextParts].join('/'),
          fullPath
        });
      }
    }
  }

  await walk(rootDir, []);
  return collected;
}

function resolveColumnOverride(headers, spec, roleName) {
  const trimmed = String(spec).trim();
  if (/^\d+$/.test(trimmed)) {
    const idx = Number(trimmed);
    if (idx >= 0 && idx < headers.length) return idx;
    throw new Error(`Column index ${idx} for --col-${roleName} is out of range (0..${headers.length - 1}).`);
  }
  const normalizedTarget = normalizeHeaderName(trimmed);
  const idx = headers.findIndex(h => normalizeHeaderName(h) === normalizedTarget);
  if (idx === -1) {
    throw new Error(`Could not find header "${trimmed}" for --col-${roleName}.`);
  }
  return idx;
}

function usageText() {
  const presets = PLATFORM_PRESETS.map(p => p.id).join(', ');
  return [
    'Ghost Catalog CLI — Local e-commerce catalog & photo pre-flight checker',
    '',
    'Usage:',
    '  ghost-catalog --csv <catalog.csv> --photos <folder> [options]',
    '',
    'Options:',
    '  --csv <path>          Path to UTF-8 catalog CSV/TSV (required)',
    '  --photos <dir>        Path to local photo directory (required)',
    `  --preset <id>         Platform preset: auto, ${presets} (default: auto)`,
    '  --col-name <col>      Override Name column (header name or 0-based index)',
    '  --col-sku <col>       Override SKU column (header name or 0-based index)',
    '  --col-image <col>     Override Image column (header name or 0-based index)',
    '  --json <path>         Write JSON audit report to <path>',
    '  --xlsx <path>         Write Excel/Sheets (.xlsx) report to <path>',
    '  --strict              Exit with code 1 if resolution/aspect quality warnings are found',
    '  -h, --help            Show this help message',
    '',
    'Exit codes:',
    '  0  Catalog passed with 0 blocking issues (and 0 warnings in --strict mode)',
    '  1  Blocking image issues found (or quality warnings with --strict)',
    '  2  Invalid arguments, unreadable files, or malformed CSV'
  ].join('\n');
}

export async function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        csv: { type: 'string' },
        photos: { type: 'string' },
        preset: { type: 'string', default: 'auto' },
        'col-name': { type: 'string' },
        'col-sku': { type: 'string' },
        'col-image': { type: 'string' },
        json: { type: 'string' },
        xlsx: { type: 'string' },
        strict: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false }
      },
      allowPositionals: false
    });
  } catch (error) {
    stderr.write(`Error: ${error.message}\n\n${usageText()}\n`);
    return 2;
  }

  const values = parsed.values;
  if (values.help) {
    stdout.write(`${usageText()}\n`);
    return 0;
  }

  if (!values.csv || !values.photos) {
    stderr.write(`Error: Both --csv and --photos are required.\n\n${usageText()}\n`);
    return 2;
  }

  if (!VALID_PRESETS.has(values.preset)) {
    stderr.write(`Error: Unknown preset "${values.preset}". Valid presets: ${[...VALID_PRESETS].join(', ')}\n`);
    return 2;
  }

  try {
    const csvPath = path.resolve(values.csv);
    const photosDir = path.resolve(values.photos);

    const csvBytes = await readFile(csvPath);
    let csvText;
    try {
      csvText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(csvBytes);
    } catch {
      throw new Error('Save the CSV in UTF-8 encoding.');
    }

    let parseOptions = { presetId: values.preset };
    const hasOverride = values['col-name'] !== undefined || values['col-sku'] !== undefined || values['col-image'] !== undefined;
    if (hasOverride) {
      const inspected = inspectCsvHeaders(csvText, values.preset);
      const baseColumns = { ...inspected.detected.columns };
      if (values['col-name'] !== undefined) {
        baseColumns.name = resolveColumnOverride(inspected.headers, values['col-name'], 'name');
      }
      if (values['col-sku'] !== undefined) {
        baseColumns.sku = resolveColumnOverride(inspected.headers, values['col-sku'], 'sku');
      }
      if (values['col-image'] !== undefined) {
        baseColumns.image = resolveColumnOverride(inspected.headers, values['col-image'], 'image');
      }
      parseOptions = {
        presetId: values.preset === 'auto' ? inspected.detected.presetId : values.preset,
        columns: baseColumns
      };
    }

    const doc = parseCatalogCsv(csvText, parseOptions);
    const photoFiles = await collectPhotoFiles(photosDir);
    const folder = new CliPhotoFolder(photoFiles);

    const products = [];
    doc.rows.forEach((cells, index) => {
      if (cells.length) products.push({ cells, index });
    });

    let next = 0;
    async function worker() {
      while (next < products.length) {
        const product = products[next++];
        product.check = await folder.inspect(product.cells[doc.columns.image], {
          presetId: doc.presetId
        });
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, products.length) }, worker));

    const session = new RepairSession({
      fileName: path.basename(csvPath),
      doc,
      products
    });
    const report = session.buildReport();

    if (values.json) {
      const jsonOut = path.resolve(values.json);
      await mkdir(path.dirname(jsonOut), { recursive: true });
      await writeFile(jsonOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
    }

    if (values.xlsx) {
      const xlsxOut = path.resolve(values.xlsx);
      await mkdir(path.dirname(xlsxOut), { recursive: true });
      await writeFile(xlsxOut, createSheetsWorkbookBytes(report));
    }

    const lines = [
      `Ghost Catalog Audit: ${report.fileName}`,
      `Preset: ${report.presetLabel} (${report.presetId})`,
      `Products scanned: ${report.totalProducts}`,
      `Blocking image issues: ${report.totals.open}`,
      `Quality warnings: ${report.preFlight.warningsCount} (${report.preFlight.productsWithWarnings} products)`
    ];

    if (report.rows.length > 0) {
      lines.push('', 'Blocking issues:');
      for (const row of report.rows) {
        lines.push(`  Row ${row.rowNumber} | SKU ${row.sku || '—'} | ${row.originalIssue} | ${row.originalImage || '(empty)'}`);
      }
    }

    if (report.preFlight.rows.length > 0) {
      lines.push('', 'Quality warnings:');
      for (const row of report.preFlight.rows) {
        lines.push(`  Row ${row.rowNumber} | SKU ${row.sku || '—'} | ${row.warnings.join('; ')}`);
      }
    }

    stdout.write(lines.join('\n') + '\n');

    if (report.totals.open > 0) return 1;
    if (values.strict && report.preFlight.warningsCount > 0) return 1;
    return 0;
  } catch (error) {
    stderr.write(`Error: ${error.message}\n`);
    return 2;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  runCli(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  });
}
