import {
  detectPresetAndColumns,
  matchPresetColumns,
  resolveColumnMapping
} from './catalog-presets.js';

const requiredHeaders = ['name', 'sku', 'image'];
const delimiters = [',', ';', '\t'];

// Read one logical CSV record. Quoted newlines belong to the cell itself.
function readRecord(text, start, delimiter, number) {
  let pos = start;
  const fields = [];
  while (true) {
    let value = '';
    if (text[pos] === '"') {
      pos++;
      while (true) {
        const end = text.indexOf('"', pos);
        if (end < 0) throw new Error('Unclosed quoted field in CSV record ' + number + '.');
        value += text.slice(pos, end);
        pos = end + 1;
        if (text[pos] !== '"') break;
        value += '"';
        pos++;
      }
      if (pos < text.length && ![delimiter, '\r', '\n'].includes(text[pos])) {
        throw new Error('Unexpected text after a closing quote in CSV record ' + number + '.');
      }
    } else {
      const begin = pos;
      while (pos < text.length && text[pos] !== delimiter && text[pos] !== '\r' && text[pos] !== '\n') {
        if (text[pos] === '"') throw new Error('Unexpected quote in CSV record ' + number + '.');
        pos++;
      }
      value = text.slice(begin, pos);
    }
    fields.push(value);
    if (text[pos] !== delimiter) break;
    pos++;
  }

  const blank = start === pos;
  const end = pos;
  if (text[pos] === '\r') pos++;
  if (text[pos] === '\n') pos++;
  return { fields: blank ? [] : fields, ending: text.slice(end, pos), next: pos };
}

function readHeader(text, start, options = null) {
  const hasOptions = Boolean(options && (options.presetId || options.columns || options.inspectOnly));
  const candidates = [];
  for (const delimiter of delimiters) {
    try {
      const header = readRecord(text, start, delimiter, 1);
      const names = header.fields.map(h => h.trim().toLowerCase());
      let matches;
      if (!hasOptions) {
        matches = requiredHeaders.filter(name => names.includes(name)).length;
      } else if (options.presetId && options.presetId !== 'auto') {
        matches = matchPresetColumns(header.fields, options.presetId).matchedCount;
      } else {
        matches = detectPresetAndColumns(header.fields).matchedCount;
      }
      candidates.push({ header, names, delimiter, matches });
    } catch {
      // A delimiter from another dialect can make a valid quoted header look malformed.
    }
  }
  if (!candidates.length) throw new Error('Invalid quoted field in the CSV header.');
  candidates.sort((a, b) => b.matches - a.matches || b.header.fields.length - a.header.fields.length);
  const [best, other] = candidates;
  if (!hasOptions && best.matches === requiredHeaders.length && other?.matches === best.matches) {
    throw new Error('Ambiguous CSV delimiter. Use one delimiter for all columns.');
  }
  if (hasOptions && !options.inspectOnly && best.matches === 3 && other?.matches === 3 && other.header.fields.length === best.header.fields.length) {
    throw new Error('Ambiguous CSV delimiter. Use one delimiter for all columns.');
  }
  return best;
}

export function inspectCsvHeaders(text, presetId = 'auto') {
  const hasBOM = text.charCodeAt(0) === 0xfeff;
  const start = hasBOM ? 1 : 0;
  if (start === text.length) throw new Error('The CSV is empty.');
  const { header, delimiter } = readHeader(text, start, { presetId, inspectOnly: true });
  const headers = header.fields;
  const detected = presetId === 'auto'
    ? detectPresetAndColumns(headers)
    : matchPresetColumns(headers, presetId);
  return {
    headers,
    delimiter,
    hasBOM,
    detected
  };
}

export function parseCatalogCsv(text, options = null) {
  const hasBOM = text.charCodeAt(0) === 0xfeff;
  const start = hasBOM ? 1 : 0;
  if (start === text.length) throw new Error('The CSV is empty.');
  const hasOptions = Boolean(options && (options.presetId || options.columns));
  const { header, names, delimiter } = readHeader(text, start, options);
  const headers = header.fields;

  let columns;
  let presetId = 'generic';
  if (!hasOptions) {
    columns = {};
    for (const name of requiredHeaders) {
      const index = names.indexOf(name);
      if (index < 0) throw new Error('Missing required column: ' + name + '.');
      if (names.lastIndexOf(name) !== index) throw new Error('Duplicate required column: ' + name + '.');
      columns[name] = index;
    }
  } else {
    const resolved = resolveColumnMapping(headers, {
      presetId: options.presetId ?? 'auto',
      columns: options.columns ?? null
    });
    columns = resolved.columns;
    presetId = resolved.presetId;
  }

  const rows = [];
  const endings = [header.ending];
  let pos = header.next;
  while (pos < text.length) {
    const number = rows.length + 2;
    const record = readRecord(text, pos, delimiter, number);
    if (record.fields.length && record.fields.length !== headers.length) {
      throw new Error('CSV record ' + number + ' has ' + record.fields.length +
        ' fields. Expected ' + headers.length + '.');
    }
    rows.push(record.fields);
    endings.push(record.ending);
    pos = record.next;
  }
  return { headers, rows, columns, presetId, delimiter, endings, hasBOM };
}

export function serializeCatalogCsv(doc) {
  const { headers, rows, delimiter, endings, hasBOM } = doc;
  const quote = value => {
    if (value.includes(delimiter) || /["\r\n]/.test(value)) {
      return '"' + value.replaceAll('"', '""') + '"';
    }
    return value;
  };
  const records = [headers, ...rows];
  return (hasBOM ? '\uFEFF' : '') + records.map((row, i) =>
    row.map(quote).join(delimiter) + endings[i]
  ).join('');
}
