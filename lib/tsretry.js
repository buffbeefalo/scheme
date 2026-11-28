// Command Deck tailscale-probe retry schedule — see test/tsretry.test.js.
//
// A host identity can be unavailable at startup. Retry quickly during warm-up and
// back off afterwards if the private network is still unavailable.
'use strict';

const FAST_MS = 10e3;
const FAST_WINDOW_MS = 10 * 60e3;
const SLOW_MS = 5 * 60e3;

// Pure: given the clock, the last probe time (0 = never) and process start, is a probe due?
function probeDue({ now, lastProbeAt, bootAt }) {
  if (!lastProbeAt) return true;
  const retryMs = now - bootAt < FAST_WINDOW_MS ? FAST_MS : SLOW_MS;
  return now - lastProbeAt >= retryMs;
}

module.exports = { probeDue, FAST_MS, FAST_WINDOW_MS, SLOW_MS };
