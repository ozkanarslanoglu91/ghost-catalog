/**
 * repair-session.js
 *
 * Pure state, reopen-verification pipeline, and report logic for the local
 * CSV audit, optional guided sequential repair queue, and JSON issue/repair
 * report.
 */

import { parseCatalogCsv, serializeCatalogCsv } from './catalog-csv.js';
import { PhotoFolder } from './local-photos.js';
import { getPreset } from './catalog-presets.js';

let nextSessionId = 0;

export class RepairSession {
  constructor({ fileName, doc, products }) {
    this.id = ++nextSessionId;
    this.fileName = fileName;
    this.columns = doc.columns;
    this.presetId = doc.presetId || 'generic';
    this.presetLabel = getPreset(this.presetId).label;
    this.totalProducts = products.length;
    this.entries = new Map();
    this.warningsByRow = new Map();
    this.exportVerified = false;
    this.verification = {
      count: 0,
      lastVerifiedAt: null,
      partial: false,
      remainingIssues: null
    };

    for (const product of products) {
      const imageCell = product.cells[doc.columns.image] ?? '';
      if (product.check?.issue) {
        this.entries.set(product.index, {
          rowIndex: product.index,
          rowNumber: product.index + 2,
          sku: product.cells[doc.columns.sku] ?? '',
          name: product.cells[doc.columns.name] ?? '',
          originalImage: imageCell,
          originalIssue: product.check.issue,
          currentImage: imageCell,
          currentIssue: product.check.issue,
          currentStatus: 'open',
          verificationStatus: 'unverified'
        });
      }
      this.#syncProductWarning(product, imageCell);
    }

    this.guided = {
      active: false,
      skipped: new Set(),
      currentRowIndex: null,
      totalInPass: 0
    };
  }

