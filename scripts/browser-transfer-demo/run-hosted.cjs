const http = require('node:http');
const { listenDirect } = require('../../dist/electron/electron/sharing/direct-listener.js');
const { createDemoHandler } = require('./relay.cjs');

async function start() {
  const ownerToken = process.env.HAVVN_DEMO_TOKEN;
  if (!ownerToken) throw Error('Set HAVVN_DEMO_TOKEN to a 32-character random base64url token');
  const port = Number(process.env.PORT ?? 10000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT');
  const host = process.argv.includes('--behind-https-proxy') ? '0.0.0.0' : '127.0.0.1';
  const controller = new AbortController();
  const { handle } = createDemoHandler(controller.signal, ownerToken);
  const server = http.createServer(handle);
  server.headersTimeout = 5_000;
  server.requestTimeout = 35_000;
  await listenDirect(server, host, port, controller.signal);
  process.once('SIGTERM', () => controller.abort());
  process.once('SIGINT', () => controller.abort());
  console.log(`Havvn demo listening on ${host}:${port}`);
}

start().catch(error => { console.error(error.message); process.exitCode = 1; });
