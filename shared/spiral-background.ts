import { svgNumber as n } from './spiral-geometry';
import type { SpiralRarity } from './spiral-geometry';

export const SPIRAL_BACKGROUNDS = [
  'Void', 'Starfield', 'Nebula', 'Grid', 'HUD',
  'Radial burst', 'Energy vortex', 'Galaxy', 'Glitch', 'Geometric anomaly',
] as const;
export type SpiralBackground = (typeof SPIRAL_BACKGROUNDS)[number];

const polar = (radius: number, angle: number, squash = 1) =>
  `${n(50 + radius * Math.cos(angle))} ${n(50 + radius * Math.sin(angle) * squash)}`;

function stars(rng: () => number, count: number): string {
  let dust = '';
  let sparks = '';
  for (let i = 0; i < count; i++) {
    const x = n(5 + rng() * 90);
    const y = n(5 + rng() * 90);
    if (i % 7 === 0) sparks += `M${x} ${y}h2m-1 -1v2`;
    else dust += `M${x} ${y}h.2`;
  }
  return `<path d="${dust}" stroke-width="1.05" stroke-linecap="round" opacity=".39"/><path d="${sparks}" stroke-width=".7" opacity=".53"/>`;
}

function spiralArms(rng: () => number, galaxy: boolean): string {
  const angle = rng() * Math.PI * 2;
  const direction = rng() < .5 ? -1 : 1;
  const arms = galaxy ? 3 : 2;
  let core = '';
  let traces = '';
  for (let arm = 0; arm < arms; arm++) {
    const offset = angle + arm * (2 * Math.PI / arms);
    for (let i = 0; i <= 25; i++) {
      const step = i / 25;
      const a = offset + step * 4.65 * direction;
      const radius = 6 + step * 61;
      const command = i === 0 ? 'M' : 'L';
      core += command + polar(radius, a, galaxy ? .65 : .9);
      traces += command + polar(radius + 3.8, a + .09, galaxy ? .65 : .9);
    }
  }
  return `<path d="${core}" stroke-width="${galaxy ? 6 : 2.8}" opacity=".18"/><path d="${core}" stroke-width=".8" opacity=".42"/><path d="${traces}" stroke-width=".55" opacity=".35"/>`;
}

function burst(rng: () => number): string {
  let rays = '';
  for (let i = 0; i < 30; i++) {
    const a = (i + rng() * .6) * Math.PI / 15;
    rays += `M${polar(25 + rng() * 19, a)}L${polar(49 + rng() * 20, a + .035)}`;
  }
  return `<path d="${rays}" stroke-width=".8" opacity=".43"/><circle cx="50" cy="50" r="44" stroke-width=".5" opacity=".31"/>`;
}

function grid(rng: () => number): string {
  const offset = n(43 + rng() * 14);
  let lines = 'M0 65H100M0 69H100M0 75H100M0 84H100M0 98H100';
  for (let x = -90; x < 200; x += 22) lines += `M${offset} 54L${x} 104`;
  return `<path d="${lines}" stroke-width=".65" opacity=".44"/><path d="M8 32H27L35 24H72L79 17H96M7 25H16M79 27H98" stroke-width=".65" opacity=".46"/>`;
}

function hud(rng: () => number): string {
  return `<g transform="rotate(${n(rng() * 30 - 15)} 50 50)" opacity=".51">
    <circle cx="50" cy="50" r="39" stroke-width=".65" stroke-dasharray="43 11 8 7"/>
    <circle cx="50" cy="50" r="43" stroke-width="1.45" stroke-dasharray="1 4"/>
    <path d="M9 29V19h10m62 0h10v10m0 42v10H81m-62 0H9V71M40 11h20M40 89h20" stroke-width="1.25"/>
  </g>`;
}

function glitch(rng: () => number): string {
  let lines = '';
  for (let i = 0; i < 13; i++) {
    lines += `M${n(rng() * 89)} ${n(7 + rng() * 85)}h${n(4 + rng() * 24)}`;
  }
  return `<path d="${lines}" stroke-width="1.6" opacity=".4"/><path d="M0 29h32m39 44h29M8 80h20M68 20h18" stroke-width="3" opacity=".19"/>`;
}

export function spiralBackground(
  kind: SpiralBackground,
  rarity: SpiralRarity,
  rng: () => number,
  id: string,
  colors: { field: string; accent: string; light: string },
): string {
  const axis = n(rng() * 100 - 50);
  let scene: string;
  switch (kind) {
    case 'Void':
      scene = `<path d="M14 37V14h23m26 72h23V63" stroke-width=".6" opacity=".25"/>`;
      break;
    case 'Starfield':
      scene = stars(rng, 35);
      break;
    case 'Nebula':
      scene = `<ellipse cx="50" cy="51" rx="54" ry="15" fill="url(#${id}-mist)" stroke="none" transform="rotate(${axis} 50 51)"/>${stars(rng, 19)}`;
      break;
    case 'Grid':
      scene = grid(rng);
      break;
    case 'HUD':
      scene = hud(rng);
      break;
    case 'Radial burst':
      scene = burst(rng);
      break;
    case 'Energy vortex':
      scene = spiralArms(rng, false);
      break;
    case 'Galaxy':
      scene = `<g transform="rotate(${axis} 50 50)">${spiralArms(rng, true)}</g>${stars(rng, 22)}`;
      break;
    case 'Glitch':
      scene = glitch(rng);
      break;
    case 'Geometric anomaly':
      scene = `<g transform="rotate(${axis} 50 50)">
        <path d="M50 3 97 50 50 97 3 50ZM50 12 88 50 50 88 12 50ZM50 23 77 50 50 77 23 50Z" stroke-width=".8" opacity=".38"/>
        <path d="M15 15h19m51 0v19m0 51H66m-51 0V66" stroke-width="1.6" opacity=".43"/>
      </g>`;
      break;
  }

  const insignia = rarity === 'Legendary'
    ? `<path d="M13 46A37 37 0 0 1 43 14M57 14A37 37 0 0 1 87 46M87 54A37 37 0 0 1 57 86M43 86A37 37 0 0 1 13 54" stroke-width="2.1" opacity=".54"/>
       <path d="M50 9l4 5-4 5-4-5Zm0 72 4 5-4 5-4-5Z" fill="${colors.light}" stroke="none" opacity=".75"/>`
    : rarity === 'Anomaly'
      ? `<g transform="rotate(${axis} 50 50)">
           <path d="M50 5 84 15 96 48 78 86 55 95 19 82 5 52 16 23Z" stroke-width="2.5" stroke-dasharray="16 5 3 6" opacity=".55"/>
           <path d="M17 7v15H5m90 56H83v15M56 3l5 8M39 89l5 8" stroke="${colors.light}" stroke-width="1.45" opacity=".66"/>
         </g>`
      : '';

  return `<rect width="100" height="100" fill="url(#${id}-field)"/>
    <g fill="none" stroke="${colors.accent}">${scene}${insignia}</g>`;
}
