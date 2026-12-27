type VideoTone = 'dark' | 'light';

const SAMPLE_WIDTH = 32;
const SAMPLE_HEIGHT = 6;
const SAMPLE_INTERVAL = 90;
const TONE_HOLD_MS = 140;
const DARK_THRESHOLD = .53;
const LIGHT_THRESHOLD = .67;

function videoCrop(video: HTMLVideoElement, surface: HTMLElement, host: Window) {
  const { videoWidth, videoHeight } = video;
  if (!videoWidth || !videoHeight || video.readyState < video.HAVE_CURRENT_DATA) return null;
  const box = video.getBoundingClientRect();
  const panel = surface.getBoundingClientRect();
  if (!box.width || !box.height || !panel.width || !panel.height) return null;

  const style = host.getComputedStyle(video);
  if (style.visibility !== 'visible' || Number(style.opacity) === 0) return null;
  let xScale = box.width / videoWidth;
  let yScale = box.height / videoHeight;
  let videoLeft = box.left;
  let videoTop = box.top;
  if (style.objectFit === 'contain' || style.objectFit === 'cover') {
    const [x, y] = style.objectPosition.split(' ');
    if (!x?.endsWith('%') || !y?.endsWith('%')) return null;
    const scale = style.objectFit === 'contain' ? Math.min(xScale, yScale) : Math.max(xScale, yScale);
    xScale = yScale = scale;
    videoLeft += (box.width - videoWidth * scale) * parseFloat(x) / 100;
    videoTop += (box.height - videoHeight * scale) * parseFloat(y) / 100;
  } else if (style.objectFit !== 'fill') return null;

  const left = Math.max(box.left, panel.left, videoLeft, 0);
  const top = Math.max(box.top, panel.top, videoTop, 0);
  const width = Math.min(box.right, panel.right, videoLeft + videoWidth * xScale, host.innerWidth) - left;
  const height = Math.min(box.bottom, panel.bottom, videoTop + videoHeight * yScale, host.innerHeight) - top;
  // Let the composited backdrop pick the tone when the panel mainly covers letterboxing or app chrome.
  if (width <= 0 || height <= 0 || width * height < panel.width * panel.height * .45) return null;
  return { x: (left - videoLeft) / xScale, y: (top - videoTop) / yScale, width: width / xScale, height: height / yScale };
}

/** Hold the current tone between two thresholds while real video is behind the panel. */
export function trackLensVideoTone(video: HTMLVideoElement, surface: HTMLElement, apply: (tone: VideoTone | null) => void) {
  const doc = surface.ownerDocument;
  const host = doc.defaultView;
  if (!host?.ResizeObserver || !host.IntersectionObserver || video.ownerDocument !== doc ||
      !video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) return () => {};

  let tone: VideoTone | null = null;
  let context: CanvasRenderingContext2D | null = null;
  let unreadable = false;
  let intersecting = true;
  let frame: number | null = null;
  let lastSample = -Infinity;
  let candidate: VideoTone | null = null;
  let candidateSince = 0;
  const lightness = new Float32Array(SAMPLE_WIDTH * SAMPLE_HEIGHT);

  const setTone = (next: VideoTone | null) => {
    candidate = null;
    if (tone === next) return;
    tone = next;
    apply(next);
  };
  const canSample = () => !unreadable && surface.hasAttribute('data-lens-tone');
  const enabled = () => !doc.hidden && intersecting && canSample();
  const sample = (now: number, immediate = false) => {
    lastSample = now;
    const crop = videoCrop(video, surface, host);
    if (!crop) { setTone(null); return; }
    if (!context) {
      const canvas = doc.createElement('canvas');
      canvas.width = SAMPLE_WIDTH;
      canvas.height = SAMPLE_HEIGHT;
      context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
      if (!context) { unreadable = true; setTone(null); return; }
    }
    let pixels: Uint8ClampedArray;
    try {
      context.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      pixels = context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
    } catch (error) {
      if (error instanceof host.DOMException && error.name === 'SecurityError') unreadable = true;
      setTone(null);
      return;
    }
    for (let index = 0; index < lightness.length; index++) {
      const offset = index * 4;
      lightness[index] = (.2126 * pixels[offset] + .7152 * pixels[offset + 1] + .0722 * pixels[offset + 2]) / 255;
    }
    // Ignore small highlights and shadows, including bright lettering over a dark shot.
    lightness.sort();
    const trim = Math.floor(lightness.length * .16);
    let sum = 0;
    for (let index = trim; index < lightness.length - trim; index++) sum += lightness[index];
    const average = sum / (lightness.length - trim * 2);
    const threshold = tone === 'light' ? DARK_THRESHOLD : tone === 'dark' ? LIGHT_THRESHOLD : .60;
    const next = average >= threshold ? 'light' : 'dark';
    // A one-frame flash must not flip the whole plate and every control at once.
    // A paused or explicitly sought frame can settle immediately.
    if (tone === null || next === tone || immediate) {
      setTone(next);
    } else if (candidate !== next) {
      candidate = next;
      candidateSince = now;
    } else if (now - candidateSince >= TONE_HOLD_MS) {
      setTone(next);
    }
  };
  const stop = () => {
    if (frame !== null) video.cancelVideoFrameCallback(frame);
    frame = null;
  };
  const schedule = () => {
    if (frame === null && enabled() && !video.paused && !video.ended) frame = video.requestVideoFrameCallback(onFrame);
  };
  const onFrame = (now: number) => {
    frame = null;
    if (!enabled()) { if (!canSample()) setTone(null); return; }
    if (now - lastSample >= SAMPLE_INTERVAL) sample(now);
    schedule();
  };
  const refresh = (event?: Event) => {
    if (!enabled()) {
      stop();
      candidate = null;
      if (!canSample()) setTone(null);
      return;
    }
    sample(host.performance.now(), video.paused || video.ended || event?.type === 'seeked');
    if (video.paused || video.ended) stop();
    schedule();
  };
  const reset = () => {
    stop();
    context = null;
    unreadable = false;
    setTone(null);
  };

  const updateEvents = ['loadeddata', 'playing', 'pause', 'seeked', 'ended', 'resize'];
  const resetEvents = ['emptied', 'loadstart', 'error'];
  for (const event of updateEvents) video.addEventListener(event, refresh);
  for (const event of resetEvents) video.addEventListener(event, reset);
  doc.addEventListener('visibilitychange', refresh);
  doc.addEventListener('fullscreenchange', refresh);
  const attributes = new host.MutationObserver(() => refresh());
  attributes.observe(surface, { attributes: true, attributeFilter: ['data-lens-tone'] });
  attributes.observe(video, { childList: true, attributes: true, attributeFilter: ['class'] });
  const resize = new host.ResizeObserver(() => refresh());
  resize.observe(video);
  resize.observe(surface);
  const visibility = new host.IntersectionObserver(([entry]) => {
    if (entry.isIntersecting === intersecting) return;
    intersecting = entry.isIntersecting;
    refresh();
  });
  visibility.observe(surface);
  refresh();
  return () => {
    attributes.disconnect();
    resize.disconnect();
    visibility.disconnect();
    for (const event of updateEvents) video.removeEventListener(event, refresh);
    for (const event of resetEvents) video.removeEventListener(event, reset);
    doc.removeEventListener('visibilitychange', refresh);
    doc.removeEventListener('fullscreenchange', refresh);
    reset();
  };
}
