import React, { useEffect, useId, useRef, useState } from 'react';
import { installLensMenuHighlight } from '../utils/lensMenuHighlight';
import { trackLensVideoTone } from '../utils/lensVideoTone';
import { lensCorners, type LensCorners } from '../utils/lensCorners';
import { observePanelIntersection } from '../utils/panel-intersection';

const MAX_DISPLACEMENT = 50;
const MAX_SCROLL_BOOST = .45;
const PANEL_DISPERSION = 4.5;
const AUTO_TONE_TABLE = '0 0 0 1 1';

function paintDisplacementMap(context: CanvasRenderingContext2D, width: number, height: number, radii: LensCorners, panel: boolean) {
  const { width: mapWidth, height: mapHeight } = context.canvas;
  const image = context.createImageData(mapWidth, mapHeight);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const bevel = Math.min(panel ? 21 : 29, halfWidth * .78, halfHeight * .78);
  // A shallow convex centre magnifies the backdrop uniformly. Limit the
  // excursion on wide bars and leave repeated content panels flat inside.
  const curvature = panel ? 0 : Math.min(.035, 3 / Math.max(halfWidth, halfHeight)) / MAX_DISPLACEMENT;
  const bendLimit = Math.min(.49, Math.min(halfWidth, halfHeight) * .66 / MAX_DISPLACEMENT);
  const corners = radii.map(([x, y]) => {
    const turnX = Math.max(x, bevel), turnY = Math.max(y, bevel);
    return { x, y, turnX, turnY, invX: 1 / (turnX * turnX), invY: 1 / (turnY * turnY) };
  });

  for (let row = 0; row < mapHeight; row++) {
    const y = (row + .5) * height / mapHeight - halfHeight;
    const insetY = halfHeight - Math.abs(y);
    const left = corners[y < 0 ? 0 : 3], right = corners[y < 0 ? 1 : 2];
    for (let column = 0; column < mapWidth; column++) {
      const x = (column + .5) * width / mapWidth - halfWidth;
      const insetX = halfWidth - Math.abs(x);
      const corner = x < 0 ? left : right;
      const dx = corner.x - insetX, dy = corner.y - insetY;
      let distance = Math.min(insetX, insetY);
      if (dx > 0 && dy > 0) {
        // Approximate the signed distance using the ellipse's gradient.
        // On circular corners this is the exact distance, as on the straight edges.
        const u = dx / corner.x, v = dy / corner.y;
        const radius = Math.sqrt(u * u + v * v);
        const gx = u / corner.x, gy = v / corner.y;
        distance = (1 - radius) * radius / Math.sqrt(gx * gx + gy * gy);
      }
      const offset = (row * mapWidth + column) * 4;
      image.data[offset + 3] = 255;
      if (distance >= bevel) {
        image.data[offset] = 255 * (.5 - curvature * x);
        image.data[offset + 1] = 255 * (.5 - curvature * y);
        continue;
      }
      // Tight corners need room to turn until the bevel has faded out.
      const nx = Math.max(0, corner.turnX - insetX) * corner.invX;
      const ny = Math.max(0, corner.turnY - insetY) * corner.invY;
      const normal = Math.sqrt(nx * nx + ny * ny) || 1;
      const normalX = nx / normal, normalY = ny / normal;
      // On panels match both the position and tangent of the wallpaper at
      // the rim. t²(1-t)³ peaks at 40% and returns with zero slope. Its
      // steepest descent at this gain is 0.83 px/px, avoiding a fold.
      const slope = 1 - Math.max(0, distance / bevel);
      const shoulder = slope * slope;
      const roll = shoulder * (3 - 2 * slope);
      const centre = curvature * (1 - roll);
      // Avoid pulling a high-contrast detail equally hard along both axes.
      const cornerGain = 1 - .48 * normalX * normalY;
      const bend = panel
        ? bevel / MAX_DISPLACEMENT * 8.25 * (1 - slope) ** 2 * shoulder * slope
        : bendLimit * cornerGain * (.72 * roll + .28 * shoulder * shoulder * slope);
      // Tangential magnification also curves details parallel to the normal.
      const crown = panel ? bend * .32 : bendLimit * cornerGain * .46 * roll;
      image.data[offset] = 255 * (.5 - centre * x - bend * normalX * Math.sign(x) - crown * (1 - normalX) * x / halfWidth);
      image.data[offset + 1] = 255 * (.5 - centre * y - bend * normalY * Math.sign(y) - crown * (1 - normalY) * y / halfHeight);
      // Blue controls light transmission. Reserve its upper half for dispersion
      // along the lower arc, including round controls with no straight edge.
      // Avoid reading the empty pixels beyond a shifted sample at either end.
      const clearance = insetX - PANEL_DISPERSION;
      const lower = y > 0 ? normalY * Math.max(0, Math.min(1, clearance / 3)) : 0;
      // Keep the spectral band narrow even when the optical shoulder widens.
      const rim = Math.max(0, 1 - Math.max(0, distance) / Math.min(21, bevel));
      image.data[offset + 2] = 255 * (.5 * shoulder + .5 * lower * rim * rim);
    }
  }
  context.putImageData(image, 0, 0);
}

