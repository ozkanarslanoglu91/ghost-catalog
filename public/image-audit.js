/**
 * image-audit.js
 *
 * Checks each product's image for two failure modes:
 *   "Missing image"     — null, undefined, non-string, or blank path
 *   "Broken image link" — nonempty path that cannot be loaded or decoded
 *
 * Returns a Map<sku, reason>. Products with valid images are absent.
 * Only local HTTP(S) images can be used in this catalog.
 */

const IMAGE_TIMEOUT_MS = 8000;

/**
 * Returns true when the raw image value is considered missing:
 * null, undefined, not a string, or whitespace-only.
 */
function isMissing(value) {
  return value == null || typeof value !== 'string' || value.trim() === '';
}

/**
 * Resolves a catalog-relative path against document.baseURI.
 * Returns the absolute href string.
 */
export function localImageHref(path) {
  if (isMissing(path)) return null;
  try {
    const url = new URL(path.trim(), document.baseURI);
    if (url.origin === location.origin && ['http:', 'https:'].includes(url.protocol)) {
      return url.href;
    }
  } catch {
    // An invalid catalog path must leave other listings scannable.
  }
  return null;
}

/**
 * Attempts to load and decode a single image URL.
 * Resolves to { ok, width, height }. Never rejects.
 */
export function inspectImageUrl(href) {
  return new Promise(function (resolve) {
    const img = new Image();

    let settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    }

    const timer = setTimeout(function () {
      finish({ ok: false, width: null, height: null });
    }, IMAGE_TIMEOUT_MS);

    const decoded = () => {
      const width = img.naturalWidth || 0;
      const height = img.naturalHeight || 0;
      if (width > 0 && height > 0) {
        finish({ ok: true, width, height });
      } else {
        finish({ ok: false, width: null, height: null });
      }
    };
    img.onerror = () => finish({ ok: false, width: null, height: null });
    if (typeof img.decode !== 'function') {
      img.onload = decoded;
    }
    img.src = href;
    if (typeof img.decode === 'function') {
      img.decode().then(decoded, () => finish({ ok: false, width: null, height: null }));
    }
  });
}

/**
 * Attempts to load and decode a single image URL.
 * Resolves to true (valid) or false (broken).
 * Never rejects.
 */
export function checkImageUrl(href) {
  return inspectImageUrl(href).then(result => result.ok);
}

/**
 * Inspects every product in the array.
 *
 * Missing-image products are classified immediately without any network call.
 * For nonempty paths, each unique resolved URL is checked once (deduplication
 * within this call). The result is shared across all SKUs that reference the
 * same URL.
 *
 * @param {Array<{sku: string, image: any}>} products
 * @returns {Promise<Map<string, string>>} SKU → "Missing image" | "Broken image link"
 */
export async function inspectCatalog(products) {
  const result = new Map();

  // Separate missing from nonempty-path products.
  const toCheck = []; // { sku, href }

  for (const product of products) {
    if (isMissing(product.image)) {
      result.set(product.sku, 'Missing image');
      continue;
    }

    const href = localImageHref(product.image);

    if (!href) {
      result.set(product.sku, 'Broken image link');
      continue;
    }

    toCheck.push({ sku: product.sku, href });
  }

  if (toCheck.length === 0) {
    return result;
  }

  // Deduplicate URLs within this audit run.
  const urlSet = new Set(toCheck.map(function (item) { return item.href; }));
  const urlArray = Array.from(urlSet);

  // Check each unique URL concurrently. Failures are caught per-URL.
  const checkResults = await Promise.all(
    urlArray.map(function (href) {
      return checkImageUrl(href).then(
        function (ok) { return { href, ok }; },
        function ()   { return { href, ok: false }; }
      );
    })
  );

  // Build a lookup map from href → boolean.
  const urlStatus = new Map();
  for (const { href, ok } of checkResults) {
    urlStatus.set(href, ok);
  }

  // Assign results to each product that needed a URL check.
  for (const { sku, href } of toCheck) {
    if (!urlStatus.get(href)) {
      result.set(sku, 'Broken image link');
    }
  }

  return result;
}
