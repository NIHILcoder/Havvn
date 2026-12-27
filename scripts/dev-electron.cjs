const http = require('node:http');
const { readFileSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

function probe(url, signal, timeout) {
  return new Promise(resolve => {
    let settled = false;
    let timer;
    const finish = ok => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const request = http.get(url, { signal }, response => {
      const ok = response.statusCode === 200;
      response.resume();
      response.on('end', () => finish(ok));
      response.on('error', () => finish(false));
    });
    // The dev server holds this response until compilation finishes. Keep one
    // request open for the remaining startup budget instead of abandoning it
    // every two seconds and leaving webpack with closed response streams.
    timer = setTimeout(() => { request.destroy(); finish(false); }, timeout);
    request.on('error', () => finish(false));
  });
}

async function waitForRenderer(url, { timeout = 120000, interval = 500, signal } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (await probe(url, signal, Math.max(1, deadline - Date.now()))) return;
    signal?.throwIfAborted();
    await delay(Math.min(interval, Math.max(0, deadline - Date.now())), undefined, { signal });
  }
  throw new Error(`Renderer did not become ready at ${url} within ${timeout / 1000}s. Check the webpack output.`);
}

async function startSpiral() {
  const { HAVVN_DEV_SPIRAL_URL: url, HAVVN_DEV_SPIRAL_KEY_FILE: keyFile, HAVVN_DEV_SPIRAL_DB: dbPath,
    HAVVN_DEV_SPIRAL_PUBLIC_KEY: expectedKey } = process.env;
  if (!url || !keyFile || !dbPath || !expectedKey) return;
  const endpoint = new URL(url);
  const { createSpiralAuthority } = require('./spiral-authority.cjs');
  const { server, publicKey } = createSpiralAuthority({ privateKey: readFileSync(keyFile), dbPath });
  const close = () => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
  try {
    if (publicKey !== expectedKey) throw new Error('The local SPIRAL key does not match the dev renderer');
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(Number(endpoint.port || 80), '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    console.log(`[dev] SPIRAL ready at ${url}`);
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}

async function main() {
  const controller = new AbortController();
  let child, closeSpiral;
  const stop = () => { controller.abort(); if (child && !child.killed) child.kill(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    closeSpiral = await startSpiral();
    console.log('[dev] Waiting for the renderer build at http://127.0.0.1:3000 ...');
    await waitForRenderer('http://127.0.0.1:3000/', { signal: controller.signal });
    controller.signal.throwIfAborted();
    console.log('[dev] Renderer ready. Starting Electron.');
    const env = { ...process.env, NODE_ENV: 'development' };
    delete env.HAVVN_DEV_SPIRAL_KEY_FILE;
    delete env.HAVVN_DEV_SPIRAL_DB;
    child = spawn(require('electron'), ['.'], { stdio: 'inherit', windowsHide: true, env });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => { process.exitCode = code ?? 1; resolve(); });
    });
  } catch (error) {
    if (!controller.signal.aborted) console.error('[dev]', error.message);
    process.exitCode = 1;
  } finally {
    await closeSpiral?.();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

module.exports = { waitForRenderer };
if (require.main === module) void main();
