import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseCatalogCsv, serializeCatalogCsv, inspectCsvHeaders } from '../public/catalog-csv.js';
import { detectPresetAndColumns, evaluateImagePreFlight } from '../public/catalog-presets.js';
import { parseImageDimensions } from '../public/image-dimensions.js';
import { PhotoFolder, exportPhotoPath } from '../public/local-photos.js';
import { RepairSession, reopenCatalogExport, reportFileName, isFreshOperation } from '../public/repair-session.js';
import { crc32 } from '../public/xlsx-writer.js';
import {
  GOOGLE_URLS,
  XLSX_MIME_TYPE,
  LOCAL_GEMINI_OPTIONS,
  workbookFileName,
  createSheetsWorkbookBytes,
  buildGeminiAggregateBrief,
  canShareWorkbookFile,
  shareWorkbookFile,
  checkLocalGeminiAvailability,
  runLocalGeminiBrief
} from '../public/google-tools.js';
import { sampleDataModule } from '../scripts/sample-data.mjs';

test('repairing one duplicate SKU preserves CSV dialect and other cell values', () => {
  for (const delimiter of [',', ';', '\t']) {
    const header = ['SKU', ' name ', 'image', '"notes\r\ntext"', 'notes'].join(delimiter);
    const note = '"quoted ""text""\r\nand' + delimiter + 'more"';
    const first = ['0008', 'A', '', note, '09'].join(delimiter);
    const last = ['0008', 'B', 'sub/ok.jpg', 'untouched', ''].join(delimiter);
    const input = '\uFEFF' + header + '\r\n' + first + '\r\n\r\n' + last;
    const doc = parseCatalogCsv(input);
    assert.deepEqual(doc.rows[1], []);
    assert.equal(doc.rows[0][3], 'quoted "text"\r\nand' + delimiter + 'more');
    assert.equal(serializeCatalogCsv(doc), input);
    doc.rows[0][doc.columns.image] = 'nested/new.jpg';
    const out = serializeCatalogCsv(doc);
    assert.equal(out, input.replace(first, ['0008', 'A', 'nested/new.jpg', note, '09'].join(delimiter)));
    assert.deepEqual(parseCatalogCsv(out).rows, doc.rows);
  }
});

test('replacement names that start with spreadsheet operators remain literal relative paths', () => {
  const name = '=lantern.jpg';
  const folder = new PhotoFolder([{ name, webkitRelativePath: 'Photos/' + name }]);
  assert.equal(exportPhotoPath(name), './=lantern.jpg');
  assert.equal(folder.resolve(exportPhotoPath(name)).path, name);
  assert.equal(exportPhotoPath('nested/lantern.jpg'), 'nested/lantern.jpg');
});

test('empty lines and mixed record endings survive export', () => {
  const raw = 'name,sku,image\r\nA,0001,x.jpg\n\nB,0002,\r\n\r\n';
  assert.equal(serializeCatalogCsv(parseCatalogCsv(raw)), raw);
});

test('accepts duplicate extra headers but rejects malformed or ambiguous required data', () => {
  assert.equal(parseCatalogCsv('name,sku,image,note,note').headers.length, 5);
  for (const raw of [
    'name,sku,image, IMAGE', 'title,sku,image', 'name,sku,image\nA,0001',
    'name,sku,image\n"A"x,1,', 'name,sku,image\nA,x"y,', 'name,sku,image\n"A,1,'
  ]) assert.throws(() => parseCatalogCsv(raw));
});

test('matches exact paths before basename fallback and never guesses between folders', () => {
  const paths = ['a/photo.jpg', 'b/photo.jpg', 'c/Only.png', 'dest.jpg', 'nested/dest.jpg'];
  const folder = new PhotoFolder(paths.map(path => ({ name: path.split('/').at(-1), webkitRelativePath: 'Photos/' + path })));
  assert.deepEqual(folder.resolve('photo.jpg').matches, paths.slice(0, 2));
  assert.equal(folder.resolve('Photos/a/photo.jpg').path, 'a/photo.jpg');
  assert.equal(folder.resolve('b\\photo.jpg').path, 'b/photo.jpg');
  assert.equal(folder.resolve('ONLY.png').path, 'c/Only.png');
  assert.equal(folder.resolve('dest.jpg').path, 'dest.jpg');
  assert.equal(folder.resolve('wrong/Only.png').issue, 'Not in folder');
  assert.equal(folder.resolve('https://example.org/Only.png').issue, 'Not in folder');
});

