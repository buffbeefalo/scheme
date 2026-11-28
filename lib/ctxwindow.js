'use strict';

// Truthful per-model context windows for the terminal rail meter. Hand-verified constants:
// ollama /api/show is NOT a truth source (the harness sets num_ctx per request), and the old
// 500k hardcode overstated fullness ~2× on 1M-window cloud sessions. Unknown model → null →
// the UI shows raw tokens with NO percentage rather than inventing a denominator.
// A prefix matches only at an id boundary (end-of-string or '-'), so date-suffixed ids
// ("claude-haiku-4-5-20251001") resolve while lookalikes ("claude-opus-4-85") never bleed.
const WINDOWS = [
  ['claude-fable-5', 1000000],
  // Replies can report the base model without a context-window suffix.
  ['claude-opus-5', 1000000],
  ['claude-mythos-5', 1000000],
  ['claude-opus-4-8', 1000000],
  ['claude-opus-4-7', 1000000],
  ['claude-opus-4-6', 1000000],
  ['claude-sonnet-5', 1000000],
  ['claude-sonnet-4-6', 1000000],
  ['claude-haiku-4-5', 200000],
  // Local context depends on the operator's launch settings, so it stays unknown.
];

function contextWindowFor(model) {
  const m = String(model || '');
  if (!m) return null;
  for (const [prefix, win] of WINDOWS) {
    if (m === prefix || m.startsWith(prefix + '-')) return win;
  }
  return null;
}

module.exports = { contextWindowFor, WINDOWS };
