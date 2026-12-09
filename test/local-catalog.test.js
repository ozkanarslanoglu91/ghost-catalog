import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCatalogCsv, serializeCatalogCsv } from '../public/catalog-csv.js';
import { PhotoFolder, exportPhotoPath } from '../public/local-photos.js';
import { RepairSession, reopenCatalogExport, reportFileName, isFreshOperation } from '../public/repair-session.js';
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
