/**
 * google-tools.js
 *
 * Pure local helpers for optional Google operator workflows:
 * - Google Sheets XLSX workbook data (Summary + Issues tabs)
 * - Aggregate-only Gemini analysis brief (built-in labels and counts only)
 * - Progressive enhancements: Web Share API for XLSX and Chrome built-in
 *   Gemini Nano (LanguageModel) on-device execution
 * - Official URLs without data or tracking parameters
 */

import { createXlsxBytes } from './xlsx-writer.js';

export const GOOGLE_URLS = {
  sheets: 'https://docs.google.com/spreadsheets/',
  drive: 'https://drive.google.com/',
  gemini: 'https://gemini.google.com/'
};

export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const LOCAL_GEMINI_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }]
};

export const BUILT_IN_ISSUE_LABELS = [
  'Missing image',
  'Not in folder',
  'Ambiguous filename',
  'Unreadable image'
];

const BUILT_IN_SET = new Set(BUILT_IN_ISSUE_LABELS);

function normalizeBuiltInIssueLabel(label) {
  return BUILT_IN_SET.has(label) ? label : 'Other image issue';
}

export function workbookFileName(csvFileName, sampleMode = false) {
  if (sampleMode) return 'catalog-audit.xlsx';
  return String(csvFileName || 'catalog').replace(/\.(?:csv|tsv)$/i, '') + '-audit.xlsx';
}

export function buildSheetsWorkbookData(report) {
  const totals = report?.totals || {};
  const verification = report?.verification || {};
  const preFlight = report?.preFlight || {};
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  const warningRows = Array.isArray(preFlight?.rows) ? preFlight.rows : [];

  const summaryRows = [
    ['Metric', 'Value'],
    ['Catalog file', String(report?.fileName ?? '')],
    ['Generated at', String(report?.generatedAt ?? '')],
    ['Total products', Number(report?.totalProducts ?? 0)],
    ['Initially broken rows', Number(totals.initiallyBroken ?? 0)],
    ['Fixed rows', Number(totals.fixed ?? 0)],
    ['Applied only (unverified)', Number(totals.appliedOnly ?? 0)],
    ['Independently verified', Number(totals.verified ?? 0)],
    ['Open issues', Number(totals.open ?? 0)],
    ['Export verified', report?.exportVerified ? 'Yes' : 'No'],
    ['Verification count', Number(verification.count ?? 0)],
    ['Last verified at', String(verification.lastVerifiedAt ?? 'Not verified yet')],
    ['Platform preset', String(report?.presetLabel ?? 'Standard (name, sku, image)')],
    ['Rows with quality warnings', Number(preFlight.productsWithWarnings ?? 0)],
    ['Quality warnings total', Number(preFlight.warningsCount ?? 0)]
  ];

  const issueHeaders = [
    'Row',
    'SKU',
    'Name',
    'Original image',
    'Original issue',
    'Current image',
    'Current status',
    'Verification status',
    'Current issue'
  ];

  const issueRows = [
    issueHeaders,
    ...rows.map(entry => [
      Number(entry.rowNumber ?? 0),
      String(entry.sku ?? ''),
      String(entry.name ?? ''),
      String(entry.originalImage ?? ''),
      String(entry.originalIssue ?? ''),
      String(entry.currentImage ?? ''),
      String(entry.currentStatus ?? ''),
      String(entry.verificationStatus ?? ''),
      String(entry.currentIssue ?? '')
    ])
  ];

  const sheets = [
    { name: 'Summary', rows: summaryRows },
    { name: 'Issues', rows: issueRows }
  ];

  if (warningRows.length > 0) {
    const warningHeaders = ['Row', 'SKU', 'Name', 'Image', 'Dimensions', 'Quality warnings'];
    const warningSheetRows = [
      warningHeaders,
      ...warningRows.map(entry => [
        Number(entry.rowNumber ?? 0),
        String(entry.sku ?? ''),
        String(entry.name ?? ''),
        String(entry.image ?? ''),
        entry.dimensions ? `${entry.dimensions.width}x${entry.dimensions.height}` : '',
        Array.isArray(entry.warnings) ? entry.warnings.join('; ') : ''
      ])
    ];
    sheets.push({ name: 'Warnings', rows: warningSheetRows });
  }

  return sheets;
}

export function createSheetsWorkbookBytes(report) {
  return createXlsxBytes(buildSheetsWorkbookData(report));
}

function countByBuiltInLabel(rows, pickLabel) {
  const counts = new Map();
  for (const label of BUILT_IN_ISSUE_LABELS) counts.set(label, 0);
  let other = 0;

  for (const row of rows) {
    const raw = pickLabel(row);
    if (!raw) continue;
    const normalized = normalizeBuiltInIssueLabel(raw);
    if (normalized === 'Other image issue') {
      other++;
    } else {
      counts.set(normalized, counts.get(normalized) + 1);
    }
  }

  const lines = [];
  for (const label of BUILT_IN_ISSUE_LABELS) {
    const count = counts.get(label);
    if (count > 0) lines.push(`- ${label}: ${count}`);
  }
  if (other > 0) lines.push(`- Other image issue: ${other}`);
  return lines;
}

