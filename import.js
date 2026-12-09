import { parseCatalogCsv, serializeCatalogCsv } from './catalog-csv.js';
import { PhotoFolder, exportPhotoPath } from './local-photos.js';
import {
  RepairSession,
  reopenCatalogExport,
  reportFileName,
  isFreshOperation
} from './repair-session.js';
import {
  XLSX_MIME_TYPE,
  workbookFileName,
  createSheetsWorkbookBytes,
  buildGeminiAggregateBrief,
  canShareWorkbookFile,
  shareWorkbookFile,
  checkLocalGeminiAvailability,
  runLocalGeminiBrief
} from './google-tools.js';

const byId = id => document.getElementById(id);
const csvInput = byId('csv');
const folderInput = byId('photos');
const results = byId('results');
const note = byId('import-note');
const scan = byId('scan-files');
const rows = byId('rows');
const sampleMode = new URLSearchParams(location.search).has('sample');
const verify = byId('verify');
const guidedRepairBtn = byId('guided-repair');
const downloadReportBtn = byId('download-report');
const guidedBar = byId('guided-bar');
const guidedStatus = byId('guided-status');
const guidedStopBtn = byId('guided-stop');
const googleTools = byId('google-tools');
const downloadXlsxBtn = byId('download-xlsx');
const shareXlsxBtn = byId('share-xlsx');
const sheetsShareNote = byId('sheets-share-note');
const geminiBriefEl = byId('gemini-brief');
const copyGeminiBtn = byId('copy-gemini-brief');
const runLocalGeminiBtn = byId('run-local-gemini');
const geminiCopyNote = byId('gemini-copy-note');
const geminiOutputWrap = byId('gemini-output-wrap');
const geminiOutputEl = byId('gemini-output');

let samplePhotos;
let catalog = null;
let session = null;
let editor = null;
let generation = 0;
let briefRevision = 0;
const canShareXlsx = canShareWorkbookFile();
let canRunLocalGemini = false;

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

function resetSession() {
  closeEditor();
  if (catalog) {
    for (const url of catalog.urls.values()) URL.revokeObjectURL(url);
  }
  catalog = null;
  session = null;
  rows.replaceChildren();
  results.hidden = true;
  verify.hidden = true;
  verify.disabled = false;
  verify.textContent = 'Verify exported CSV';
  guidedRepairBtn.hidden = true;
  downloadReportBtn.hidden = true;
  guidedBar.hidden = true;
  guidedStatus.textContent = '';
  briefRevision++;
  googleTools.open = false;
  googleTools.hidden = true;
  shareXlsxBtn.hidden = true;
  shareXlsxBtn.disabled = false;
  sheetsShareNote.textContent = '';
  geminiBriefEl.value = '';
  runLocalGeminiBtn.hidden = true;
  runLocalGeminiBtn.disabled = false;
  geminiCopyNote.textContent = '';
  geminiOutputEl.textContent = '';
  geminiOutputWrap.hidden = true;
}

function updateCounts() {
  if (!catalog || !session) return;
  const issues = catalog.issues;
  const total = catalog.products.length;
  const hasProducts = total > 0;
  verify.hidden = !hasProducts || catalog.verified;
  verify.textContent = session.verification.count > 0 ? 'Re-verify exported CSV' : 'Verify exported CSV';
  verify.classList.toggle('btn--primary', issues === 0);
  verify.classList.toggle('btn--secondary', issues > 0);
  guidedRepairBtn.hidden = issues === 0 || session.guided.active;
  downloadReportBtn.hidden = false;
  guidedBar.hidden = !session.guided.active;
  briefRevision++;
  googleTools.hidden = false;
  shareXlsxBtn.hidden = !canShareXlsx;
  shareXlsxBtn.disabled = false;
  sheetsShareNote.textContent = '';
  geminiBriefEl.value = buildGeminiAggregateBrief(session.buildReport());
  runLocalGeminiBtn.hidden = !canRunLocalGemini;
  runLocalGeminiBtn.disabled = false;
  geminiCopyNote.textContent = '';
  geminiOutputEl.textContent = '';
  geminiOutputWrap.hidden = true;
  byId('counts').textContent = total + (total === 1 ? ' product' : ' products') +
    ' · ' + issues + (issues === 1 ? ' image issue' : ' image issues');
}

