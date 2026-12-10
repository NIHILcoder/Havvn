/* eslint-disable @typescript-eslint/no-require-imports -- local protocol acceptance harness. */
const assert = require('node:assert/strict');
const { fork, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const { createServer } = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createPublicClient } = require('../research/havvn-p2p/public-network.cjs');
const { startRegistry, startStorage } = require('../research/havvn-p2p/public-service.cjs');
const { sha256 } = require('../research/havvn-p2p/manifest.cjs');

const root = path.resolve(__dirname, '..');
const loopback = port => 'http://127.0.0.1:' + port;

async function waitFor(test, label, timeout = 20_000) {
  const end = Date.now() + timeout;
  do {
    const value = await test();
    if (value) return value;
    await delay(100);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

async function unusedPort() {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function role(type, options) {
  if (type === 'author') {
    const staging = await fs.mkdtemp(path.join(options.output, 'author-'));
    const client = createPublicClient(options.registry);
    const set = await client.publish(options.source, staging, options.token);
    await fs.copyFile(path.join(staging, 'publication.hvsh'), options.descriptor);
    await fs.rm(staging, { recursive: true, force: true });
    process.send({ finished: true }, () => process.disconnect());
    return;
  }
  const server = await (type === 'storage' ? startStorage(options) : startRegistry(options));
  process.on('disconnect', () => server.close());
  process.send({ port: server.address().port });
}

async function configureRegistry(window, output) {
  const evaluate = source => window.webContents.executeJavaScript(source);
  const form = '.public-share-settings';
  const findResult = 'Array.from(document.querySelectorAll(".stg-nav-result")).find(button => button.firstElementChild.textContent.trim() === "Registry address")';
  function type(selector, value) {
    return evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }
  const status = expected => waitFor(() => evaluate(`document.querySelector(${JSON.stringify(form + ' [data-result]')})?.dataset.result === ${JSON.stringify(expected)}`), expected + ' registry status');
  const check = () => evaluate('document.querySelector(".public-share-settings button[type=button]").click()');
  const save = () => evaluate('document.querySelector(".public-share-settings button[type=submit]").click()');
  const input = form + ' input';
  const registry = process.env.HAVVN_PUBLIC_TEST_REGISTRY;
  assert.deepEqual(await evaluate('window.api.publicShares.capabilities()'), { enabled: false, canPublish: false });
  await evaluate('document.querySelector(".sidebar-util-btn[aria-label=Settings]").click()');
  const search = '.stg-nav-search input';
  await waitFor(() => evaluate('!!document.querySelector(' + JSON.stringify(search) + ')'), 'settings search');
  await type(search, 'registry address');
  await waitFor(() => evaluate('!!' + findResult), 'registry settings search result');
  await evaluate(findResult + '.click()');
  await waitFor(() => evaluate('document.querySelector(".public-share-settings input")?.disabled === false'), 'registry settings input');

  await type(input, 'http://registry.example.org');
  await check();
  await status('invalid');
  await save();
  await status('invalid');
  assert.equal(await evaluate('window.api.publicShares.getRegistry()'), '');

  await type(input, process.env.HAVVN_PUBLIC_TEST_NOT_REGISTRY);
  await check();
  await status('unreachable');
  await type(input, ' ' + registry + '/ ');
  await check();
  await status('reachable');
  assert.equal(await evaluate('window.api.publicShares.getRegistry()'), '', 'checking must leave the saved network alone');
  await save();
  await status('saved');
  assert.equal(await evaluate('window.api.publicShares.getRegistry()'), registry);
  assert.deepEqual(await evaluate('window.api.publicShares.capabilities()'), { enabled: true, canPublish: false });

  await type(input, '');
  await save();
  await status('cleared');
  assert.deepEqual(await evaluate('window.api.publicShares.capabilities()'), { enabled: false, canPublish: false });
  await type(input, registry);
  await save();
  await status('saved');
  await check();
  await status('reachable');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await fs.writeFile(path.join(output, '07-registry-settings.png'), (await window.webContents.capturePage()).toPNG());

  const help = 'document.querySelector(".public-share-help")';
  const guideResult = 'Array.from(document.querySelectorAll(".stg-nav-result")).find(button => button.firstElementChild.textContent.trim() === "How to run your own network")';
  assert.equal(await evaluate(help + '.querySelectorAll("details[open]").length'), 0);
  await evaluate(help + '.querySelector("summary").click()');
  await waitFor(() => evaluate(help + '.querySelectorAll("details[open] li").length === 3'), 'recipient instructions');
  await evaluate(help + '.scrollIntoView({ block: "center", behavior: "instant" })');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await fs.writeFile(path.join(output, '08-recipient-instructions.png'), (await window.webContents.capturePage()).toPNG());
  await evaluate(help + '.querySelector("summary").click()');
  await type(search, 'run your own network');
  await waitFor(() => evaluate('!!' + guideResult), 'operator guide in settings search');
  await evaluate(guideResult + '.click()');
  await waitFor(() => evaluate(help + '.querySelector("details:nth-child(2)").open'), 'operator instructions');
  assert.match(await evaluate(help + '.querySelector("details[open]").textContent'), /public-service\.cjs registry/);
  await evaluate(help + '.querySelector("details[open]").scrollIntoView({ block: "start", behavior: "instant" })');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await fs.writeFile(path.join(output, '09-operator-instructions.png'), (await window.webContents.capturePage()).toPNG());

  const kitParent = path.join(output, 'exported-pilot');
  const saveKit = help + '.querySelector("button")';
  await evaluate(saveKit + '.click()');
  await waitFor(() => evaluate(saveKit + '.disabled === false'), 'kit folder picker canceled');
  assert.equal((await fs.readdir(kitParent)).length, 0);
  await evaluate(saveKit + '.click()');
  const folder = await waitFor(() => evaluate(help + '.querySelector(".public-share-help-saved code")?.textContent'), 'saved pilot kit');
  assert.equal(path.dirname(folder), kitParent);
  const files = ['manifest.cjs', 'swarm.cjs', 'public-network.cjs', 'public-service.cjs', 'public-pilot.cjs',
    'deploy/README.md', 'deploy/registry.env.example', 'deploy/storage.env.example', 'deploy/havvn-public@.service'];
  await Promise.all(files.map(async file => {
    const expected = await fs.readFile(path.join(root, 'research/havvn-p2p', file));
    assert.deepEqual(await fs.readFile(path.join(folder, file)), expected);
  }));
}

async function electronClient() {
  const { app, BrowserWindow, dialog } = require('electron');
  const role = process.env.HAVVN_PUBLIC_TEST_ROLE;
  const output = process.env.HAVVN_PUBLIC_TEST_OUTPUT;
  const author = role === 'author';
  const profile = author ? 'author' : 'recipient';
  app.setPath('userData', path.join(output, profile + '-profile'));
  app.setPath('temp', output);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('in-process-gpu');
  require('../dist/electron/electron/app-instance.js');
  const db = require('../dist/electron/electron/db/store.js');
  await db.updateSettings({ defaultDownloadDir: path.join(output, profile + '-downloads'),
    enableDHT: false, enablePEX: false, enableLSD: false, portForwarding: false });
  await db.updatePrivacyConfig({ vpnCheck: false });
  let pickerAttempts = 0;
  let kitPickerAttempts = 0;
  const kitDestination = path.join(output, 'exported-pilot');
  if (role === 'settings') await fs.mkdir(kitDestination);
  dialog.showOpenDialog = async (_window, options) => {
    if (options.properties?.includes('openDirectory')) {
      if (++kitPickerAttempts === 1) return { canceled: true, filePaths: [] };
      return { canceled: false, filePaths: [kitDestination] };
    }
    if (options.filters?.some(filter => filter.extensions.includes('hvsh'))) {
      if (++pickerAttempts === 1) return { canceled: true, filePaths: [] };
      return { canceled: false, filePaths: [path.join(output, 'offered.hvsh')] };
    }
    return { canceled: false, filePaths: [path.join(output, 'source', 'Демо Havvn.zip')] };
  };
  dialog.showSaveDialog = async (_window, options) => {
    const manifest = options.filters?.some(filter => filter.extensions.includes('hvsh'));
    return { canceled: false, filePath: path.join(output,
      author ? 'offered.hvsh' : manifest ? 'electron-exported.hvsh' : 'electron-received.zip') };
  };
  require('../dist/electron/electron/main.js');
  await app.whenReady();
  const window = await waitFor(async () => {
    const win = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && /\/renderer\/index\.html$/.test(item.webContents.getURL()));
    if (win && await win.webContents.executeJavaScript('!document.getElementById("th-splash") && !!document.querySelector(".downloads-page .page-actions")')) return win;
    return false;
  }, 'production downloads page', 60_000);
  const evalJs = source => window.webContents.executeJavaScript(source);
  const settleFrame = () => evalJs('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  if (role === 'settings') {
    await configureRegistry(window, output);
    app.quit();
    return;
  }
  if (author) {
    await evalJs('document.querySelector(".page-actions button[aria-haspopup=menu]").click()');
    await waitFor(() => evalJs('!!Array.from(document.querySelectorAll("[role=menuitem]")).find(b => b.textContent.trim() === "Havvn shares")'), 'Havvn tools entry');
    await evalJs('Array.from(document.querySelectorAll("[role=menuitem]")).find(b => b.textContent.trim() === "Havvn shares").click()');
    await waitFor(() => evalJs('document.querySelector(".public-shares-empty .btn-primary")?.textContent.includes("Publish a file")'), 'publishing controls');
    await fs.writeFile(path.join(output, '01-publish.png'), (await window.webContents.capturePage()).toPNG());
    await evalJs('document.querySelector(".public-shares-empty .btn-primary").click()');
  }
  const state = author ? 'protected' : 'available';
  await waitFor(() => evalJs('document.querySelector(".public-shares-status")?.dataset.state === ' + JSON.stringify(state)), 'public share status ' + state, 45_000);
  assert.equal(await evalJs('document.querySelector(".public-shares-name").textContent'), 'Демо Havvn.zip');
  await settleFrame();
  await fs.writeFile(path.join(output, author ? '02-protected.png' : '03-download-after-outage.png'), (await window.webContents.capturePage()).toPNG());
  if (!author) {
    const actions = 'document.querySelector(".public-shares-actions [aria-haspopup=menu]")';
    const menuItem = name => 'Array.from(document.querySelectorAll("[role=menuitem]")).find(item => item.textContent.trim() === ' + JSON.stringify(name) + ')';
    const openActions = async () => {
      await evalJs(actions + '.focus(); ' + actions + '.click()');
      await waitFor(() => evalJs(actions + '.getAttribute("aria-expanded") === "true" && !!document.querySelector("[role=menuitem]")'),
        'share action menu');
    };
    const rowLayout = await evalJs(`({
      height: document.querySelector('.public-shares-panel').getBoundingClientRect().height,
      buttons: document.querySelectorAll('.public-shares-panel button').length,
    })`);
    assert.ok(rowLayout.height <= 52, 'the selected share should fit in one row on desktop');
    assert.equal(rowLayout.buttons, 2, 'only Download and the action menu should be visible');
    await openActions();
    assert.deepEqual(await evalJs('Array.from(document.querySelectorAll("[role=menuitem]")).map(item => item.textContent.trim())'),
      ['Save .hvsh', 'Check sources', 'Open .hvsh', 'Close Havvn shares']);
    await evalJs('Promise.allSettled(document.querySelector("[role=menu]").getAnimations({ subtree: true }).map(animation => animation.finished))');
    await settleFrame();
    await fs.writeFile(path.join(output, '05-share-actions.png'), (await window.webContents.capturePage()).toPNG());
    await evalJs(menuItem('Save .hvsh') + '.click()');
    await waitFor(() => fs.stat(path.join(output, 'electron-exported.hvsh')).catch(() => null), 'manifest exported from share menu');
    const [exported, offered] = await Promise.all(['electron-exported.hvsh', 'offered.hvsh'].map(file => fs.readFile(path.join(output, file))));
    assert.deepEqual(exported, offered);
    await waitFor(() => evalJs(actions + '.disabled === false'), 'menu enabled after export');
    await openActions();
    await evalJs(menuItem('Close Havvn shares') + '.click()');
    await waitFor(() => evalJs('!document.querySelector(".public-shares-panel")'), 'closed share row');
    const magnet = 'magnet:?xt=urn:btih:' + 'c'.repeat(40);
    const findShareButton = 'Array.from(document.querySelectorAll(".add-downloads-files button")).find(b => b.textContent.trim() === "Open .hvsh")';
    await evalJs('document.querySelector(".add-download-link-btn").click()');
    await waitFor(() => evalJs('!!' + findShareButton), 'Open .hvsh in Add');
    await evalJs(`(async () => {
      const backdrop = document.querySelector('.add-downloads').closest('.um-backdrop');
      await Promise.allSettled(backdrop.getAnimations({ subtree: true }).map(animation => animation.finished));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    })()`);
    await fs.writeFile(path.join(output, '04-add-hvsh.png'), (await window.webContents.capturePage()).toPNG());
    await evalJs(`(() => {
      const field = document.getElementById('add-downloads-links');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(magnet)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(() => evalJs('!!document.querySelector(".add-downloads-list .add-downloads-row")'), 'magnet entered into Add');
    await evalJs(findShareButton + '.click()');
    await waitFor(() => evalJs(findShareButton + '?.disabled === false'), 'picker cancellation leaves Add usable');
    assert.equal(await evalJs('document.getElementById("add-downloads-links").value'), magnet);
    await evalJs(findShareButton + '.click()');
    await waitFor(() => evalJs('!document.querySelector(".add-downloads") && document.querySelectorAll(".public-shares-item").length === 1'), 'opening the share from Add');
    await evalJs('document.querySelector(".add-download-link-btn").click()');
    await waitFor(() => evalJs('!!document.querySelector(".add-downloads")'), 'reopening Add');
    assert.equal(await evalJs('document.getElementById("add-downloads-links").value'), magnet);
    await evalJs('document.querySelector("[role=dialog]:has(.add-downloads) .um-x").click()');
    await waitFor(() => evalJs('document.querySelector(".public-shares-item .btn-primary")?.disabled === false'), 'download available after reopening the share');
    const desktop = window.getContentSize();
    window.setMinimumSize(400, 520);
    for (const width of [620, 400]) {
      window.setContentSize(width, desktop[1]);
      await waitFor(() => evalJs('Math.abs(window.innerWidth - ' + width + ') <= 2'), 'resized app');
      await settleFrame();
      assert.ok(await evalJs(`(() => {
        const panel = document.querySelector('.public-shares-panel');
        const actions = panel.querySelector('.public-shares-actions');
        return panel.scrollWidth <= panel.clientWidth + 1 &&
          actions.getBoundingClientRect().right <= panel.getBoundingClientRect().right &&
          actions.querySelector('.btn-primary').disabled === false;
      })()`), 'the share and its actions should fit at ' + width + ' px');
      if (width === 620) await fs.writeFile(path.join(output, '06-share-narrow.png'), (await window.webContents.capturePage()).toPNG());
    }
    await evalJs('document.querySelector(".public-shares-item .btn-primary").click()');
    await waitFor(() => fs.stat(path.join(output, 'electron-received.zip')).catch(() => null), 'verified Electron download');
  }
  app.quit();
}

async function compareTransmission(output, input) {
  const { TransmissionSidecar } = require('../dist/electron/electron/torrent/native/transmission-sidecar.js');
  const binary = path.resolve(process.env.HAVVN_ENGINE_BINARY || (process.platform === 'win32'
    ? 'vendor/transmission/win32-x64/transmission-daemon.exe'
    : 'vendor/transmission/linux-x64/transmission-daemon'));
  const createTorrent = (await import('create-torrent')).default;
  const name = 'same-file.bin';
  const source = require('node:http').createServer((req, res) => {
    if (req.url !== '/' + name) return res.writeHead(404).end();
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), input.length - 1) : input.length - 1;
    if (start > end) return res.writeHead(416).end();
    res.writeHead(range ? 206 : 200, {
      'Content-Length': end - start + 1, 'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + input.length } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : input.subarray(start, end + 1));
  });
  const downloads = path.join(output, 'transmission-downloads');
  const sidecar = new TransmissionSidecar({
    binaryPath: binary, configDir: path.join(output, 'transmission'), downloadDir: downloads,
    settingsOverrides: { 'dht-enabled': false, 'pex-enabled': false, 'lpd-enabled': false,
      'port-forwarding-enabled': false, 'speed-limit-down-enabled': false },
  });
  await new Promise((resolve, reject) => source.once('error', reject).listen(0, '127.0.0.1', resolve));
  const makeTorrent = urlList => new Promise((resolve, reject) => createTorrent(Buffer.from(input), {
    name, announceList: [], urlList, pieceLength: 256 * 1024,
  }, (error, bytes) => error ? reject(error) : resolve(bytes)));
  try {
    const rpc = await sidecar.start();
    const plain = await rpc.torrentAdd({ metainfo: Buffer.from(await makeTorrent([])) });
    const snapshot = async hash => (await rpc.torrentGet(['downloadedEver', 'percentDone'], hash))[0];
    const observationMs = 4000;
    await delay(observationMs);
    const noSource = await snapshot(plain.hashString);
    assert.equal(noSource.downloadedEver, 0);
    assert.equal(noSource.percentDone, 0);
    await rpc.torrentRemove(plain.hashString, true);
    const started = Date.now();
    const webSeed = await rpc.torrentAdd({ metainfo: Buffer.from(await makeTorrent([loopback(source.address().port) + '/' + name])) });
    await waitFor(async () => (await snapshot(webSeed.hashString)).percentDone === 1, 'Transmission WebSeed completion');
    assert.equal(sha256(await fs.readFile(path.join(downloads, name))), sha256(input));
    return { plainWithoutSources: { downloadedBytes: 0, observationMs },
      webSeedOnline: { sha256Matches: true, downloadMs: Date.now() - started } };
  } finally {
    await sidecar.stop();
    source.closeAllConnections();
    await new Promise(resolve => source.close(resolve));
  }
}

async function main() {
  const rootArtifacts = path.join(root, 'artifacts');
  await fs.mkdir(rootArtifacts, { recursive: true });
  const output = await fs.mkdtemp(path.join(rootArtifacts, 'havvn-public-shares-'));
  console.log('Public .hvsh evidence:', output);
  const token = randomBytes(32).toString('hex');
  const children = [];
  const fullUi = process.argv.includes('--ui');

  function spawnRole(type, options) {
    const child = fork(__filename, ['--worker', type], { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    children.push(child);
    const done = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    const ready = new Promise((resolve, reject) => {
      child.once('message', resolve);
      child.once('error', reject);
      child.once('exit', code => reject(new Error(type + ' exited before ready: ' + code)));
    });
    child.send(options);
    return { child, ready, done };
  }

  async function stop(worker) {
    worker.child.kill();
    await worker.done;
  }

  async function ui(role, registry, descriptor, notRegistry) {
    const profile = role === 'author' ? 'author' : 'recipient';
    const env = { ...process.env, HAVVN_PUBLIC_TEST_ROLE: role, HAVVN_PUBLIC_TEST_OUTPUT: output,
      HAVVN_PUBLIC_TEST_REGISTRY: registry, HAVVN_PUBLIC_TEST_NOT_REGISTRY: notRegistry ?? '',
      TH_INSTANCE: 'hvsh-' + path.basename(output) + '-' + profile };
    if (role === 'author') {
      env.HAVVN_PUBLIC_REGISTRY = registry;
      env.HAVVN_PUBLIC_WRITE_TOKEN = token;
    } else {
      delete env.HAVVN_PUBLIC_REGISTRY;
      delete env.HAVVN_PUBLIC_WRITE_TOKEN;
    }
    delete env.HAVVN_ROOM_P2P_TOKEN;
    delete env.HAVVN_ROOM_P2P_PORT;
    delete env.NODE_ENV;
    delete env.ELECTRON_RUN_AS_NODE;
    const args = role === 'recipient' ? [__filename, descriptor] : [__filename];
    const child = spawn(require('electron'), args, { env, windowsHide: true, stdio: 'inherit' });
    children.push(child);
    const result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
    assert.equal(result, 0, 'Electron ' + role);
  }

  const deadline = setTimeout(() => children.forEach(child => child.kill()), 160_000);
  const storeOptions = name => ({ directory: path.join(output, name), token, quota: 4 * 1024 ** 2 });
  const report = {};
  try {
    const [thirdPort, registryPort] = await Promise.all([unusedPort(), unusedPort()]);
    const first = spawnRole('storage', storeOptions('first'));
    const second = spawnRole('storage', storeOptions('second'));
    const [a, b] = await Promise.all([first.ready, second.ready]);
    const peers = [loopback(a.port), loopback(b.port), loopback(thirdPort)];
    const registry = loopback(registryPort);
    const registryOptions = { directory: path.join(output, 'catalog'), storage: peers, token,
      port: registryPort, publicOrigin: registry, repairInterval: 300 };
    let index = spawnRole('registry', registryOptions);
    await index.ready;
    const input = randomBytes(3 * 256 * 1024 + 97);
    const descriptor = path.join(output, 'offered.hvsh');
    const source = path.join(output, 'source', 'Демо Havvn.zip');
    await fs.mkdir(path.dirname(source));
    await fs.writeFile(source, input);
    if (fullUi) await ui('author', registry, descriptor);
    else {
      const author = spawnRole('author', { source, output, token, registry, descriptor });
      await author.ready;
      assert.equal((await author.done).code, 0);
    }
    await fs.unlink(source);
    report.authorOffline = true;
    const receiver = createPublicClient(registry);
    const data = JSON.parse(await fs.readFile(descriptor, 'utf8'));
    const set = receiver.parse(data);
    assert.throws(() => receiver.parse({ ...data, name: 'changed.zip' }), /signature/i);
    assert.throws(() => receiver.parse({ ...data, scope: 'room' }));
    assert.throws(() => receiver.parse({ ...data, network: 'a'.repeat(64) }), /signature/i);
    assert.throws(() => createPublicClient(loopback(b.port)).parse(data), { code: 'HAVVN_PUBLIC_WRONG_NETWORK' });
    assert.equal((await receiver.status(set)).status, 'protected');
    report.signedPublicScope = true;
    report.twoInitialCopies = true;

    const firstHash = set.manifest.blocks[0];
    const unresolved = await fetch(peers[1] + '/v2/blocks/' + firstHash, { method: 'PUT', body: Buffer.from('fake') });
    assert.equal(unresolved.status, 403);
    const invalidWrite = await fetch(peers[1] + '/v2/blocks/' + firstHash, { method: 'PUT', body: Buffer.from('fake'),
      headers: { authorization: 'Bearer ' + token } });
    assert.equal(invalidWrite.status, 422);
    report.invalidAndUnauthorizedWritesRejected = true;

    await stop(first);
    const degraded = await receiver.status(set);
    assert.equal(degraded.status, 'available');
    const target = path.join(output, 'received.zip');
    const started = Date.now();
    const transferred = await receiver.download(set, target);
    report.downloadAfterOutageMs = Date.now() - started;
    assert.equal(transferred.fileHash, sha256(input));
    assert.deepEqual(await fs.readFile(target), input);
    await assert.rejects(() => receiver.download(set, target), { code: 'EEXIST' });
    assert.deepEqual(await fs.readFile(target), input);
    report.noOverwrite = true;
    report.downloadAfterOutage = true;
    if (fullUi) {
      await ui('settings', registry, descriptor, loopback(b.port));
      await ui('recipient', registry, descriptor);
      assert.deepEqual(await fs.readFile(path.join(output, 'electron-received.zip')), input);
      report.productionElectron = true;
      report.registryConfiguredThroughSettingsAndRetainedAfterRestart = true;
      report.inAppGuidesAndPilotKitExport = true;
      report.addPickerAndRetainedDraft = true;
      report.compactRowAndActionMenu = true;
    }

    const oneBlock = path.join(output, 'second', 'blocks', firstHash);
    const original = await fs.readFile(oneBlock);
    await fs.writeFile(oneBlock, Buffer.alloc(original.length));
    const partial = await receiver.status(set);
    assert.equal(partial.status, 'partial');
    assert.equal(partial.availableBytes, input.length - original.length);
    const impossible = path.join(output, 'never-written.zip');
    await assert.rejects(() => receiver.download(set, impossible));
    assert.equal(await fs.stat(impossible).catch(() => null), null);
    await fs.writeFile(oneBlock, original);
    report.corruptBlockExcludedAndCoverageAccurate = true;

    const repairStarted = Date.now();
    const third = spawnRole('storage', { ...storeOptions('third'), port: thirdPort });
    await third.ready;
    await waitFor(async () => (await receiver.status(set)).status === 'protected', 'automatic repair');
    report.repairMs = Date.now() - repairStarted;

    await stop(second);
    await stop(index);
    assert.equal((await receiver.status(set)).status, 'unknown');
    index = spawnRole('registry', registryOptions);
    await index.ready;
    assert.equal((await receiver.status(set)).status, 'available');
    const repaired = path.join(output, 'repaired.zip');
    await receiver.download(set, repaired);
    assert.deepEqual(await fs.readFile(repaired), input);
    report.registryRestartAndRepairedCopy = true;
    report.sha256 = sha256(input);
    report.bytes = input.length;
    report.topology = 'One PC, separate author, storage and registry processes on loopback';
    if (process.argv.includes('--compare')) report.transmission = await compareTransmission(output, input);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('Public .hvsh passed:', output);
  } finally {
    clearTimeout(deadline);
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

function fail(error) { console.error(error); process.exitCode = 1; }

if (process.versions.electron) electronClient().catch(error => { console.error(error); require('electron').app.exit(1); });
else if (process.argv[2] === '--worker') process.once('message', data => {
  role(process.argv[3], data).catch(error => { fail(error); process.disconnect(); });
});
else main().catch(fail);
