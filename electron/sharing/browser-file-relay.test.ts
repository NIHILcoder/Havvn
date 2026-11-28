import http from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { BrowserFileRelay, publishRelayedFile } from './browser-file-relay';
import { listenDirect } from './direct-listener';
import { parseRelayInvite } from './browser-access';

const cleanup: AbortController[] = [];
afterEach(() => { for (const controller of cleanup.splice(0)) controller.abort(); });

async function listen(handler: http.RequestListener) {
  const controller = new AbortController();
  cleanup.push(controller);
  const server = http.createServer(handler);
  await listenDirect(server, '127.0.0.1', 0, controller.signal);
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No test listener');
  return 'http://127.0.0.1:' + address.port;
}

it('streams a range through an invited relay and revokes the public URL', async () => {
  const service = new BrowserFileRelay();
  const origin = await listen((req, res) => { if (!service.handle(req, res)) res.writeHead(404).end(); });
  const source = await listen((req, res) => {
    expect(req.url).toBe('/only-this-file');
    res.writeHead(206, { 'Content-Length': '3', 'Content-Range': 'bytes 2-4/6', 'Content-Disposition': 'attachment; filename="test.txt"' });
    expect(req.headers.range).toBe('bytes=2-4');
    res.end('cde');
  });
  expect((await fetch(origin + '/_havvn/publish', { method: 'POST' })).status).toBe(404);
  const abort = new AbortController(); cleanup.unshift(abort);
  const link = await publishRelayedFile(origin, service.enable(), source + '/only-this-file', abort.signal);
  const response = await fetch(link.url, { headers: { Range: 'bytes=2-4' } });
  expect(response.status).toBe(206);
  expect(response.headers.get('content-range')).toBe('bytes 2-4/6');
  expect(response.headers.get('content-disposition')).toBe('attachment; filename="test.txt"');
  expect(await response.text()).toBe('cde');
  service.disable();
  expect((await fetch(link.url)).status).toBe(404);
});

it('accepts only HTTPS invitations for a public IP and keeps the secret outside the request URL', () => {
  const token = 'a'.repeat(32);
  expect(parseRelayInvite('https://[2606:4700::1]/#' + token)).toEqual({ origin: 'https://[2606:4700::1]', secret: token });
  for (const base of ['http://8.8.8.8/', 'https://localhost/', 'https://192.168.1.2/', 'https://8.8.8.8/different', 'https://8.8.8.8:8443/']) {
    expect(() => parseRelayInvite(base + '#' + token)).toThrow('DIRECT_RELAY');
  }
});