function showOutcome(line, product) {
  line.querySelector('.path').textContent = product.cells[catalog.doc.columns.image] || '—';
  const status = line.querySelector('.row-status');
  const pendingVerification = session.entries.get(product.index)?.currentStatus === 'applied';
  status.textContent = product.check.issue || (pendingVerification ? 'Repair applied' : 'Photo verified');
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
  const activeSession = current.session;
  const version = current.generation;
  releasePreview();
  current.apply.disabled = true;
  current.preview.hidden = true;
  current.preview.removeAttribute('src');
  current.note.textContent = path ? 'Checking photo…' : '';
  if (!path || !catalog || !activeSession) return;
  const valid = await catalog.folder.readable(path);
  if (
    !isFreshOperation({
      operationToken: version,
      currentToken: generation,
      session: activeSession,
      activeSession: session
    }) ||
    editor !== current ||
    current.revision !== revision
  ) {
    return;
  }
  if (!valid) {
    current.note.textContent = 'This file could not be read as an image. Choose another photo.';
    return;
  }
  const file = catalog.folder.files.get(path);
  if (!file) return;
  current.url = URL.createObjectURL(file);
  current.preview.src = current.url;
  current.preview.hidden = false;
  current.note.textContent = 'Photo ready to apply.';
  current.apply.disabled = false;
}

function handleGuidedStep(step) {
  if (!session || !catalog) return;
  if (!step.done) {
    const target = step.product;
    const line = catalog.rowElements.get(target.index);
    if (!line) return;
    const repairBtn = line.querySelector('.repair');
    const name = target.cells[catalog.doc.columns.name] || 'Unnamed product';
    const sku = target.cells[catalog.doc.columns.sku] || '—';
    guidedStatus.textContent = 'Guided repair · ' + step.stepIndex + ' of ' + step.totalInPass +
      ' · Row ' + (target.index + 2) + ' (' + name + ', SKU ' + sku + ')';
    updateCounts();
    editProduct(line, target, repairBtn, { guided: true });
    return;
  }

  guidedStatus.textContent = '';
  updateCounts();
  if (step.openCount === 0) {
    note.textContent = 'Guided repair complete. All product photos are verified locally; verify the exported CSV to confirm.';
    if (!verify.hidden) verify.focus();
    else byId('download').focus();
  } else {
    note.textContent = 'Guided repair finished. ' + step.openCount +
      (step.openCount === 1 ? ' unresolved row remains open.' : ' unresolved rows remain open.');
    if (!guidedRepairBtn.hidden) guidedRepairBtn.focus();
    else byId('result-name').focus();
  }
}

function stopGuidedRepair({ silent = false, returnFocus = false } = {}) {
  closeEditor();
  if (session) session.stopGuided();
  guidedStatus.textContent = '';
  if (catalog && session) updateCounts();
  if (!silent && catalog) {
    const open = catalog.issues;
    note.textContent = open
      ? 'Guided repair stopped. ' + open + (open === 1 ? ' image issue remains open.' : ' image issues remain open.')
      : 'Guided repair stopped.';
  }
  if (returnFocus) {
    if (!guidedRepairBtn.hidden) guidedRepairBtn.focus();
    else byId('result-name').focus();
  }
}