test('guided sequential repair preserves row identity for duplicate SKUs, skips/stops without mutating CSV, and finishes cleanly', () => {
  const raw = '\uFEFFsku;name;image;notes\r\n0008;First;;"keep, ""quotes"""\r\n0008;Valid;ok.jpg;untouched\r\n0008;Third;missing.jpg;009\r\n0009;Fourth;bad.jpg;end\r\n';
  const doc = parseCatalogCsv(raw);
  const products = [
    { index: 0, cells: doc.rows[0], check: { issue: 'Missing image' } },
    { index: 1, cells: doc.rows[1], check: { path: 'ok.jpg' } },
    { index: 2, cells: doc.rows[2], check: { issue: 'Not in folder' } },
    { index: 3, cells: doc.rows[3], check: { issue: 'Unreadable image' } }
  ];
  const session = new RepairSession({ fileName: 'dups.csv', doc, products });

  const step1 = session.startGuided(products);
  assert.equal(step1.done, false);
  assert.equal(step1.product.index, 0);
  assert.equal(step1.stepIndex, 1);
  assert.equal(step1.totalInPass, 3);

  // Skip row 0 (SKU 0008) — CSV must remain identical and row 2 (also SKU 0008) must still open next.
  const step2 = session.skipGuidedRow(step1.product.index, products);
  assert.equal(serializeCatalogCsv(doc), raw);
  assert.equal(step2.done, false);
  assert.equal(step2.product.index, 2);

  // Apply fix to row 2 (index 2) — only row 2 image cell changes; BOM, delimiter, quotes, leading zeros survive.
  session.recordFix(step2.product, 'fixed-third.jpg');
  const step3 = session.advanceGuided(products);
  assert.equal(step3.done, false);
  assert.equal(step3.product.index, 3);

  // Stop guided repair without applying row 3 — row 3 stays untouched.
  session.stopGuided();
  assert.equal(session.guided.active, false);
  assert.equal(doc.rows[0][2], '');
  assert.equal(doc.rows[2][2], 'fixed-third.jpg');
  assert.equal(doc.rows[3][2], 'bad.jpg');

  // Restart guided repair — opens the two remaining unresolved rows (0 and 3), then finishes cleanly.
  const restart1 = session.startGuided(products);
  assert.equal(restart1.product.index, 0);
  assert.equal(restart1.totalInPass, 2);
  session.recordFix(restart1.product, 'fixed-first.jpg');
  const restart2 = session.advanceGuided(products);
  assert.equal(restart2.product.index, 3);
  const done = session.skipGuidedRow(restart2.product.index, products);
  assert.equal(done.done, true);
  assert.equal(done.openCount, 1);
  assert.equal(session.guided.active, false);
  assert.equal(serializeCatalogCsv(doc), raw.replace('0008;First;;', '0008;First;fixed-first.jpg;').replace('0008;Third;missing.jpg;', '0008;Third;fixed-third.jpg;'));
});

test('JSON report records original and current status per initially broken row with arbitrary text and totals', () => {
  const raw = 'name,sku,image\n"Lantern, ""Wisp""\nLine2",0007,broken;name.jpg\nOk Item,0008,ok.jpg\n"Bell\t2",0009,\n';
  const doc = parseCatalogCsv(raw);
  const products = [
    { index: 0, cells: doc.rows[0], check: { issue: 'Unreadable image' } },
    { index: 1, cells: doc.rows[1], check: { path: 'ok.jpg' } },
    { index: 2, cells: doc.rows[2], check: { issue: 'Missing image' } }
  ];
  const session = new RepairSession({ fileName: 'special.csv', doc, products });
  session.recordFix(products[0], './=lantern.jpg', '=lantern.jpg');

  const report = session.buildReport('2026-12-08T18:00:00.000Z');
  const roundTripped = JSON.parse(JSON.stringify(report));
  assert.equal(roundTripped.fileName, 'special.csv');
  assert.equal(roundTripped.totalProducts, 3);
  assert.equal(roundTripped.exportVerified, false);
  assert.deepEqual(roundTripped.verification, {
    count: 0,
    lastVerifiedAt: null,
    partial: false,
    remainingIssues: null
  });
  assert.deepEqual(roundTripped.totals, {
    initiallyBroken: 2,
    fixed: 1,
    appliedOnly: 1,
    verified: 0,
    open: 1
  });
  assert.equal(roundTripped.rows.length, 2);
  assert.deepEqual(roundTripped.rows[0], {
    rowIndex: 0,
    rowNumber: 2,
    sku: '0007',
    name: 'Lantern, "Wisp"\nLine2',
    originalImage: 'broken;name.jpg',
    originalIssue: 'Unreadable image',
    currentImage: './=lantern.jpg',
    currentIssue: null,
    currentStatus: 'applied',
    verificationStatus: 'unverified'
  });
  assert.deepEqual(roundTripped.rows[1], {
    rowIndex: 2,
    rowNumber: 4,
    sku: '0009',
    name: 'Bell\t2',
    originalImage: '',
    originalIssue: 'Missing image',
    currentImage: '',
    currentIssue: 'Missing image',
    currentStatus: 'open',
    verificationStatus: 'unverified'
  });
});

test('stale async operations are rejected when session or generation resets and verify sync keeps original issues', () => {
  const doc = parseCatalogCsv('name,sku,image\nLantern,0002,\n');
  const products = [{ index: 0, cells: doc.rows[0], check: { issue: 'Missing image' } }];
  const sessionA = new RepairSession({ fileName: 'a.csv', doc, products });
  const sessionB = new RepairSession({ fileName: 'b.csv', doc, products });

  assert.equal(isFreshOperation({ operationToken: 1, currentToken: 1, session: sessionA, activeSession: sessionA }), true);
  assert.equal(isFreshOperation({ operationToken: 1, currentToken: 2, session: sessionA, activeSession: sessionA }), false);
  assert.equal(isFreshOperation({ operationToken: 1, currentToken: 1, session: sessionA, activeSession: null }), false);
  assert.equal(isFreshOperation({ operationToken: 1, currentToken: 1, session: sessionA, activeSession: sessionB }), false);

  sessionA.recordFix(products[0], 'lantern.jpg');
  assert.equal(sessionA.buildReport('2026-12-08T18:00:00.000Z').rows[0].currentStatus, 'applied');
  assert.equal(sessionA.buildReport('2026-12-08T18:00:00.000Z').rows[0].verificationStatus, 'unverified');

  sessionA.syncAfterVerify([{ index: 0, cells: ['Lantern', '0002', 'lantern.jpg'], check: { path: 'lantern.jpg' } }], doc.columns, '2026-12-08T18:01:00.000Z');
  const report = sessionA.buildReport('2026-12-08T18:02:00.000Z');
  assert.equal(report.exportVerified, true);
  assert.equal(report.rows[0].originalIssue, 'Missing image');
  assert.equal(report.rows[0].originalImage, '');
  assert.equal(report.rows[0].currentImage, 'lantern.jpg');
  assert.equal(report.rows[0].currentStatus, 'verified');
  assert.equal(report.rows[0].verificationStatus, 'verified');

  assert.equal(reportFileName('catalog.csv', true), 'catalog-audit-report.json');
  assert.equal(reportFileName('my-store.tsv', false), 'my-store-audit-report.json');
});

