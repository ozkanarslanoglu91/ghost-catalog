/**
 * catalog-presets.js
 *
 * Platform presets, CSV header auto-detection, manual column mapping helpers,
 * and image dimension / aspect-ratio pre-flight rules for e-commerce catalogs.
 */

export const PLATFORM_PRESETS = [
  {
    id: 'generic',
    label: 'Standard (name, sku, image)',
    aliases: {
      name: ['name', 'product name', 'product_name'],
      sku: ['sku', 'product_sku'],
      image: ['image', 'photo', 'image_path']
    },
    rules: {
      minWidth: 0,
      minHeight: 0,
      recommendedWidth: 0,
      aspectHint: null,
      maxSizeBytes: 0
    }
  },
  {
    id: 'shopify',
    label: 'Shopify',
    aliases: {
      name: ['title', 'name', 'product title'],
      sku: ['variant sku', 'sku', 'handle'],
      image: ['image src', 'variant image', 'image']
    },
    rules: {
      minWidth: 500,
      minHeight: 500,
      recommendedWidth: 1024,
      aspectHint: 'square',
      maxSizeBytes: 20 * 1024 * 1024
    }
  },
  {
    id: 'woocommerce',
    label: 'WooCommerce',
    aliases: {
      name: ['name', 'post_title', 'title'],
      sku: ['sku', 'id'],
      image: ['images', 'image', 'featured image']
    },
    rules: {
      minWidth: 600,
      minHeight: 600,
      recommendedWidth: 800,
      aspectHint: null,
      maxSizeBytes: 5 * 1024 * 1024
    }
  },
  {
    id: 'trendyol',
    label: 'Trendyol',
    aliases: {
      name: ['ürün adı', 'urun adi', 'title', 'name'],
      sku: ['barkod', 'model kodu', 'stok kodu', 'sku'],
      image: ['görsel linki', 'gorsel linki', 'görsel 1', 'gorsel 1', 'image']
    },
    rules: {
      minWidth: 600,
      minHeight: 800,
      recommendedWidth: 1200,
      aspectHint: 'portrait',
      maxSizeBytes: 5 * 1024 * 1024
    }
  },
  {
    id: 'amazon',
    label: 'Amazon',
    aliases: {
      name: ['item_name', 'product-name', 'item name', 'title', 'name'],
      sku: ['seller-sku', 'sku', 'merchant_sku'],
      image: ['main_image_url', 'image_url', 'main-image-url', 'image']
    },
    rules: {
      minWidth: 500,
      minHeight: 500,
      recommendedWidth: 1000,
      aspectHint: null,
      maxSizeBytes: 10 * 1024 * 1024
    }
  },
  {
    id: 'etsy',
    label: 'Etsy',
    aliases: {
      name: ['title', 'name'],
      sku: ['sku', 'listing_id'],
      image: ['image1', 'image_1', 'image']
    },
    rules: {
      minWidth: 800,
      minHeight: 600,
      recommendedWidth: 2000,
      aspectHint: null,
      maxSizeBytes: 10 * 1024 * 1024
    }
  }
];

const PRESET_MAP = new Map(PLATFORM_PRESETS.map(preset => [preset.id, preset]));

export function getPreset(presetId) {
  return PRESET_MAP.get(presetId) || PRESET_MAP.get('generic');
}

export function normalizeHeaderName(header) {
  return String(header ?? '')
    .trim()
    .toLowerCase()
    .replace(/i\u0307/g, 'i')
    .replace(/\s+/g, ' ');
}

