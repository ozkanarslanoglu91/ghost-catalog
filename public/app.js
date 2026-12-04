import { inspectCatalog, localImageHref } from './image-audit.js';

(function () {
  'use strict';

  /* ─── State ──────────────────────────────────────────────────── */
  const state = {
    origin:   [],       // immutable source loaded from catalog.json
    catalog:  [],       // mutable working copy
    fixes:    new Map(),// sku → imagePath from sampleFixes
    selected: null,     // { sku, image } | null
    issues:   null,      // last completed audit, or null before scanning
    generation: 0,       // reset invalidates an unfinished audit
    busy: false
  };

  /* ─── DOM refs ───────────────────────────────────────────────── */
  const grid       = document.getElementById('product-grid');
  const toolbar    = document.querySelector('.toolbar');
  const statusEl   = document.getElementById('audit-status');
  const btnScan    = document.getElementById('btn-scan');
  const btnApply   = document.getElementById('btn-apply');
  const btnReset   = document.getElementById('btn-reset');

  /* ─── Data helpers ───────────────────────────────────────────── */
  function deepCopy(arr) {
    return arr.map(p => Object.assign({}, p));
  }

  async function fetchCatalog() {
    const response = await fetch('catalog.json');
    if (!response.ok) throw new Error('Failed to load catalog.json');
    const data = await response.json();

    state.origin  = data.products || [];
    const example = document.getElementById('switch-example');
    if (new URLSearchParams(location.search).get('example') === 'broken-link') {
      state.origin = state.origin.map(product => product.sku === 'GC-103'
        ? { ...product, image: 'images/retired/wisp-lantern.jpg' }
        : product);
      example.href = location.pathname;
      example.textContent = 'Try the missing-photo example';
    }
    state.catalog = deepCopy(state.origin);

    state.fixes.clear();
    (data.sampleFixes || []).forEach(function (fix) {
      state.fixes.set(fix.sku, fix.image);
    });
  }

  /* ─── Audit ──────────────────────────────────────────────────── */
  function reset() {
    state.generation++;
    state.busy = false;
    state.catalog = deepCopy(state.origin);
    state.selected = null;
    state.issues = null;
    btnScan.disabled = false;
  }

  /* ─── Status badge ───────────────────────────────────────────── */
  function updateStatus(issues, note = '') {
    statusEl.removeAttribute('hidden');
    statusEl.className = 'status-badge';

    if (issues.size > 0) {
      statusEl.classList.add('status-badge--issues');
      const noun = issues.size === 1 ? 'issue' : 'issues';
      statusEl.textContent = issues.size + ' ' + noun + ' found' + note;
    } else {
      statusEl.classList.add('status-badge--clear');
      statusEl.textContent = '0 issues found';
    }
  }

  function hideStatus() {
    statusEl.setAttribute('hidden', '');
    statusEl.textContent = '';
    statusEl.className = 'status-badge';
  }

  /* ─── Apply button state ─────────────────────────────────────── */
  function syncApplyButton() {
    btnApply.disabled = state.busy || state.selected === null;
  }

  /* ─── Card rendering ─────────────────────────────────────────── */
  function buildProductCard(product) {
    const card = document.createElement('article');
    card.className = 'card card--ok';
    card.setAttribute('aria-label', product.name + ', SKU ' + product.sku);

    const wrap = document.createElement('div');
    wrap.className = 'card__image-wrap';

    const img = document.createElement('img');
    const href = localImageHref(product.image);
    if (href) img.src = href;
    img.alt = product.name;
    img.addEventListener('error', function () {
      wrap.removeChild(img);
      const ph = document.createElement('div');
      ph.className = 'card__placeholder';
      ph.setAttribute('aria-hidden', 'true');
      ph.textContent = '◈';
      wrap.appendChild(ph);
    });
    wrap.appendChild(img);

    const meta = document.createElement('div');
    meta.className = 'card__meta';

    const name = document.createElement('h2');
    name.className = 'card__name';
    name.textContent = product.name;

    const sku = document.createElement('p');
    sku.className = 'card__sku';
    sku.textContent = product.sku;

    meta.appendChild(name);
    meta.appendChild(sku);
    card.appendChild(wrap);
    card.appendChild(meta);
    return card;
  }

  function buildUnscannedCard(product) {
    // Before any scan: show photo if present, placeholder if not
    if (product.image) {
      return buildProductCard(product);
    }
    // null image but not yet scanned — show placeholder, no ghost styling
    const card = document.createElement('article');
    card.className = 'card';
    card.setAttribute('aria-label', product.name + ', SKU ' + product.sku);

    const wrap = document.createElement('div');
    wrap.className = 'card__image-wrap';
    const ph = document.createElement('div');
    ph.className = 'card__placeholder';
    ph.setAttribute('aria-hidden', 'true');
    ph.textContent = '◈';
    wrap.appendChild(ph);

    const meta = document.createElement('div');
    meta.className = 'card__meta';
    const name = document.createElement('h2');
    name.className = 'card__name';
    name.textContent = product.name;
    const sku = document.createElement('p');
    sku.className = 'card__sku';
    sku.textContent = product.sku;
    meta.appendChild(name);
    meta.appendChild(sku);

    card.appendChild(wrap);
    card.appendChild(meta);
    return card;
  }

  function buildGhostCard(product, reason) {
    const card = document.createElement('article');
    card.className = 'card card--ghost';
    card.setAttribute('aria-label', product.name + ', SKU ' + product.sku + ' — ' + reason.toLowerCase());

    /* ── image area: ghost icon ── */
    const wrap = document.createElement('div');
    wrap.className = 'card__image-wrap';

    const icon = document.createElement('div');
    icon.className = 'ghost-icon';
    icon.setAttribute('aria-hidden', 'true');

    const glyph = document.createElement('span');
    glyph.className = 'ghost-icon__glyph';
    glyph.textContent = '◈';

    const iconLabel = document.createElement('span');
    iconLabel.className = 'ghost-icon__label';
    iconLabel.textContent = reason;

    icon.appendChild(glyph);
    icon.appendChild(iconLabel);
    wrap.appendChild(icon);

    /* ── meta ── */
    const meta = document.createElement('div');
    meta.className = 'card__meta';

    const name = document.createElement('h2');
    name.className = 'card__name';
    name.textContent = product.name;

    const sku = document.createElement('p');
    sku.className = 'card__sku';
    sku.textContent = product.sku;

    meta.appendChild(name);
    meta.appendChild(sku);

    card.appendChild(wrap);
    card.appendChild(meta);

    /* ── fix strip (only if a sample fix exists) ── */
    const fixPath = state.fixes.get(product.sku);
    const fixHref = localImageHref(fixPath);
    if (fixHref) {
      const strip = document.createElement('div');
      strip.className = 'fix-strip';

      const stripLabel = document.createElement('p');
      stripLabel.className = 'fix-strip__label';
      stripLabel.textContent = 'Choose the replacement photo';

      const options = document.createElement('div');
      options.className = 'fix-strip__options';

      const thumbBtn = document.createElement('button');
      thumbBtn.type = 'button';
      thumbBtn.className = 'fix-thumb';

      // Derive a readable filename from the path
      const filename = fixPath.split('/').pop().replace(/\.[^.]+$/, '').replace(/-/g, ' ');
      thumbBtn.setAttribute(
        'aria-label',
        'Use ' + filename + ' as image for ' + product.name
      );

      const isSelected = (
        state.selected !== null &&
        state.selected.sku === product.sku &&
        state.selected.image === fixPath
      );
      thumbBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const thumbImg = document.createElement('img');
      thumbImg.src = fixHref;
      thumbImg.alt = filename;
      thumbImg.setAttribute('aria-hidden', 'true');

      thumbBtn.appendChild(thumbImg);

      thumbBtn.addEventListener('click', function (event) {
        if (state.busy) return;
        const previous = grid.querySelector('.fix-thumb[aria-pressed="true"]');
        if (previous) previous.setAttribute('aria-pressed', 'false');
        state.selected = { sku: product.sku, image: fixPath };
        thumbBtn.setAttribute('aria-pressed', 'true');
        syncApplyButton();
        if (event.detail === 0) btnApply.focus();
      });

      options.appendChild(thumbBtn);
      strip.appendChild(stripLabel);
      strip.appendChild(options);
      card.appendChild(strip);
    }

    return card;
  }

  function renderCards() {
    const fragment = document.createDocumentFragment();

    state.catalog.forEach(function (product) {
      let el;
      if (!state.issues) {
        el = buildUnscannedCard(product);
      } else if (state.issues.has(product.sku)) {
        el = buildGhostCard(product, state.issues.get(product.sku));
      } else {
        el = buildProductCard(product);
      }
      fragment.appendChild(el);
    });

    grid.innerHTML = '';
    grid.appendChild(fragment);
    syncApplyButton();
  }

  /* ─── Event handlers ─────────────────────────────────────────── */
  function revealFirstIssue(keyboardScan) {
    const card = grid.querySelector('.card--ghost');
    if (!card) return;
    const thumbnail = card.querySelector('.fix-thumb');
    const target = thumbnail || card.querySelector('.card__name');
    const rect = target.getBoundingClientRect();
    const toolbarBottom = toolbar.getBoundingClientRect().bottom;
    if (rect.bottom > window.innerHeight) {
      window.scrollBy(0, rect.bottom - window.innerHeight + 8);
    } else if (rect.top < toolbarBottom) {
      window.scrollBy(0, rect.top - toolbarBottom - 8);
    }
    if (keyboardScan && thumbnail) {
      thumbnail.focus({ preventScroll: true });
    }
  }

  async function scanCatalog(replacement = null, keyboardScan = false) {
    if (state.busy) return;
    const generation = ++state.generation;
    state.busy = true;
    btnScan.disabled = true;
    syncApplyButton();
    statusEl.hidden = false;
    statusEl.className = 'status-badge';
    statusEl.textContent = 'Scanning photos…';
    const candidate = replacement
      ? state.catalog.map(p => p.sku === replacement.sku ? { ...p, image: replacement.image } : p)
      : state.catalog;
    let issues = await inspectCatalog(candidate);
    if (generation !== state.generation) return;
    let note = '';
    if (replacement && issues.has(replacement.sku)) {
      issues = await inspectCatalog(state.catalog);
      if (generation !== state.generation) return;
      note = ' · Replacement photo could not load';
    } else {
      state.catalog = candidate;
    }
    if (replacement || !issues.has(state.selected?.sku)) state.selected = null;
    state.issues = issues;
    state.busy = false;
    btnScan.disabled = false;
    renderCards();
    updateStatus(issues, note);
    // A user can move to Reset or the example link while the images load.
    const focus = document.activeElement;
    if (focus !== document.body && focus !== btnScan && focus !== btnApply) return;
    if (replacement) btnScan.focus({ preventScroll: true });
    revealFirstIssue(keyboardScan);
  }

  btnScan.addEventListener('click', event => scanCatalog(null, event.detail === 0));
  btnApply.addEventListener('click', () => {
    if (state.selected) scanCatalog(state.selected);
  });

  btnReset.addEventListener('click', function () {
    reset();
    renderCards();
    hideStatus();
  });

  /* ─── Init ───────────────────────────────────────────────────── */
  fetchCatalog()
    .then(function () {
      renderCards();
      document.getElementById('listing-count').textContent = state.catalog.length + ' listings';
      btnScan.disabled = false;
      btnReset.disabled = false;
    })
    .catch(function (err) {
      grid.textContent = 'Could not load the catalog. Reload the page to try again.';
    });
}());