class ByteCheckPhotoFolder extends PhotoFolder {
  async checkFile(file) {
    return Boolean(file?.bytes && file.bytes[0] === 0xff && file.bytes[1] === 0xd8 && file.bytes[2] === 0xff);
  }
}

test('partial independent reopen verification on local CSV preserves original report, filename, and supports re-verification', async () => {
  const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const badBytes = Uint8Array.from([0x4e, 0x4f, 0x54, 0x4a, 0x50, 0x47]);
  const localFiles = [
    { name: 'ok.jpg', webkitRelativePath: 'Photos/ok.jpg', bytes: jpegBytes },
    { name: 'lantern.jpg', webkitRelativePath: 'Photos/sub/lantern.jpg', bytes: jpegBytes },
    { name: 'key.jpg', webkitRelativePath: 'Photos/key.jpg', bytes: jpegBytes },
    { name: 'damaged.jpg', webkitRelativePath: 'Photos/damaged.jpg', bytes: badBytes }
  ];

  const raw = '\uFEFFsku;name;image;notes\r\n0008;Valid;ok.jpg;keep\r\n0008;Lantern;;"a;b"\r\n0009;Key;damaged.jpg;001\r\n';
  const initialDoc = parseCatalogCsv(raw);
  const initialFolder = new ByteCheckPhotoFolder(localFiles);
  const initialProducts = [];
  for (const [index, cells] of initialDoc.rows.entries()) {
    if (cells.length) {
      initialProducts.push({ index, cells, check: await initialFolder.inspect(cells[initialDoc.columns.image]) });
    }
  }

  const session = new RepairSession({ fileName: 'my-local.csv', doc: initialDoc, products: initialProducts });

  // Repair only row 1 (Lantern), leave row 2 (Key) open — not verified yet.
  session.recordFix(initialProducts[1], 'sub/lantern.jpg');
  const beforeVerify = session.buildReport('2026-12-08T18:10:00.000Z');
  assert.equal(beforeVerify.exportVerified, false);
  assert.deepEqual(beforeVerify.totals, { initiallyBroken: 2, fixed: 1, appliedOnly: 1, verified: 0, open: 1 });
  assert.equal(beforeVerify.rows[0].currentStatus, 'applied');
  assert.equal(beforeVerify.rows[0].verificationStatus, 'unverified');

  // Partial reopen verification using a fresh ByteCheckPhotoFolder instance.
  let folderBuilds = 0;
  const partialReopen = await reopenCatalogExport({
    doc: initialDoc,
    files: localFiles,
    createFolder: files => {
      folderBuilds++;
      return new ByteCheckPhotoFolder(files);
    }
  });
  assert.equal(folderBuilds, 1);
  assert.equal(partialReopen.issues, 1);
  assert.equal(partialReopen.doc.hasBOM, true);
  assert.equal(partialReopen.doc.delimiter, ';');

  session.syncAfterVerify(partialReopen.products, partialReopen.doc.columns, '2026-12-08T18:11:00.000Z');
  const afterPartial = session.buildReport('2026-12-08T18:11:05.000Z');
  assert.equal(afterPartial.fileName, 'my-local.csv');
  assert.equal(afterPartial.exportVerified, false);
  assert.deepEqual(afterPartial.verification, {
    count: 1,
    lastVerifiedAt: '2026-12-08T18:11:00.000Z',
    partial: true,
    remainingIssues: 1
  });
  assert.deepEqual(afterPartial.totals, { initiallyBroken: 2, fixed: 1, appliedOnly: 0, verified: 1, open: 1 });
  assert.equal(afterPartial.rows[0].originalImage, '');
  assert.equal(afterPartial.rows[0].originalIssue, 'Missing image');
  assert.equal(afterPartial.rows[0].currentStatus, 'verified');
  assert.equal(afterPartial.rows[0].verificationStatus, 'verified');
  assert.equal(afterPartial.rows[1].originalImage, 'damaged.jpg');
  assert.equal(afterPartial.rows[1].currentStatus, 'open');
  assert.equal(afterPartial.rows[1].verificationStatus, 'failed');

  // Repair remaining row on reopened doc — exportVerified becomes false until re-verified.
  session.recordFix(partialReopen.products[2], 'key.jpg');
  const beforeReverify = session.buildReport('2026-12-08T18:12:00.000Z');
  assert.equal(beforeReverify.exportVerified, false);
  assert.deepEqual(beforeReverify.totals, { initiallyBroken: 2, fixed: 2, appliedOnly: 1, verified: 1, open: 0 });
  assert.equal(beforeReverify.rows[1].currentStatus, 'applied');
  assert.equal(beforeReverify.rows[1].verificationStatus, 'unverified');

  // Re-verify full repaired CSV from serialized bytes with a fresh folder.
  const fullReopen = await reopenCatalogExport({
    doc: partialReopen.doc,
    files: localFiles,
    createFolder: files => {
      folderBuilds++;
      return new ByteCheckPhotoFolder(files);
    }
  });
  assert.equal(folderBuilds, 2);
  assert.equal(fullReopen.issues, 0);
  session.syncAfterVerify(fullReopen.products, fullReopen.doc.columns, '2026-12-08T18:13:00.000Z');

  const afterFull = session.buildReport('2026-12-08T18:13:05.000Z');
  assert.equal(afterFull.fileName, 'my-local.csv');
  assert.equal(afterFull.exportVerified, true);
  assert.deepEqual(afterFull.verification, {
    count: 2,
    lastVerifiedAt: '2026-12-08T18:13:00.000Z',
    partial: false,
    remainingIssues: 0
  });
  assert.deepEqual(afterFull.totals, { initiallyBroken: 2, fixed: 2, appliedOnly: 0, verified: 2, open: 0 });
  assert.equal(serializeCatalogCsv(fullReopen.doc), raw.replace('0008;Lantern;;', '0008;Lantern;sub/lantern.jpg;').replace('0009;Key;damaged.jpg;', '0009;Key;key.jpg;'));
});

