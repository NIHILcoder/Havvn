import { DEFAULT_APPEARANCE, validateAppearance, type Appearance, type AcrylicStatus, type ThemeGlass } from '../../shared/appearance';
import { resourceFeatures } from '../../shared/resource-mode';
import { resourceMode } from './resource-mode';
import { installLensButtons } from './lensButtons';
import { createLensReflections } from './lensReflections';
import { BACKGROUND_VIDEO_KEY, installAppearanceVideo, readBackgroundVideoId } from './appearance-video';
const KEY = 'havvn.appearance.v1';
const IMAGE_KEY = 'havvn.appearance.wallpaper.v1';
let wallpaperCache: string | undefined;
export const APPEARANCE_EVENT = 'havvn:appearance';
let status: AcrylicStatus = { enabled: false, active: false, reason: 'off', material: 'acrylic' };
let revision = 0;
let themeGlass: ThemeGlass | undefined;
/** A transient theme layer: previewing never writes window preferences. */
export function applyThemeGlass(glass?: ThemeGlass): void {
  themeGlass = glass ? structuredClone(glass) : undefined;
  paintAppearance(readAppearance()); notify();
}
export function readEffectiveAppearance(): Appearance {
  return { ...readAppearance(), ...structuredClone(themeGlass || {}) };
}
export function readAppearance(): Appearance {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const prefs = raw as Appearance;
      if (prefs.wallpaper === '') {
        wallpaperCache ??= localStorage.getItem(IMAGE_KEY) || '';
        return validateAppearance({ ...prefs, wallpaper: wallpaperCache }) || structuredClone(DEFAULT_APPEARANCE);
      }
    }
    return validateAppearance(raw) || structuredClone(DEFAULT_APPEARANCE);
  }
  catch { return structuredClone(DEFAULT_APPEARANCE); }
}
/** Keep the potentially large image separate: moving a slider writes only small settings. */
function persistAppearance(p: Appearance): void {
  const previousImage = wallpaperCache ?? localStorage.getItem(IMAGE_KEY) ?? '';
  const changedImage = previousImage !== p.wallpaper;
  if (changedImage) {
    if (p.wallpaper) localStorage.setItem(IMAGE_KEY, p.wallpaper); else localStorage.removeItem(IMAGE_KEY);
  }
  try { localStorage.setItem(KEY, JSON.stringify({ ...p, wallpaper: '' })); }
  catch (error) {
    if (changedImage) {
      if (previousImage) localStorage.setItem(IMAGE_KEY, previousImage); else localStorage.removeItem(IMAGE_KEY);
    }
    throw error;
  }
  wallpaperCache = p.wallpaper;
}
export function acrylicStatus(): AcrylicStatus { return status; }
export function paintAppearance(p: Appearance): void {
  p = { ...p, ...themeGlass };
  const economy = resourceMode.getSnapshot().snapshot.economy;
  const { quality, motion } = resourceFeatures({ quality: p.quality, motion: p.motion, prefetch: true }, economy);
  p = { ...p, quality, motion };
  const root = document.documentElement;
  root.dataset.resourceMode = economy ? 'economy' : 'normal';
  root.dataset.material = p.intensity === 0 ? 'solid' : p.material;
  root.dataset.acrylic = status.active ? 'active' : 'off';
  root.dataset.nativeMaterial = status.material;
  root.dataset.glassScopes = p.scopes.join(' ');
  root.dataset.glassQuality = p.quality;
  root.dataset.glassMotion = p.motion ? 'on' : 'off';
  const videoId = p.background === 'video' ? readBackgroundVideoId() : '';
  root.dataset.appBackground = p.background === 'video' && !videoId ? 'living' : p.background;
  if (videoId) root.dataset.appBackgroundVideo = videoId;
  else delete root.dataset.appBackgroundVideo;
  root.dataset.radiusOverrides = Object.entries(p.radii).filter(([, radius]) => radius !== null).map(([area]) => area).join(' ');
  const strength = p.intensity / 100;
  const values = {
    '--ap-opacity': `${100 - (100 - p.opacity) * strength}%`,
    '--ap-blur': `${p.quality === 'light' ? Math.min(8, p.blur) : p.blur}px`,
    '--ap-tint': `${p.tint * strength}%`,
    '--ap-highlight': `${p.highlight * strength * (p.material === 'liquid' || p.material === 'lens' ? 1 : .3)}%`,
    '--ap-lens-strength': `${strength}`,
    '--ap-depth': `${p.depth * strength / 250}`,
    '--ap-dim': `${p.backgroundDim}%`,
    '--ap-window-opacity': `${24 + p.backgroundDim * .52}%`,
    '--ap-wallpaper': p.background === 'image' ? `url("${p.wallpaper}")` : 'none',
  };
  for (const [key, value] of Object.entries(values)) root.style.setProperty(key, value);
  for (const [area, radius] of Object.entries(p.radii)) {
    if (radius === null) root.style.removeProperty(`--ap-radius-${area}`);
    else root.style.setProperty(`--ap-radius-${area}`, `${radius}px`);
  }
}
function notify(): void { window.dispatchEvent(new Event(APPEARANCE_EVENT)); }
/** A quota failure must not pretend a wallpaper/profile has been saved. */
export async function saveAppearance(p: Appearance): Promise<void> {
  const valid = validateAppearance(p);
  if (!valid) throw new Error('Invalid appearance');
  const previous = readAppearance();
  persistAppearance(valid);
  paintAppearance(valid);
  notify();
  if (previous.acrylic !== valid.acrylic || previous.nativeMaterial !== valid.nativeMaterial || status.enabled !== valid.acrylic || status.material !== valid.nativeMaterial) {
    const currentRevision = ++revision;
    try {
      const next = await window.api.appearance.setAcrylic(valid.acrylic, valid.nativeMaterial);
      if (currentRevision !== revision) return;
      status = next;
      paintAppearance(readAppearance()); notify();
    } catch (error) {
      if (currentRevision === revision) {
        const restored = { ...readAppearance(), acrylic: previous.acrylic, nativeMaterial: previous.nativeMaterial };
        persistAppearance(restored); paintAppearance(restored); notify();
      }
      throw error;
    }
  }
}
export function refreshAppearanceFromStorage(): void {
  wallpaperCache = undefined; paintAppearance(readAppearance()); notify();
}
export function bootAppearance(): () => void {
  let alive = true;
  paintAppearance(readAppearance());
  const initialRevision = revision;
  const acceptStatus = (next: AcrylicStatus) => {
    if (!alive) return;
    status = next;
    paintAppearance(readAppearance());
    notify();
  };
  const off = window.api.appearance?.onAcrylicChanged(acceptStatus);
  void window.api.appearance?.getAcrylic().then(next => {
    if (!alive || initialRevision !== revision) return;
    const prefs = { ...readAppearance(), acrylic: next.enabled, nativeMaterial: next.material };
    try { persistAppearance(prefs); } catch { /* display still works */ }
    acceptStatus(next);
  }).catch(() => { /* opaque window without the bridge */ });
  const stopMotion = installAppearanceMotion(document);
  const stopVideo = installAppearanceVideo(document);
  const onStorage = (event: StorageEvent) => {
    if (event.key === IMAGE_KEY || event.key === KEY || event.key === BACKGROUND_VIDEO_KEY || event.key === null) {
      wallpaperCache = undefined; paintAppearance(readAppearance()); notify();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => { alive = false; off?.(); stopMotion(); stopVideo(); window.removeEventListener('storage', onStorage); };
}
// Let one full wallpaper pass finish before suspending an unattended window.
// One timeout per active window, never a timer per pointer event or per frame.
function watchWallpaperActivity(doc: Document, host: Window & typeof globalThis) {
  const root = doc.documentElement;
  const idleMs = 24_000;
  let lastInput = 0;
  let timer = 0;
  let enabled = false;
  const checkIdle = () => {
    const remaining = lastInput + idleMs - host.performance.now();
    if (remaining > 0) timer = host.setTimeout(checkIdle, remaining);
    else {
      timer = 0;
      root.toggleAttribute('data-glass-paused', true);
    }
  };
  const wake = () => {
    if (!enabled || doc.hidden) return;
    lastInput = host.performance.now();
    if (timer) return;
    root.removeAttribute('data-glass-paused');
    timer = host.setTimeout(checkIdle, idleMs);
  };
  const sync = () => {
    const { appBackground, glassMotion } = root.dataset;
    enabled = glassMotion === 'on' && !root.hasAttribute('data-reduce-motion') &&
      (appBackground === 'living' || appBackground === 'video');
    if (enabled && !doc.hidden) { wake(); return; }
    host.clearTimeout(timer);
    timer = 0;
    root.toggleAttribute('data-glass-paused', enabled);
  };
  const observer = new host.MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-app-background', 'data-glass-motion', 'data-reduce-motion'] });
  const events = ['pointermove', 'pointerdown', 'keydown', 'scroll'];
  for (const event of events) doc.addEventListener(event, wake, { capture: true, passive: true });
  doc.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    host.clearTimeout(timer);
    observer.disconnect();
    for (const event of events) doc.removeEventListener(event, wake, true);
    doc.removeEventListener('visibilitychange', sync);
    root.removeAttribute('data-glass-paused');
  };
}
// CSS retargets the translation, including mid-flight reversals. Stretch only
// the moving glass, so layout, text and hit targets remain stationary.
function installSelectionMotion(doc: Document, host: Window & typeof globalThis, media: MediaQueryList) {
  const active = new Map<Element, Animation>();
  const stretch = (event: TransitionEvent) => {
    if (event.propertyName !== 'translate') return;
    // A queued transition can arrive after a preference change.
    const root = doc.documentElement;
    if (media.matches || root.hasAttribute('data-reduce-motion') || root.dataset.material !== 'lens' ||
        root.dataset.glassQuality !== 'full' || root.dataset.glassMotion !== 'on' || root.dataset.resourceMode === 'economy') return;
    // A docked control can keep its original prototype after moving into a popout.
    const track = event.target as Element | null;
    if (track?.nodeType !== 1 || track.ownerDocument !== doc) return;
    const menu = event.pseudoElement === '::before' && track.matches('[data-lens-menu-highlight]');
    if (menu && track.hasAttribute('data-lens-menu-highlight-snap')) return;
    if (!menu && (event.pseudoElement || !track.matches('.toggle-slider, .sidebar-filters > .lens-selection'))) return;
    const thumb = track.matches('.toggle-slider');
    const pseudoElement = menu ? '::before' : null;
    const previous = active.get(track);
    const start = previous ? host.getComputedStyle(track, pseudoElement).scale : '1';
    previous?.cancel();
    const motion = track.animate([
      { scale: start, easing: 'ease-out' },
      { scale: thumb ? '1.26 .91' : '.99 1.12', offset: .26, easing: 'ease-in-out' },
      { scale: thumb ? '.966 1.025' : '1', offset: .74, easing: 'ease-out' },
      { scale: '1' },
    ], { id: 'lens-selection', pseudoElement, duration: 215 });
    active.set(track, motion);
    motion.onfinish = motion.oncancel = () => {
      if (active.get(track) === motion) active.delete(track);
    };
  };
  const clear = () => {
    for (const animation of active.values()) animation.cancel();
    active.clear();
  };
  doc.addEventListener('transitionrun', stretch);
  return { clear, dispose: () => { doc.removeEventListener('transitionrun', stretch); clear(); } };
}

/** Shared with same-origin UI popouts; events and frame clocks belong to that document. */
export function installAppearanceMotion(doc: Document): () => void {
  const host = doc.defaultView;
  if (!host) return () => {};
  // Schedule frames only for incoming events and the short settling tail.
  let frame = 0;
  let target: HTMLElement | null = null;
  let plate: HTMLElement | null = null;
  let lastPaint = 0;
  const reflections = createLensReflections(doc);
  let x = 0, y = 0;
  const media = host.matchMedia('(prefers-reduced-motion: reduce)');
  const edges = ['top', 'right', 'bottom', 'left'] as const;
  const clear = () => {
    if (frame) host.cancelAnimationFrame(frame);
    frame = 0;
    if (plate) {
      reflections.clear();
      plate = null;
      lastPaint = 0;
    }
    if (!target) return;
    target.style.removeProperty('--ap-x'); target.style.removeProperty('--ap-y');
    if (target.hasAttribute('data-lens-pointer')) {
      delete target.dataset.lensPointer;
      for (const edge of edges) target.style.removeProperty(`--ap-edge-${edge}`);
    }
    target = null;
  };
  const reflect = (now: number) => {
    frame = 0;
    if (!plate?.isConnected || !target?.hasAttribute('data-lens-tone')) { clear(); return; }
    // Avoid re-compositing all the glass at the pointer device's polling rate.
    if (lastPaint && now - lastPaint < 21) {
      frame = host.requestAnimationFrame(reflect);
      return;
    }
    lastPaint = now;
    if (reflections.update(plate, x, y, now)) frame = host.requestAnimationFrame(reflect);
  };
  const move = (event: PointerEvent) => {
    const root = doc.documentElement;
    if (root.dataset.resourceMode === 'economy' || !['liquid', 'lens'].includes(root.dataset.material ?? '') || root.dataset.glassMotion !== 'on' ||
        root.dataset.glassQuality === 'light' || root.hasAttribute('data-reduce-motion') || media.matches || doc.hidden || event.pointerType === 'touch') { clear(); return; }
    const element = event.target as Element | null;
    const next = element?.nodeType === 1 && typeof element.closest === 'function' ? element.closest<HTMLElement>(
      '[data-lens-tone],.sidebar,.titlebar,.page-header,.um-card,.stg-card,.custom-select-dropdown,.dropdown-menu,.query-history-menu,.context-menu,.pc-menu,.pc,.ted,.ap-preview-surface') : null;
    // Keep optical surfaces still during drags, including slider scrubbing.
    if (event.buttons && next?.hasAttribute('data-lens-tone')) {
      clear();
      return;
    }
    if (target !== next) {
      clear();
      target = next;
      if (root.dataset.material === 'lens' && target?.hasAttribute('data-lens-tone') &&
          target.matches('.download-item, .stg-card, .stg-glass, .download-views-toolbar, .sidebar, .titlebar, .um-card, .page-header, .glass-notice, .event-center-panel, .room-glass-panel, .media-library-tools, .media-play')) {
        plate = target.querySelector<HTMLElement>(':scope > .glass-refraction');
        if (plate) target.dataset.lensPointer = 'reflections';
      }
    }
    if (!target) return;
    x = event.clientX; y = event.clientY;
    if (plate) {
      if (!frame) frame = host.requestAnimationFrame(reflect);
      return;
    }
    if (!frame) frame = host.requestAnimationFrame(() => {
      frame = 0; if (!target?.isConnected) { clear(); return; }
      const bounds = target.getBoundingClientRect();
      const localX = Math.max(0, Math.min(bounds.width, x - bounds.left));
      const localY = Math.max(0, Math.min(bounds.height, y - bounds.top));
      target.style.setProperty('--ap-x', `${localX / Math.max(1, bounds.width) * 100}%`);
      target.style.setProperty('--ap-y', `${localY / Math.max(1, bounds.height) * 100}%`);
      if (root.dataset.material === 'lens' && target.hasAttribute('data-lens-tone')) {
        // A corner can light two neighboring edges, while distant edges stay quiet.
        const distance = { top: localY, right: bounds.width - localX, bottom: bounds.height - localY, left: localX };
        for (const edge of edges) {
          const gain = Math.max(0, 1 - distance[edge] / 48);
          target.style.setProperty(`--ap-edge-${edge}`, (gain * gain).toFixed(2));
        }
        if (!target.hasAttribute('data-lens-pointer')) target.dataset.lensPointer = '';
      }
    });
  };
  const stopActivity = watchWallpaperActivity(doc, host);
  const buttons = installLensButtons(doc, host, media);
  const selection = installSelectionMotion(doc, host, media);
  // Only the moving reflections are tied to the scrolled plate. A scroll
  // elsewhere must not cancel the preview or menu's own pointer highlight.
  const clearReflections = () => { if (plate) clear(); };
  doc.addEventListener('pointermove', move, { passive: true });
  doc.addEventListener('scroll', clearReflections, { capture: true, passive: true });
  doc.addEventListener('pointerleave', clear);
  doc.addEventListener('visibilitychange', clear);
  host.addEventListener('blur', clear);
  host.addEventListener(APPEARANCE_EVENT, clear);
  media.addEventListener('change', clear);
  media.addEventListener('change', selection.clear);
  const observer = new MutationObserver(() => { clear(); buttons.clear(); selection.clear(); });
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-reduce-motion', 'data-resource-mode', 'data-material', 'data-glass-motion', 'data-glass-quality', 'data-glass-scopes', 'data-app-background'] });
  return () => {
    clear(); observer.disconnect();
    doc.removeEventListener('scroll', clearReflections, true);
    doc.removeEventListener('pointermove', move); doc.removeEventListener('pointerleave', clear);
    doc.removeEventListener('visibilitychange', clear); host.removeEventListener('blur', clear);
    stopActivity();
    buttons.dispose();
    media.removeEventListener('change', selection.clear);
    selection.dispose();
    host.removeEventListener(APPEARANCE_EVENT, clear); media.removeEventListener('change', clear);
  };
}
