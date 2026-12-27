import { hashSeed, mulberry32 } from './avatar-seed';
import { SPIRAL_BACKGROUNDS, spiralBackground } from './spiral-background';
import { buildSpiralGeometry, contourPath, SPIRAL_FAMILIES, svgNumber as n } from './spiral-geometry';
import type { SpiralRarity } from './spiral-geometry';

// Each tier selects both its own silhouettes and its own set of backgrounds.
const TIERS = [
  { rarity: 'Common', limit: 55, backgrounds: [0, 1, 2, 3] },
  { rarity: 'Rare', limit: 80, backgrounds: [1, 2, 3, 4, 5] },
  { rarity: 'Epic', limit: 94, backgrounds: [2, 4, 5, 6, 7] },
  { rarity: 'Legendary', limit: 99, backgrounds: [5, 6, 7] },
  { rarity: 'Anomaly', limit: 100, backgrounds: [8, 9] },
] as const;

const MATERIALS = [
  { field: '#351624', accent: '#c96163', light: '#ffe1a3', glass: '#ec5139', deep: '#68243b', prism: '#ffc16e' },
  { field: '#30231b', accent: '#b48757', light: '#fff1c8', glass: '#f0a840', deep: '#704027', prism: '#fce283' },
  { field: '#102d2c', accent: '#598e80', light: '#e5f9d1', glass: '#52bda0', deep: '#124c57', prism: '#bfe687' },
  { field: '#17283e', accent: '#6895b8', light: '#e8ffff', glass: '#5bbfd8', deep: '#233e82', prism: '#a0e8e3' },
  { field: '#242044', accent: '#8879b8', light: '#ede3ff', glass: '#868aff', deep: '#382b7d', prism: '#e5a5f2' },
  { field: '#341b36', accent: '#b37c9c', light: '#ffe5eb', glass: '#da729e', deep: '#653468', prism: '#f5ae9f' },
  { field: '#152e32', accent: '#618e98', light: '#e9fcff', glass: '#8bb6ce', deep: '#264c68', prism: '#81dae4' },
  { field: '#30282e', accent: '#a68d98', light: '#fff5e3', glass: '#d59a82', deep: '#684161', prism: '#ffcb9c' },
] as const;

const ANOMALIES = [
  { field: '#261b43', accent: '#987ad1', light: '#f5f2ff', glass: '#ac83ec', deep: '#3e2675', prism: '#61e3ba' },
  { field: '#12343a', accent: '#609797', light: '#f2ffd7', glass: '#59c7b1', deep: '#174d68', prism: '#fa8aac' },
] as const;

function selectTraits(seed: number) {
  const rng = mulberry32(seed);
  const roll = rng() * 100;
  const tier = TIERS.find(t => roll < t.limit) ?? TIERS[4];
  const families = SPIRAL_FAMILIES[tier.rarity];
  const family = families[Math.floor(rng() * families.length)];
  const background = SPIRAL_BACKGROUNDS[tier.backgrounds[Math.floor(rng() * tier.backgrounds.length)]];
  return { rarity: tier.rarity, family, background };
}

export function spiralTraits(base: string) {
  const { rarity, family, background } = selectTraits(hashSeed(base + '|spiral'));
  return { rarity, family: family.name, background };
}

type Lens = ReturnType<typeof buildSpiralGeometry>['lenses'][number];
type Colors = (typeof MATERIALS)[number] | (typeof ANOMALIES)[number];
type Detail = 'none' | 'conduit' | 'circuit' | 'fracture';

