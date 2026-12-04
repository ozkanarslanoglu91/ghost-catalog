import { checkImageUrl } from './image-audit.js';

function addMatch(index, key, path) {
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(path);
}

export class PhotoFolder {
  constructor(fileList) {
    this.files = new Map();
    this.foldedPaths = new Map();
    this.basenames = new Map();
    this.checked = new Map();
    for (const file of fileList) {
      const entry = file.webkitRelativePath || file.name;
      const slash = entry.indexOf('/');
      if (slash !== -1) this.root = entry.slice(0, slash);
      const path = entry.slice(slash + 1);
      this.files.set(path, file);
      addMatch(this.foldedPaths, path.toLowerCase(), path);
      addMatch(this.basenames, file.name.toLowerCase(), path);
    }
    this.paths = [...this.files.keys()].sort((a, b) => a.localeCompare(b));
  }

  resolve(value) {
    if (!value.trim()) return { issue: 'Missing image' };
    const path = value.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
    if (path.startsWith('/') || path.split('/').includes('..')) {
      return { issue: 'Not in folder' };
    }
    // Prefer an exact relative path, including when files differ only in case.
    const candidates = [path];
    if (this.root && path.startsWith(this.root + '/')) candidates.push(path.slice(this.root.length + 1));
    for (const candidate of candidates) {
      if (this.files.has(candidate)) return { path: candidate };
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(path)) return { issue: 'Not in folder' };
    let matches;
    for (const candidate of candidates) {
      matches = this.foldedPaths.get(candidate.toLowerCase());
      if (matches) break;
    }
    if (!matches && !path.includes('/')) matches = this.basenames.get(path.toLowerCase());
    if (!matches) return { issue: 'Not in folder' };
    if (matches.length > 1) return { issue: 'Ambiguous filename', matches };
    return { path: matches[0] };
  }

  readable(path) {
    if (!this.checked.has(path)) {
      this.checked.set(path, this.checkFile(this.files.get(path)));
    }
    return this.checked.get(path);
  }

  async checkFile(file) {
    const url = URL.createObjectURL(file);
    try { return await checkImageUrl(url); }
    finally { URL.revokeObjectURL(url); }
  }

  async inspect(value) {
    const result = this.resolve(value);
    if (result.issue) return result;
    if (!await this.readable(result.path)) return { issue: 'Unreadable image' };
    return result;
  }
}

// Keep a new filename literal in spreadsheet apps while retaining a usable file path.
export function exportPhotoPath(path) {
  return /^[\s]*[=+@-]/.test(path) || /^[\t\r\n]/.test(path) ? './' + path : path;
}
