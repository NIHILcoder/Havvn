type VisibilityListener = (visible: boolean) => void;

const documents = new WeakMap<Document, {
  observer: IntersectionObserver;
  listeners: Map<Element, VisibilityListener>;
}>();

/** Repeated panels share a viewport observer within their own window. */
export function observePanelIntersection(element: Element, listener: VisibilityListener) {
  const doc = element.ownerDocument;
  const Observer = doc.defaultView?.IntersectionObserver;
  if (!Observer) return;

  let state = documents.get(doc);
  if (!state) {
    const listeners = new Map<Element, VisibilityListener>();
    const observer = new Observer(entries => {
      for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
    });
    state = { observer, listeners };
    documents.set(doc, state);
  }
  const { observer, listeners } = state;
  listeners.set(element, listener);
  observer.observe(element);

  return () => {
    if (listeners.get(element) !== listener) return;
    listeners.delete(element);
    observer.unobserve(element);
    if (listeners.size === 0) {
      observer.disconnect();
      documents.delete(doc);
    }
  };
}
