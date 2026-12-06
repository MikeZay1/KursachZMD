import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';

if (process.argv.length !== 3) {
  throw new Error('Usage: node scripts/build-pages.mjs <new-output-directory>');
}
const output = resolve(process.argv[2]);
const web = new URL('../web/', import.meta.url);
const document = await readFile(new URL('index.html', web), 'utf8');
const marker = '<!-- pages-demo -->';
if (!document.includes(marker)) throw new Error('Missing GitHub Pages marker in index.html');

await mkdir(output);
await Promise.all([
  writeFile(join(output, 'index.html'), document.replace(marker, '<meta name="deployment-mode" content="browser-demo">')),
  writeFile(join(output, '.nojekyll'), ''),
  ...['app.js', 'demo.js', 'styles.css', 'assets'].map(name =>
    cp(new URL(name, web), join(output, name), {recursive: name === 'assets'}))
]);