  #syncProductWarning(product, imageCell) {
    const warnings = Array.isArray(product.check?.warnings) ? [...product.check.warnings] : [];
    if (!warnings.length) {
      this.warningsByRow.delete(product.index);
      return;
    }
    this.warningsByRow.set(product.index, {
      rowIndex: product.index,
      rowNumber: product.index + 2,
      sku: product.cells[this.columns.sku] ?? '',
      name: product.cells[this.columns.name] ?? '',
      image: imageCell,
      dimensions: product.check?.dimensions || null,
      warnings
    });
  }

  recordFix(product, exportedImagePath, resolvedPath = exportedImagePath, { dimensions = null, warnings = [] } = {}) {
    product.cells[this.columns.image] = exportedImagePath;
    product.check = { path: resolvedPath, dimensions, warnings };
    this.exportVerified = false;

    const entry = this.entries.get(product.index);
    if (entry) {
      entry.currentImage = exportedImagePath;
      entry.currentIssue = null;
      entry.currentStatus = 'applied';
      entry.verificationStatus = 'unverified';
    }
    this.#syncProductWarning(product, exportedImagePath);
    this.guided.skipped.delete(product.index);
  }

  unresolvedProducts(products) {
    return products.filter(product => Boolean(product.check?.issue));
  }

  warningProducts(products) {
    return products.filter(product => !product.check?.issue && product.check?.warnings?.length > 0);
  }

  pendingGuidedProducts(products) {
    return products.filter(
      product => Boolean(product.check?.issue) && !this.guided.skipped.has(product.index)
    );
  }

  startGuided(products) {
    this.guided.skipped.clear();
    const pending = this.pendingGuidedProducts(products);
    if (!pending.length) {
      this.guided.active = false;
      this.guided.currentRowIndex = null;
      this.guided.totalInPass = 0;
      return {
        done: true,
        product: null,
        stepIndex: 0,
        totalInPass: 0,
        openCount: this.unresolvedProducts(products).length,
        skippedCount: 0
      };
    }

    this.guided.active = true;
    this.guided.totalInPass = pending.length;
    this.guided.currentRowIndex = pending[0].index;
    return {
      done: false,
      product: pending[0],
      stepIndex: 1,
      totalInPass: this.guided.totalInPass,
      remainingCount: pending.length
    };
  }

  advanceGuided(products) {
    if (!this.guided.active) {
      return {
        done: true,
        product: null,
        stepIndex: 0,
        totalInPass: 0,
        openCount: this.unresolvedProducts(products).length,
        skippedCount: this.guided.skipped.size
      };
    }

    const pending = this.pendingGuidedProducts(products);
    if (!pending.length) {
      const skippedCount = this.guided.skipped.size;
      this.guided.active = false;
      this.guided.currentRowIndex = null;
      this.guided.totalInPass = 0;
      return {
        done: true,
        product: null,
        stepIndex: 0,
        totalInPass: 0,
        openCount: this.unresolvedProducts(products).length,
        skippedCount
      };
    }

    const next = pending[0];
    this.guided.currentRowIndex = next.index;
    const completedOrSkipped = Math.max(0, this.guided.totalInPass - pending.length);
    return {
      done: false,
      product: next,
      stepIndex: completedOrSkipped + 1,
      totalInPass: this.guided.totalInPass,
      remainingCount: pending.length
    };
  }

  skipGuidedRow(rowIndex, products) {
    if (this.guided.active) {
      this.guided.skipped.add(rowIndex);
    }
    return this.advanceGuided(products);
  }

  stopGuided() {
    this.guided.active = false;
    this.guided.currentRowIndex = null;
    this.guided.totalInPass = 0;
    this.guided.skipped.clear();
  }

  syncAfterVerify(verifiedProducts, columns, verifiedAt = new Date().toISOString()) {
    this.columns = columns;
    this.totalProducts = verifiedProducts.length;
    this.warningsByRow.clear();
    const byRowIndex = new Map(verifiedProducts.map(product => [product.index, product]));
    for (const product of verifiedProducts) {
      const imageCell = product.cells[columns.image] ?? '';
      this.#syncProductWarning(product, imageCell);
    }
    for (const [rowIndex, entry] of this.entries) {
      const verified = byRowIndex.get(rowIndex);
      if (!verified) continue;
      const imageCell = verified.cells[columns.image] ?? '';
      const issue = verified.check?.issue ?? null;
      entry.currentImage = imageCell;
      entry.currentIssue = issue;
      if (issue) {
        entry.currentStatus = 'open';
        entry.verificationStatus = 'failed';
      } else {
        entry.currentStatus = 'verified';
        entry.verificationStatus = 'verified';
      }
    }

    const remainingIssues = this.unresolvedProducts(verifiedProducts).length;
    this.verification.count += 1;
    this.verification.lastVerifiedAt = verifiedAt;
    this.verification.partial = remainingIssues > 0;
    this.verification.remainingIssues = remainingIssues;
    this.exportVerified = remainingIssues === 0;
  }

  buildReport(generatedAt = new Date().toISOString()) {
    const rows = [...this.entries.values()].map(entry => ({ ...entry }));
    const verified = rows.filter(row => row.currentStatus === 'verified').length;
    const appliedOnly = rows.filter(row => row.currentStatus === 'applied').length;
    const open = rows.filter(row => row.currentStatus === 'open').length;
    const warningRows = [...this.warningsByRow.values()]
      .sort((a, b) => a.rowIndex - b.rowIndex)
      .map(entry => ({ ...entry, warnings: [...entry.warnings] }));
    const warningsCount = warningRows.reduce((sum, entry) => sum + entry.warnings.length, 0);
    return {
      fileName: this.fileName,
      generatedAt,
      presetId: this.presetId,
      presetLabel: this.presetLabel,
      totalProducts: this.totalProducts,
      exportVerified: this.exportVerified,
      verification: { ...this.verification },
      totals: {
        initiallyBroken: rows.length,
        fixed: verified + appliedOnly,
        appliedOnly,
        verified,
        open
      },
      preFlight: {
        productsWithWarnings: warningRows.length,
        warningsCount,
        rows: warningRows
      },
      rows
    };
  }
}

export async function reopenCatalogExport({
  doc,
  files,
  presetId = doc.presetId,
  columns = doc.columns,
  createFolder = fileList => new PhotoFolder(fileList),
  shouldContinue = () => true
}) {
  const serialized = serializeCatalogCsv(doc);
  const bytes = new TextEncoder().encode(serialized);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const parseOptions = (presetId && presetId !== 'generic') || columns
    ? { presetId: presetId || 'generic', columns }
    : null;
  const reopenedDoc = parseOptions ? parseCatalogCsv(text, parseOptions) : parseCatalogCsv(text);
  if (!shouldContinue()) return null;

  const folder = createFolder(files);
  const products = [];
  reopenedDoc.rows.forEach((cells, index) => {
    if (cells.length) products.push({ cells, index });
  });

  let next = 0;
  async function checkNext() {
    while (shouldContinue() && next < products.length) {
      const product = products[next++];
      product.check = await folder.inspect(product.cells[reopenedDoc.columns.image], {
        presetId: reopenedDoc.presetId
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, products.length) }, checkNext));
  if (!shouldContinue()) return null;

  const issues = products.filter(product => Boolean(product.check?.issue)).length;
  return { bytes, doc: reopenedDoc, folder, products, issues };
}

export function reportFileName(csvFileName, sampleMode = false) {
  if (sampleMode) return 'catalog-audit-report.json';
  return csvFileName.replace(/\.(?:csv|tsv)$/i, '') + '-audit-report.json';
}

export function isFreshOperation({ operationToken, currentToken, session, activeSession }) {
  return operationToken === currentToken && Boolean(session) && session === activeSession;
}
