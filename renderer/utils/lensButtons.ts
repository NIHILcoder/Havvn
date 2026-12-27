const SETTLE = 'cubic-bezier(.18,.76,.32,1)';
const FACE = { pseudoElement: '::before', id: 'lens-button', fill: 'forwards' } as const;

// Animate a transform on the face only. Labels, focus rings, click targets
// and the anchor for any opening menu keep their original geometry.
function pressButton(button: HTMLElement, rect: DOMRect, host: Window & typeof globalThis, x: number, y: number, start?: string) {
  if (!rect.width || !rect.height) return;
  const style = host.getComputedStyle(button);
  const face = style.background;
  const border = style.borderColor;
  const inset = -parseFloat(style.borderTopWidth);
  button.style.setProperty('--ap-button-face', face);
  button.style.setProperty('--ap-button-edge', border);
  button.style.setProperty('--ap-button-inset', `${inset}px`);
  button.dataset.lensButton = '';

  // One short light pulse on the shared backing glass reaches adjacent
  // controls without adding a filter or changing their stacking order.
  const plate = button.closest('[data-lens-tone]')?.querySelector<HTMLElement>(':scope > .glass-refraction');
  const light = button.ownerDocument.createElement('span');
  let pulse: Animation | undefined;
  if (plate) {
    const bounds = plate.getBoundingClientRect();
    light.className = 'glass-press-light';
    light.style.left = `${x - bounds.left}px`;
    light.style.top = `${y - bounds.top}px`;
    plate.append(light);
    pulse = light.animate([
      { opacity: 0, transform: 'scale(.18)' },
      { opacity: 1, transform: 'scale(.58)', offset: .24 },
      { opacity: 0, transform: 'scale(1)' },
    ], { duration: 310, easing: 'ease-out' });
    pulse.onfinish = () => light.remove();
  }

  const squeeze = Math.min(.09, 4 / rect.width);
  const dip = Math.min(.115, 4 / rect.height);
  const clamp = (n: number) => Math.max(-1, Math.min(1, n));
  const pose = (depth: number) => {
    const u = clamp((x - rect.left) * 2 / rect.width - 1);
    const v = clamp((y - rect.top) * 2 / rect.height - 1);
    const dx = u * rect.width * squeeze * .44 * depth;
    const dy = v * rect.height * dip * .44 * depth;
    const tilt = u * Math.min(2.4, 176 / rect.width) * depth;
    return `translate(${dx}px, ${dy}px) skewY(${tilt}deg) scale(${1 - squeeze * depth}, ${1 - dip * depth})`;
  };
  const transform = () => host.getComputedStyle(button, '::before').transform;
  let flex = button.animate([{ transform: start ?? pose(0) }, { transform: pose(1) }],
    { ...FACE, duration: 120, easing: SETTLE });

  // Coalesce pointer events only while held. Once stationary the compositor
  // can finish this short glide without a JS animation loop.
  let frame = 0;
  const stopMove = () => { if (frame) host.cancelAnimationFrame(frame); frame = 0; };
  return {
    button, transform,
    move(clientX: number, clientY: number) {
      const nextX = Math.max(rect.left, Math.min(rect.right, clientX));
      const nextY = Math.max(rect.top, Math.min(rect.bottom, clientY));
      if (x === nextX && y === nextY) return;
      x = nextX;
      y = nextY;
      if (frame) return;
      frame = host.requestAnimationFrame(() => {
        frame = 0;
        const current = transform();
        flex.cancel();
        flex = button.animate([{ transform: current }, { transform: pose(1) }],
          { ...FACE, duration: 90, easing: SETTLE });
      });
    },
    release(onFinish: () => void) {
      stopMove();
      const current = transform();
      const depth = (1 - new host.DOMMatrixReadOnly(current).d) / dip;
      flex.cancel();
      // Short taps still compress. A held press starts returning immediately.
      const tap = depth < .65;
      flex = button.animate([
        { transform: current, offset: 0, easing: tap ? 'ease-out' : SETTLE },
        ...(tap ? [{ transform: pose(.65), offset: .18, easing: SETTLE }] : []),
        { transform: pose(-.24), offset: tap ? .62 : .55, easing: 'ease-in-out' },
        { transform: pose(0), offset: 1 },
      ], { ...FACE, duration: tap ? 215 : 185 });
      flex.onfinish = onFinish;
    },
    clear() {
      stopMove();
      flex.cancel();
      pulse?.cancel();
      light.remove();
      delete button.dataset.lensButton;
      for (const key of ['face', 'edge', 'inset']) button.style.removeProperty(`--ap-button-${key}`);
    },
  };
}

// Pressure never distorts the parent filter or the button label.
export function installLensButtons(doc: Document, host: Window & typeof globalThis, media: MediaQueryList) {
  let active: number | string | null = null;
  let buttonFace: ReturnType<typeof pressButton>;
  const root = doc.documentElement;
  const clear = () => {
    active = null;
    buttonFace?.clear();
    buttonFace = undefined;
  };
  const press = (event: PointerEvent | KeyboardEvent) => {
    if (doc.hidden || media.matches || root.hasAttribute('data-reduce-motion') ||
        root.dataset.material !== 'lens' || root.dataset.glassQuality !== 'full' ||
        root.dataset.glassMotion !== 'on' || root.dataset.resourceMode === 'economy') return;
    const pointer = 'pointerId' in event;
    if (pointer ? event.button !== 0 || !event.isPrimary :
        event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
    const target = event.target as Element | null;
    if (target?.nodeType !== 1 || target.ownerDocument !== doc) return;
    const button = target.closest('button');
    if (!button?.animate || !button.matches('.btn, .pc-btn, .tab-btn, .custom-select-trigger, .um-x') ||
        button.closest(':disabled, [inert], [aria-disabled="true"]') ||
        !button.closest('[data-lens-tone]:not([popover])')) return;
    const start = buttonFace?.button === button ? buttonFace.transform() : undefined;
    clear();
    const rect = button.getBoundingClientRect();
    buttonFace = pressButton(button, rect, host, pointer ? event.clientX : rect.left + rect.width / 2,
      pointer ? event.clientY : rect.top + rect.height / 2, start);
    if (buttonFace) active = pointer ? event.pointerId : event.key;
  };
  const release = (event: PointerEvent | KeyboardEvent) => {
    if (active !== ('pointerId' in event ? event.pointerId : event.key)) return;
    active = null;
    const face = buttonFace;
    face?.release(() => { if (buttonFace === face) clear(); });
  };
  const controller = new host.AbortController();
  const options = { capture: true, passive: true, signal: controller.signal };
  doc.addEventListener('pointerdown', press, options);
  doc.addEventListener('pointermove', event => {
    if (active === event.pointerId && (event.buttons & 1)) buttonFace?.move(event.clientX, event.clientY);
  }, options);
  doc.addEventListener('keydown', press, options);
  doc.addEventListener('pointerup', release, options);
  doc.addEventListener('keyup', release, options);
  doc.addEventListener('pointercancel', e => { if (active === e.pointerId) clear(); }, options);
  doc.addEventListener('pointerleave', clear, { signal: controller.signal });
  doc.addEventListener('scroll', clear, options);
  doc.addEventListener('visibilitychange', clear, options);
  host.addEventListener('blur', clear, { signal: controller.signal });
  host.addEventListener('resize', clear, { signal: controller.signal });
  media.addEventListener('change', clear, { signal: controller.signal });
  return { clear, dispose: () => { controller.abort(); clear(); } };
}
