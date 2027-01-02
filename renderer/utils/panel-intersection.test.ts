import { describe, expect, it, vi } from 'vitest';
import { observePanelIntersection } from './panel-intersection';

function fixture() {
  const observers: Array<{
    emit(entries: Array<Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>>): void;
    observe: ReturnType<typeof vi.fn>;
    unobserve: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  function Observer(emit: (entries: Array<Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>>) => void) {
    const observer = { emit, observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
    observers.push(observer);
    return observer;
  }
  const document = { defaultView: { IntersectionObserver: Observer } };
  const panel = () => ({ ownerDocument: document }) as unknown as Element;
  return { panel, observers };
}

describe('shared lens panel visibility', () => {
  it('releases closed panels and disconnects the observer when its window has no panels', () => {
    const { panel, observers } = fixture();
    const first = panel(), second = panel();
    const firstVisible = vi.fn(), secondVisible = vi.fn();
    const closeFirst = observePanelIntersection(first, firstVisible);
    const closeSecond = observePanelIntersection(second, secondVisible);
    expect(observers).toHaveLength(1);
    const [observer] = observers;
    observer.emit([{ target: first, isIntersecting: true }]);
    expect(firstVisible).toHaveBeenCalledWith(true);

    closeFirst?.();
    observer.emit([{ target: first, isIntersecting: false }, { target: second, isIntersecting: true }]);
    expect(firstVisible).toHaveBeenCalledOnce();
    expect(secondVisible).toHaveBeenCalledWith(true);
    expect(observer.unobserve).toHaveBeenCalledWith(first);
    expect(observer.disconnect).not.toHaveBeenCalled();

    closeSecond?.();
    expect(observer.unobserve).toHaveBeenCalledWith(second);
    expect(observer.disconnect).toHaveBeenCalledOnce();
    observePanelIntersection(first, firstVisible)?.();
    expect(observers).toHaveLength(2);
  });

  it('keeps observations in each panel’s own window', () => {
    const main = fixture(), detached = fixture();
    const first = main.panel(), second = detached.panel();
    const mainVisible = vi.fn(), detachedVisible = vi.fn();
    const closeMain = observePanelIntersection(first, mainVisible);
    const closeDetached = observePanelIntersection(second, detachedVisible);
    main.observers[0].emit([{ target: first, isIntersecting: true }, { target: second, isIntersecting: true }]);
    expect(mainVisible).toHaveBeenCalledWith(true);
    expect(detachedVisible).not.toHaveBeenCalled();
    closeMain?.();
    expect(detached.observers[0].disconnect).not.toHaveBeenCalled();
    closeDetached?.();
  });
});
