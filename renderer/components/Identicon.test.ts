import { createHash, sign, type KeyObject } from 'node:crypto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { identiconSvg } from '../../guest/identicon';
import { hashSeed } from '../../shared/avatar-seed';
import { resolveRoomAvatar } from '../../shared/spiral-profile-avatar';
import { parseSpiralReceipt, spiralReceiptMessage } from '../../shared/spiral-roll';
import { renderSpiralArtwork, spiralTraits } from '../../shared/spiral-avatar';
import { buildSpiralGeometry, contourPath, SPIRAL_FAMILIES, SPIRAL_RARITIES } from '../../shared/spiral-geometry';
import Avatar from './Avatar';
import Identicon, { avatarCandidates } from './Identicon';

vi.mock('../utils/i18nContext', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const issuer = vi.hoisted(() => ({ key: null as KeyObject | null }));
vi.mock('../../shared/spiral-authority-config.json', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const keys = generateKeyPairSync('ed25519');
  issuer.key = keys.privateKey;
  return { default: { url: 'http://127.0.0.1:4317', publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }) } };
});

const sizes = [24, 28, 32, 48, 64, 128];
const memberId = 'a'.repeat(32);
const avatar = (seed: string, size: number, owner = memberId) => React.createElement(Avatar, { seed, size, memberId: owner, online: true });
const baseAt = (index: number) => index.toString(16).padStart(24, '0');
const receipt = (base: string) =>
  `spiral-roll:${base}.${sign(null, Buffer.from(spiralReceiptMessage(memberId, base)), issuer.key!).toString('base64url')}`;

async function verifyReceipt(seed: string) {
  await vi.waitFor(() => expect(resolveRoomAvatar(seed, memberId).style).toBe('spiral'));
}

function artwork(html: string) {
  return html.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/)?.[1];
}

function normalizeSpiral(svg: string | undefined) {
  return svg?.replace(/spiral-(?:desktop-[\w-]+|guest-g\d+)-(?=field|metal|glass|sheen|mist|lens[01])/g, 'spiral-');
}

