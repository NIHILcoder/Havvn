/** Two small lights shared by all the optical plates in one window.
 * Mirror the slower one around the centre of the plate, below the ink. */
export function createLensReflections(doc: Document) {
  const clip = doc.createElement('span');
  clip.className = 'glass-reflections';
  const key = doc.createElement('span');
  const bounce = doc.createElement('span');
  // Keep the glint outside the reflection mask so it blends with the
  // refracted backdrop. Reuse the direct light's existing settling clock.
  const rim = doc.createElement('span');
  rim.className = 'glass-prism';
  const prism = doc.createElement('span');
  rim.append(prism);
  clip.append(key, bounce);
  let last = 0;
  let x = 0, y = 0;
  let reflectedX = 0, reflectedY = 0;

  const position = (element: HTMLElement, left: number, top: number) => {
    element.style.transform = `translate3d(${left.toFixed(1)}px,${top.toFixed(1)}px,0)`;
  };
  const approach = (current: number, goal: number, gain: number) =>
    Math.abs(current - goal) < .5 ? goal : current + (goal - current) * gain;

  return {
    clear() {
      clip.remove();
      rim.remove();
      last = 0;
    },
    update(plate: HTMLElement, clientX: number, clientY: number, now: number) {
      if (clip.parentElement !== plate) {
        plate.append(clip);
        const wallpaper = doc.documentElement.dataset.appBackground;
        if (wallpaper && wallpaper !== 'none') plate.append(rim);
        last = 0;
      }
      const bounds = plate.getBoundingClientRect();
      const u = Math.min(bounds.width, Math.max(0, clientX - bounds.left));
      const v = Math.min(bounds.height, Math.max(0, clientY - bounds.top));
      // Snap only on entry. Time spent at rest should not erase the lag on
      // the first move after a pause.
      const dt = last ? Math.min(42, now - last) : Infinity;
      last = now;
      // Broaden the leading reflection along a fast sweep. The same
      // settling clock restores its size when the pointer comes to rest.
      const speedX = Math.min(1, Math.abs(u - x) / dt / 2);
      const speedY = Math.min(1, Math.abs(v - y) / dt / 2);
      const direct = 1 - Math.exp(-dt / 15);
      const indirect = 1 - Math.exp(-dt / 54);
      x = approach(x, u, direct);
      y = approach(y, v, direct);
      reflectedX = approach(reflectedX, bounds.width - u, indirect);
      reflectedY = approach(reflectedY, bounds.height - v, indirect);
      key.style.scale = x === u && y === v ? '1' : `${(1 + .26 * speedX).toFixed(2)} ${(1 + .18 * speedY).toFixed(2)}`;
      position(key, x, y);
      position(bounce, reflectedX, reflectedY);
      if (rim.parentElement === plate) {
        const gain = Math.max(0, 1 - (bounds.height - y) / 58);
        prism.style.opacity = (gain * gain).toFixed(2);
        if (gain) position(prism, x, 0);
      }
      return x !== u || y !== v || reflectedX !== bounds.width - u || reflectedY !== bounds.height - v;
    },
  };
}
