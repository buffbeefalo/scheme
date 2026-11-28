'use strict';

// Truthful per-model context windows for the terminal-rail meter. The map is static and
// hand-verified — ollama /api/show is NOT a truth source (the harness sets num_ctx per
// request) — and an unknown model must yield null so the UI never invents a denominator.
//   node --test test/ctxwindow.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { contextWindowFor } = require('../lib/ctxwindow');

test('cloud 1M-window models resolve (Fable/Mythos, Opus 4.6–4.8, Sonnet 5/4.6)', () => {
  for (const m of ['claude-fable-5', 'claude-mythos-5', 'claude-opus-4-8', 'claude-opus-4-7',
    'claude-opus-4-6', 'claude-sonnet-5', 'claude-sonnet-4-6']) {
    assert.equal(contextWindowFor(m), 1000000, m);
  }
});

test('claude-opus-5 resolves to 1M, including dated model IDs', () => {
  assert.equal(contextWindowFor('claude-opus-5'), 1000000);
  assert.equal(contextWindowFor('claude-opus-5-20260601'), 1000000);
  assert.equal(contextWindowFor('claude-opus-55'), null, 'a lookalike must not bleed');
});

test('haiku-4-5 resolves to 200k, including date-suffixed ids', () => {
  assert.equal(contextWindowFor('claude-haiku-4-5'), 200000);
  assert.equal(contextWindowFor('claude-haiku-4-5-20251001'), 200000);
});

test('a prefix only matches at an id boundary — no lookalike bleed', () => {
  assert.equal(contextWindowFor('claude-sonnet-5-20260115'), 1000000);   // date suffix = boundary
  assert.equal(contextWindowFor('claude-opus-4-85'), null);              // NOT opus-4-8
  assert.equal(contextWindowFor('claude-fable-55'), null);
});

test('unknown or unverified models yield null — never a made-up denominator', () => {
  for (const m of ['qwen3-coder:30b', 'glm-4.7-flash', 'qwen3-coder-next', 'gpt-5.5',
    'claude-sonnet-4-5', '', null, undefined]) {
    assert.equal(contextWindowFor(m), null, String(m));
  }
});