test('bundled sample catalog supports partial verification then full re-verification', async () => {
  const mod = await sampleDataModule();
  const sample = JSON.parse(mod.replace(/^export default\s+/, '').replace(/;\s*$/, ''));
  const sampleFiles = Object.entries(sample.photos).map(([name, b64]) => ({
    name,
    webkitRelativePath: 'sample/' + name,
    bytes: Uint8Array.from(Buffer.from(b64, 'base64'))
  }));

  const doc = parseCatalogCsv(sample.csv);
  const folder = new ByteCheckPhotoFolder(sampleFiles);
  const products = [];
  for (const [index, cells] of doc.rows.entries()) {
    if (cells.length) products.push({ index, cells, check: await folder.inspect(cells[doc.columns.image]) });
  }
  const session = new RepairSession({ fileName: 'catalog.csv', doc, products });
  assert.equal(session.unresolvedProducts(products).length, 2);

  // Repair Wisp Lantern only and partially verify.
  session.recordFix(products[1], 'wisp-lantern.jpg');
  const partial = await reopenCatalogExport({
    doc,
    files: sampleFiles,
    createFolder: files => new ByteCheckPhotoFolder(files)
  });
  assert.equal(partial.issues, 1);
  session.syncAfterVerify(partial.products, partial.doc.columns);
  assert.equal(session.buildReport().totals.verified, 1);
  assert.equal(session.buildReport().totals.open, 1);

  // Repair Belfry Key and re-verify.
  session.recordFix(partial.products[2], 'belfry-key.jpg');
  const full = await reopenCatalogExport({
    doc: partial.doc,
    files: sampleFiles,
    createFolder: files => new ByteCheckPhotoFolder(files)
  });
  assert.equal(full.issues, 0);
  session.syncAfterVerify(full.products, full.doc.columns);
  assert.equal(session.buildReport().exportVerified, true);
  assert.deepEqual(session.buildReport().totals, {
    initiallyBroken: 2,
    fixed: 2,
    appliedOnly: 0,
    verified: 2,
    open: 0
  });
});

function readZipStoreEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'ZIP EOCD signature present');
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const files = new Map();
  let ptr = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    assert.equal(view.getUint32(ptr, true), 0x02014b50);
    const method = view.getUint16(ptr + 10, true);
    assert.equal(method, 0); // STORE
    const expectedCrc = view.getUint32(ptr + 16, true);
    const size = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    assert.equal(view.getUint32(localOffset, true), 0x04034b50);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const payload = bytes.subarray(dataStart, dataStart + size);
    assert.equal(crc32(payload), expectedCrc);
    files.set(name, decoder.decode(payload));
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