function findColumnIndex(normalizedHeaders, aliases, taken) {
  for (const alias of aliases) {
    const idx = normalizedHeaders.findIndex((h, i) => !taken.has(i) && h === alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

export function matchPresetColumns(headers, presetId) {
  const preset = getPreset(presetId);
  const normalized = headers.map(normalizeHeaderName);
  const taken = new Set();

  const name = findColumnIndex(normalized, preset.aliases.name, taken);
  if (name !== -1) taken.add(name);

  const sku = findColumnIndex(normalized, preset.aliases.sku, taken);
  if (sku !== -1) taken.add(sku);

  const image = findColumnIndex(normalized, preset.aliases.image, taken);
  if (image !== -1) taken.add(image);

  const matchedCount = [name, sku, image].filter(idx => idx !== -1).length;
  return {
    presetId: preset.id,
    columns: { name, sku, image },
    matchedCount,
    complete: matchedCount === 3
  };
}

export function detectPresetAndColumns(headers) {
  const normalized = headers.map(normalizeHeaderName);
  // Keep exact backwards compatibility when standard name/sku/image are all present.
  const genericExact =
    normalized.includes('name') &&
    normalized.includes('sku') &&
    normalized.includes('image');
  if (genericExact) {
    return matchPresetColumns(headers, 'generic');
  }

  let best = null;
  const searchOrder = PLATFORM_PRESETS.filter(p => p.id !== 'generic').concat(getPreset('generic'));
  for (const preset of searchOrder) {
    const candidate = matchPresetColumns(headers, preset.id);
    if (!best || candidate.matchedCount > best.matchedCount) {
      best = candidate;
    }
  }
  return best || matchPresetColumns(headers, 'generic');
}

export function resolveColumnMapping(headers, { presetId = 'auto', columns = null } = {}) {
  if (columns && ['name', 'sku', 'image'].every(key => Number.isInteger(columns[key]) && columns[key] >= 0 && columns[key] < headers.length)) {
    const unique = new Set([columns.name, columns.sku, columns.image]);
    if (unique.size !== 3) {
      throw new Error('Name, SKU, and Image must map to distinct columns.');
    }
    const resolvedPreset = presetId === 'auto' ? detectPresetAndColumns(headers).presetId : getPreset(presetId).id;
    return { presetId: resolvedPreset, columns: { ...columns } };
  }

  const matched = presetId === 'auto'
    ? detectPresetAndColumns(headers)
    : matchPresetColumns(headers, presetId);

  if (!matched.complete) {
    const missing = ['name', 'sku', 'image'].filter(key => matched.columns[key] < 0);
    throw new Error('Could not map required columns (' + missing.join(', ') + ') for preset "' + getPreset(matched.presetId).label + '".');
  }

  return { presetId: matched.presetId, columns: matched.columns };
}

export function evaluateImagePreFlight(dimensions, presetId = 'generic', { fileSize = null } = {}) {
  const preset = getPreset(presetId);
  const { minWidth, minHeight, recommendedWidth, aspectHint, maxSizeBytes } = preset.rules;
  const warnings = [];

  if (dimensions && dimensions.width && dimensions.height) {
    const { width, height } = dimensions;

    if ((minWidth && width < minWidth) || (minHeight && height < minHeight)) {
      warnings.push(
        `Low resolution (${width}x${height}; ${preset.label} minimum is ${minWidth}x${minHeight})`
      );
    } else if (recommendedWidth && Math.max(width, height) < recommendedWidth) {
      warnings.push(
        `Below recommended zoom width (${width}x${height}; ${preset.label} recommends ${recommendedWidth}px+)`
      );
    }

    if (aspectHint === 'square') {
      const ratio = width / height;
      if (ratio < 0.8 || ratio > 1.25) {
        warnings.push(`Non-square aspect ratio (${width}x${height}; ${preset.label} works best near 1:1)`);
      }
    } else if (aspectHint === 'portrait') {
      if (width > height) {
        warnings.push(`Landscape orientation (${width}x${height}; ${preset.label} recommends portrait)`);
      }
    }
  }

  if (maxSizeBytes && Number.isFinite(fileSize) && fileSize > maxSizeBytes) {
    const actualMb = (fileSize / (1024 * 1024)).toFixed(1);
    const limitMb = Math.round(maxSizeBytes / (1024 * 1024));
    warnings.push(`Large file size (${actualMb} MB; ${preset.label} recommends under ${limitMb} MB)`);
  }

  return warnings;
}
