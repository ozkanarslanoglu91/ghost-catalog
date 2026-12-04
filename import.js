import { parseCatalogCsv, serializeCatalogCsv } from './catalog-csv.js';
import { PhotoFolder, exportPhotoPath } from './local-photos.js';

const byId = id => document.getElementById(id);
const csvInput = byId('csv');
const folderInput = byId('photos');
const results = byId('results');
const note = byId('import-note');
const scan = byId('scan-files');
const rows = byId('rows');
const sampleMode = new URLSearchParams(location.search).has('sample');
const verify = byId('verify');
let samplePhotos;
let catalog;
let editor;
let generation = 0;

function fromTemplate(id) {
  return byId(id).content.firstElementChild.cloneNode(true);
}

function releasePreview() {
  if (editor?.url) {
    URL.revokeObjectURL(editor.url);
    editor.url = null;
  }
}

function closeEditor() {
  if (!editor) return;
  releasePreview();
  editor.button.setAttribute('aria-expanded', 'false');
  editor.panel.remove();
  editor = null;
}

function updateCounts() {
  const issues = catalog.issues;
  const total = catalog.products.length;
  verify.hidden = !sampleMode || issues > 0 || catalog.verified;
  byId('counts').textContent = total + (total === 1 ? ' product' : ' products') +
    ' · ' + issues + (issues === 1 ? ' image issue' : ' image issues');
}

function showOutcome(line, product) {
  line.querySelector('.path').textContent = product.cells[catalog.doc.columns.image] || '—';
  const status = line.querySelector('.row-status');
  status.textContent = product.check.issue || 'Photo verified';
  status.classList.toggle('good', !product.check.issue);
  line.querySelector('.repair').hidden = !product.check.issue;
  const image = line.querySelector('.row-photo img');
  if (!product.check.issue) {
    const path = product.check.path;
    if (!catalog.urls.has(path)) catalog.urls.set(path, URL.createObjectURL(catalog.folder.files.get(path)));
    image.src = catalog.urls.get(path);
    image.hidden = false;
    line.querySelector('.ghost-icon__glyph').hidden = true;
  }
}

async function preview(current) {
  const path = current.select.value;
  const revision = ++current.revision;
  releasePreview();
  current.apply.disabled = true;
  current.preview.hidden = true;
  current.preview.removeAttribute('src');
  current.note.textContent = path ? 'Checking photo…' : '';
  if (!path) return;
  const valid = await catalog.folder.readable(path);
  if (editor !== current || current.revision !== revision) return;
  if (!valid) {
    current.note.textContent = 'This file could not be read as an image. Choose another photo.';
    return;
  }
  current.url = URL.createObjectURL(catalog.folder.files.get(path));
  current.preview.src = current.url;
  current.preview.hidden = false;
  current.note.textContent = 'Photo ready to apply.';
  current.apply.disabled = false;
}

function editProduct(line, product, button) {
  closeEditor();
  const panel = fromTemplate('editor-template');
  const current = {
    panel, button, revision: 0, select: panel.querySelector('select'),
    apply: panel.querySelector('.apply'), preview: panel.querySelector('img'),
    note: panel.querySelector('.repair-note')
  };
  editor = current;
  const paths = catalog.folder.paths;
  const matches = product.check.matches || [];
  if (matches.length) current.note.textContent = 'Multiple matches: ' + matches.join(', ') + '. Choose the intended file.';
  const options = document.createDocumentFragment();
  for (const path of paths) options.append(new Option(path, path));
  current.select.append(options);
  current.select.addEventListener('change', () => preview(current));
  current.apply.addEventListener('click', () => {
    if (current.apply.disabled || editor !== current) return;
    const path = current.select.value;
    product.cells[catalog.doc.columns.image] = exportPhotoPath(path);
    product.check = { path };
    catalog.issues--;
    closeEditor();
    showOutcome(line, product);
    line.classList.add('photo-restored');
    updateCounts();
    line.querySelector('.product-title').focus();
  });
  panel.querySelector('.cancel').addEventListener('click', () => {
    closeEditor();
    button.focus();
  });
  line.append(panel);
  button.setAttribute('aria-expanded', 'true');
  current.select.focus();
}