test('Google Sheets XLSX writer creates valid Summary and Issues tabs with literal strings, numeric counts, Unicode, newlines, and zero-issue header', () => {
  const zeroIssuesReport = {
    fileName: 'clean.csv',
    generatedAt: '2026-12-08T18:30:00.000Z',
    totalProducts: 4,
    exportVerified: true,
    verification: { count: 1, lastVerifiedAt: '2026-12-08T18:29:00.000Z', partial: false, remainingIssues: 0 },
    totals: { initiallyBroken: 0, fixed: 0, appliedOnly: 0, verified: 0, open: 0 },
    rows: []
  };
  const cleanFiles = readZipStoreEntries(createSheetsWorkbookBytes(zeroIssuesReport));
  assert.match(cleanFiles.get('xl/workbook.xml'), /<sheet name="Summary" sheetId="1" r:id="rId1"\/>/);
  assert.match(cleanFiles.get('xl/workbook.xml'), /<sheet name="Issues" sheetId="2" r:id="rId2"\/>/);
  const cleanIssuesXml = cleanFiles.get('xl/worksheets/sheet2.xml');
  assert.match(cleanIssuesXml, /<row r="1">.*Original issue.*Current status.*<\/row>/);
  assert.equal(cleanIssuesXml.includes('<row r="2">'), false);

  const report = {
    fileName: 'café-catalog.csv',
    generatedAt: '2026-12-08T18:31:00.000Z',
    totalProducts: 12,
    exportVerified: false,
    verification: { count: 1, lastVerifiedAt: '2026-12-08T18:30:30.000Z', partial: true, remainingIssues: 2 },
    totals: { initiallyBroken: 3, fixed: 1, appliedOnly: 0, verified: 1, open: 2 },
    rows: [
      {
        rowIndex: 0,
        rowNumber: 2,
        sku: '0008',
        name: '=SUM(A1) & "Café" <tag>\nLine 2 \'日本語\'',
        originalImage: '',
        originalIssue: 'Missing image',
        currentImage: './=lantern.jpg',
        currentIssue: null,
        currentStatus: 'verified',
        verificationStatus: 'verified'
      },
      {
        rowIndex: 1,
        rowNumber: 3,
        sku: '0001',
        name: '+123-Formula @test',
        originalImage: 'bad&img.jpg',
        originalIssue: 'Unreadable image',
        currentImage: 'bad&img.jpg',
        currentIssue: 'Unreadable image',
        currentStatus: 'open',
        verificationStatus: 'failed'
      }
    ]
  };

  const files = readZipStoreEntries(createSheetsWorkbookBytes(report));
  const summaryXml = files.get('xl/worksheets/sheet1.xml');
  const issuesXml = files.get('xl/worksheets/sheet2.xml');
  const stylesXml = files.get('xl/styles.xml');

  assert.match(stylesXml, /<xf numFmtId="49"[^>]*applyNumberFormat="1"/);
  assert.match(summaryXml, /<c r="B4" t="n"><v>12<\/v><\/c>/);
  assert.match(summaryXml, /<c r="B5" t="n"><v>3<\/v><\/c>/);
  assert.match(issuesXml, /<c r="A2" t="n"><v>2<\/v><\/c>/);
  assert.match(issuesXml, /<c r="B2" t="inlineStr" s="2"><is><t>0008<\/t><\/is><\/c>/);
  assert.match(
    issuesXml,
    /<c r="C2" t="inlineStr" s="2"><is><t xml:space="preserve">=SUM\(A1\) &amp; &quot;Café&quot; &lt;tag&gt;\nLine 2 &apos;日本語&apos;<\/t><\/is><\/c>/
  );
  assert.match(issuesXml, /<c r="C3" t="inlineStr" s="2"><is><t>\+123-Formula @test<\/t><\/is><\/c>/);
  assert.equal(issuesXml.includes('<f>'), false);
  assert.equal(workbookFileName('catalog.csv', true), 'catalog-audit.xlsx');
  assert.equal(workbookFileName('my-store.tsv', false), 'my-store-audit.xlsx');
});

test('Gemini aggregate brief contains only counts and fixed built-in labels with no raw catalog data, and official URLs carry no data', () => {
  const report = {
    fileName: 'secret-vendor-catalog-2026.csv',
    generatedAt: '2026-12-08T18:35:00.000Z',
    totalProducts: 10,
    exportVerified: false,
    verification: { count: 1, lastVerifiedAt: '2026-12-08T18:34:00.000Z', partial: true, remainingIssues: 2 },
    totals: { initiallyBroken: 3, fixed: 1, appliedOnly: 1, verified: 0, open: 2 },
    rows: [
      {
        rowIndex: 0,
        rowNumber: 2,
        sku: 'SECRET-SKU-0099',
        name: 'Private Product Alpha',
        originalImage: 'private-folder/alpha-photo.jpg',
        originalIssue: 'Missing image',
        currentImage: 'private-folder/fixed-alpha.jpg',
        currentIssue: null,
        currentStatus: 'applied',
        verificationStatus: 'unverified'
      },
      {
        rowIndex: 1,
        rowNumber: 3,
        sku: 'SECRET-SKU-0100',
        name: 'Private Product Beta',
        originalImage: 'secret/beta.jpg',
        originalIssue: 'Unreadable image',
        currentImage: 'secret/beta.jpg',
        currentIssue: 'Unreadable image',
        currentStatus: 'open',
        verificationStatus: 'failed'
      },
      {
        rowIndex: 2,
        rowNumber: 4,
        sku: 'SECRET-SKU-0101',
        name: 'Private Product Gamma',
        originalImage: 'secret/gamma.jpg',
        originalIssue: 'Custom raw leak string',
        currentImage: 'secret/gamma.jpg',
        currentIssue: 'Custom raw leak string',
        currentStatus: 'open',
        verificationStatus: 'failed'
      }
    ]
  };

  const brief = buildGeminiAggregateBrief(report);
  assert.match(brief, /Total products scanned: 10/);
  assert.match(brief, /Rows with initial photo issues: 3/);
  assert.match(brief, /Repaired rows: 1 \(0 independently verified, 1 applied pending CSV verification\)/);
  assert.match(brief, /Remaining open issues: 2/);
  assert.match(brief, /- Missing image: 1/);
  assert.match(brief, /- Unreadable image: 1/);
  assert.match(brief, /- Other image issue: 1/);

  for (const forbidden of [
    'secret-vendor-catalog-2026.csv',
    'SECRET-SKU-0099',
    'SECRET-SKU-0100',
    'SECRET-SKU-0101',
    'Private Product',
    'private-folder',
    'alpha-photo',
    'beta.jpg',
    'gamma.jpg',
    'Custom raw leak string'
  ]) {
    assert.equal(brief.includes(forbidden), false, `brief must not contain ${forbidden}`);
  }

  for (const url of Object.values(GOOGLE_URLS)) {
    const parsed = new URL(url);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(parsed.search, '');
    assert.equal(parsed.hash, '');
  }
});

