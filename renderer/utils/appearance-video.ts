export const MAX_BACKGROUND_VIDEO_SECONDS = 15;
export const MAX_BACKGROUND_VIDEO_BYTES = 30_000_000;
export const BACKGROUND_VIDEO_KEY = 'havvn.appearance.video.v1';
export const BACKGROUND_VIDEO_ACCEPT = 'video/mp4,video/webm,.mp4,.webm';

const STORE = 'clips';

export function readBackgroundVideoId(): string {
  try { return localStorage.getItem(BACKGROUND_VIDEO_KEY) || ''; }
  catch { return ''; }
}

async function clipTransaction<T>(
  mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('havvn-appearance', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function validateBackgroundVideo(file: File): Promise<Blob | null> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  const mime = file.type || (extension === 'mp4' ? 'video/mp4' : extension === 'webm' ? 'video/webm' : '');
  if (!file.size || file.size > MAX_BACKGROUND_VIDEO_BYTES || !['video/mp4', 'video/webm'].includes(mime)) return null;
  const clip = file.type ? file : file.slice(0, file.size, mime);
  const video = document.createElement('video');
  const url = URL.createObjectURL(clip);
  video.preload = 'auto';
  video.muted = true;
  try {
    const playable = await new Promise<boolean>(resolve => {
      const finish = (ok: boolean) => { window.clearTimeout(timeout); resolve(ok); };
      const timeout = window.setTimeout(() => finish(false), 5000);
      video.onloadedmetadata = () => {
        if (!(video.duration > 0 && video.duration <= MAX_BACKGROUND_VIDEO_SECONDS) || !video.videoWidth || !video.videoHeight) finish(false);
      };
      video.onloadeddata = () => finish(true);
      video.onerror = () => finish(false);
      video.src = url;
    });
    return playable ? clip : null;
  } finally {
    video.onloadedmetadata = video.onloadeddata = video.onerror = null;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function saveBackgroundVideo(clip: Blob): Promise<void> {
  const id = crypto.randomUUID();
  await clipTransaction('readwrite', store => store.put(clip, id));
  const previous = readBackgroundVideoId();
  try { localStorage.setItem(BACKGROUND_VIDEO_KEY, id); }
  catch (error) {
    await clipTransaction('readwrite', store => store.delete(id)).catch(() => undefined);
    throw error;
  }
  if (previous) void clipTransaction('readwrite', store => store.delete(previous)).catch(() => undefined);
}

export async function removeBackgroundVideo(): Promise<void> {
  const id = readBackgroundVideoId();
  if (!id) return;
  localStorage.removeItem(BACKGROUND_VIDEO_KEY);
  await clipTransaction('readwrite', store => store.delete(id));
}

/** Mount the local clip behind the app in each document that mirrors its appearance. */
export function installAppearanceVideo(doc: Document): () => void {
  const host = doc.defaultView;
  if (!host) return () => {};
  const root = doc.documentElement;
  const reduced = host.matchMedia('(prefers-reduced-motion: reduce)');
  let selected = '';
  let revision = 0;
  let video: HTMLVideoElement | undefined;
  let url = '';
  const unload = () => {
    delete root.dataset.appVideoReady;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      video = undefined;
    }
    if (url) { host.URL.revokeObjectURL(url); url = ''; }
  };
  const syncMotion = () => {
    if (!video) return;
    if (doc.hidden || reduced.matches || root.hasAttribute('data-reduce-motion') ||
        root.hasAttribute('data-glass-paused') || root.dataset.glassMotion !== 'on') video.pause();
    else void video.play().catch(() => {});
  };
  const sync = () => {
    const id = root.dataset.appBackground === 'video' ? root.dataset.appBackgroundVideo || '' : '';
    if (id === selected) { syncMotion(); return; }
    selected = id;
    const request = ++revision;
    unload();
    if (!id) return;
    void clipTransaction<Blob | undefined>('readonly', store => store.get(id)).then(clip => {
      if (!clip || request !== revision) return;
      const element = doc.createElement('video');
      url = host.URL.createObjectURL(clip);
      element.className = 'ap-background-video';
      element.setAttribute('aria-hidden', 'true');
      element.muted = element.defaultMuted = element.loop = element.playsInline = true;
      element.preload = 'auto';
      element.onloadeddata = () => {
        if (video === element) root.dataset.appVideoReady = '';
      };
      element.onerror = () => {
        if (video === element) unload();
      };
      element.src = url;
      video = element;
      doc.body.prepend(element);
      syncMotion();
    }).catch(() => {});
  };
  const observer = new host.MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-app-background', 'data-app-background-video', 'data-glass-motion', 'data-reduce-motion', 'data-glass-paused'] });
  reduced.addEventListener('change', syncMotion);
  doc.addEventListener('visibilitychange', syncMotion);
  sync();
  return () => {
    revision++;
    unload();
    observer.disconnect();
    reduced.removeEventListener('change', syncMotion);
    doc.removeEventListener('visibilitychange', syncMotion);
  };
}
