#!/usr/bin/env node
'use strict';

// Build the public presentation from reviewed media and the enumerated read-only sample.
const fs = require('node:fs');
const path = require('node:path');
const { ASSETS, checkMedia, sha256, readText, options } = require('./check-media');
const { PREVIEW_FILES, checkPreviews } = require('./check-previews');

const STATIC_FILES = ['styles.css', 'site.js', 'icon.svg'];
const IMAGES = ['scheme-desktop-demo.png', 'scheme-mobile-demo.png', 'scheme-sessions-demo.png'];
const escapeHTML = (text) => String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function inline(text) {
  // Transcript authors can use emphasis and inline code. Raw HTML and links remain text.
  return escapeHTML(text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
function markdown(text) {
  const result = [];
  let paragraph = [];
  let list = [];
  const flush = () => {
    if (paragraph.length) result.push(`<p>${inline(paragraph.join(' '))}</p>`);
    if (list.length) result.push(`<ul>${list.map((line) => `<li>${inline(line)}</li>`).join('')}</ul>`);
    paragraph = [];
    list = [];
  };
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      // A page already has its own main heading; transcript headings begin at level two.
      const level = Math.min(heading[1].length + 1, 6);
      result.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet) {
      if (paragraph.length) flush();
      list.push(bullet[1]);
    } else if (!line.trim()) flush();
    else {
      if (list.length) flush();
      paragraph.push(line.trim());
    }
  }
  flush();
  return result.join('\n');
}
function timeLabel(seconds) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
function regular(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('A site source is not a regular file.');
  return file;
}
const releaseRoot = path.join(__dirname, '..');
const sampleLink = '<a href="sample/index.html">Try the sample</a>';

function sampleInputs(root) {
  const source = relative => {
    const file = path.join(root, relative);
    if (fs.realpathSync(file) !== file) throw new Error('A sample source is a symlink.');
    return regular(file);
  };
  const map = JSON.parse(readText(source('site/sample/files.json')));
  const local = ['index.html', 'fixture-adapter.js', 'files.json'];
  if (map.schemaVersion !== 1 || map.entry !== 'site/sample/index.html' ||
      !Array.isArray(map.local) || map.local.length !== local.length || !local.every(name => map.local.includes(name)) ||
      !map.shared || Array.isArray(map.shared) || typeof map.shared !== 'object' || !Object.keys(map.shared).length)
    throw new Error('Invalid sample allowlist.');
  const copies = map.local.map(name => [source('site/sample/' + name), 'sample/' + name]);
  for (const [runtime, target] of Object.entries(map.shared)) {
    if (typeof target !== 'string' || runtime !== 'public/' + target ||
        !(/^(?:next\/views\.js|next\/public\.css)$/.test(target) || /^next\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-]+\.(?:js|css|woff2|svg|txt)$/.test(target)))
      throw new Error('Invalid shared sample path.');
    const hash = sha256(source(runtime)), asset = source('site/sample/' + target);
    if (sha256(asset) !== hash) throw new Error('Sample differs from its runtime asset: ' + target);
    copies.push([asset, 'sample/' + target, hash]);
  }
  return copies;
}

