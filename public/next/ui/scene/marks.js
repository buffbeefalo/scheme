const namespace = 'http://www.w3.org/2000/svg';

export function svg(tag, attributes = {}, parent) {
  const node = document.createElementNS(namespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}

// An ellipse describes a host orbit. A path describes an open horizon or arc.
export function ring(layer, shape) {
  return svg(shape.d ? 'path' : 'ellipse', shape, layer);
}

export function flare(node, item) {
  node.classList.toggle('named', !!item.call);
  node.firstChild.textContent = item.name + (item.state === 'failed' ? ' · Failed' : '');
}

function body(kind, item, node) {
  if (!node) {
    node = document.createElement('a');
    node.className = 'orbit-body';
    const name = document.createElement('span');
    name.className = 'body-name';
    node.append(name);
  }
  node.dataset.orbitKind = kind;
  node.dataset.orbitKey = item.key;
  node.dataset.host = item.host || '';
  node.dataset.state = item.state;
  node.href = item.href;
  node.title = item.description;
  node.setAttribute('aria-label', item.description);
  flare(node, item);
  return node;
}

export function sessionBody(item, previous) { return body('session', item, previous); }
export function serviceDiamond(item, previous) { return body('service', item, previous); }

export function tether(layer, { key, id = key, from, to, rail, phone, edge }) {
  const { x, y } = from, { x: ex, y: ey } = to;
  const d = edge === 'left'
    ? 'M'+x+' '+y+' C'+x+' '+(y+32)+' '+rail+' '+(ey-32)+' '+rail+' '+(ey-10)+' Q'+rail+' '+ey+' '+ex+' '+ey
    : phone
    ? 'M'+x+' '+y+' C'+(x+18)+' '+(y+15)+' '+rail+' '+y+' '+rail+' '+(y+38)+' L'+rail+' '+(ey-13)+' Q'+rail+' '+ey+' '+ex+' '+ey
    : 'M'+x+' '+y+' C'+(x-32)+' '+(y+75)+' '+(rail+8)+' '+(ey-60)+' '+rail+' '+(ey-18)+' Q'+rail+' '+ey+' '+ex+' '+ey;
  const line = svg('g', { 'data-thread':id, 'data-orbit-key':key }, layer);
  svg('path', { d }, line);
  svg('circle', { cx:ex, cy:ey, r:2.45 }, line);
  return line;
}

// The inventory may be in the shell's dialog outside the view. Include it only
// when this scene owns a matching key, and release all four listeners on hide.
export function highlightRows(panel, signal, inventory) {
  let active = null;
  function set(key) {
    if (active === key) return;
    for (const [id, lit] of [[active,false],[key,true]]) {
      if (!id) continue;
      const selector = '[data-orbit-key="' + CSS.escape(id) + '"]';
      for (const root of [panel, inventory]) {
        for (const el of root?.querySelectorAll(selector) || []) el.classList.toggle('lit', lit);
      }
    }
    active = key;
  }
  function keyFor(el) {
    if (!el?.closest || !(panel.contains(el) || inventory?.contains(el))) return null;
    return el.closest?.('[data-orbit-key]')?.dataset.orbitKey || null;
  }
  for (const type of ['focusin','pointerover']) panel.ownerDocument.addEventListener(type, e => set(keyFor(e.target)), {signal});
  for (const type of ['focusout','pointerout']) panel.ownerDocument.addEventListener(type, e => set(keyFor(e.relatedTarget)), {signal});
  return () => active;
}
