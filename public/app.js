(function () {
  'use strict';

  /* ─── State ──────────────────────────────────────────────────── */
  const state = {
    origin:   [],       // immutable source loaded from catalog.json
    catalog:  [],       // mutable working copy
    fixes:    new Map(),// sku → imagePath from sampleFixes
    selected: null,     // { sku, image } | null
    scanned:  false     // whether an audit has been run on the current copy
  };

  /* ─── DOM refs ───────────────────────────────────────────────── */
  const grid       = document.getElementById('product-grid');
  const statusEl   = document.getElementById('audit-status');
  const btnScan    = document.getElementById('btn-scan');
  const btnApply   = document.getElementById('btn-apply');
  const btnReset   = document.getElementById('btn-reset');

  /* ─── Data helpers ───────────────────────────────────────────── */
  function deepCopy(arr) {
    return arr.map(p => Object.assign({}, p));
  }

  async function fetchCatalog() {
    const response = await fetch('/catalog.json');
    if (!response.ok) throw new Error('Failed to load catalog.json');
    const data = await response.json();

    state.origin  = data.products || [];
    state.catalog = deepCopy(state.origin);

    state.fixes.clear();
    (data.sampleFixes || []).forEach(function (fix) {
      state.fixes.set(fix.sku, fix.image);
    });
  }

  /* ─── Audit ──────────────────────────────────────────────────── */
  function audit() {
    return state.catalog.filter(function (p) {
      return p.image == null || p.image === '';
    });
  }

  /* ─── Apply / Reset ──────────────────────────────────────────── */
  function applyFix(sku, imagePath) {
    state.catalog.forEach(function (p) {
      if (p.sku === sku) {
        p.image = imagePath;
      }
    });
    state.selected = null;
  }

  function reset() {
    state.catalog = deepCopy(state.origin);
    state.selected = null;
    state.scanned  = false;
  }

  /* ─── Status badge ───────────────────────────────────────────── */
  function updateStatus(issues) {
    statusEl.removeAttribute('hidden');
    statusEl.className = 'status-badge';

    if (issues.length > 0) {
      statusEl.classList.add('status-badge--issues');
      const noun = issues.length === 1 ? 'issue' : 'issues';
      statusEl.textContent = issues.length + ' ' + noun + ' found';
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
    btnApply.disabled = (state.selected === null);
  }

  /* ─── Card rendering ─────────────────────────────────────────── */
  function buildProductCard(product) {
    const card = document.createElement('article');
    card.className = 'card card--ok';
    card.setAttribute('aria-label', product.name + ', SKU ' + product.sku);

    const wrap = document.createElement('div');
    wrap.className = 'card__image-wrap';

    const img = document.createElement('img');
    img.src = '/' + product.image;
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

  function buildGhostCard(product) {
    const card = document.createElement('article');
    card.className = 'card card--ghost';
    card.setAttribute('aria-label', product.name + ', SKU ' + product.sku + ' — missing image');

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
    iconLabel.textContent = 'Missing image';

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
    if (fixPath) {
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
      thumbImg.src = '/' + fixPath;
      thumbImg.alt = filename;
      thumbImg.setAttribute('aria-hidden', 'true');

      thumbBtn.appendChild(thumbImg);

      thumbBtn.addEventListener('click', function (event) {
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

  function renderCards(scanned) {
    const fragment = document.createDocumentFragment();
    const issues = scanned ? audit() : [];
    const issueSkus = new Set(issues.map(function (p) { return p.sku; }));

    state.catalog.forEach(function (product) {
      let el;
      if (!scanned) {
        el = buildUnscannedCard(product);
      } else if (issueSkus.has(product.sku)) {
        el = buildGhostCard(product);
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
  btnScan.addEventListener('click', function () {
    state.scanned = true;
    const issues = audit();
    renderCards(true);
    updateStatus(issues);
    const firstGhost = grid.querySelector('.card--ghost');
    if (firstGhost && firstGhost.getBoundingClientRect().top >= window.innerHeight) {
      firstGhost.scrollIntoView({ block: 'center' });
    }
  });

  btnApply.addEventListener('click', function () {
    if (!state.selected) return;
    applyFix(state.selected.sku, state.selected.image);
    state.scanned = true;
    const issues = audit();
    renderCards(true);
    updateStatus(issues);
    btnScan.focus({ preventScroll: true });
  });

  btnReset.addEventListener('click', function () {
    reset();
    renderCards(false);
    hideStatus();
  });

  /* ─── Init ───────────────────────────────────────────────────── */
  fetchCatalog()
    .then(function () {
      renderCards(false);
      document.getElementById('listing-count').textContent = state.catalog.length + ' listings';
      btnScan.disabled = false;
    })
    .catch(function (err) {
      grid.textContent = 'Could not load the catalog. Reload the page to try again.';
    });
}());