// Virtualized rows repeatedly mount at the same size. Share their immutable maps
// and bound the cache while the window is being resized.
const bevelMaps = new Map<string, string>();
function bevelMap(doc: Document, width: number, height: number, radii: LensCorners, panel: boolean) {
  const geometry = `${width}/${height}/${radii}/${panel}`;
  const cached = bevelMaps.get(geometry);
  if (cached) return cached;
  const canvas = doc.createElement('canvas');
  // Keep the same pixel budget, but avoid stretching the vertical axis of
  // tall cards much more than the horizontal one at rounded corners.
  const scale = height <= 192 ? 1 : Math.min(1, Math.sqrt((768 * 192) / (width * height)));
  canvas.width = Math.max(1, Math.min(768, Math.floor(width * scale)));
  canvas.height = Math.max(1, Math.min(768, Math.floor(height * scale)));
  try {
    const context = canvas.getContext('2d');
    if (!context) return;
    paintDisplacementMap(context, width, height, radii, panel);
    const url = canvas.toDataURL();
    if (bevelMaps.size >= 16) bevelMaps.delete(bevelMaps.keys().next().value!);
    bevelMaps.set(geometry, url);
    return url;
  } finally {
    // The filter keeps only the encoded map. Release the scratch pixels before
    // allocating the next map during resize or repeated panel opens.
    canvas.width = canvas.height = 0;
  }
}

/** CSS exposes the probe only for full Lens panels. Offscreen rows never
 * mount an SVG filter, even when the virtualizer keeps their controls alive. */
export const PanelRefraction = React.memo(function PanelRefraction({ thumb = false, separateRim = false }: {
  thumb?: boolean;
  separateRim?: boolean;
}) {
  const probe = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = probe.current;
    if (element) return observePanelIntersection(element, setVisible);
  }, []);
  return <>
    <span ref={probe} className="glass-panel-probe" aria-hidden="true" />
    {visible && <GlassRefraction variant={thumb ? 'thumb' : 'panel'} separateRim={separateRim} />}
  </>;
});

