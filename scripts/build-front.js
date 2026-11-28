'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildSite } = require('./build-site');
const { packSample } = require('./pack-sample');

const files = ['index.html', 'front.css', 'front.js', 'favicon.svg', 'robots.txt', 'sitemap.xml', 'social-preview.png',
  'sample-offline.html', 'media/limb.webp', 'media/scheme-loop.webp', 'media/scheme-still.png',
  'fonts/instrument-serif.woff2', 'fonts/instrument-sans.woff2', 'fonts/OFL.txt'];

function buildFront(root, out) {
  const front = path.join(root, 'site/front');
  const sample = path.join(root, 'site/sample');
  if (fs.readFileSync(path.join(front, 'sample-offline.html'), 'utf8') !== packSample(sample)) {
    throw Error('The disk sample differs from the release. Regenerate it from site/sample and review the change.');
  }
  for (const name of files) {
    const source = path.join(front, name);
    if (fs.realpathSync(source) !== source || !fs.statSync(source).isFile()) throw Error('Expected a regular site file: ' + name);
  }
  // The existing builder checks every shared sample file against the installed interface.
  // Its film-free index is the only file replaced in the resulting Pages artifact.
  buildSite({ root, out, sampleOnly: true });
  fs.copyFileSync(path.join(front, 'sample-offline.html'), path.join(out, 'sample/index.html'));
  for (const name of files) {
    const target = path.join(out, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(front, name), target, name === 'index.html' ? 0 : fs.constants.COPYFILE_EXCL);
  }
}
if (require.main === module) {
  if (process.argv.length !== 3) throw Error('Supply a fresh Pages output directory outside the release.');
  buildFront(path.resolve(__dirname, '..'), path.resolve(process.argv[2]));
}
module.exports = { buildFront };
