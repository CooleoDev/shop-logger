// Builds the Chrome extension into extension-dist/ and zips it as shop-logger-extension.zip.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import JSZip from 'jszip';

const out = 'extension-dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = { bundle: true, minify: true, target: 'chrome120', legalComments: 'none', define: { 'process.env.NODE_ENV': '"production"' } };
await build({ ...common, entryPoints: { popup: 'extension/src/popup.tsx' }, outdir: out, format: 'esm', jsx: 'automatic' });
// keepNames off and no minified identifiers inside injected functions is fine: they reference only page globals
await build({ ...common, entryPoints: { background: 'extension/src/background.ts' }, outdir: out, format: 'esm' });

cpSync('extension/popup.html', join(out, 'popup.html'));
cpSync('extension/icons', join(out, 'icons'), { recursive: true });
const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
const version = /APP_VERSION = '([^']+)'/.exec(readFileSync('shared/config.ts', 'utf8'))[1];
manifest.version = version;
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));

const zip = new JSZip();
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else zip.file(join('shop-logger-extension', relative(out, p)), readFileSync(p));
  }
};
walk(out);
writeFileSync('shop-logger-extension.zip', await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`extension ${version} built: ${out}/ and shop-logger-extension.zip`);