test('Share workbook capability check and shareWorkbookFile handle support, cancellation without error, failures, and stale resets', async () => {
  class StubFile {
    constructor(parts, name, opts) {
      this.parts = parts;
      this.name = name;
      this.type = opts?.type;
    }
  }

  assert.equal(canShareWorkbookFile(null, StubFile), false);
  assert.equal(canShareWorkbookFile({ share: async () => {} }, StubFile), false);
  assert.equal(
    canShareWorkbookFile({ share: async () => {}, canShare: () => false }, StubFile),
    false
  );
  assert.equal(
    canShareWorkbookFile({
      share: async () => {},
      canShare: ({ files }) => {
        assert.equal(files.length, 1);
        assert.equal(files[0].type, XLSX_MIME_TYPE);
        return true;
      }
    }, StubFile),
    true
  );

  const file = new StubFile([new Uint8Array([1, 2])], 'catalog-audit.xlsx', { type: XLSX_MIME_TYPE });

  // Successful share
  const shared = await shareWorkbookFile({
    file,
    nav: {
      share: async payload => {
        assert.equal(payload.files[0], file);
        assert.equal(payload.title, 'catalog-audit.xlsx');
      }
    }
  });
  assert.deepEqual(shared, { status: 'shared' });

  // User cancelled share (AbortError) must not report an error
  const cancelled = await shareWorkbookFile({
    file,
    nav: {
      share: async () => {
        const err = new Error('Share cancelled');
        err.name = 'AbortError';
        throw err;
      }
    }
  });
  assert.deepEqual(cancelled, { status: 'cancelled' });

  // Non-abort share error falls back cleanly
  const errored = await shareWorkbookFile({
    file,
    nav: {
      share: async () => {
        throw new Error('Share target failed');
      }
    }
  });
  assert.equal(errored.status, 'error');
  assert.match(errored.message, /Download for Google Sheets/);

  // Stale session during share
  let fresh = true;
  const stale = await shareWorkbookFile({
    file,
    nav: {
      share: async () => {
        fresh = false;
      }
    },
    isFresh: () => fresh
  });
  assert.deepEqual(stale, { status: 'stale' });
});

test('Chrome built-in Gemini Nano checks available-only, prompts exact brief, destroys session, and guards against errors and stale resets', async () => {
  assert.equal(await checkLocalGeminiAvailability(undefined), false);

  // Must not trigger download/create when status is downloadable/downloading/unavailable
  for (const status of ['downloadable', 'downloading', 'unavailable']) {
    let created = false;
    const ok = await checkLocalGeminiAvailability({
      availability: async opts => {
        assert.deepEqual(opts, LOCAL_GEMINI_OPTIONS);
        return status;
      },
      create: async () => {
        created = true;
        return {};
      }
    });
    assert.equal(ok, false);
    assert.equal(created, false);
  }

  // Happy path: available -> create -> prompt(exact brief) -> destroy
  let destroyed = 0;
  let promptedWith = null;
  const brief = 'Catalog photo audit summary (aggregate counts only)...';
  const success = await runLocalGeminiBrief({
    brief,
    LanguageModelCtor: {
      availability: async () => 'available',
      create: async opts => {
        assert.deepEqual(opts, LOCAL_GEMINI_OPTIONS);
        return {
          prompt: async input => {
            promptedWith = input;
            return 'Checklist item 1';
          },
          destroy: () => {
            destroyed++;
          }
        };
      }
    }
  });
  assert.deepEqual(success, { status: 'ok', text: 'Checklist item 1' });
  assert.equal(promptedWith, brief);
  assert.equal(destroyed, 1);

  // Runtime failure still destroys session and returns clean error
  let errorDestroyed = 0;
  const failed = await runLocalGeminiBrief({
    brief,
    LanguageModelCtor: {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => {
          throw new Error('Inference error');
        },
        destroy: () => {
          errorDestroyed++;
        }
      })
    }
  });
  assert.equal(failed.status, 'error');
  assert.equal(errorDestroyed, 1);

  // Stale reset/repair/verification during prompt still destroys session and suppresses stale result
  let fresh = true;
  let staleDestroyed = 0;
  const stale = await runLocalGeminiBrief({
    brief,
    isFresh: () => fresh,
    LanguageModelCtor: {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => {
          fresh = false;
          return 'Stale answer';
        },
        destroy: () => {
          staleDestroyed++;
        }
      })
    }
  });
  assert.deepEqual(stale, { status: 'stale' });
  assert.equal(staleDestroyed, 1);
});

function makePngHeader(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function makeJpegHeader(width, height) {
  const bytes = new Uint8Array(19);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x09, 0x08], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(13, height, false);
  view.setUint16(15, width, false);
  return bytes;
}

function makeGifHeader(width, height) {
  const bytes = new Uint8Array(10);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return bytes;
}

function makeWebpVp8Header(width, height) {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x20], 12); // VP8
  bytes.set([0x9d, 0x01, 0x2a], 23);
  const view = new DataView(bytes.buffer);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return bytes;
}