/** Supplies a backdrop filter in the surface's own document, including popouts. */
export function GlassRefraction({ variant: requested = 'adaptive', strength = 1, animatedStrength = false, scrollBackdrop, toneVideo, separateRim = false }: {
  variant?: 'adaptive' | 'panel' | 'thumb' | 'chrome';
  strength?: number;
  animatedStrength?: boolean;
  scrollBackdrop?: React.RefObject<HTMLElement | null>;
  toneVideo?: HTMLVideoElement;
  separateRim?: boolean;
}) {
  const id = `havvn-lens-${useId()}`;
  const box = useRef<HTMLSpanElement>(null);
  const transmission = useRef<SVGFEColorMatrixElement>(null);
  const map = useRef<SVGFEImageElement>(null);
  const displacement = useRef<SVGFEDisplacementMapElement>(null);
  const tint = useRef<SVGFECompositeElement>(null);
  const toneSample = useRef<SVGFEGaussianBlurElement>(null);
  const toneTransfer = useRef<SVGFEFuncAElement>(null);
  const [rimBottom, setRimBottom] = useState(0);
  // Only permanent chrome over the built-in ribbons has a known palette.
  // Keep the sampled tone over photos, video and passing foreground content.
  const [living, setLiving] = useState(false);
  const variant = requested === 'chrome' ? (living ? 'panel' : 'adaptive') : requested;
  // Only the bottom few pixels of the bevel can exceed the dispersion
  // threshold. Crop the inputs so the intermediate colour buffers stay small.
  const rim = variant === 'panel' ? {} : { y: Math.max(0, rimBottom - 8), height: Math.min(8, rimBottom) };
  // Large panels sit on softer, already dimmed wallpaper. Separate their
  // samples further than on high-contrast video or a small switch track.
  const dispersion = variant === 'panel' ? PANEL_DISPERSION : 1.75;
  const maximumStrength = strength * (scrollBackdrop ? 1 + MAX_SCROLL_BOOST : 1);
  const weightedBevel = animatedStrength || !!scrollBackdrop;
  const neutralOpacity = scrollBackdrop
    ? `calc(1 - (1 + ${MAX_SCROLL_BOOST} * var(--ap-scroll-refraction, 0)) / ${1 + MAX_SCROLL_BOOST})`
    : 'calc(1 - var(--ap-menu-thickness, 1) * (1 - .64 * var(--ap-press-depth, 0)))';

  useEffect(() => {
    const surface = box.current?.parentElement;
    const transfer = toneTransfer.current;
    if (!toneVideo || !surface || !transfer) return;
    return trackLensVideoTone(toneVideo, surface, tone => {
      transfer.setAttribute('tableValues', tone === 'light' ? '1 1' : tone === 'dark' ? '0 0' : AUTO_TONE_TABLE);
      // Reuse the stabilized tone so subtitles cannot pulse the outer shadow.
      if (tone) surface.dataset.lensVideoTone = tone;
      else delete surface.dataset.lensVideoTone;
    });
  }, [toneVideo]);

  useEffect(() => {
    const element = box.current;
    const surface = element?.parentElement;
    const image = map.current;
    const filter = displacement.current;
    const colorMix = tint.current;
    const sample = toneSample.current;
    const edge = transmission.current;
    if (!element || !surface || !image || !filter) return;
    const doc = element.ownerDocument;
    const host = doc.defaultView;
    if (!host?.ResizeObserver || !host.CSS.supports('backdrop-filter', `url("#${id}")`)) return;
    const dialogFilter = surface.classList.contains('um-card') ? image.closest('filter') : null;

    const updateScale = () => {
      const intensity = Number(doc.documentElement.style.getPropertyValue('--ap-lens-strength') || '1');
      filter.setAttribute('scale', String(MAX_DISPLACEMENT * intensity * maximumStrength));
      const tintWeight = .68 * intensity;
      colorMix?.setAttribute('k2', String(tintWeight));
      colorMix?.setAttribute('k3', String(1 - tintWeight));
      if (!edge) return;
      // Soft light preserves the colour and contrast of the sampled edge.
      // Keep alpha independent of RGB: the same mask cuts the tint.
      const style = doc.documentElement.style;
      const highlight = parseFloat(style.getPropertyValue('--ap-highlight')) / 100 || 0;
      const depth = Number(style.getPropertyValue('--ap-depth')) || 0;
      const light = .5 + Math.min(.26, highlight * .19 + depth * .10);
      edge.setAttribute('values', `0 0 0 0 ${light}  0 0 0 0 ${light}  0 0 0 0 ${light}  0 0 ${1.65 * intensity} 0 0`);
    };
    let geometry = '';
    const updateMap = () => {
      const { offsetWidth: width, offsetHeight: height } = element;
      if (!width || !height) return;
      const radii = lensCorners(host.getComputedStyle(element), width, height);
      const nextGeometry = `${width}/${height}/${radii}`;
      if (geometry === nextGeometry) return;
      const url = bevelMap(doc, width, height, radii, variant === 'panel');
      if (!url) return;
      image.setAttribute('width', String(width));
      image.setAttribute('height', String(height));
      image.setAttribute('href', url);
      sample?.setAttribute('x', String(Math.floor(width / 2)));
      sample?.setAttribute('y', String(Math.floor(height / 2)));
      sample?.setAttribute('stdDeviation', `${Math.min(96, width / 4)} ${Math.min(48, height / 3)}`);
      geometry = nextGeometry;
      // Chromium can retain the first bevel if a dialog grows during its
      // opening transform. Invalidate that reference only when its size changes.
      if (dialogFilter) dialogFilter.id = `${id}-${width}x${height}`;
      surface.style.setProperty('--ap-refraction', `url("#${dialogFilter?.id ?? id}")`);
      surface.dataset.lensTone = '';
    };
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = host.requestAnimationFrame(sync);
    };
    const styleObserver = new host.MutationObserver(schedule);
    const reset = () => {
      styleObserver.disconnect();
      surface.style.removeProperty('--ap-refraction');
      delete surface.dataset.lensTone;
      image.removeAttribute('href');
      geometry = '';
    };
    const sync = () => {
      frame = 0;
      // The box is display:none when the surface should use its CSS fallback.
      if (!element.offsetWidth || !element.offsetHeight) { setRimBottom(0); reset(); return; }
      const { material, appBackground } = doc.documentElement.dataset;
      if (requested === 'chrome' && (appBackground === 'living') !== living) {
        // Keep the CSS face until the matching filter can be installed.
        reset();
        setLiving(appBackground === 'living');
        return;
      }
      setRimBottom(material === 'lens' && appBackground && appBackground !== 'none' ? element.offsetHeight : 0);
      updateScale();
      updateMap();
      styleObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['style', 'data-material',
        'data-glass-quality', 'data-glass-scopes', 'data-acrylic', 'data-app-background'] });
    };
    // Applying the plate changes overflow and positioning on some popups.
    // Defer those layout writes until the next frame, outside ResizeObserver.
    const observer = new host.ResizeObserver(schedule);
    observer.observe(element);
    const stopHighlight = surface.matches('.glass-lens-menu') ? installLensMenuHighlight(surface) : undefined;
    return () => { stopHighlight?.(); observer.disconnect(); if (frame) host.cancelAnimationFrame(frame); reset(); };
  }, [id, living, maximumStrength, requested, variant]);

  useEffect(() => {
    const surface = box.current?.parentElement;
    const page = surface?.parentElement;
    const doc = surface?.ownerDocument;
    const host = doc?.defaultView;
    if (!scrollBackdrop || !surface || !page || !doc || !host) return;
    const root = doc.documentElement;
    const reducedMotion = host.matchMedia('(prefers-reduced-motion: reduce)');
    let source = scrollBackdrop.current;
    let offset = source?.scrollTop ?? 0;
    let lastTime = 0;
    let idle = 0;

    const settle = () => {
      host.clearTimeout(idle);
      surface.style.removeProperty('--ap-scroll-bend');
    };
    const scroll = (event: Event) => {
      const current = scrollBackdrop.current;
      // Only the scrollport behind this plate can change its optics.
      if (!current || event.target !== current) return;
      const now = host.performance.now();
      const elapsed = Math.max(12, Math.min(42, now - lastTime));
      const distance = current === source ? Math.abs(current.scrollTop - offset) : 0;
      source = current;
      offset = current.scrollTop;
      lastTime = now;
      if (doc.hidden || reducedMotion.matches || root.hasAttribute('data-reduce-motion') ||
          root.dataset.glassMotion !== 'on' || root.dataset.material !== 'lens' ||
          root.dataset.glassQuality !== 'full' || !surface.hasAttribute('data-lens-tone')) {
        settle();
        return;
      }
      const speed = distance / elapsed;
      const bend = Math.max(0, Math.min(1, (speed - .2) / 2.8));
      if (!bend) { settle(); return; }
      surface.style.setProperty('--ap-scroll-bend', bend.toFixed(2));
      host.clearTimeout(idle);
      idle = host.setTimeout(settle, 90);
    };

    page.addEventListener('scroll', scroll, { capture: true, passive: true });
    doc.addEventListener('visibilitychange', settle);
    reducedMotion.addEventListener('change', settle);
    return () => {
      page.removeEventListener('scroll', scroll, true);
      doc.removeEventListener('visibilitychange', settle);
      reducedMotion.removeEventListener('change', settle);
      settle();
    };
  }, [scrollBackdrop]);

  const panel = variant === 'panel';
  const prismInput = panel ? 'SourceGraphic' : 'refracted';
  const spectrum = rimBottom > 0 && <>
    <feOffset {...rim} in={prismInput} dx={-dispersion} result="shiftedRed" />
    <feOffset {...rim} in={prismInput} dx={dispersion} result="shiftedBlue" />
    {/* Pack three luminance samples into RGB. Subtract the other two
        samples from each channel, so even a saturated flat field stays clear. */}
    <feColorMatrix in="shiftedRed" values=".213 .715 .072 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="redSample" />
    <feColorMatrix {...rim} in={prismInput} values="0 0 0 0 0  .213 .715 .072 0 0  0 0 0 0 0  0 0 0 1 0" result="greenSample" />
    <feColorMatrix in="shiftedBlue" values="0 0 0 0 0  0 0 0 0 0  .213 .715 .072 0 0  0 0 0 1 0" result="blueSample" />
    <feBlend in="redSample" in2="greenSample" mode="screen" result="redGreen" />
    <feBlend in="redGreen" in2="blueSample" mode="screen" result="samples" />
    <feColorMatrix in="samples" values="3 -1.5 -1.5 0 0  -1.5 3 -1.5 0 0  -1.5 -1.5 3 0 0  0 0 0 1 0" result="spectrum" />
  </>;

  const panelRim = panel && spectrum && <span className="glass-panel-rim" aria-hidden="true" style={{ backdropFilter: `url("#${id}-rim")` }} />;
  return <>
    <span ref={box} className="glass-refraction" data-panel-glass={panel ? '' : undefined} aria-hidden="true">
      <svg width="0" height="0" focusable="false">
        <defs>
          <filter id={id} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage ref={map} preserveAspectRatio="none" result="bevel" />
            {weightedBevel && <>
              {/* Gray is neutral displacement in both channels. Blending it into
                  the map varies refraction while reusing the same texture. */}
              <feFlood floodColor="#808080" style={{ floodOpacity: neutralOpacity }} result="neutral" />
              <feBlend in="neutral" in2="bevel" mode="normal" result="weightedBevel" />
            </>}
            <feDisplacementMap ref={displacement} in="SourceGraphic" in2={weightedBevel ? 'weightedBevel' : 'bevel'}
              xChannelSelector="R" yChannelSelector="G" result="refracted" />
            {!panel && <>
              <feColorMatrix ref={transmission} in="bevel" result="edgeLight" />
              {/* Spread the nearby backdrop color while keeping light and dark detail in the refracted image. */}
              {variant === 'adaptive' ? <>
                <feBlend in="edgeLight" in2="refracted" mode="soft-light" result="litGlass" />
                <feGaussianBlur in="SourceGraphic" stdDeviation="20 12" edgeMode="duplicate" result="ambient" />
                <feColorMatrix in="ambient" type="saturate" values="1.5" result="ambientColor" />
                <feBlend in="ambientColor" in2="litGlass" mode="color" result="tinted" />
                <feComposite ref={tint} in="tinted" in2="litGlass" operator="arithmetic" k2="0" k3="1" result="glassColor" />
                {/* One blurred sample keeps the tone stable across a whole line of text. */}
                <feGaussianBlur ref={toneSample} in="ambient" width="1" height="1" edgeMode="duplicate" result="toneSample" />
                <feColorMatrix in="toneSample" type="luminanceToAlpha" result="toneLuminance" />
                <feTile in="toneLuminance" result="toneField" />
                <feComponentTransfer in="toneField" result="lightTone">
                  <feFuncA ref={toneTransfer} type="discrete" tableValues={AUTO_TONE_TABLE} />
                </feComponentTransfer>
                <feFlood style={{ floodColor: 'var(--ap-fixed-glass-color, var(--ap-light-glass-color, #f3f3f3))', floodOpacity: 'var(--ap-tone-density, .84)' }} result="lightGlass" />
                <feComposite in="lightGlass" in2="lightTone" operator="in" result="lightPlate" />
                <feFlood style={{ floodColor: 'var(--ap-fixed-glass-color, var(--ap-dark-glass-color, #171717))', floodOpacity: 'var(--ap-tone-density, .84)' }} result="darkGlass" />
                <feComposite in="darkGlass" in2="lightTone" operator="out" result="darkPlate" />
                <feComposite in="lightPlate" in2="darkPlate" operator="over" result="tonePlate" />
              </> : <feFlood style={{ floodColor: 'var(--ap-fixed-glass-color)', floodOpacity: 'var(--ap-tone-density)' }} result="tonePlate" />}
              <feComposite in="tonePlate" in2="edgeLight" operator="out" result="centerTint" />
              <feComposite in="centerTint" in2={variant === 'adaptive' ? 'glassColor' : 'refracted'} operator="over" result="glassPane" />
              {spectrum && <>
                {spectrum}
                <feColorMatrix {...rim} in="bevel" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 3 0 -1.5" result="bottomRim" />
                <feComposite in="spectrum" in2="bottomRim" operator="in" result="spectralRim" />
                <feBlend in="spectralRim" in2="glassPane" mode="exclusion" />
              </>}
            </>}
          </filter>
          {/* A physically short backdrop bounds intermediate render targets on
              large fixed-tone panels, even when the browser ignores SVG crops. */}
          {panel && spectrum && <filter id={`${id}-rim`} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
            {spectrum}
            <feBlend in="spectrum" in2="SourceGraphic" mode="screen" />
          </filter>}
        </defs>
      </svg>
      {!separateRim && panelRim}
    </span>
    {separateRim && panelRim}
  </>;
}
