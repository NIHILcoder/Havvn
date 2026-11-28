import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { DirectShare, directInterfaces, publicShareAddress } from './direct-share';
import { openDirectFile } from './direct-file';
import { listenDirect } from './direct-listener';
import { DIRECT_SHARE_TTL } from '../../shared/direct-share';

let temp: string;
const cleanups: Array<() => void | Promise<void>> = [];
beforeEach(async () => { temp = await mkdtemp(path.join(os.tmpdir(), 'havvn-direct-test-')); });
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
  await rm(temp, { recursive: true, force: true });
});

async function fixture(data = '0123456789', expired = false) {
  const name = path.join(temp, 'данные (1).txt');
  await writeFile(name, data);
  const file = await openDirectFile(name);
  const ac = new AbortController();
  const expires = Date.now() + (expired ? -1 : 60000);
  const server = http.createServer((req, res) => { void file.serve(req, res, expires); });
  await listenDirect(server, '127.0.0.1', 0, ac.signal);
  cleanups.push(() => file.close(), () => ac.abort());
  const endpoint = server.address() as {port: number};
  return { url: 'http://127.0.0.1:' + endpoint.port + file.route, name, ac };
}

it('downloads the selected bytes, supports HEAD, parallel ranges and resuming a suffix', async () => {
  const { url } = await fixture();
  const head = await fetch(url, { method: 'HEAD' });
  expect(head.headers.get('content-length')).toBe('10');
  expect(head.headers.get('content-disposition')).toContain(encodeURIComponent('данные'));
  expect(await head.text()).toBe('');
  for (const [range, data] of [['bytes=0-3', '0123'], ['bytes=4-', '456789'], ['bytes=-2', '89']]) {
    const part = await fetch(url, { headers: { range, 'if-range': head.headers.get('etag')! } });
    expect(part.status).toBe(206); expect(await part.text()).toBe(data);
  }
  expect(await Promise.all([fetch(url), fetch(url)].map(async p => (await p).text()))).toEqual(['0123456789', '0123456789']);
  const stale = await fetch(url, { headers: { range: 'bytes=3-', 'if-range': '"stale"' } });
  expect(stale.status).toBe(200); expect(await stale.text()).toBe('0123456789');
});

it('rejects other routes, invalid ranges, unsupported methods and changes on disk', async () => {
  const { url, name } = await fixture();
  expect((await fetch(url + '/other')).status).toBe(404);
  expect((await fetch(new URL('/', url))).status).toBe(404);
  expect((await fetch(url, { method: 'POST' })).status).toBe(405);
  for (const range of ['bytes=-0', 'bytes=99-', 'bytes=5-2', 'bytes=0-1,3-4']) {
    const res = await fetch(url, { headers: { range } });
    expect(res.status).toBe(416); expect(res.headers.get('content-range')).toBe('bytes */10');
  }
  await writeFile(name, 'modified');
  expect((await fetch(url)).status).toBe(410);
});

it('handles empty files and refuses expired links', async () => {
  const empty = await fixture('');
  expect(await (await fetch(empty.url)).text()).toBe('');
  expect((await fetch(empty.url, { headers: { range: 'bytes=0-' } })).status).toBe(416);
  expect((await fetch((await fixture('expired', true)).url)).status).toBe(404);
});

it('invalidates an in-progress response and releases the listener', async () => {
  const { url, ac } = await fixture('x'.repeat(8 * 1024 * 1024));
  const req = http.get(url);
  const [res] = await once(req, 'response');
  const closed = once(res, 'aborted');
  ac.abort(); res.resume();
  await closed;
  await expect(fetch(url)).rejects.toThrow();
});

it('accepts public IP literals and rejects local, CGNAT, multicast and documentation addresses', () => {
  for (const ip of ['8.8.8.8', '2606:4700:4700::1111']) expect(publicShareAddress(ip)).toBe(true);
  for (const ip of ['localhost', '192.168.1.4', '100.65.1.1', '127.0.0.1', '224.1.2.3', '2001:db8::1', '::ffff:8.8.8.8', '::1', 'fe80::1%2']) expect(publicShareAddress(ip)).toBe(false);
});

it('does not suggest a virtual VPN address as the public address of a physical adapter', () => {
  const nic = { address: '26.0.0.1', family: 'IPv4', internal: false, mac: '', cidr: '26.0.0.1/8', netmask: '255.0.0.0' } as const;
  const lan = { ...nic, address: '192.168.0.5', cidr: '192.168.0.5/24' };
  expect(directInterfaces({ 'Radmin VPN': [nic], Ethernet: [lan] })).toEqual([lan]);
});

it('opens no file or listener for invalid input and can cancel and retry a pending selection', async () => {
  const issue = vi.fn(), choose = vi.fn();
  const service = new DirectShare(issue);
  const input = { mode: 'internet', address: '8.8.8.8', acceptTerms: true, localPort: 443 } as const;
  await expect(service.start({ ...input, address: '127.0.0.1' }, choose)).rejects.toThrow('DIRECT_ADDRESS');
  expect(choose).not.toHaveBeenCalled();
  let finish!: (name?: string) => void;
  const pending = service.start(input, () => new Promise(resolve => { finish = resolve; }));
  expect(service.preparing).toBe(true);
  await expect(service.start(input, choose)).rejects.toThrow('DIRECT_BUSY');
  service.stop(); finish('ignored');
  expect(await pending).toBeNull();
  expect(await service.start(input, async () => undefined)).toBeNull();
  expect(issue).not.toHaveBeenCalled();
});

it('releases the LAN listener at expiry and can share again without a CA', async () => {
  const issue = vi.fn();
  const service = new DirectShare(issue, () => [{
    address: '127.0.0.1', family: 'IPv4', internal: true, mac: '', cidr: '127.0.0.1/8', netmask: '255.0.0.0',
  }]);
  const name = path.join(temp, 'local.txt');
  await writeFile(name, 'local');
  const request = { mode: 'lan', address: '127.0.0.1' } as const;
  cleanups.push(() => service.stop());
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  let url: string;
  try {
    const first = await service.start(request, async () => name);
    url = first!.url;
    expect(new URL(url).protocol).toBe('http:');
    expect(new URL(url).hostname).toBe(request.address);
    await vi.advanceTimersByTimeAsync(DIRECT_SHARE_TTL);
    expect(service.link).toBeNull();
  } finally { vi.useRealTimers(); }
  // Binding to the same port proves that expiry released the actual listener.
  const nextListener = net.createServer();
  nextListener.listen(Number(new URL(url!).port), request.address);
  await once(nextListener, 'listening');
  await new Promise<void>(resolve => nextListener.close(() => resolve()));
  const next = await service.start(request, async () => name);
  expect(next!.url).not.toBe(url!); expect(issue).not.toHaveBeenCalled();
});