test('auto-detects Shopify, WooCommerce, Trendyol, Amazon, and Etsy CSV dialects and preserves custom column mapping on reopen', async () => {
  assert.equal(detectPresetAndColumns(['Handle', 'Title', 'Variant SKU', 'Image Src']).presetId, 'shopify');
  assert.equal(detectPresetAndColumns(['ID', 'Name', 'SKU', 'Images']).presetId, 'woocommerce');
  assert.equal(detectPresetAndColumns(['Barkod', 'Ürün Adı', 'Görsel Linki']).presetId, 'trendyol');
  assert.equal(detectPresetAndColumns(['item_name', 'seller-sku', 'main_image_url']).presetId, 'amazon');
  assert.equal(detectPresetAndColumns(['TITLE', 'SKU', 'IMAGE1']).presetId, 'etsy');

  const raw = '\uFEFFBarkod;Ürün Adı;Görsel Linki;Fiyat\r\n0042;Keten Gömlek;ok.jpg;499\r\n0043;Deri Çanta;;1200\r\n';
  const inspected = inspectCsvHeaders(raw);
  assert.equal(inspected.detected.presetId, 'trendyol');
  assert.equal(inspected.delimiter, ';');
  assert.equal(inspected.hasBOM, true);

  const doc = parseCatalogCsv(raw, { presetId: 'auto' });
  assert.equal(doc.presetId, 'trendyol');
  assert.deepEqual(doc.columns, { name: 1, sku: 0, image: 2 });
  assert.equal(serializeCatalogCsv(doc), raw);

  // Manual custom column mapping survives reopenCatalogExport
  const customRaw = 'ColA,ColB,ColC,ColD\n0010,Custom Lamp,missing.jpg,keep\n';
  const customDoc = parseCatalogCsv(customRaw, {
    presetId: 'shopify',
    columns: { sku: 0, name: 1, image: 2 }
  });
  class ValidPngFolder extends PhotoFolder {
    async checkFile() {
      return { ok: true, width: 1200, height: 1200 };
    }
  }
  customDoc.rows[0][customDoc.columns.image] = 'lamp.png';
  const reopened = await reopenCatalogExport({
    doc: customDoc,
    files: [{ name: 'lamp.png', webkitRelativePath: 'Photos/lamp.png' }],
    createFolder: files => new ValidPngFolder(files)
  });
  assert.equal(reopened.issues, 0);
  assert.equal(reopened.doc.presetId, 'shopify');
  assert.deepEqual(reopened.doc.columns, { sku: 0, name: 1, image: 2 });
  assert.deepEqual(reopened.products[0].check.dimensions, { width: 1200, height: 1200 });
  assert.deepEqual(reopened.products[0].check.warnings, []);
});

test('parseImageDimensions decodes PNG, JPEG, GIF, and WebP headers and rejects corrupt data', async () => {
  assert.deepEqual(parseImageDimensions(makePngHeader(1200, 1200)), { format: 'png', width: 1200, height: 1200 });
  assert.deepEqual(parseImageDimensions(makeJpegHeader(600, 900)), { format: 'jpeg', width: 600, height: 900 });
  assert.deepEqual(parseImageDimensions(makeGifHeader(320, 240)), { format: 'gif', width: 320, height: 240 });
  assert.deepEqual(parseImageDimensions(makeWebpVp8Header(1000, 1000)), { format: 'webp', width: 1000, height: 1000 });
  const realJpeg = new Uint8Array(await readFile(path.resolve('images/wisp-lantern.jpg')));
  const realDims = parseImageDimensions(realJpeg);
  assert.equal(realDims?.format, 'jpeg');
  assert.ok(realDims && realDims.width > 0 && realDims.height > 0);
  assert.equal(parseImageDimensions(Uint8Array.from([0x4e, 0x4f, 0x54, 0x49, 0x4d, 0x47])), null);
  assert.equal(parseImageDimensions(new Uint8Array(2)), null);
});

