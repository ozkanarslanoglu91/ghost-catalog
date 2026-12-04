import { readFile } from 'node:fs/promises';

// Serve only the bundled example as a JS module so the import page can keep
// connect-src 'none'. The browser loads this module only when opening the sample.
export async function sampleDataModule() {
  const csv = [
    'name,sku,image,collection',
    'Mothwick Candle,0001,mothwick-candle.jpg,Autumn',
    'Wisp Lantern,0002,,Autumn',
    'Belfry Key,0003,damaged.jpg,Autumn',
    ''
  ].join('\r\n');
  const photos = {};
  for (const name of ['mothwick-candle.jpg', 'wisp-lantern.jpg', 'belfry-key.jpg']) {
    const bytes = await readFile(new URL('../images/' + name, import.meta.url));
    photos[name] = bytes.toString('base64');
  }
  photos['damaged.jpg'] = Buffer.from('Example of an unreadable catalog photo.').toString('base64');
  return 'export default ' + JSON.stringify({ csv, photos }) + ';\n';
}
