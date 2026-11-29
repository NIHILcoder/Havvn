const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID, webcrypto, X509Certificate } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const outputRoot = path.resolve(__dirname, '../../dist');
const test = process.argv.includes('--test');

async function localIdentity() {
  require('reflect-metadata');
  const { SubjectAlternativeNameExtension, X509CertificateGenerator } = require('@peculiar/x509');
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const certificate = await X509CertificateGenerator.createSelfSigned({
    name: 'CN=Havvn transfer demo', serialNumber: '01', keys,
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 3_600_000),
    extensions: [new SubjectAlternativeNameExtension([{ type: 'ip', value: '127.0.0.1' }])],
  }, webcrypto);
  const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64');
  return {
    cert: certificate.toString('pem'),
    key: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n`,
  };
}

async function launch() {
  const { startDemoRelay } = require('./relay.cjs');
  const identity = await localIdentity();
  const abort = new AbortController();
  const resolvedRoot = await fs.realpath(outputRoot);
  const profile = await fs.mkdtemp(path.join(resolvedRoot, 'browser-transfer-demo-'));
  try {
    const node = await startDemoRelay(identity, abort.signal);
    const env = {
      ...process.env, HAVVN_DEMO_ORIGIN: node.origin, HAVVN_DEMO_PROFILE: profile,
      HAVVN_DEMO_PUBLISHER: node.publisherToken, HAVVN_DEMO_PIN: new X509Certificate(identity.cert).fingerprint256,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const args = [__filename, ...(test ? ['--test'] : [])];
    const child = spawn(require('electron'), args, { env, windowsHide: true, stdio: 'inherit' });
    const terminate = () => child.kill();
    process.once('SIGINT', terminate);
    process.once('SIGTERM', terminate);
    const timeout = test && setTimeout(terminate, 65_000);
    try {
      process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', code => resolve(code ?? 1));
      });
    } finally {
      clearTimeout(timeout);
      process.removeListener('SIGINT', terminate);
      process.removeListener('SIGTERM', terminate);
    }
  } finally {
    abort.abort();
    const resolvedProfile = await fs.realpath(profile);
    if (path.dirname(resolvedProfile) === resolvedRoot && path.basename(resolvedProfile).startsWith('browser-transfer-demo-')) {
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
    }
  }
}

async function browser() {
  const { app, BrowserWindow, session } = require('electron');
  const { HAVVN_DEMO_ORIGIN: origin, HAVVN_DEMO_PROFILE: profile, HAVVN_DEMO_PUBLISHER: publisher, HAVVN_DEMO_PIN: pin } = process.env;
  assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/);
  app.setPath('userData', profile);
  app.commandLine.appendSwitch('disable-background-networking');
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => { if (!test) app.quit(); });
  await app.whenReady();

  async function open(url) {
    const isolated = session.fromPartition('havvn-transfer-' + randomUUID());
    isolated.setCertificateVerifyProc(({ hostname, certificate }, done) => {
      const match = hostname === '127.0.0.1' && new X509Certificate(certificate.data).fingerprint256 === pin;
      done(match ? 0 : -3);
    });
    const win = new BrowserWindow({ show: !test, width: 660, height: 440,
      webPreferences: { session: isolated, sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    win.webContents.setWebRTCIPHandlingPolicy('default_public_and_private_interfaces');
    win.webContents.on('will-navigate', (event, target) => { if (new URL(target).origin !== origin) event.preventDefault(); });
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      if (new URL(target).origin === origin && new URL(target).pathname.startsWith('/receive/')) {
        void open(target).catch(error => console.error(error.message));
      }
      return { action: 'deny' };
    });
    await win.loadURL(url);
    return win;
  }

  const sender = await open(origin + '/send#' + publisher);
  if (!test) return;
  try { await exercise(sender, open, profile); }
  finally { for (const win of BrowserWindow.getAllWindows()) win.destroy(); }
  app.quit();
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(win, expression, label, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await win.webContents.executeJavaScript(expression);
    if (value) return value;
    await pause(80);
  }
  const status = await win.webContents.executeJavaScript('document.querySelector("#status").textContent');
  throw Error(`${label}: ${status}`);
}

async function exercise(sender, open, profile) {
  const marker = 'havvn-transfer-test-content-';
  const payload = marker.repeat(4096);
  const name = 'проверка-havvn.txt';
  await sender.webContents.executeJavaScript(`{
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(payload)}], ${JSON.stringify(name)}));
    document.querySelector('#file').files = transfer.files;
    document.querySelector('#publish').click();
  }`);
  const invite = await waitFor(sender, 'document.querySelector("#invite").href', 'Publication failed');
  assert.match(invite, /\/receive\/[\w-]{32}#[\w-]{43}$/);

  for (const route of ['direct', 'relay']) {
    const win = await open(invite);
    if (route === 'relay') {
      // Force ICE to reject direct candidates, with no TURN configured in the fixture.
      await win.webContents.executeJavaScript(`{
        const RealPeer = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends RealPeer { constructor() { super({ iceTransportPolicy: 'relay' }); } };
        void 0;
      }`);
    }
    const target = path.join(profile, route + '.txt');
    const download = new Promise((resolve, reject) => {
      win.webContents.session.once('will-download', (_event, item) => {
        item.setSavePath(target);
        const filename = item.getFilename();
        item.once('done', (_done, state) => state === 'completed' ? resolve(filename) : reject(Error(state)));
      });
    });
    void download.catch(() => {});
    await win.webContents.executeJavaScript('document.querySelector("#download").click()', true);
    assert.equal(await waitFor(win, 'document.querySelector("#status").dataset.route', 'Transfer failed', 15_000), route);
    assert.equal(await download, name);
    assert.equal(await fs.readFile(target, 'utf8'), payload);
    console.log(`PASS ${route}: same link, ${Buffer.byteLength(payload)} bytes and original filename`);
    if (route === 'relay') {
      const encrypted = await win.webContents.executeJavaScript(`(async () => {
        const raw = await fetch('/_havvn/file/' + location.pathname.split('/').pop());
        return { status: raw.status, bytes: Array.from(new Uint8Array(await raw.arrayBuffer())) };
      })()`);
      assert.equal(encrypted.status, 200);
      const bytes = Buffer.from(encrypted.bytes);
      assert.equal(bytes.length, Buffer.byteLength(name) + Buffer.byteLength(payload) + 30);
      assert.equal(bytes.includes(marker), false);
      assert.equal(bytes.includes(name), false);
      console.log('PASS relay body omits plaintext and filename');
    }
    win.destroy();
  }

  const wrong = new URL(invite);
  wrong.hash = Buffer.alloc(32, 1).toString('base64url');
  const guest = await open(wrong.href);
  let downloaded = false;
  guest.webContents.session.on('will-download', event => { downloaded = true; event.preventDefault(); });
  await guest.webContents.executeJavaScript('window.RTCPeerConnection = undefined; document.querySelector("#download").click()', true);
  await waitFor(guest, 'document.querySelector("#status").textContent.includes("Не удалось")', 'Wrong key accepted');
  assert.equal(downloaded, false);
  await sender.webContents.executeJavaScript('document.querySelector("#revoke").click()');
  await waitFor(guest, `fetch('/_havvn/file/' + location.pathname.split('/').pop()).then(r => r.status === 404)`, 'Link still works after revocation');
  console.log('PASS incorrect key rejected and revoked link closed');
}

if (process.versions.electron) {
  browser().catch(error => { console.error(error); require('electron').app.exit(1); });
} else {
  launch().catch(error => { console.error(error); process.exitCode = 1; });
}