function editProduct(line, product, button, { guided = false } = {}) {
  if (!guided && session?.guided.active) {
    stopGuidedRepair({ silent: true });
  }
  closeEditor();
  const panel = fromTemplate('editor-template');
  const current = {
    panel,
    button,
    line,
    product,
    guided,
    session,
    generation,
    revision: 0,
    select: panel.querySelector('select'),
    apply: panel.querySelector('.apply'),
    skip: panel.querySelector('.skip'),
    stop: panel.querySelector('.stop'),
    cancel: panel.querySelector('.cancel'),
    preview: panel.querySelector('img'),
    note: panel.querySelector('.repair-note')
  };
  editor = current;
  current.skip.hidden = !guided;
  current.stop.hidden = !guided;
  current.cancel.hidden = guided;

  const paths = catalog.folder.paths;
  const matches = product.check.matches || [];
  if (matches.length) {
    current.note.textContent = 'Multiple matches: ' + matches.join(', ') + '. Choose the intended file.';
  }
  const options = document.createDocumentFragment();
  for (const path of paths) options.append(new Option(path, path));
  current.select.append(options);

  current.select.addEventListener('change', () => preview(current));
  current.apply.addEventListener('click', () => {
    if (
      current.apply.disabled ||
      editor !== current ||
      !isFreshOperation({
        operationToken: current.generation,
        currentToken: generation,
        session: current.session,
        activeSession: session
      })
    ) {
      return;
    }
    const path = current.select.value;
    session.recordFix(product, exportPhotoPath(path), path);
    catalog.verified = false;
    catalog.issues = session.unresolvedProducts(catalog.products).length;
    closeEditor();
    showOutcome(line, product);
    line.classList.add('photo-restored');
    if (guided && session.guided.active) {
      handleGuidedStep(session.advanceGuided(catalog.products));
    } else {
      updateCounts();
      line.querySelector('.product-title').focus();
    }
  });

  current.skip.addEventListener('click', () => {
    if (editor !== current || !session || !session.guided.active) return;
    closeEditor();
    handleGuidedStep(session.skipGuidedRow(product.index, catalog.products));
  });

  current.stop.addEventListener('click', () => {
    stopGuidedRepair({ returnFocus: true });
  });

  current.cancel.addEventListener('click', () => {
    closeEditor();
    button.focus();
  });

  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (guided) stopGuidedRepair({ returnFocus: true });
    else {
      closeEditor();
      button.focus();
    }
  });

  line.append(panel);
  button.setAttribute('aria-expanded', 'true');
  if (guided) line.scrollIntoView({ block: 'nearest' });
  current.select.focus();
}

function renderResults() {
  closeEditor();
  catalog.rowElements.clear();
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
    catalog.rowElements.set(product.index, line);
    fragment.append(line);
  }
  rows.replaceChildren(fragment);
  byId('result-name').textContent = session.fileName;
  updateCounts();
  results.hidden = false;
}

byId('sources').addEventListener('change', () => {
  const hadSession = Boolean(catalog || session);
  generation++;
  byId('csv-name').textContent = csvInput.files[0]?.name || 'No file selected';
  const files = folderInput.files;
  byId('folder-name').textContent = files.length
    ? files[0].webkitRelativePath.split('/')[0] + ' (' + files.length + (files.length === 1 ? ' file)' : ' files)')
    : 'No folder selected';
  resetSession();
  results.inert = false;
  scan.disabled = false;
  if (hadSession) {
    note.textContent = (csvInput.files[0] && files.length)
      ? 'Source changed. Scan the selected files to start a new audit and report.'
      : 'Upload cleared. Select a CSV file and photo folder to scan.';
  } else {
    note.textContent = '';
  }
});

byId('sources').addEventListener('submit', event => {
  event.preventDefault();
  const file = csvInput.files[0];
  if (!file || !folderInput.files.length) return;
  // A second scan of the same inputs checks the working copy, including pending repairs.
  if (catalog?.file === file) verifyCatalogExport();
  else scanCatalog(file, folderInput.files);
});