function renderResults() {
  closeEditor();
  const fragment = document.createDocumentFragment();
  for (const product of catalog.products) {
    const line = fromTemplate('row-template');
    const name = product.cells[catalog.doc.columns.name] || 'Unnamed product';
    const sku = product.cells[catalog.doc.columns.sku] || '—';
    const title = line.querySelector('.product-title');
    title.textContent = name;
    title.tabIndex = -1;
    line.querySelector('.product-meta').textContent = 'Row ' + (product.index + 2) + ' · SKU ' + sku;
    const button = line.querySelector('.repair');
    button.setAttribute('aria-label', 'Repair ' + name + ', row ' + (product.index + 2));
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => editProduct(line, product, button));
    showOutcome(line, product);
    fragment.append(line);
  }
  rows.replaceChildren(fragment);
  byId('result-name').textContent = catalog.file.name;
  updateCounts();
  results.hidden = false;
}

byId('sources').addEventListener('change', () => {
  generation++;
  byId('csv-name').textContent = csvInput.files[0]?.name || 'No file selected';
  const files = folderInput.files;
  byId('folder-name').textContent = files.length
    ? files[0].webkitRelativePath.split('/')[0] + ' (' + files.length + (files.length === 1 ? ' file)' : ' files)')
    : 'No folder selected';
  closeEditor();
  results.inert = false;
  scan.disabled = false;
  note.textContent = catalog ? 'Scan the selected files to update the results below.' : '';
});

byId('sources').addEventListener('submit', event => {
  event.preventDefault();
  const file = csvInput.files[0];
  if (file && folderInput.files.length) scanCatalog(file, folderInput.files);
});

async function scanCatalog(file, photos, verifyExport = false) {
  const version = ++generation;
  closeEditor();
  scan.disabled = true;
  results.inert = true;
  note.textContent = 'Reading CSV and checking photos…';
  try {
    let doc = catalog?.file === file ? catalog.doc : null;
    if (!doc) {
      const bytes = await file.arrayBuffer();
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
      catch { throw new Error('Save the CSV in UTF-8 and select it again.'); }
      doc = parseCatalogCsv(text);
    }
    if (version !== generation) return;
    const folder = new PhotoFolder(photos);
    const products = [];
    doc.rows.forEach((cells, index) => { if (cells.length) products.push({ cells, index }); });
    let next = 0;
    async function checkNext() {
      while (version === generation && next < products.length) {
        const product = products[next++];
        product.check = await folder.inspect(product.cells[doc.columns.image]);
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, products.length) }, checkNext));
    if (version !== generation) return;
    if (catalog) for (const url of catalog.urls.values()) URL.revokeObjectURL(url);
    const issues = products.filter(p => p.check.issue).length;
    catalog = { file, doc, folder, products, urls: new Map(), issues, verified: verifyExport && issues === 0 };
    renderResults();
    if (catalog.verified) {
      note.textContent = 'Export verified. The CSV was reopened and all photos passed a fresh scan.';
    } else {
      note.textContent = products.length ? 'Scan complete.' : 'The CSV contains headers but no products.';
    }
  } catch (error) {
    if (version !== generation) return;
    note.textContent = error.message + (catalog ? ' The previous catalog is still open.' : '');
  } finally {
    if (version === generation) {
      results.inert = false;
      scan.disabled = false;
    }
  }
}

function exportedFile() {
  const name = sampleMode ? 'catalog-updated.csv' : catalog.file.name.replace(/\.(?:csv|tsv)$/i, '') + '-updated.csv';
  return new File([serializeCatalogCsv(catalog.doc)], name, { type: 'text/csv;charset=utf-8' });
}

verify.addEventListener('click', async () => {
  await scanCatalog(exportedFile(), samplePhotos, true);
  if (verify.hidden && document.activeElement === document.body) byId('result-name').focus();
});

byId('download').addEventListener('click', () => {
  if (!catalog) return;
  const file = exportedFile();
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function openSample() {
  byId('sources').hidden = true;
  byId('page-title').textContent = 'Repair the sample catalog';
  document.title = 'Sample CSV — Ghost Catalog';
  byId('intro').textContent = 'Find the missing lantern and the damaged key photo. Repair both, then verify the exported CSV.';
  byId('sample-link').textContent = 'Restart sample';
  byId('local-link').hidden = false;
  note.textContent = 'Opening the sample files…';
  try {
    const { default: sample } = await import('./sample-data.js');
    samplePhotos = Object.entries(sample.photos).map(([name, base64]) => {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      return new File([bytes], name, { type: 'image/jpeg' });
    });
    const csv = new File([sample.csv], 'catalog.csv', { type: 'text/csv' });
    await scanCatalog(csv, samplePhotos);
  } catch {
    note.textContent = 'The sample files could not be opened. Choose Restart sample to try again.';
  }
}

if (sampleMode) openSample();
