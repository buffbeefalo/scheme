'use strict';

// Remove navigation written by older viewers. Drafts and their generation checks
// must survive upgrades so a recycled tab cannot receive another tab's draft.
(() => {
  const prefix = 'scheme-next:v1:private:';
  const marker = 'scheme:viewer-storage-v2';
  const opaque = /^[A-Za-z0-9_-]{43}$/;
  const recovery = ['cd-draft:', 'cd-draft-attempt:', 'cd-codex-draft:', 'cd-chat-files:', prefix + 'terminal-note:'];
  function upgrade(area) {
    if (area.getItem(marker) === '1') return;
    let changed = false;
    for (const key of Object.keys(area)) {
      const value = area.getItem(key);
      let next = value;
      if (key === 'cd-active' || key === 'cd-seen' || (key === prefix + 'cd-active' && !opaque.test(value))) {
        next = null;
      } else if (key === prefix + 'cd-seen') {
        let seen;
        try { seen = JSON.parse(value); } catch {}
        const entries = Object.entries(seen || {}).filter(([slot]) => opaque.test(slot));
        if (!seen || entries.length !== Object.keys(seen).length) next = entries.length ? JSON.stringify(Object.fromEntries(entries)) : null;
      } else if (key === prefix + 'recents') {
        let items;
        try { items = JSON.parse(value); } catch {}
        if (Array.isArray(items)) {
          const keep = items.filter(url => typeof url === 'string' && !/^\/next\/terminal(?:\/s\/|\?[^#]*\bid=)/.test(url));
          if (keep.length !== items.length) next = keep.length ? JSON.stringify(keep) : null;
        } else next = null;
      } else if (/^cd-(?:chat-view2?|codex-view):/.test(key) && !opaque.test(key.split(':').pop())) {
        next = null;
      } else if (key.startsWith(prefix + 'terminal-generation:')) {
        const id = key.slice((prefix + 'terminal-generation:').length);
        if (!recovery.some(start => area.getItem(start + id) !== null)) next = null;
      }
      if (next === value) continue;
      if (next === null) area.removeItem(key);
      else area.setItem(key,next);
      changed = true;
    }
    if (changed) area.setItem(marker,'1');
  }
  for (const name of ['localStorage','sessionStorage']) {
    try { upgrade(window[name]); } catch { /* Storage can be unavailable in one area. */ }
  }
})();
