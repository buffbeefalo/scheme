'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createMount } = require('../lib/public-next/mount');

const root = path.resolve(__dirname, '..');
const issuePage = 'https://github.com/buffbeefalo/scheme/issues/new';

async function renderedLink(version, userAgent, route = '/next/settings') {
  const mount = createMount({ root, version, privateRequest: () => true });
  const request = { method: 'GET', url: route + '?id=orchid-private#orchid-note', headers: {
    'user-agent': userAgent, host: 'orchid.invalid', referer: 'https://orchid.invalid/private/fern',
    cookie: 'garden=hidden-seed', 'x-forwarded-for': '192.0.2.16',
  } };
  let body, status;
  await mount.handle(request, {
    writeHead(code) { status = code; }, end(bytes) { body = String(bytes); },
  }, route);
  assert.equal(status, 200);
  const anchor = body.match(/<a\b[^>]*>Report a problem<\/a>/)?.[0];
  assert.equal(typeof anchor, 'string', 'A report link is available in the public page.');
  const href = anchor.match(/\bhref="([^"]+)"/)?.[1];
  assert.equal(typeof href, 'string');
  assert.equal(/\breferrerpolicy="no-referrer"/.test(anchor), true);
  assert.equal(/\brel="[^"]*\bnoreferrer\b[^"]*"/.test(anchor), true);
  return new URL(href.replaceAll('&amp;', '&'));
}

function checkForm(url, version, browser) {
  const system = { linux: 'Linux', darwin: 'macOS', win32: 'Windows', freebsd: 'FreeBSD' }[process.platform] || 'Unknown';
  const expected = new URL(issuePage);
  for (const [field, value] of Object.entries({ template: 'bug_report.yml', version, browser, system })) {
    expected.searchParams.set(field, value);
  }
  // Compare all URL components, including repeated or extra fields, credentials and fragments.
  url.searchParams.sort();
  expected.searchParams.sort();
  assert.equal(url.href === expected.href, true, 'Only the form name and three coarse fields may leave Scheme.');
}

test('the Settings report preloads just the release, browser family and host system family', async () => {
  checkForm(await renderedLink('2.0.0', 'Mozilla/5.0 (orchid.invalid) Chrome/121.2 Safari/537.36 private-fern'), '2.0.0', 'Chrome');
});

test('report links on a failed reading can be built before the first data response', async () => {
  checkForm(await renderedLink('1.2.0', 'Mozilla/5.0 Firefox/125.7 orchard-note', '/next/now'), '1.2.0', 'Firefox');
});

test('browser tokens are reduced to fixed names and unrecognised values stay unknown', async () => {
  for (const [ua, family] of [
    ['Chrome/120 Safari/537.36 Edg/120', 'Edge'], ['Chrome/120 OPR/100.1', 'Opera'],
    ['Version/17.4 Safari/605.1', 'Safari'], ['FxiOS/140 Safari/605.1', 'Firefox'],
    ['CriOS/142 Mobile Safari/604.1', 'Chrome'], ['EdgiOS/143 Safari/605.1', 'Edge'],
    ['orchid.invalid/private/fern', 'Unknown'], ['', 'Unknown'],
  ]) checkForm(await renderedLink('1.2.0', ua), '1.2.0', family);
});

test('a release label containing private or unexpected text can never become report text', async () => {
  for (const value of ['2.0.0+orchid-note', '1.2.0&note=seedling', '192.0.2.16', '2.0.0\n', null]) {
    checkForm(await renderedLink(value, 'Orchid/1'), 'Unknown', 'Unknown');
  }
});
