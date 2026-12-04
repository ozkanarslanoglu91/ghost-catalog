import { cp, copyFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const output = new URL('dist/', root);
await mkdir(output, { recursive: true });
await cp(new URL('public/', root), output, { recursive: true });
await cp(new URL('images/', root), new URL('images/', output), { recursive: true });
await copyFile(new URL('catalog.json', root), new URL('catalog.json', output));
console.log('Static demo ready in dist/');