async function scanCatalog(file, photos) {
  const version = ++generation;
  const sourceFiles = Array.from(photos);
  closeEditor();
  if (session?.guided.active) {
    session.stopGuided();
    updateCounts();
  }
  scan.disabled = true;
  results.inert = true;
  note.textContent = 'Reading CSV and checking photos…';
  try {
    const bytes = await file.arrayBuffer();
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new Error('Save the CSV in UTF-8 and select it again.'); }
    const doc = parseCatalogCsv(text);
    if (version !== generation) return;
    const folder = new PhotoFolder(sourceFiles);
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
    session = new RepairSession({ fileName: file.name, doc, products });
    catalog = {
      file,
      doc,
      folder,
      sourceFiles,
      products,
      urls: new Map(),
      rowElements: new Map(),
      issues,
      verified: false
    };
    renderResults();
    note.textContent = products.length ? 'Scan complete.' : 'The CSV contains headers but no products.';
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

async function verifyCatalogExport() {
  if (!catalog || !session) return;
  const activeSession = session;
  const version = ++generation;
  closeEditor();
  if (session.guided.active) {
    session.stopGuided();
    updateCounts();
  }

  const startedOnVerify = document.activeElement === verify;
  let focusMovedDuringVerify = false;
  const onFocusIn = event => {
    if (event.target !== verify) focusMovedDuringVerify = true;
  };
  document.addEventListener('focusin', onFocusIn);

  scan.disabled = true;
  verify.disabled = true;
  results.inert = true;
  note.textContent = 'Verifying exported CSV and re-decoding photos…';

  try {
    const reopened = await reopenCatalogExport({
      doc: catalog.doc,
      files: catalog.sourceFiles,
      shouldContinue: () =>
        isFreshOperation({
          operationToken: version,
          currentToken: generation,
          session: activeSession,
          activeSession: session
        })
    });
    if (!reopened || generation !== version || session !== activeSession) return;

    for (const url of catalog.urls.values()) URL.revokeObjectURL(url);
    session.syncAfterVerify(reopened.products, reopened.doc.columns);
    catalog = {
      file: catalog.file,
      doc: reopened.doc,
      folder: reopened.folder,
      sourceFiles: catalog.sourceFiles,
      products: reopened.products,
      urls: new Map(),
      rowElements: new Map(),
      issues: reopened.issues,
      verified: reopened.issues === 0
    };
    renderResults();
    if (reopened.issues === 0) {
      note.textContent = 'Export verified. The CSV was reopened and all photos passed a fresh scan.';
    } else {
      note.textContent = 'Partial export verified. ' + reopened.issues +
        (reopened.issues === 1 ? ' image issue remains open.' : ' image issues remain open.');
    }
  } catch (error) {
    if (
      !isFreshOperation({
        operationToken: version,
        currentToken: generation,
        session: activeSession,
        activeSession: session
      })
    ) {
      return;
    }
    note.textContent = error.message || 'Could not verify the exported CSV.';
  } finally {
    document.removeEventListener('focusin', onFocusIn);
    if (
      isFreshOperation({
        operationToken: version,
        currentToken: generation,
        session: activeSession,
        activeSession: session
      })
    ) {
      results.inert = false;
      scan.disabled = false;
      verify.disabled = false;
      if (
        !focusMovedDuringVerify &&
        startedOnVerify &&
        (document.activeElement === document.body || document.activeElement === verify)
      ) {
        if (!verify.hidden) verify.focus();
        else byId('result-name').focus();
      }
    }
  }
}

function exportedFile() {
  const baseName = session?.fileName || catalog.file.name;
  const name = sampleMode
    ? 'catalog-updated.csv'
    : baseName.replace(/\.(?:csv|tsv)$/i, '') + '-updated.csv';
  return new File([serializeCatalogCsv(catalog.doc)], name, { type: 'text/csv;charset=utf-8' });
}

guidedRepairBtn.addEventListener('click', () => {
  if (!catalog || !session) return;
  const firstStep = session.startGuided(catalog.products);
  handleGuidedStep(firstStep);
});

guidedStopBtn.addEventListener('click', () => {
  stopGuidedRepair({ returnFocus: true });
});

verify.addEventListener('click', () => {
  verifyCatalogExport();
});

downloadReportBtn.addEventListener('click', () => {
  if (!catalog || !session) return;
  const report = session.buildReport();
  const file = new File(
    [JSON.stringify(report, null, 2)],
    reportFileName(session.fileName, sampleMode),
    { type: 'application/json;charset=utf-8' }
  );
  downloadFile(file);
});

byId('download').addEventListener('click', () => {
  if (catalog) downloadFile(exportedFile());
});

function workbookFile() {
  const bytes = createSheetsWorkbookBytes(session.buildReport());
  return new File(
    [bytes],
    workbookFileName(session.fileName, sampleMode),
    { type: XLSX_MIME_TYPE }
  );
}

downloadXlsxBtn.addEventListener('click', () => {
  if (!catalog || !session) return;
  downloadFile(workbookFile());
});

shareXlsxBtn.addEventListener('click', async () => {
  if (!catalog || !session || !canShareXlsx) return;
  const activeSession = session;
  const version = generation;
  const revision = briefRevision;
  const isFresh = () =>
    isFreshOperation({
      operationToken: version,
      currentToken: generation,
      session: activeSession,
      activeSession: session
    }) && revision === briefRevision;

  shareXlsxBtn.disabled = true;
  sheetsShareNote.textContent = '';
  const result = await shareWorkbookFile({ file: workbookFile(), isFresh });
  if (!isFresh()) return;
  shareXlsxBtn.disabled = false;
  if (result.status === 'shared') {
    sheetsShareNote.textContent = 'Workbook shared.';
  } else if (result.status === 'cancelled') {
    sheetsShareNote.textContent = '';
  } else if (result.status === 'error') {
    sheetsShareNote.textContent = result.message;
  }
});

copyGeminiBtn.addEventListener('click', async () => {
  if (!catalog || !session) return;
  const activeSession = session;
  const version = generation;
  const revision = briefRevision;
  const text = geminiBriefEl.value || buildGeminiAggregateBrief(session.buildReport());
  const isFresh = () =>
    isFreshOperation({
      operationToken: version,
      currentToken: generation,
      session: activeSession,
      activeSession: session
    }) && revision === briefRevision;

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      if (!isFresh()) return;
      geminiCopyNote.textContent = 'Aggregate brief copied. Paste it into Gemini.';
      return;
    } catch {
      if (!isFresh()) return;
    }
  }
  geminiBriefEl.focus();
  geminiBriefEl.select();
  geminiCopyNote.textContent = 'Clipboard access is unavailable here. Press Ctrl+C or Cmd+C to copy the selected brief.';
});