test('pre-flight quality warnings distinguish non-blocking size/aspect hints from blocking errors in reports and XLSX', async () => {
  const shopifyWarnings = evaluateImagePreFlight({ width: 300, height: 600 }, 'shopify');
  assert.equal(shopifyWarnings.length, 2);
  assert.match(shopifyWarnings[0], /Low resolution/);
  assert.match(shopifyWarnings[1], /Non-square/);

  const trendyolWarnings = evaluateImagePreFlight({ width: 1200, height: 800 }, 'trendyol');
  assert.equal(trendyolWarnings.length, 1);
  assert.match(trendyolWarnings[0], /Landscape orientation/);

  const sizeWarnings = evaluateImagePreFlight({ width: 1200, height: 1800 }, 'trendyol', {
    fileSize: 6 * 1024 * 1024
  });
  assert.equal(sizeWarnings.length, 1);
  assert.match(sizeWarnings[0], /Large file size \(6\.0 MB; Trendyol recommends under 5 MB\)/);

  class DimensionPhotoFolder extends PhotoFolder {
    async checkFile(file) {
      const dims = parseImageDimensions(file.bytes);
      return dims ? { ok: true, width: dims.width, height: dims.height } : { ok: false, width: null, height: null };
    }
  }

  const folder = new DimensionPhotoFolder([
    { name: 'small.png', webkitRelativePath: 'Photos/small.png', bytes: makePngHeader(300, 300) },
    { name: 'ok.png', webkitRelativePath: 'Photos/ok.png', bytes: makePngHeader(1200, 1200) }
  ]);
  const raw = 'Handle,Title,Variant SKU,Image Src\nh1,Small Shirt,SKU-1,small.png\nh2,Large Shirt,SKU-2,ok.png\nh3,Secret Item,SKU-3,\n';
  const doc = parseCatalogCsv(raw, { presetId: 'shopify' });
  const products = [];
  for (const [index, cells] of doc.rows.entries()) {
    if (cells.length) products.push({ index, cells, check: await folder.inspect(cells[doc.columns.image], { presetId: doc.presetId }) });
  }

  assert.equal(products[0].check.issue, undefined);
  assert.equal(products[0].check.warnings.length, 1);
  assert.equal(products[1].check.warnings.length, 0);
  assert.equal(products[2].check.issue, 'Missing image');

  const session = new RepairSession({ fileName: 'shopify.csv', doc, products });
  const report = session.buildReport('2026-12-09T12:00:00.000Z');
  assert.equal(report.presetId, 'shopify');
  assert.equal(report.preFlight.productsWithWarnings, 1);
  assert.equal(report.preFlight.warningsCount, 1);

  const brief = buildGeminiAggregateBrief(report);
  assert.match(brief, /Resolution or aspect quality warnings: 1 across 1 products/);
  assert.equal(brief.includes('Secret Item'), false);
  assert.equal(brief.includes('SKU-3'), false);

  const xlsxFiles = readZipStoreEntries(createSheetsWorkbookBytes(report));
  assert.ok(xlsxFiles.has('xl/worksheets/sheet3.xml'), 'Warnings sheet included when warnings exist');
  assert.match(xlsxFiles.get('xl/workbook.xml'), /<sheet name="Warnings" sheetId="3" r:id="rId3"\/>/);
});

test('zero-dependency Node CLI audits directories, enforces --strict, writes JSON/XLSX, and returns CI exit codes', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'ghost-catalog-cli-'));
  try {
    const photosDir = path.join(workDir, 'photos');
    await mkdir(photosDir, { recursive: true });
    await writeFile(path.join(photosDir, 'clean.png'), makePngHeader(1200, 1200));
    await writeFile(path.join(photosDir, 'lowres.png'), makePngHeader(300, 300));
    await writeFile(path.join(photosDir, 'corrupt.jpg'), Uint8Array.from([1, 2, 3, 4, 5]));

    // 1. Clean catalog -> exit 0
    const cleanCsv = path.join(workDir, 'clean.csv');
    await writeFile(cleanCsv, 'Title,Variant SKU,Image Src\nSquare Tee,001,clean.png\n');
    const cleanRun = spawnSync(process.execPath, [
      'cli/ghost-catalog.mjs', '--csv', cleanCsv, '--photos', photosDir, '--preset', 'shopify', '--strict'
    ], { encoding: 'utf8' });
    assert.equal(cleanRun.status, 0, cleanRun.stderr);
    assert.match(cleanRun.stdout, /Blocking image issues: 0/);
    assert.match(cleanRun.stdout, /Quality warnings: 0/);

    // 2. Low-res warning -> exit 0 normal, exit 1 with --strict
    const warnCsv = path.join(workDir, 'warn.csv');
    await writeFile(warnCsv, 'Title,Variant SKU,Image Src\nSmall Tee,002,lowres.png\n');
    const warnNormal = spawnSync(process.execPath, [
      'cli/ghost-catalog.mjs', '--csv', warnCsv, '--photos', photosDir, '--preset', 'shopify'
    ], { encoding: 'utf8' });
    assert.equal(warnNormal.status, 0);
    const warnStrict = spawnSync(process.execPath, [
      'cli/ghost-catalog.mjs', '--csv', warnCsv, '--photos', photosDir, '--preset', 'shopify', '--strict'
    ], { encoding: 'utf8' });
    assert.equal(warnStrict.status, 1);

    // 3. Corrupt image + JSON & XLSX outputs -> exit 1
    const brokenCsv = path.join(workDir, 'broken.csv');
    const jsonOut = path.join(workDir, 'out', 'report.json');
    const xlsxOut = path.join(workDir, 'out', 'report.xlsx');
    await writeFile(brokenCsv, 'Title,Variant SKU,Image Src\nBroken Item,003,corrupt.jpg\n');
    const brokenRun = spawnSync(process.execPath, [
      'cli/ghost-catalog.mjs', '--csv', brokenCsv, '--photos', photosDir, '--json', jsonOut, '--xlsx', xlsxOut
    ], { encoding: 'utf8' });
    assert.equal(brokenRun.status, 1);
    const report = JSON.parse(await readFile(jsonOut, 'utf8'));
    assert.equal(report.totals.open, 1);
    assert.equal(report.rows[0].originalIssue, 'Unreadable image');
    const xlsxBytes = new Uint8Array(await readFile(xlsxOut));
    const entries = readZipStoreEntries(xlsxBytes);
    assert.ok(entries.has('xl/worksheets/sheet1.xml'));
    assert.ok(entries.has('xl/worksheets/sheet2.xml'));

    // 4. Invalid CLI args -> exit 2
    const badArgs = spawnSync(process.execPath, [
      'cli/ghost-catalog.mjs', '--preset', 'unknown-platform'
    ], { encoding: 'utf8' });
    assert.equal(badArgs.status, 2);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});