function outputDirectory(out, inputs) {
  if (!out) throw new Error('An output directory is required.');
  const destination = path.resolve(out);
  const inside = (parent, child) => child === parent || child.startsWith(`${parent}${path.sep}`);
  if (inputs.filter(Boolean).map(input => path.resolve(input)).some(input => inside(input, destination) || inside(destination, input))) throw new Error('Keep the site output outside the source and render directories.');
  let ancestor = destination;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  if (fs.realpathSync(ancestor) !== ancestor) throw new Error('The site output cannot pass through a symlink.');
  if (fs.existsSync(destination)) {
    const stat = fs.lstatSync(destination);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.readdirSync(destination).length) throw new Error('The output directory must be empty and not a symlink.');
  }
  return destination;
}
function filmInputs(root, mediaDir, previewDir) {
  const checked = checkMedia({ root, mediaDir });
  if (checked.issues.length) throw new Error(`Media review must pass before building:\n${checked.issues.join('\n')}`);
  const previews = checkPreviews({ root, previewDir });
  if (previews.issues.length) throw new Error(`Preview review must pass before building:\n${previews.issues.join('\n')}`);
  const site = path.join(root, 'site');
  const content = new Map();
  const version = JSON.parse(readText(regular(path.join(root, 'package.json')))).version;
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error('A stable software version is required.');
  const tokens = { softwareTag: `v${version}` };
  for (const film of checked.manifest.films) {
    const transcript = readText(regular(path.join(site, 'transcripts', `${film.id}-transcript.md`)));
    const html = markdown(transcript);
    tokens[`${film.id}Transcript`] = html;
    tokens[`${film.id}Duration`] = timeLabel(film.durationSeconds);
    tokens[`${film.id}Chapters`] = film.chapters.map((chapter) => `<a href="media/scheme-${film.id}.mp4#t=${chapter.time}" data-player="${film.id}-film" data-time="${chapter.time}"><time>${timeLabel(chapter.time)}</time><span>${escapeHTML(chapter.title)}</span></a>`).join('\n');
    const { title, section } = {
      product: { title: 'Scheme product film', section: 'intro' },
      setup: { title: 'Scheme setup walkthrough', section: 'setup' },
      capabilities: { title: 'Scheme capabilities film', section: 'watch' },
    }[film.id];
    content.set(`transcripts/${film.id}-transcript.html`, `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} — transcript</title><link rel="icon" href="../icon.svg" type="image/svg+xml"><link rel="stylesheet" href="../styles.css"></head><body><main class="transcript-page"><a class="back-link" href="../#${section}">Back to the film</a><h1>${title}</h1><p>Complete transcript · ${timeLabel(film.durationSeconds)} · <a href="${film.id}-transcript.md" download>Download text</a></p><article class="transcript-text">${html}</article></main></body></html>\n`);
  }
  const template = readText(regular(path.join(site, 'index.html')));
  const used = new Set();
  const html = template.replace(/\{\{([^}]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(tokens, key)) throw new Error('Unknown site template field.');
    used.add(key);
    return tokens[key];
  });
  if (used.size !== Object.keys(tokens).length) throw new Error('A required field is missing from the site template.');
  content.set('index.html', html);
  content.set('.nojekyll', '');
  // Resolve every source before writing any output. Only these reviewed paths are copied.
  const copies = [
    ...STATIC_FILES.map((file) => [regular(path.join(site, file)), file]),
    ...IMAGES.map((file) => [regular(path.join(root, 'docs', 'images', file)), `assets/${file}`]),
    ...ASSETS.map((asset) => [regular(asset.source === 'release' ? path.join(mediaDir, path.basename(asset.path)) : path.join(site, asset.path)), asset.path]),
    ...PREVIEW_FILES.map(file => [regular(path.join(previewDir, file)), `previews/${file}`]),
    [regular(path.join(site, 'media-manifest.json')), 'media-manifest.json'],
    [regular(path.join(site, 'preview-manifest.json')), 'preview-manifest.json'],
  ];
  return { content, copies, media: [...checked.manifest.assets, ...previews.manifest.assets] };
}

function buildSite({ root = releaseRoot, mediaDir, previewDir, out, sampleOnly = false } = {}) {
  root = path.resolve(root);
  const { content, copies, media } = sampleOnly
    ? { content: new Map([['.nojekyll', '']]), copies: [], media: [] }
    : filmInputs(root, mediaDir, previewDir);
  const destination = outputDirectory(out, [root, mediaDir, previewDir]);
  // Historical, standalone film-review fixtures supply only presentation sources.
  // The release CLI always requires the sample, as does a supplied release tree.
  if (root === releaseRoot || sampleOnly || fs.existsSync(path.join(root, 'scripts/build-site.js')) || fs.existsSync(path.join(root, 'site/sample'))) {
    copies.push(...sampleInputs(root));
    if (sampleOnly) {
      content.set('index.html', '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="sample/next/ui/house.svg"><title>Scheme sample</title><main><h1>Scheme interactive sample</h1><p>Carry a fictional session from a laptop to a phone.</p>' + sampleLink + '</main></html>\n');
    } else {
      let index = content.get('index.html');
      if (!/href=["'](?:\.\/)?sample\/(?:index\.html)?["']/.test(index)) {
        if (!index.includes('</nav>')) throw new Error('Missing sample link in the site navigation.');
        index = index.replace('</nav>', sampleLink + '\n    </nav>');
        content.set('index.html', index);
      }
    }
  }
  fs.mkdirSync(destination, { recursive: true });
  for (const [source, relative, hash] of copies) {
    const target = path.join(destination, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    if (hash && sha256(target) !== hash) throw new Error('Staged sample changed during the build.');
  }
  // Verify the staged bytes as well: a changed input cannot silently pass after the first check.
  for (const asset of media) if (sha256(path.join(destination, asset.path)) !== asset.sha256) throw new Error('Staged media changed after review; discard this build.');
  for (const [relative, text] of content) {
    const target = path.join(destination, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text, { flag: 'wx' });
  }
  return { files: copies.length + content.size, destination };
}
if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    const flag = argv.indexOf('--sample-only');
    if (flag !== -1) argv.splice(flag, 1);
    const args = options(argv, flag === -1 ? ['--media-dir', '--preview-dir', '--out'] : ['--out']);
    const result = buildSite({ sampleOnly: flag !== -1, mediaDir: args['--media-dir'], previewDir: args['--preview-dir'], out: args['--out'] });
    console.log(`Static site built: ${result.files} explicit public files.`);
  } catch (error) {
    console.error(`Site build failed: ${error.message}`);
    process.exitCode = 1;
  }
}
module.exports = { buildSite, markdown, timeLabel };
