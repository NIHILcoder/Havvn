const ITEM = 'button:enabled, [role="option"]:not([aria-disabled="true"])';
const ACTIVE_OPTION = '[data-active="true"], .query-history-option[aria-selected="true"]';

/** Reveal an option without scrolling a dialog or page that contains the list. */
export function revealListOption(list: HTMLElement, option: Element) {
  const before = list.scrollTop;
  const frame = list.getBoundingClientRect();
  const row = option.getBoundingClientRect();
  const padding = list.ownerDocument.defaultView?.getComputedStyle(list);
  const top = frame.top + list.clientTop + (parseFloat(padding?.scrollPaddingTop ?? '') || 0);
  const bottom = frame.top + list.clientTop + list.clientHeight - (parseFloat(padding?.scrollPaddingBottom ?? '') || 0);
  const delta = row.top < top ? row.top - top : Math.max(0, row.bottom - bottom);
  if (Math.abs(delta) > .5) list.scrollTop += delta;
  return list.scrollTop !== before;
}

/** Position one decoration inside the scrollable ink layer of a Lens menu. */
export function installLensMenuHighlight(menu: HTMLElement) {
  const ink = menu.querySelector<HTMLElement>('.query-history-list') ??
    menu.querySelector<HTMLElement>(':scope > :is(.glass-menu-ink, .custom-select-list)');
  const host = menu.ownerDocument.defaultView as (Window & typeof globalThis) | null;
  if (!ink || !host) return () => {};

  let hovered: HTMLElement | null = null;
  let highlighted: HTMLElement | null = null;
  let position: { x: number; y: number; scroll: number } | null = null;
  const itemAt = (target: EventTarget | null) => {
    const item = target instanceof host.Element ? target.closest<HTMLElement>(ITEM) : null;
    return item && ink.contains(item) && !item.matches(':disabled, [aria-disabled="true"]') ? item : null;
  };
  const clear = () => {
    highlighted?.removeAttribute('data-lens-highlighted');
    highlighted = null;
    position = null;
    ink.removeAttribute('data-lens-menu-highlight');
    ink.removeAttribute('data-lens-menu-highlight-snap');
    for (const property of ['x', 'y', 'width', 'height']) ink.style.removeProperty(`--ap-menu-highlight-${property}`);
  };
  const resize = new host.ResizeObserver(() => update());
  const update = () => {
    const item = menu.hasAttribute('data-lens-tone') && !menu.inert &&
      (itemAt(hovered) ?? itemAt(menu.ownerDocument.activeElement) ?? itemAt(ink.querySelector(ACTIVE_OPTION)));
    if (!item) {
      if (highlighted) resize.unobserve(highlighted);
      clear();
      return;
    }
    if (item !== highlighted) {
      if (highlighted) resize.unobserve(highlighted);
      highlighted?.removeAttribute('data-lens-highlighted');
      highlighted = item;
      item.dataset.lensHighlighted = '';
      resize.observe(item);
    }
    const row = item.getBoundingClientRect();
    const layer = ink.getBoundingClientRect();
    const scroll = ink.scrollTop;
    const x = row.left - layer.left - ink.clientLeft + ink.scrollLeft + 2;
    const y = row.top - layer.top - ink.clientTop + scroll + 2;
    if (!position || x !== position.x || y !== position.y) {
      // When the list reveals another row, the old indicator scrolls with
      // the list. Don't send it flying in from outside the viewport.
      const snap = !!position && (position.scroll !== scroll || Math.abs(position.y - y) > row.height * 1.65);
      ink.toggleAttribute('data-lens-menu-highlight-snap', snap);
    }
    position = { x, y, scroll };
    ink.style.setProperty('--ap-menu-highlight-x', `${x}px`);
    ink.style.setProperty('--ap-menu-highlight-y', `${y}px`);
    ink.style.setProperty('--ap-menu-highlight-width', `${Math.max(0, row.width - 4)}px`);
    ink.style.setProperty('--ap-menu-highlight-height', `${Math.max(0, row.height - 4)}px`);
    ink.dataset.lensMenuHighlight = '';
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    const item = itemAt(event.target);
    if (item === hovered) return;
    hovered = item;
    update();
  };
  const releasePointer = () => { hovered = null; update(); };
  const leaveFocus = (event: FocusEvent) => {
    if (!itemAt(event.relatedTarget)) update();
  };
  const navigate = (event: KeyboardEvent) => {
    if (itemAt(event.target) && ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) releasePointer();
  };
  const changes = new host.MutationObserver(records => {
    if (records.some(({ attributeName }) => attributeName === 'data-active' || attributeName === 'aria-selected')) hovered = null;
    update();
  });
  changes.observe(menu, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['data-active', 'aria-selected', 'aria-disabled', 'disabled', 'inert', 'data-lens-tone'] });
  resize.observe(ink);
  menu.addEventListener('pointermove', move, { passive: true });
  menu.addEventListener('pointerleave', releasePointer);
  menu.addEventListener('pointercancel', releasePointer);
  menu.addEventListener('focusin', releasePointer);
  menu.addEventListener('focusout', leaveFocus);
  // React moves focus in the menu's key handler before the event reaches the document.
  menu.ownerDocument.addEventListener('keydown', navigate);
  update();
  return () => {
    changes.disconnect();
    resize.disconnect();
    menu.removeEventListener('pointermove', move);
    menu.removeEventListener('pointerleave', releasePointer);
    menu.removeEventListener('pointercancel', releasePointer);
    menu.removeEventListener('focusin', releasePointer);
    menu.removeEventListener('focusout', leaveFocus);
    menu.ownerDocument.removeEventListener('keydown', navigate);
    clear();
  };
}