function lensDetail(lens: Lens, detail: Detail, shift: number, light: string): string {
  const at = (u: number, v: number) => lens.project([u, v + shift]).map(n).join(' ');
  switch (detail) {
    case 'none':
      return '';
    case 'conduit':
      return `<path d="M${at(.14, .25)}L${at(.4, .18)} ${at(.54, -.24)} ${at(.74, -.14)} ${at(.95, -.57)}"
        fill="none" stroke="${light}" stroke-width="2.8" opacity=".22"/>
      <path d="M${at(.14, .25)}L${at(.4, .18)} ${at(.54, -.24)} ${at(.74, -.14)} ${at(.95, -.57)}"
        fill="none" stroke="${light}" stroke-width=".92" opacity=".78"/>`;
    case 'circuit': {
      const [x, y] = lens.project([.62, .12 + shift]);
      return `<path d="M${at(.14, .18)}L${at(.4, .18)} ${at(.52, -.11)} ${at(.84, -.11)}M${at(.47, .45)}L${at(.55, .28)} ${at(.73, .28)} ${at(.84, .02)}"
        fill="none" stroke="${light}" stroke-width=".72" opacity=".69"/>
      <rect x="${n(x - 1.6)}" y="${n(y - 1.6)}" width="3.2" height="3.2" rx=".45" fill="none" stroke="${light}" stroke-width=".65" opacity=".75"/>`;
    }
    case 'fracture':
      return `<path d="M${at(.83, -.76)}L${at(.65, -.28)} ${at(.72, -.17)} ${at(.52, .11)} ${at(.46, .71)}
        M${at(.52, .11)}L${at(.38, -.04)} ${at(.22, .29)}M${at(.65, -.28)}L${at(.5, -.43)} ${at(.34, -.41)}"
        fill="none" stroke="${light}" stroke-width=".88" opacity=".83"/>`;
  }
}

/**
 * SVG body for a 100 × 100 viewBox. The seed only contributes numeric RNG
 * state. IDs are per mount because one seed can be visible in several places.
 */
