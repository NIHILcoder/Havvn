import { mulberry32 } from './avatar-seed';

type Point = readonly [x: number, y: number];
type Contour = readonly Point[];
type Bridge = 'bar' | 'arch' | 'drop' | 'fork';
type Layer = 'brow' | 'lower' | 'split' | 'shards';

interface Family {
  name: string;
  // The nose anchor is (0, 0). X increases toward the temple, Y points down.
  lens: Contour;
  opposite?: Contour;
  height: number;
  bridge: Bridge;
  layer?: Layer;
}

export const SPIRAL_RARITIES = ['Common', 'Rare', 'Epic', 'Legendary', 'Anomaly'] as const;
export type SpiralRarity = (typeof SPIRAL_RARITIES)[number];

export const SPIRAL_FAMILIES: Record<SpiralRarity, readonly Family[]> = {
  Common: [
    { name: 'Spearhead', lens: [[0, 0], [1, -.92], [.43, .83]], height: 19, bridge: 'arch' },
    { name: 'Kite', lens: [[0, 0], [.51, -.91], [1, -.04], [.55, .91]], height: 18, bridge: 'bar' },
    { name: 'Slipstream', lens: [[0, 0], [.25, -.53], [1, -.7], [.79, .29], [.21, .53]], height: 16, bridge: 'bar' },
    { name: 'Keel', lens: [[0, 0], [.14, -.6], [.87, -.6], [1, -.19], [.68, .68], [.3, .71]], height: 20, bridge: 'drop' },
    { name: 'Cutlass', lens: [[0, 0], [.27, -.33], [1, -.94], [.83, .21], [.27, .7]], height: 19, bridge: 'fork' },
    { name: 'Facet', lens: [[0, 0], [.17, -.66], [.64, -.83], [1, -.44], [.92, .35], [.61, .8], [.19, .58]], height: 20, bridge: 'arch' },
    { name: 'Aileron', lens: [[0, 0], [.26, -.78], [1, -.54], [.78, .08], [.39, .17], [.11, .77]], height: 21, bridge: 'drop' },
    { name: 'Ramjet', lens: [[0, 0], [.07, -.5], [.58, -.79], [1, -.61], [.85, .56], [.49, .6], [.11, .43]], height: 15, bridge: 'fork' },
  ],
  Rare: [
    { name: 'Thunderbolt', lens: [[0, 0], [.3, -.74], [1, -.93], [.65, -.19], [.89, -.01], [.34, .94], [.4, .25]], height: 22, bridge: 'drop' },
    { name: 'Raptor', lens: [[0, 0], [.26, -.65], [.7, -.73], [1, -.95], [.92, -.04], [.65, .71], [.55, .34], [.23, .42]], height: 21, bridge: 'arch' },
    { name: 'Scissor', lens: [[0, 0], [.1, -.59], [.62, -.51], [1, -1], [.77, .77], [.4, .24], [.2, .61]], height: 21, bridge: 'fork' },
    { name: 'Switchback', lens: [[0, 0], [.38, -.93], [1, -.23], [.56, .64], [.22, .71]], opposite: [[0, 0], [.23, -.45], [1, -.66], [.73, .41], [.3, .5]], height: 19, bridge: 'bar' },
    { name: 'Overdrive', lens: [[0, 0], [.27, -.48], [1, -.58], [.92, .17], [.54, .58], [.19, .55]], height: 19, bridge: 'fork', layer: 'brow' },
    { name: 'Talon', lens: [[0, 0], [.2, -.56], [.49, -.77], [1, -.53], [.74, .83], [.65, .26], [.34, .73]], height: 21, bridge: 'arch' },
  ],
  Epic: [
    { name: 'Duplex', lens: [[0, 0], [.16, -.56], [.8, -.75], [1, -.24], [.67, .39], [.19, .38]], height: 21, bridge: 'bar', layer: 'lower' },
    { name: 'Glaive', lens: [[0, 0], [.43, -.57], [1, -.96], [.87, -.24], [.54, .31], [.18, .63]], height: 22, bridge: 'drop', layer: 'brow' },
    { name: 'Crosswind', lens: [[0, 0], [.14, -.45], [.81, -.79], [1, -.49], [.61, .75], [.31, .61]], opposite: [[0, 0], [.48, -.82], [.87, -.57], [1, .41], [.64, .29], [.36, .86]], height: 21, bridge: 'fork', layer: 'lower' },
    { name: 'Cataphract', lens: [[0, 0], [.23, -.72], [.69, -.91], [1, -.43], [.93, .26], [.73, .62], [.25, .79], [.08, .42]], height: 22, bridge: 'arch', layer: 'split' },
    { name: 'Vanguard', lens: [[0, 0], [.36, -.72], [1, -.73], [.85, -.16], [.95, .19], [.59, .73], [.29, .44]], height: 20, bridge: 'fork', layer: 'split' },
  ],
  Legendary: [
    { name: 'Corona', lens: [[0, 0], [.2, -.65], [.64, -.58], [1, -.95], [.86, .03], [.53, .78], [.17, .53]], height: 22, bridge: 'arch', layer: 'split' },
    { name: 'Zenith', lens: [[0, 0], [.18, -.35], [.47, -.44], [1, -.92], [.76, .35], [.38, .82]], height: 23, bridge: 'fork', layer: 'brow' },
    { name: 'Helix', lens: [[0, 0], [.42, -.85], [.83, -.74], [1, -.32], [.69, .41], [.22, .68]], opposite: [[0, 0], [.19, -.57], [.67, -.82], [1, -.93], [.85, .1], [.49, .78]], height: 22, bridge: 'drop', layer: 'split' },
  ],
  Anomaly: [
    { name: 'Parallax', lens: [[0, 0], [.21, -.49], [.93, -.95], [.71, -.28], [1, -.24], [.49, .91], [.31, .46]], opposite: [[0, 0], [.26, -.7], [.55, -.92], [.83, -.34], [1, .43], [.63, .73], [.37, .39], [.16, .63]], height: 22, bridge: 'fork', layer: 'shards' },
    { name: 'Event Horizon', lens: [[0, 0], [.28, -.8], [.63, -.93], [1, -.48], [.78, .14], [.95, .55], [.59, .85], [.22, .57]], opposite: [[0, 0], [.21, -.61], [.94, -.69], [.72, -.14], [1, .21], [.65, .66], [.26, .37]], height: 23, bridge: 'drop', layer: 'shards' },
  ],
};