export function buildGeminiAggregateBrief(report) {
  const totalProducts = Number(report?.totalProducts ?? 0);
  const totals = report?.totals || {};
  const initiallyBroken = Number(totals.initiallyBroken ?? 0);
  const fixed = Number(totals.fixed ?? 0);
  const appliedOnly = Number(totals.appliedOnly ?? 0);
  const verified = Number(totals.verified ?? 0);
  const open = Number(totals.open ?? 0);
  const verificationCount = Number(report?.verification?.count ?? 0);
  const exportVerified = Boolean(report?.exportVerified);
  const productsWithWarnings = Number(report?.preFlight?.productsWithWarnings ?? 0);
  const warningsCount = Number(report?.preFlight?.warningsCount ?? 0);
  const rows = Array.isArray(report?.rows) ? report.rows : [];

  const initialLines = countByBuiltInLabel(rows, row => row.originalIssue);
  const openLines = countByBuiltInLabel(
    rows.filter(row => row.currentStatus === 'open'),
    row => row.currentIssue || row.originalIssue
  );

  const sections = [
    'Catalog photo audit summary (aggregate counts only — no product names, SKUs, paths, or filenames):',
    `- Total products scanned: ${totalProducts}`,
    `- Rows with initial photo issues: ${initiallyBroken}`,
    `- Repaired rows: ${fixed} (${verified} independently verified, ${appliedOnly} applied pending CSV verification)`,
    `- Remaining open issues: ${open}`,
    `- Export re-verified cleanly: ${exportVerified ? 'Yes' : 'No'} (verifications run: ${verificationCount})`
  ];

  if (warningsCount > 0) {
    sections.push(`- Resolution or aspect quality warnings: ${warningsCount} across ${productsWithWarnings} products`);
  }

  if (initialLines.length) {
    sections.push('', 'Initial issues by built-in category:', ...initialLines);
  }
  if (openLines.length) {
    sections.push('', 'Currently open issues by built-in category:', ...openLines);
  }

  sections.push(
    '',
    'Based on these counts, suggest a short checklist for resolving any open photo issues and verifying the catalog before publishing.'
  );

  return sections.join('\n');
}

export function canShareWorkbookFile(nav = globalThis.navigator, FileCtor = globalThis.File) {
  if (
    !nav ||
    typeof nav.share !== 'function' ||
    typeof nav.canShare !== 'function' ||
    typeof FileCtor !== 'function'
  ) {
    return false;
  }
  try {
    const probe = new FileCtor([new Uint8Array([80, 75, 5, 6])], 'probe.xlsx', {
      type: XLSX_MIME_TYPE
    });
    return Boolean(nav.canShare({ files: [probe] }));
  } catch {
    return false;
  }
}

export async function shareWorkbookFile({
  file,
  nav = globalThis.navigator,
  isFresh = () => true
}) {
  if (!nav || typeof nav.share !== 'function') {
    return { status: 'unavailable' };
  }
  try {
    await nav.share({ files: [file], title: file.name });
    if (!isFresh()) return { status: 'stale' };
    return { status: 'shared' };
  } catch (error) {
    if (!isFresh()) return { status: 'stale' };
    if (error?.name === 'AbortError') return { status: 'cancelled' };
    return {
      status: 'error',
      message: 'Could not share the workbook here. Use Download for Google Sheets (.xlsx) instead.'
    };
  }
}

export async function checkLocalGeminiAvailability(LanguageModelCtor = globalThis.LanguageModel) {
  if (
    !LanguageModelCtor ||
    typeof LanguageModelCtor.availability !== 'function' ||
    typeof LanguageModelCtor.create !== 'function'
  ) {
    return false;
  }
  try {
    const availability = await LanguageModelCtor.availability(LOCAL_GEMINI_OPTIONS);
    return availability === 'available';
  } catch {
    return false;
  }
}

export async function runLocalGeminiBrief({
  brief,
  LanguageModelCtor = globalThis.LanguageModel,
  isFresh = () => true
}) {
  const available = await checkLocalGeminiAvailability(LanguageModelCtor);
  if (!available) return { status: 'unavailable' };
  if (!isFresh()) return { status: 'stale' };

  let modelSession = null;
  try {
    modelSession = await LanguageModelCtor.create(LOCAL_GEMINI_OPTIONS);
    if (!isFresh()) return { status: 'stale' };
    const response = await modelSession.prompt(brief);
    if (!isFresh()) return { status: 'stale' };
    return { status: 'ok', text: String(response ?? '') };
  } catch {
    if (!isFresh()) return { status: 'stale' };
    return {
      status: 'error',
      message: 'On-device Gemini failed. Copy the aggregate brief to use Gemini manually.'
    };
  } finally {
    if (modelSession && typeof modelSession.destroy === 'function') {
      try {
        modelSession.destroy();
      } catch {
        // Ignore cleanup errors on destroyed sessions.
      }
    }
  }
}
