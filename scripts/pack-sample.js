'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const hash = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const dataUrl = (type, bytes) => 'data:' + type + ';base64,' + Buffer.from(bytes).toString('base64');

// A disk page cannot import adjacent ES modules in an ordinary browser. Import maps
// keep the release's modules (including cycles and lazy imports) native and in memory.
function packSample(directory) {
  const root = fs.realpathSync(directory);
  function bytes(name) {
    if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) || name.split('/').some(part => part === '.' || part === '..')) {
      throw Error('Invalid sample path: ' + name);
    }
    const source = path.join(root, name);
    if (fs.realpathSync(source) !== source || !fs.statSync(source).isFile()) throw Error('Expected a regular sample file: ' + name);
    return fs.readFileSync(source);
  }
  const map = JSON.parse(bytes('files.json'));
  if (map.schemaVersion !== 1 || map.entry !== 'site/sample/index.html' ||
      map.local?.slice().sort().join(',') !== 'files.json,fixture-adapter.js,index.html') throw Error('Unexpected sample entry.');
  const names = new Set(map.local);
  for (const [runtime, local] of Object.entries(map.shared)) {
    if (runtime !== 'public/' + local || !local.startsWith('next/')) throw Error('Unexpected shared file: ' + local);
    names.add(local);
  }
  function resolve(from, relative) {
    const name = path.posix.join(path.posix.dirname(from), relative);
    if (!names.has(name)) throw Error('Unlisted resource in ' + from + ': ' + relative);
    return name;
  }
  function style(name, ancestors = []) {
    if (ancestors.includes(name)) throw Error('Circular stylesheet: ' + name);
    return bytes(name).toString().replace(/@import\s+url\(['"]([^'"]+)['"]\);|url\(['"]([^'"]+)['"]\)/g,
      (_match, sheet, asset) => {
        const child = resolve(name, sheet || asset);
        if (sheet) return style(child, [...ancestors, name]);
        if (!child.endsWith('.woff2')) throw Error('Unexpected CSS resource: ' + child);
        return 'url("' + dataUrl('font/woff2', bytes(child)) + '")';
      });
  }
  const imports = Object.create(null);
  for (const name of [...names].filter(n => n.endsWith('.js')).sort()) {
    const source = bytes(name).toString().replace(/(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])(\.\.?\/[^'"]+)\2/g,
      (_match, prefix, quote, target) => prefix + quote + 'scheme-sample/' + resolve(name, target) + quote);
    imports['scheme-sample/' + name] = dataUrl('text/javascript', source);
  }
  const importMap = JSON.stringify({ imports });
  const entry = 'import "scheme-sample/fixture-adapter.js";';
  let html = bytes('index.html').toString()
    .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) => '<style>' + style(resolve('index.html', href)) + '</style>')
    .replace(/<link rel="icon" href="([^"]+)" type="image\/svg\+xml">/, (_, href) =>
      '<link rel="icon" href="' + dataUrl('image/svg+xml', bytes(resolve('index.html', href))) + '">')
    .replace('<script type="module" src="./fixture-adapter.js"></script>',
      '<script type="importmap">' + importMap + '</script>\n  <script type="module">' + entry + '</script>');
  if (!html.includes('<script type="importmap">') || /<(?:link|script)\b[^>]*(?:href|src)="(?!data:)/.test(html)) {
    throw Error('Review new external references in the sample markup.');
  }
  const styles = Array.from(html.matchAll(/<style>([\s\S]*?)<\/style>/g), match => hash(match[1]));
  const policy = ["default-src 'none'", "script-src data: " + hash(importMap) + ' ' + hash(entry),
    'style-src ' + styles.join(' '), 'img-src data:', 'font-src data:', "connect-src 'none'", "form-action 'none'",
    "base-uri 'none'", "object-src 'none'", "worker-src 'none'", "frame-src 'none'"].join('; ');
  if (!html.includes('<meta http-equiv="Content-Security-Policy"')) throw Error('Missing sample content policy.');
  html = html.replace(/(<meta http-equiv="Content-Security-Policy" content=")[^"]*(")/, '$1' + policy + '$2');
  const licence = bytes(resolve('index.html', 'next/ui/fonts/OFL.txt')).toString().replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  return html.replace('</body>', '<template id="font-licence"><pre>' + licence + '</pre></template>\n</body>');
}

if (require.main === module) {
  const [, , source, output] = process.argv;
  if (!source || !output || process.argv.length !== 4) throw Error('Supply the assembled sample directory and the offline HTML filename.');
  fs.writeFileSync(output, packSample(source));
}
module.exports = { packSample };
