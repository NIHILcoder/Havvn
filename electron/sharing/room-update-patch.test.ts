import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { applyRoomUpdatePatch, writeRoomUpdatePatch } from './room-update-patch';

const mib = 1024 * 1024;
const check = () => {};
const target = { metadata: Buffer.from('target torrent'), iv: Buffer.alloc(12), size: 3 * mib + 17 };
let directory: string;
const file = (name: string) => path.join(directory, name);

beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), 'havvn-update-test-')); });
afterEach(async () => {
  for (const name of ['base', 'next', 'patch', 'output']) await fs.rm(file(name), { force: true });
  await fs.rmdir(directory);
});

it('reassembles an update with replaced and appended blocks while preserving the old file', async () => {
  const base = Buffer.alloc(target.size - 17, 17);
  const next = Buffer.alloc(target.size, 17);
  next.fill(41, mib + 11, mib + 12);
  await fs.writeFile(file('base'), base);
  await fs.writeFile(file('next'), next);
  const reused = await writeRoomUpdatePatch(file('base'), file('next'), file('patch'), target, check);
  expect(reused).toBe(2 * mib);
  expect((await fs.stat(file('patch'))).size).toBeLessThan(mib + 1024);
  expect(await applyRoomUpdatePatch(file('base'), file('patch'), file('output'), next.length, check)).toEqual(target);
  expect((await fs.readFile(file('output'))).equals(next)).toBe(true);
  expect((await fs.readFile(file('base'))).equals(base)).toBe(true);
});

it('rejects a corrupted patch and independent edits in a reused block', async () => {
  await fs.writeFile(file('base'), Buffer.alloc(target.size, 17));
  const next = Buffer.alloc(target.size, 17);
  next[mib + 3] = 45;
  await fs.writeFile(file('next'), next);
  await writeRoomUpdatePatch(file('base'), file('next'), file('patch'), target, check);
  const patch = await fs.readFile(file('patch'));
  const corrupted = Buffer.from(patch);
  corrupted[corrupted.length - 1] ^= 1;
  await fs.writeFile(file('patch'), corrupted);
  await expect(applyRoomUpdatePatch(file('base'), file('patch'), file('output'), next.length, check)).rejects.toThrow('verification failed');
  await fs.rm(file('output'));
  await fs.writeFile(file('patch'), patch);
  const base = Buffer.alloc(target.size, 17);
  base[0] = 99;
  await fs.writeFile(file('base'), base);
  await expect(applyRoomUpdatePatch(file('base'), file('patch'), file('output'), next.length, check)).rejects.toThrow('verification failed');
});

it('falls back when every block changed and the patch would cost more than the file', async () => {
  await fs.writeFile(file('base'), Buffer.alloc(target.size, 17));
  await fs.writeFile(file('next'), Buffer.alloc(target.size, 25));
  await expect(writeRoomUpdatePatch(file('base'), file('next'), file('patch'), target, check)).resolves.toBeUndefined();
});