runLocalGeminiBtn.addEventListener('click', async () => {
  if (!catalog || !session || !canRunLocalGemini) return;
  const activeSession = session;
  const version = generation;
  const revision = briefRevision;
  const brief = geminiBriefEl.value;
  const isFresh = () =>
    isFreshOperation({
      operationToken: version,
      currentToken: generation,
      session: activeSession,
      activeSession: session
    }) && revision === briefRevision;

  runLocalGeminiBtn.disabled = true;
  geminiOutputEl.textContent = '';
  geminiOutputWrap.hidden = true;
  geminiCopyNote.textContent = 'Running Gemini on this device…';

  const result = await runLocalGeminiBrief({ brief, isFresh });
  if (!isFresh()) return;

  runLocalGeminiBtn.disabled = false;
  if (result.status === 'ok') {
    geminiOutputEl.textContent = result.text;
    geminiOutputWrap.hidden = false;
    geminiCopyNote.textContent = 'On-device Gemini analysis complete.';
  } else if (result.status === 'unavailable') {
    canRunLocalGemini = false;
    runLocalGeminiBtn.hidden = true;
    geminiCopyNote.textContent = 'On-device Gemini is unavailable. Copy the aggregate brief to use Gemini manually.';
  } else if (result.status === 'error') {
    geminiCopyNote.textContent = result.message;
  }
});

checkLocalGeminiAvailability().then(available => {
  canRunLocalGemini = available;
  if (catalog && session) {
    runLocalGeminiBtn.hidden = !available;
  }
});

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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