function legacyDigest(html: string) {
  // React IDs and the guest's counter vary by mount. The rest of the output is fixed.
  const normalized = html.replace(/(?:idg-|idc-)[\w-]+|\bg\d+\b/g, match =>
    match.replace(/(?<=id[gc]-).+|(?<=g)\d+/, 'ID'));
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

describe('SPIRAL room avatars', () => {
  it('offers only issued SPIRAL options alongside the existing styles', () => {
    const issued = [receipt(baseAt(1)), receipt(baseAt(2))];
    const first = avatarCandidates(2, 'rings:current');
    const second = avatarCandidates(2, 'rings:current', issued);
    expect(first).toHaveLength(13);
    expect(first.filter(option => option.startsWith('spiral'))).toEqual([]);
    expect(second).toHaveLength(15);
    expect(second[0]).toBe('rings:current');
    expect(second.filter(option => parseSpiralReceipt(option, memberId))).toEqual(expect.arrayContaining(issued));
  });

  it('falls back for an unsigned or modified seed and when a real receipt is copied to another profile', async () => {
    const signed = receipt(baseAt(701));
    const modified = signed.replace(baseAt(701), baseAt(702));
    await verifyReceipt(signed);
    const rejected = [
      ['spiral:qfz7k', memberId], [modified, memberId], [signed, 'b'.repeat(32)], [signed, ''],
    ];
    for (const [seed, owner] of rejected) resolveRoomAvatar(seed, owner);
    await new Promise(resolve => setTimeout(resolve, 20));
    for (const [seed, owner] of rejected) {
      expect(renderToStaticMarkup(avatar(seed, 28, owner))).toContain('viewBox="0 0 28 28"');
      expect(identiconSvg(seed, 28, true, owner)).toContain('viewBox="0 0 28 28"');
    }
  });

  it('draws the same SVG body in Avatar and the guest at every supported size', async () => {
    const representatives = new Map<string, string>();
    for (let i = 0; representatives.size < SPIRAL_RARITIES.length && i < 5000; i++) {
      const base = baseAt(i);
      const { rarity } = spiralTraits(base);
      if (!representatives.has(rarity)) representatives.set(rarity, base);
    }
    expect(representatives.size).toBe(5);

    for (const base of representatives.values()) {
      const seed = receipt(base);
      await verifyReceipt(seed);
      const reference = normalizeSpiral(artwork(identiconSvg(seed, 100, undefined, memberId)));
      expect(reference).toContain('<clipPath');
      for (const size of sizes) {
        const desktop = renderToStaticMarkup(avatar(seed, size));
        const guest = identiconSvg(seed, size, true, memberId);
        for (const svg of [desktop, guest]) {
          expect(svg).toContain(`<svg width="${size}" height="${size}" viewBox="0 0 100 100"`);
          expect(svg).toContain('identicon-status online');
          expect(normalizeSpiral(artwork(svg))).toBe(reference);
        }
      }
    }
  });

  it('keeps duplicate mounts and clip/gradient references independent', async () => {
    const seed = receipt(baseAt(50));
    await verifyReceipt(seed);
    const markup = renderToStaticMarkup(React.createElement(React.Fragment, null, avatar(seed, 24), avatar(seed, 128)))
      + identiconSvg(seed, 24, undefined, memberId) + identiconSvg(seed, 128, undefined, memberId);
    const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    expect(ids.length).toBeGreaterThanOrEqual(24);
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of markup.matchAll(/<svg\b[^>]*>([\s\S]*?)<\/svg>/g)) {
      const definitions = new Set([...svg[1].matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
      expect([...svg[1].matchAll(/url\(#([^)]*)\)/g)].every(match => definitions.has(match[1]))).toBe(true);
    }
  });

  it('keeps arbitrary seed text out of SVG and generates without external assets or filters', () => {
    const seed = '<script>alert(1)</script><image onload="bad()">';
    const first = renderSpiralArtwork(seed, 'arbitrary" onload="bad');
    expect(first).toBe(renderSpiralArtwork(seed, 'arbitrary" onload="bad'));
    expect(first).not.toMatch(/<script|<image|<filter|onload="|NaN|Infinity|href=/);
  });

  it('reaches all families and backgrounds with the specified tier weights', () => {
    const total = 50_000;
    const counts = new Map(SPIRAL_RARITIES.map(rarity => [rarity, 0]));
    const families = new Set();
    const backgrounds = new Set();
    for (let i = 0; i < total; i++) {
      const traits = spiralTraits(`distribution:${i.toString(36)}`);
      counts.set(traits.rarity, (counts.get(traits.rarity) ?? 0) + 1);
      families.add(traits.family);
      backgrounds.add(traits.background);
    }
    expect(families.size).toBe(24);
    expect(backgrounds.size).toBe(10);
    const weights = [.55, .25, .14, .05, .01];
    [...counts.values()].forEach((count, i) => expect(Math.abs(count / total - weights[i])).toBeLessThan(.008));
  });

  it('varies each silhouette while keeping the visor inside the viewBox', () => {
    const outlines = new Set<string>();
    for (const rarity of SPIRAL_RARITIES) {
      for (const family of SPIRAL_FAMILIES[rarity]) {
        const shapes = new Set<string>();
        for (let i = 0; i < 80; i++) {
          const { lenses } = buildSpiralGeometry(family, hashSeed(String(i)), rarity);
          const points = lenses.flatMap(lens => [...lens.points, ...lens.layers.flat()]);
          expect(points.every(([x, y]) => x >= 8.49 && x <= 91.51 && y >= 7 && y <= 93)).toBe(true);
          shapes.add(lenses.map(lens => contourPath(lens.points)).join(''));
        }
        expect(shapes.size).toBe(80);
        outlines.add(shapes.values().next().value!);
      }
    }
    expect(outlines.size).toBe(24);
  });
});

describe('legacy room avatars', () => {
  // Fingerprints of both renderers before the shared seed module was extracted.
  it.each([
    ['viewer42', '9d02c15c4098671c', '4ddcbe604a95ddba'],
    ['grid:viewer42', '0ea7022c37b13e3a', 'a5d2bbf2381bc64e'],
    ['rings:viewer42', '60f6fa6f96a7d3f5', 'd451ab0ec14e2c25'],
    ['bauhaus:viewer42', '0ff91195434f185f', 'df8faf48e8f216d2'],
    ['pixel:viewer42', '1c0989a1b625a3ce', 'ad633df2bda1e290'],
    ['orbit:viewer42', 'e569390a4e0768a5', '337422d121474b6f'],
    ['future:viewer42', '9b60de9394222e0e', 'e8c8d516895d4290'],
    ['rings:', 'ef093aab68aa561f', '662829ad6968aa7f'],
  ])('preserves %s in desktop and guest', (seed, desktop, guest) => {
    expect(legacyDigest(renderToStaticMarkup(React.createElement(Identicon, { seed, size: 28, online: true })))).toBe(desktop);
    expect(legacyDigest(identiconSvg(seed, 28, true))).toBe(guest);
  });
});
