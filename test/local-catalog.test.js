import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCatalogCsv, serializeCatalogCsv } from '../public/catalog-csv.js';
import { PhotoFolder, exportPhotoPath } from '../public/local-photos.js';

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