export function renderSpiralArtwork(base: string, instanceId: string): string {
  // Callers supply renderer-owned IDs. Escape any other characters before
  // interpolation so even an accidental arbitrary ID stays safe SVG data.
  const id = 'spiral-' + instanceId.replace(/[^\w-]/g, c => `_${c.charCodeAt(0).toString(16)}_`);
  const seed = hashSeed(base + '|spiral');
  const { rarity, family, background } = selectTraits(seed);
  const geometry = buildSpiralGeometry(family, hashSeed(base + '|spiral|geometry'), rarity);
  const { lenses, bridge, frame } = geometry;
  const rng = mulberry32(hashSeed(base + '|spiral|material'));
  const anomaly = rarity === 'Anomaly';
  const legendary = rarity === 'Legendary';
  const materials = anomaly ? ANOMALIES : MATERIALS;
  const colors: Colors = materials[Math.floor(rng() * materials.length)];
  const dual = anomaly || legendary || (rarity !== 'Common' && rng() < .6);
  const reverse = rng() < .5;
  const details: Detail[] = rarity === 'Common' ? ['none', 'none', 'conduit']
    : rarity === 'Rare' ? ['none', 'circuit', 'fracture']
    : anomaly ? ['fracture'] : ['conduit', 'circuit', 'fracture'];
  const detail = details[Math.floor(rng() * details.length)];
  const surfaceShift = (rng() - .5) * .32;
  const lensPaths = lenses.map(lens => contourPath(lens.points));
  const rim = legendary ? colors.light : '#d2dde8';

  const definitions = `<defs>
    <radialGradient id="${id}-field" cx="50%" cy="47%" r="66%">
      <stop stop-color="${colors.field}"/><stop offset="1" stop-color="#080a11"/>
    </radialGradient>
    ${background === 'Nebula' ? `<radialGradient id="${id}-mist">
      <stop stop-color="${colors.accent}" stop-opacity=".4"/><stop offset="1" stop-color="${colors.accent}" stop-opacity="0"/>
    </radialGradient>` : ''}
    <linearGradient id="${id}-metal" x1="0" x2=".28" y1="0" y2="1">
      <stop stop-color="#303645"/><stop offset=".25" stop-color="${rim}"/><stop offset=".49" stop-color="#6b7282"/>
      <stop offset=".57" stop-color="#222633"/><stop offset=".86" stop-color="${colors.accent}"/><stop offset="1" stop-color="#282b3c"/>
    </linearGradient>
    <linearGradient id="${id}-glass" x1=".13" x2=".83" y1="0" y2="1">
      <stop stop-color="${colors.deep}" stop-opacity=".88"/><stop offset=".39" stop-color="${colors.glass}"/>
      <stop offset=".67" stop-color="${colors.glass}"/><stop offset="1" stop-color="${colors.deep}" stop-opacity=".9"/>
    </linearGradient>
    <linearGradient id="${id}-sheen" x1="0" y1="0" x2="1" y2=".47">
      <stop stop-color="${colors.light}" stop-opacity=".35"/><stop offset=".62" stop-color="${colors.light}" stop-opacity=".73"/>
      <stop offset="1" stop-color="${colors.prism}" stop-opacity=".2"/>
    </linearGradient>
    ${lensPaths.map((d, index) => `<clipPath id="${id}-lens${index}"><path d="${d}"/></clipPath>`).join('')}
  </defs>`;

  const mounts = `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${bridge}" stroke="#080911" stroke-width="${n(frame + 4.7)}"/>
    <path d="${bridge}" stroke="url(#${id}-metal)" stroke-width="${n(frame + 1.2)}"/>
    <path d="${bridge}" stroke="${rim}" stroke-opacity=".62" stroke-width=".75"/>
  </g>`;

  const visor = lenses.map((lens, index) => {
    const d = lensPaths[index];
    const at = (u: number, v: number) => lens.project([u, v]).map(n).join(' ');
    const panel = dual && ((index === 0) === reverse) ? colors.prism : colors.light;
    const reflection = contourPath(([
      [.01, -.31 + surfaceShift], [1.08, -.89 + surfaceShift],
      [1.08, -.52 + surfaceShift], [.29, -.03 + surfaceShift],
    ] as const).map(lens.project));
    const layers = lens.layers.map(points => `<path d="${contourPath(points)}" fill="${colors.deep}"
      stroke="url(#${id}-metal)" stroke-width="${legendary ? 2.45 : 1.55}" stroke-linejoin="bevel"/>`).join('');
    const aberration = anomaly ? `<path d="${d}" transform="translate(${lens.side * 2.7} 1.85)"
      fill="none" stroke="${colors.prism}" stroke-width="2.6" stroke-dasharray="14 3 6 7" opacity=".78"/>` : '';
    return `<g stroke-linejoin="round">
      ${aberration}${layers}
      <path d="${d}" fill="none" stroke="#080911" stroke-width="${n(frame + 3.2)}"/>
      <path d="${d}" fill="url(#${id}-glass)" stroke="url(#${id}-metal)" stroke-width="${n(frame)}"/>
      <g clip-path="url(#${id}-lens${index})">
        <path d="M${at(-.1, -.93)}L${at(1.13, -1.3)} ${at(1.13, -.39)} ${at(.18, .2)}Z" fill="${panel}" opacity="${dual ? .44 : .22}"/>
        <path d="M${at(0, .56)}L${at(.58, .36)} ${at(1.16, -.1)} ${at(1.1, 1.07)} ${at(-.03, 1.12)}Z" fill="${colors.deep}" opacity=".37"/>
        <path d="${reflection}" fill="url(#${id}-sheen)"/>
        <path d="M${at(.28, -.02 + surfaceShift)}L${at(.95, -.46 + surfaceShift)}" stroke="${colors.light}" stroke-width="1.05" opacity=".63"/>
        ${lensDetail(lens, detail, index === 0 ? surfaceShift : -surfaceShift, colors.light)}
        ${dual ? `<path d="M${at(.29, .45)}L${at(.77, .23)} ${at(1.04, -.12)}" fill="none" stroke="${colors.prism}" stroke-width="1.35" opacity=".74"/>` : ''}
      </g>
      <path d="${d}" fill="none" stroke="${panel}" stroke-width=".68" stroke-opacity=".55"/>
    </g>`;
  }).join('');

  const backgroundSvg = spiralBackground(background, rarity, mulberry32(hashSeed(base + '|spiral|background')), id, colors);
  return definitions + backgroundSvg + mounts + visor;
}