const LAYERS: Record<Layer, readonly Contour[]> = {
  brow: [[[.15, -.57], [.73, -1.12], [1, -1.06], [.79, -.74], [.34, -.49]]],
  lower: [[[.18, .39], [.7, .31], [.93, .17], [.67, .83], [.4, .95]]],
  split: [
    [[.11, -.45], [.43, -.96], [.82, -1.11], [.65, -.73], [.34, -.52]],
    [[.43, .45], [.79, .23], [1, .06], [.76, .83], [.56, .96]],
  ],
  shards: [
    [[.31, -.79], [.76, -1.17], [1, -1.1], [.69, -.87]],
    [[.6, .69], [.85, .24], [1, .17], [.84, .83], [.65, 1.07]],
  ],
};

export const svgNumber = (n: number) => String(Math.round(n * 100) / 100);
const pair = ([x, y]: Point) => `${svgNumber(x)} ${svgNumber(y)}`;
export const contourPath = (points: Contour) => `M${points.map(pair).join('L')}Z`;

export function buildSpiralGeometry(family: Family, seed: number, rarity: SpiralRarity) {
  const rng = mulberry32(seed);
  const width = 34.5 + rng() * 3.8;
  const height = family.height * (.88 + rng() * .24);
  const gap = 4.1 + rng() * 2.2;
  const y = 52 + rng() * 3;
  const sweep = (rng() - .5) * 7;
  const tilt = (rng() - .5) * .17;
  const asymmetry = family.opposite ? .12 + rng() * .14 : (rng() - .5) * .14;
  const flip = !!family.opposite && rng() < .5;
  const frame = 2.6 + rng() * 1.7 + SPIRAL_RARITIES.indexOf(rarity) * .25;
  const bridgeHeight = 3.7 + rng() * 3.7;

  const lenses = ([-1, 1] as const).map(side => {
    // Reserve room at the temples for frame strokes and Anomaly's offset pane.
    const horizontal = Math.min(width * (1 + side * asymmetry * .25), 41.5 - gap);
    const vertical = height * (1 - side * asymmetry * .55);
    const anchor = 50 + side * gap;
    const project = ([u, v]: Point): Point => {
      const x = anchor + side * u * horizontal;
      return [x, y + v * vertical + u * sweep + (x - 50) * tilt];
    };
    const opposite = (side === 1) !== flip;
    return {
      side,
      anchor: project([0, 0]),
      points: (opposite && family.opposite ? family.opposite : family.lens).map(project),
      layers: (family.layer ? LAYERS[family.layer] : []).map(layer => layer.map(project)),
      project,
    };
  });

  const [left, right] = lenses;
  const b = svgNumber(bridgeHeight);
  const start = `M${pair(left.anchor)}`;
  const end = pair(right.anchor);
  const upper = svgNumber(y - bridgeHeight);
  const lower = svgNumber(y + bridgeHeight * .42);
  const bridges: Record<Bridge, string> = {
    bar: `${start}L${end}`,
    arch: `${start}Q50 ${svgNumber(y - bridgeHeight * 1.9)} ${end}`,
    drop: `${start}L50 ${lower}L${end}`,
    fork: `${start}L48 ${upper}H52L${end}M48 ${upper}l2 ${b} 2 -${b}`,
  };
  return { lenses, bridge: bridges[family.bridge], frame };
}
