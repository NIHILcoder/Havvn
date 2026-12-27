type Radius = readonly [x: number, y: number];
export type LensCorners = readonly [Radius, Radius, Radius, Radius];

/** CSS uses separate axes for percentages, then scales every corner by the same factor. */
export function lensCorners(style: CSSStyleDeclaration, width: number, height: number) {
  const pixels = (value: string, size: number) =>
    (parseFloat(value) || 0) * (value.endsWith('%') ? size / 100 : 1);
  const read = (value: string): Radius => {
    const [horizontal, vertical = horizontal] = value.trim().split(/\s+/);
    const x = pixels(horizontal, width), y = pixels(vertical, height);
    return x && y ? [x, y] : [0, 0];
  };
  const tl = read(style.borderTopLeftRadius);
  const tr = read(style.borderTopRightRadius);
  const br = read(style.borderBottomRightRadius);
  const bl = read(style.borderBottomLeftRadius);
  const factor = Math.min(1, width / Math.max(tl[0] + tr[0], bl[0] + br[0]),
    height / Math.max(tl[1] + bl[1], tr[1] + br[1]));
  const scaled = ([x, y]: Radius): Radius => [x * factor, y * factor];
  return [scaled(tl), scaled(tr), scaled(br), scaled(bl)] satisfies LensCorners;
}
