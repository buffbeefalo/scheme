'use strict';

/* Reading and typing are browser surfaces; tmux remains the terminal owner. On a phone the message
   box under the terminal is the one place to type: agent tabs send through the server's guarded
   route (it types only into the agent's own empty input box), plain shells get one bracketed paste
   with Enter over the live socket, so Send runs the command once. */
window.CommandDeckWorkspace = {
  create({ getSession, signal, api, refit, rtOf, typeDirectly, endDirect, toLive }) {
    const $ = id => document.getElementById(id);
    const read = $('cd-read'), panel = $('cd-copypanel');
    const area = $('cd-copyarea'), hint = $('cd-copyhint'), copy = $('cd-copyall');
    const composer = $('cd-draft-panel'), draft = $('cd-draft'), send = $('cd-draft-send');
    const draftStatus = $('cd-draft-status'), focus = $('cd-focus'), usage = $('cd-usage-toggle');
    const copyTrigger = $('cd-copytext'), tools = $('cd-tools'), studio = $('cd-studio');
    // Keep this identical to the CSS gate; read matches at action boundaries as well as
    // observing changes, so a queued media event cannot authorize a hidden control.
    const phoneMedia = matchMedia('(max-width:700px) and (pointer:coarse), (hover:none) and (pointer:coarse)');
    const isPhone = () => phoneMedia.matches;
    const desktopReaderStyle = {
      fontSize: area.style.fontSize, whiteSpace: area.style.whiteSpace,
      overflowWrap: area.style.overflowWrap, wrap: area.getAttribute('wrap'),
    };
    // Agent tabs send through the same server routes as the chat view. A plain shell has no agent
    // input box to check, so its text goes over the terminal's own socket.
    const AGENT_ROUTE = {};
    const AGENT_NAME = { claude: 'Claude', local: 'The local model', codex: 'Codex' };
    const drafts = new Map(), readers = new Map();
    let composing = false, sending = false, offerShell = null, direct = false;
    const earlier = $('cd-reader-earlier'), refreshButton = $('cd-reader-refresh');
    let readerId = null, readerLimit = 500, readInFlight = null;
    let draftId = null, readSeq = 0, copyTimer = null, readerReady = false;
    let phone = isPhone(), readerOpener = null;
    let readerSize = 16, wrap = true;
    try {
      readerSize = Math.min(24, Math.max(14, Number(localStorage.getItem('cd-reader-size')) || 16));
      wrap = localStorage.getItem('cd-reader-wrap') !== '0';
    } catch (_) {}

    function saveDraft() {
      if (!draftId) return;
      drafts.set(draftId, draft.value);
      try {
        if (draft.value) sessionStorage.setItem('cd-draft:' + draftId, draft.value);
        else sessionStorage.removeItem('cd-draft:' + draftId);
      } catch (_) {}
    }
    function loadDraft(id) {
      if (drafts.has(id)) return drafts.get(id);
      try { return sessionStorage.getItem('cd-draft:' + id) || ''; } catch (_) { return ''; }
    }
    // A send whose outcome is unknown (the connection dropped, or the page reloaded mid-send) locks
    // that exact text for its session until it is edited or "Send again" is tapped. Stored before
    // the request leaves, so a reload cannot turn an uncertain send into a silent second one.
    const attempts = new Map();
    function attemptOf(id) {
      if (attempts.has(id)) return attempts.get(id);
      try { return sessionStorage.getItem('cd-draft-attempt:' + id); } catch (_) { return null; }
    }
    function setAttempt(id, text) {
      attempts.set(id, text);
      try {
        if (text == null) sessionStorage.removeItem('cd-draft-attempt:' + id);
        else sessionStorage.setItem('cd-draft-attempt:' + id, text);
      } catch (_) {}
    }
    const locked = () => !!draftId && attemptOf(draftId) === draft.value;
    const runtime = s => (s && rtOf ? rtOf(s) : 'shell');
    const agentOf = s => AGENT_NAME[runtime(s)] || null;
    const socketLive = s => !!(s && s.term && s.status === 'live' && s.ws && s.ws.readyState === 1);
    // The chat view brings its own message box; this one stays inert underneath it.
    const chatShown = () => studio.classList.contains('plain-on');
    function say(text, kind = '') {
      draftStatus.textContent = text || '';
      draftStatus.dataset.kind = kind;
      draftStatus.hidden = !text;
      if (offerShell && !text) offerShell = null;
    }
    function canSend(again = false) {
      const s = getSession();
      if (!isPhone() || !s || s.id !== draftId || direct || sending || chatShown() || !draft.value.trim() || (!again && locked())) return false;
      return runtime(s) === 'shell' && socketLive(s);
    }
    function updateSend() { send.disabled = !canSend(); }
    // One line by default, growing with the text up to about five lines.
    function autosize() {
      draft.style.height = 'auto';
      if (!isPhone()) { draft.style.removeProperty('height'); return; }
      const max = parseFloat(getComputedStyle(draft).maxHeight) || 140;
      draft.style.height = Math.min(max, draft.scrollHeight + 2) + 'px';
    }
    // Prose for agents (spelling help on), commands for shells (no autocorrect, no capitals).
    function applyInputKind() {
      const s = getSession(), agent = agentOf(s);
      draft.spellcheck = !!agent;
      draft.setAttribute('autocorrect', agent ? 'on' : 'off');
      draft.setAttribute('autocapitalize', agent ? 'sentences' : 'off');
      draft.setAttribute('autocomplete', 'off');
      draft.dataset.kind = agent ? 'agent' : 'shell';
      draft.placeholder = !s ? 'No session open' : agent ? `Message ${agent === 'The local model' ? 'the local model' : agent}…` : 'Type a command…';
      send.setAttribute('aria-label', agent ? 'Send' : 'Run in the terminal');
      send.title = agent ? 'Send' : 'Run in the terminal';
      draft.setAttribute('aria-label', !s ? 'Message box' : agent ? `Message to ${agent === 'The local model' ? 'the local model' : agent} in ${s.name || 'this session'}` : `Command for ${s.name || 'this session'}`);
    }
    function restoreFocus(opener) {
      // Never the message box: focusing it would raise the phone keyboard unasked.
      const target = [opener, isPhone() ? null : copyTrigger, tools, $('cd-sessions').querySelector('.active'), $('cd-new')]
        .find(el => el && !el.disabled && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
      target?.focus({ preventScroll: true });
    }
    function closeReader({ returnFocus = true } = {}) {
      const wasOpen = !panel.hidden;
      rememberReader();
      readSeq++;
      panel.hidden = true;
      panel.setAttribute('aria-busy', 'false');
      read.setAttribute('aria-expanded', 'false');
      copyTrigger.setAttribute('aria-expanded', 'false');
      studio.classList.remove('reader-open');
      clearTimeout(copyTimer);
      copy.textContent = 'Copy all';
      if (returnFocus && wasOpen) restoreFocus(readerOpener);
    }
    function applyReaderStyle() {
      if (!isPhone()) {
        area.style.fontSize = desktopReaderStyle.fontSize;
        area.style.whiteSpace = desktopReaderStyle.whiteSpace;
        area.style.overflowWrap = desktopReaderStyle.overflowWrap;
        if (desktopReaderStyle.wrap === null) area.removeAttribute('wrap');
        else area.setAttribute('wrap', desktopReaderStyle.wrap);
        return;
      }
      area.style.fontSize = readerSize + 'px';
      area.setAttribute('wrap', wrap ? 'soft' : 'off');
      area.style.whiteSpace = wrap ? 'pre-wrap' : 'pre';
      area.style.overflowWrap = wrap ? 'anywhere' : 'normal';
      $('cd-reader-wrap').setAttribute('aria-pressed', String(wrap));
      $('cd-reader-minus').disabled = readerSize <= 14;
      $('cd-reader-plus').disabled = readerSize >= 24;
      try {
        localStorage.setItem('cd-reader-size', String(readerSize));
        localStorage.setItem('cd-reader-wrap', wrap ? '1' : '0');
      } catch (_) {}
    }
    function rememberReader() {
      const saved = readers.get(readerId);
      if (!phone || panel.hidden || !saved || saved.text !== area.value) return;
      saved.top = area.scrollTop; saved.start = area.selectionStart; saved.end = area.selectionEnd;
    }
    function readerHint(saved) {
      const at = new Date(saved.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `${saved.lines} lines · snapshot ${at} · Refresh for new output`;
    }
    function readerButtons(busy = false) {
      refreshButton.disabled = busy;
      earlier.disabled = busy || readerLimit >= 8000;
      earlier.textContent = readerLimit >= 8000 ? 'Full history window' : 'More history';
    }
    async function openReader({ refresh = false, expand = false } = {}) {
      const s = getSession();
      if (!s || (refresh && !isPhone())) return;
      const readingOnPhone = isPhone();
      if (!panel.hidden && readerId === s.id && readInFlight === readSeq) return;
      rememberReader();
      const reopening = panel.hidden || readerId !== s.id;
      readerOpener = readingOnPhone ? tools : copyTrigger;
      tools.closest('.cd-bar').classList.remove('tools-open');
      tools.setAttribute('aria-expanded', 'false');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      panel.hidden = false;
      (readingOnPhone ? read : copyTrigger).setAttribute('aria-expanded', 'true');
      studio.classList.add('reader-open');
      $('cd-reader-session').textContent = s.name || 'Terminal output';
      const seq = ++readSeq, id = s.id;
      readerId = id;
      const saved = readingOnPhone && readers.get(id);
      if (reopening) {
        readerLimit = saved ? saved.limit : 500;
        area.value = saved ? saved.text : '';
        readerReady = !!area.value;
        if (saved) {
          area.setSelectionRange(saved.start, saved.end);
          area.scrollTop = saved.top;
          hint.textContent = readerHint(saved);
          readers.delete(id); readers.set(id, saved);
        }
      }
      copy.disabled = !readerReady;
      readerButtons();
      if (saved && reopening && !refresh && !expand) {
        panel.setAttribute('aria-busy', 'false');
        return;
      }
      const wasAtEnd = area.scrollHeight - area.scrollTop - area.clientHeight < 40;
      const previousScroll = area.scrollTop, previousHeight = area.scrollHeight;
      const previousStart = area.selectionStart, previousEnd = area.selectionEnd;
      const limit = expand ? Math.min(8000, readerLimit * 4) : readerLimit;
      hint.textContent = readerReady ? 'Refreshing snapshot…' : 'Loading recent output…';
      panel.setAttribute('aria-busy', 'true');
      readerButtons(true);
      readInFlight = seq;
      const result = await api('GET', '/api/term/dump?id=' + encodeURIComponent(id) + (readingOnPhone ? '&lines=' + limit : ''));
      if (readInFlight === seq) readInFlight = null;
      if (seq !== readSeq || panel.hidden || isPhone() !== readingOnPhone || getSession()?.id !== id) return;
      panel.setAttribute('aria-busy', 'false');
      readerButtons();
      if (!result.ok) {
        hint.textContent = readingOnPhone
          ? (readerReady ? 'Refresh unavailable · showing previous snapshot' : 'Output unavailable · tap Refresh to retry')
          : 'Output unavailable · close and reopen to retry';
        return;
      }
      const text = result.text || '', unchanged = area.value === text;
      if (!unchanged) area.value = text;
      readerReady = !!text;
      readerLimit = limit;
      copy.disabled = !readerReady;
      if (unchanged) area.setSelectionRange(previousStart, previousEnd);
      area.scrollTop = reopening && !saved ? area.scrollHeight
        : expand ? previousScroll + area.scrollHeight - previousHeight
        : wasAtEnd ? area.scrollHeight : previousScroll;
      if (readingOnPhone) {
        const snapshot = { text, lines: result.lines || 0, limit, at: Date.now(),
          top: area.scrollTop, start: area.selectionStart, end: area.selectionEnd };
        readers.delete(id); readers.set(id, snapshot);
        while (readers.size > 3) readers.delete(readers.keys().next().value);
        hint.textContent = readerHint(snapshot) + (result.truncated ? ' · recent tail' : '');
      } else hint.textContent = `${result.lines || 0} lines · select text to copy`;
      readerButtons();
    }
    async function copyAll() {
      if (!readerReady) return;
      const seq = readSeq, text = area.value;
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {}
      if (!ok && seq === readSeq && !panel.hidden) {
        const top = area.scrollTop;
        try { area.focus(); area.select(); ok = document.execCommand('copy'); } catch (_) {}
        area.scrollTop = top;
      }
      if (seq !== readSeq || panel.hidden) return;
      copy.textContent = ok ? 'Copied' : 'Select text to copy';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copy.textContent = 'Copy all'; }, 1800);
    }
    function sync() {
      const s = getSession(), id = s ? s.id : null;
      read.disabled = !s || !isPhone();
      if (id !== draftId) {
        saveDraft();
        draftId = id;
        draft.value = id ? loadDraft(id) : '';
        say('');
        if (locked()) sayUnsure();
        if (!panel.hidden) {
          if (s) openReader(); else closeReader();
        }
      }
      draft.disabled = !s || !isPhone() || direct;
      composer.hidden = !isPhone();
      if (!s) {
        closeReader();
        area.value = ''; readerReady = false; copy.disabled = true;
      }
      applyInputKind(); autosize(); updateSend();
    }
    read.onclick = () => { if (isPhone()) panel.hidden ? openReader() : closeReader(); };
    draft.addEventListener('input', () => {
      saveDraft(); autosize(); updateSend();
      if (draftStatus.dataset.kind === 'warn' || draftStatus.dataset.kind === 'sent') say('');
      if (locked()) sayUnsure();
    });
    // Android keyboards hold the word being typed in composition, so Send stays tappable mid-word.
    // Leaving the box commits the word (a tap on Send does that), and only committed text is sent.
    draft.addEventListener('compositionstart', () => { composing = true; updateSend(); });
    draft.addEventListener('compositionend', () => { composing = false; updateSend(); });
    // Only the Send button sends: a keyboard's action key or any other implicit submission does nothing.
    composer.addEventListener('submit', e => { e.preventDefault(); if (e.submitter === send) sendDraft(); });

    const REASON = {
      'not-ready': a => `${a} isn’t ready for a message: a question or menu may be open, or text is already typed in its box. Use the keys above to deal with it. Your message is kept.`,
      'not-claude': a => `${a} isn’t running in this tab. Your message is kept.`,
      'not-codex': a => `${a} isn’t running in this tab. Your message is kept.`,
      'not-delivered': a => `${a} didn’t show your message cleanly in its box, so Enter wasn’t pressed and it wasn’t sent. Check the terminal above and tap ↵ only if your own words are there. Your message is kept.`,
      'no-adapter': a => `Sending to ${a} is switched off on the server. Your message is kept.`,
      'too-long': () => 'That message is too long to send in one go. Your message is kept.',
      empty: () => 'Type a message first.',
    };
    const reasonText = (agent, reason) => (REASON[reason] || (() => 'Couldn’t send. Your message is kept; check the terminal above, then try again.'))(agent);
    // The server answers every refusal before it submits anything. No answer at all (a dropped
    // connection, a timeout) or a server error leaves the outcome unknown.
    const outcome = r => (r && r.ok ? 'sent' : !r || !r._status || r._status >= 500 ? 'unsure' : 'refused');
    // Refusals that come after the paste (the read-back failed, or Enter could not be pressed): the text may
    // be sitting in the agent's box, so like an unknown outcome the attempt stays locked until it is edited.
    const MAYBE_TYPED = new Set(['not-delivered', 'send-failed']);
    function offerSendAgain() {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'cd-draft-alt'; b.textContent = 'Send again';
      b.onclick = () => { if (locked()) sendDraft(true); else say(''); };
      draftStatus.append(' ', b);
    }
    function sayUnsure() {
      say('Not sure that went through: no clear answer came back. Check the terminal above before sending it again.', 'warn');
      offerSendAgain();
    }
    // Clear the sent text only where it is still exactly what was sent, so text typed meanwhile survives.
    function clearSent(id, typed) {
      if (draftId === id) {
        if (draft.value === typed) draft.value = '';
        saveDraft(); autosize();
      } else if (loadDraft(id) === typed) {
        drafts.set(id, '');
        try { sessionStorage.removeItem('cd-draft:' + id); } catch (_) {}
      }
    }
    let sentTimer = null;
    function sentNote(text = 'Sent', ms = 2500) {
      say(text, 'sent');
      clearTimeout(sentTimer);
      sentTimer = setTimeout(() => { if (draftStatus.dataset.kind === 'sent') say(''); }, ms);
    }
    function cleaned(value) { return value.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''); }
    // A plain shell gets the text as one bracketed paste with Enter in the same frame, so Send runs it
    // once. An agent tab whose agent has exited gets the paste alone, after an explicit tap, and only ↵
    // runs it: that text was written for the agent. A program that never asked for bracketed paste would
    // read the text as keystrokes (a letter can be a command in less or vim), so nothing is sent.
    function sendToShell(s, typed, run = true) {
      const socket = s.ws, text = cleaned(typed);
      if (!socketLive(s)) { say('Waiting for the terminal connection. Your text is kept.', 'warn'); return false; }
      if (!s.term.modes.bracketedPasteMode) {
        say('This program is not ready for pasted text, so nothing was sent. Your text is kept.', 'warn');
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'cd-draft-alt'; b.textContent = 'Type in terminal directly';
        b.onclick = () => typeDirectly();
        draftStatus.append(' ', b);
        return false;
      }
      try { socket.send(JSON.stringify({ t: 'd', d: '\x1b[200~' + text + '\x1b[201~' + (run ? '\r' : '') })); }
      catch (_) { say('Connection changed. Your text is kept; try again.', 'warn'); return false; }
      clearSent(s.id, typed); updateSend();
      if (run) sentNote('Sent to the terminal.');
      else sentNote('Pasted into the shell. Tap ↵ to run it.', 8000);
      return true;
    }
    const timeout = () => (typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(20000) : undefined);
    async function sendDraft(again = false) {
      if (composing) draft.blur();
      if (!canSend(again)) {
        const s = getSession();
        if (isPhone() && s && !direct && !composing && !sending && !chatShown() && draft.value.trim() && !locked())
          say(AGENT_ROUTE[runtime(s)] ? 'You’re offline. Your message is kept.' : 'Waiting for the terminal connection. Your text is kept.', 'warn');
        return;
      }
      const s = getSession(), id = s.id, typed = draft.value, rt = runtime(s), route = AGENT_ROUTE[rt];
      offerShell = null;
      // Typed text must reach the program, not tmux's history view: a scrolled-back pane returns to live first.
      sending = true; updateSend();
      await toLive(id);
      sending = false;
      if (getSession() !== s || draft.value !== typed || !canSend(again)) { updateSend(); return; }
      if (!route) { sendToShell(s, typed); return; }
      sending = true; setAttempt(id, typed); updateSend(); say('Sending…', 'pending');
      const r = await api('POST', route, { id, text: cleaned(typed) }, timeout());
      sending = false;
      if (signal?.aborted || s.userClosed) return;
      const result = outcome(r);
      const kept = result === 'unsure' || (result === 'refused' && MAYBE_TYPED.has(r.reason));
      if (!kept) setAttempt(id, null);
      if (result === 'sent') clearSent(id, typed);   // also when another tab is showing by now
      if (draftId !== id) { updateSend(); return; }
      updateSend();
      if (result === 'sent') { sentNote(); return; }
      if (result === 'unsure') { sayUnsure(); return; }
      const reason = r._status === 413 ? 'too-long' : r.reason;
      say(reasonText(AGENT_NAME[rt], reason), 'warn');
      if (kept) offerSendAgain();
      if (reason === 'not-claude' || reason === 'not-codex') {
        offerShell = { id, typed };
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'cd-draft-alt'; b.textContent = 'Paste into the shell instead';
        b.onclick = () => {
          const cur = getSession();
          if (!offerShell || !cur || cur.id !== offerShell.id || draft.value !== offerShell.typed) { say(''); return; }
          offerShell = null; sendToShell(cur, typed, false);
        };
        draftStatus.append(' ', b);
      }
    }
    // Type in terminal directly: keys go straight to the terminal, so the box is greyed out and keeps its text.
    function setDirect(on) {
      direct = !!on;
      composer.classList.toggle('direct', direct);
      $('cd-keybar').querySelector('[data-act="direct"]')?.setAttribute('aria-pressed', String(direct));
      sync();
      if (!direct) { if (draftStatus.dataset.kind === 'direct') say(''); return; }
      say('Typing straight into the terminal; nothing you type is saved.', 'direct');
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'cd-draft-alt'; b.textContent = 'Back to message box';
      b.onclick = backToBox;
      draftStatus.append(' ', b);
    }
    function backToBox() { endDirect(); draft.focus(); }
    // Files: an inserted attachment reference joins the message instead of going straight to the agent.
    function insertText(text) {
      const s = getSession();
      if (!isPhone() || !s || s.id !== draftId || typeof text !== 'string' || !text.trim()) return false;
      draft.value = draft.value && !/\s$/.test(draft.value) ? `${draft.value} ${text}` : draft.value + text;
      saveDraft(); autosize(); updateSend();
      return true;
    }
    refreshButton.onclick = () => openReader({ refresh: true });
    earlier.onclick = () => { if (isPhone()) openReader({ refresh: true, expand: true }); };
    $('cd-reader-start').onclick = () => { area.scrollTop = 0; };
    $('cd-reader-end').onclick = () => { area.scrollTop = area.scrollHeight; };
    $('cd-reader-minus').onclick = () => { if (isPhone()) { readerSize = Math.max(14, readerSize - 1); applyReaderStyle(); } };
    $('cd-reader-plus').onclick = () => { if (isPhone()) { readerSize = Math.min(24, readerSize + 1); applyReaderStyle(); } };
    $('cd-reader-wrap').onclick = () => { if (isPhone()) { wrap = !wrap; applyReaderStyle(); } };
    focus.onclick = () => {
      const on = document.body.classList.toggle('cd-focus');
      focus.setAttribute('aria-pressed', String(on));
      focus.textContent = on ? 'Exit full screen' : 'Full screen';
      requestAnimationFrame(refit);
    };
    usage.onclick = () => {
      if (!isPhone()) return;
      const on = studio.classList.toggle('usage-expanded');
      usage.setAttribute('aria-expanded', String(on));
    };
    document.addEventListener('click', e => {
      if (!isPhone()) return;
      if (e.target.closest('#cd-img, #cd-rail-toggle, #cd-previnput')) closeReader({ returnFocus: false });
      if (!e.target.closest('#cd-tools, #cd-well') || e.target.closest('#cd-rail-toggle, #cd-copytext, #cd-previnput, .cd-ph-item')) {
        tools.closest('.cd-bar').classList.remove('tools-open');
        tools.setAttribute('aria-expanded', 'false');
      }
    });
    // iOS changes the visual viewport; Android can resize the layout viewport instead.
    let frame = null, restHeight = innerHeight;
    const viewport = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!isPhone()) {
          document.body.classList.remove('cd-keyboard');
          document.body.style.removeProperty('--cd-viewport-height');
          document.body.style.removeProperty('--cd-viewport-top');
          return;
        }
        const vv = window.visualViewport;
        if (vv && Math.abs(vv.scale - 1) > .05) return; // browser pinch zoom stays native
        const editing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '') && !document.activeElement.readOnly;
        if (!editing) restHeight = innerHeight;
        const height = vv ? Math.min(vv.height, innerHeight) : innerHeight;
        const top = vv ? Math.max(0, vv.offsetTop) : 0;
        document.body.classList.toggle('cd-keyboard', editing && (Math.max(restHeight, innerHeight) - height > 120 || height < 500));
        if (document.body.style.getPropertyValue('--cd-viewport-height') !== height + 'px')
          document.body.style.setProperty('--cd-viewport-height', height + 'px');
        if (document.body.style.getPropertyValue('--cd-viewport-top') !== top + 'px')
          document.body.style.setProperty('--cd-viewport-top', top + 'px');
      });
    };
    function syncPresentation() {
      if (phone === isPhone()) return;
      const activeElement = document.activeElement;
      const opener = !panel.hidden ? readerOpener : activeElement;
      const returnFocus = !panel.hidden || [read, focus, usage, draft, send].includes(activeElement)
        || $('cd-keybar').contains(activeElement) || $('cd-well').contains(activeElement);
      saveDraft(); rememberReader();
      phone = isPhone();
      closeReader({ returnFocus: false });
      if (document.activeElement === draft) draft.blur();
      composing = false; sending = false; say('');
      document.body.classList.remove('cd-focus', 'cd-keyboard');
      document.body.style.removeProperty('--cd-viewport-height');
      document.body.style.removeProperty('--cd-viewport-top');
      studio.classList.remove('usage-expanded');
      focus.setAttribute('aria-pressed', 'false'); focus.textContent = 'Full screen';
      usage.setAttribute('aria-expanded', 'false');
      tools.closest('.cd-bar').classList.remove('tools-open');
      tools.setAttribute('aria-expanded', 'false');
      panel.querySelector('.cd-copytitle').textContent = phone ? 'Read' : 'Copy text';
      applyReaderStyle(); sync();
      restHeight = innerHeight;
      if (returnFocus) restoreFocus(opener === draft || opener === send ? null : opener);
      viewport(); requestAnimationFrame(refit);
    }
    phoneMedia.addEventListener('change', syncPresentation, { signal });
    window.visualViewport?.addEventListener('resize', viewport, { signal });
    window.visualViewport?.addEventListener('scroll', viewport, { signal });
    addEventListener('resize', viewport, { signal });
    document.addEventListener('focusin', viewport, { signal });
    document.addEventListener('focusout', viewport, { signal });
    addEventListener('pagehide', saveDraft, { signal });
    panel.querySelector('.cd-copytitle').textContent = phone ? 'Read' : 'Copy text';
    applyReaderStyle(); viewport(); sync();
    return { sync, openReader, closeReader, copyAll, isPhone, insertText, setDirect,
      toggleDirect() { if (direct) backToBox(); else typeDirectly(); },
      isEditing: () => !panel.hidden,
      isSending: () => sending,
      // ↵ ran what was pasted, so the "tap ↵ to run it" note is done.
      keySent(k) { if (k === 'enter' && draftStatus.dataset.kind === 'sent') say(''); },
      dispose() {
        readSeq++; draftId = readerId = null;
        drafts.clear(); attempts.clear(); readers.clear();
        clearTimeout(copyTimer); clearTimeout(sentTimer);
        draft.value = area.value = ''; say('');
      },
      dropSession(id) {
        drafts.delete(id); readers.delete(id);
        try { sessionStorage.removeItem('cd-draft:' + id); } catch (_) {}
        attempts.delete(id);
        try { sessionStorage.removeItem('cd-draft-attempt:' + id); } catch (_) {}
        if (draftId === id) { draftId = null; draft.value = ''; say(''); }
      },
    };
  },
};
