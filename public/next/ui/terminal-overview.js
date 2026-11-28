export function overview(createHost) {
  let host, root, context, bookmark;
  return {
    id: 'terminal', title: 'Terminal', layout: 'fullbleed',
    mount(panel, ctx) {
      // The native screen alone owns #view-terminal and its viewing/size observer.
      panel.id = 'terminal-destination';
      root = panel;
      context = ctx;
      host = createHost(panel, ctx);
    },
    async onShow(route) {
      const signal = context.signal;
      await host.showOverview();
      if (signal.aborted || !route.anchor) return;
      const target = root.ownerDocument.getElementById(route.anchor);
      // The shell handles absent anchors. A retained native control can exist
      // while hidden behind the chooser, where it cannot receive focus.
      if (target && root.contains(target) && !target.checkVisibility()) {
        bookmark = root.ownerDocument.createElement('a');
        bookmark.href = '/classic' + route.search + route.hash;
        bookmark.textContent = 'Open this bookmark in the previous version';
        root.querySelector('[data-terminal-overview]').append(bookmark);
        bookmark.focus({ preventScroll: true });
      }
    },
    onData() {},
    onHide() { bookmark?.remove(); host.hide(); },
    dispose() { host.dispose(); },
  };
}
