/* eslint-disable @typescript-eslint/no-require-imports -- Electron acceptance harness. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');

async function waitFor(test, label) {
  for (let attempt = 0; attempt < 600; attempt++) {
    const result = await test();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function client() {
  const { app, BrowserWindow } = require('electron');
  const output = process.env.HAVVN_PUBLICATIONS_OUTPUT;
  const role = process.env.HAVVN_PUBLICATIONS_ROLE;
  const author = role === 'author';
  const profile = path.join(output, role);
  app.setPath('userData', profile);
  require('../dist/electron/electron/app-instance.js');
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('in-process-gpu');
  app.on('window-all-closed', () => {});
  await app.whenReady();

  const wrapper = path.join(output, `${role}-engine.cjs`);
  fs.writeFileSync(wrapper, `require(${JSON.stringify(path.join(root, 'dist/electron/electron/sharing/ice-servers.js'))}).STUN_SERVERS.length=0;require(${JSON.stringify(path.join(root, 'dist/electron/electron/sharing/room-engine.js'))});`);
  const Module = require('node:module');
  const originalLoad = Module._load;
  class LocalEngineWindow extends BrowserWindow {
    constructor(options) {
      const engine = path.basename(options.webPreferences?.preload || '') === 'room-engine.js';
      if (engine) options.webPreferences.preload = wrapper;
      super(options);
      if (engine) this.webContents.setWebRTCIPHandlingPolicy('default_public_and_private_interfaces');
    }
  }
  const localElectron = new Proxy(require('electron'), { get: (target, key) => key === 'BrowserWindow' ? LocalEngineWindow : target[key] });
  Module._load = function (name, ...args) { return name === 'electron' ? localElectron : originalLoad.call(this, name, ...args); };
  const { RoomManager } = require('../dist/electron/electron/sharing/room-manager.js');
  Module._load = originalLoad;

  const db = require('../dist/electron/electron/db/store.js');
  const { registerRoomPublicationsIpc } = require('../dist/electron/electron/ipc/room-publications.js');
  const { registerRoomFileSyncIpc } = require('../dist/electron/electron/ipc/room-file-sync.js');
  await db.updateSettings({ defaultDownloadDir: path.join(profile, 'downloads'), shareUseTurn: false,
    enableDHT: false, portForwarding: false });
  await db.updatePrivacyConfig({ vpnCheck: false });
  const manager = new RoomManager();
  manager.setProfile({ name: author ? 'Анна' : 'Максим' });
  try {
    let room = author ? await manager.createRoom('Обмен материалами', false, false)
      : await manager.joinRoom(process.env.HAVVN_PUBLICATIONS_INVITE, false);
    if (!author) room = await waitFor(async () => {
      const state = await manager.getRoom(room.roomId);
      return state?.name === 'Обмен материалами' && state.peerCount > 0 && state;
    }, 'live room handshake');
    const win = new BrowserWindow({ show: false, width: 665, height: 640,
      webPreferences: { nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', entry => {
      if (entry.level === 'error') { errors.push(entry.message); console.error(entry.message); }
    });
    const saved = path.join(output, 'Сборка демо.zip');
    const descriptorName = 'Сборка демо.hvsh';
    const descriptor = path.join(output, descriptorName);
    const offered = path.join(output, 'offered.hvsh');
    const source = path.join(output, 'source', 'Сборка демо.zip');
    let downloadCanceled = false;
    registerRoomFileSyncIpc(win, manager);
    registerRoomPublicationsIpc(win, manager, {
      showOpenDialog: async (_window, options) => ({ canceled: false, filePaths: [options.filters?.length ? offered : source] }),
      showSaveDialog: async (_window, options) => {
        if (options.filters?.length) {
          assert.deepEqual(options.filters[0].extensions, ['hvsh']);
          assert.equal(options.defaultPath, descriptorName);
          return { canceled: false, filePath: author ? offered : descriptor };
        }
        if (!downloadCanceled) { downloadCanceled = true; return { canceled: true, filePath: undefined }; }
        return { canceled: false, filePath: saved };
      },
    });

    const css = require('./smoke-ui-fonts.cjs')(root) + [
      'renderer/styles/variables.css', 'renderer/styles/base.css', 'renderer/styles/components.css',
      'renderer/components/Select.css', 'renderer/components/Toggle.css', 'renderer/components/Modal.css',
      'renderer/pages/RoomsPage.css', 'renderer/pages/rooms/RoomPublications.css', 'renderer/pages/rooms/RoomWorkspace.css',
      'renderer/pages/rooms/RoomActionHint.css', 'renderer/pages/rooms/dock/DockZone.css',
    ].map(file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^@import[^;]+;/gm, '')).join('\n');
    const html = path.join(output, `${role}.html`);
    fs.writeFileSync(html, `<html lang="ru" data-theme="dark"><meta charset="utf-8"><style>${css}
      body{margin:0;padding:16px} #root{container:dock / inline-size;height:calc(100vh - 32px);display:flex;flex-direction:column}
      .dock-panel{flex:1;min-height:0} .fixture-room{font-size:16px;margin:0 0 12px}
    </style><div id="root"></div></html>`);
    await win.loadFile(html);
    console.log(`${role}: loaded Files fixture`);
    const run = script => win.webContents.executeJavaScript(script);
    await run(`
      var root = ${JSON.stringify(root)}, room = ${JSON.stringify({ ...room, code: '', invite: '' })};
      var fs = require('node:fs'), path = require('node:path'), ipc = require('electron').ipcRenderer;
      var fromRoot = require('node:module').createRequire(path.join(root, 'package.json'));
      var ts = fromRoot('typescript'), React = fromRoot('react'), createRoot = fromRoot('react-dom/client').createRoot;
      var dict = fromRoot('./renderer/i18n/ru.json'), t = key => dict[key] || key, cache = {};
      var toasts = [], openedRequests = [], osOpen;
      var toast = Object.assign(() => {}, { error: message => toasts.push(message), success: () => {} });
      var output = ${JSON.stringify(output)};
      window.api = {
        onOpenRoomPublication: callback => { osOpen = callback; return () => { osOpen = undefined; }; },
        getPathForFile: file => path.join(output, file.name),
        rooms: { fileSync: { state: id => ipc.invoke('rooms:syncState', id) }, publications: {
        list: id => ipc.invoke('rooms:publicationsList', id),
        open: filename => ipc.invoke('rooms:publicationsOpen', filename),
        publish: id => ipc.invoke('rooms:publicationsPublish', id),
        save: (id, publication, kind) => ipc.invoke('rooms:publicationsSave', id, publication, kind),
      } } };
      function load(file) {
        if (cache[file]) return cache[file].exports;
        var m = cache[file] = { exports: {} }, source = fs.readFileSync(file, 'utf8');
        if (file.endsWith('RoomsPage.tsx')) {
          var ast = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
          var names = new Set(['RoomFilesPanel','RoomFileRow','RoomFolderEditor','highlightName','isPlayable','fileTypeOf','FILE_REACT_EMOJIS','FOLDER_COLORS','FILE_DND_TYPE','FolderIcon']);
          source = ast.statements.filter(node => ts.isImportDeclaration(node) || ts.isFunctionDeclaration(node) && node.name?.text === 'membersWithFile' ||
            ts.isVariableStatement(node) && node.declarationList.declarations.some(decl => names.has(decl.name.getText(ast)))).map(node => node.getText(ast)).join('\\n');
        }
        var js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
        new Function('require','module','exports',js)(name => {
          if (name.endsWith('.css')) return {};
          if (name.includes('i18nContext')) return { useTranslation: () => ({ t, language: 'ru' }) };
          if (name.includes('hostToast')) return { useHostToast: () => toast };
          if (name === '../components') return Object.assign({ useConfirm: () => ({ confirm: async () => false }) },
            ...['Button','Icon','Avatar','Identicon','Toggle','Select','DropdownMenu','Modal'].map(name => load(path.join(root,'renderer/components',name+'.tsx'))));
          if (name.startsWith('.')) {
            var base = path.resolve(path.dirname(file), name);
            for (var candidate of [base, base + '.tsx', base + '.ts']) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return load(candidate);
            throw Error('Missing fixture module ' + base);
          }
          return fromRoot(name);
        }, m, m.exports);
        return m.exports;
      }
      var Panel = load(path.join(root, 'renderer/pages/RoomsPage.tsx')).RoomFilesPanel;
      var useRoomPublicationOpen = load(path.join(root, 'renderer/utils/useRoomPublicationOpen.ts')).useRoomPublicationOpen;
      var tree = createRoot(document.querySelector('#root'));
      function Frame() {
        var [publicationRequest, setPublicationRequest] = React.useState();
        var { dropHandlers: drops } = useRoomPublicationOpen(React.useCallback(request => {
          openedRequests.push(request);
          setPublicationRequest(request);
        }, []));
        var actions = Object.fromEntries(['onShared','onAddFiles','onDropFiles','onCreateFolder','onUpdateFolder','onDeleteFolder','onAssignFile','onWatch','onWatchJoin','onInvite','onToggleAutoFetch'].map(name => [name, () => {}]));
        return React.createElement(React.Fragment, null, React.createElement('h2', { className: 'fixture-room' }, room.name),
          React.createElement('div', { className: 'dock-panel', ...drops }, React.createElement(Panel, {
            ...actions, room, publicationRequest, onPublicationHandled: () => setPublicationRequest(undefined), watchCounts: {}, busy: false,
          })));
      }
      function mount() { tree.render(React.createElement(Frame, {key: room.roomId})); }
      function dropManifest(filename) {
        var transfer = new DataTransfer();
        transfer.items.add(new File(['fixture'], filename));
        document.querySelector('.dock-panel').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      }
      function click(label) {
        var button = [...document.querySelectorAll('.room-publications button')].find(element => element.textContent.trim() === label);
        if (!button || button.disabled) throw Error('Unavailable control ' + label);
        button.click();
      }
      function publicationsTrigger() { return document.querySelector('.room-files-actions .room-publications-trigger'); }
      function openPublications() {
        var trigger = publicationsTrigger();
        trigger.focus();
        trigger.click();
      }
      function closePublications() {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      mount();
    `);
    console.log(`${role}: mounted Files panel`);
    const capture = async name => {
      await delay(200);
      assert.equal(await run('!!document.querySelector(".room-workspace-error")'), false);
      fs.writeFileSync(path.join(output, name + '.png'), (await win.webContents.capturePage()).toPNG());
    };
    await waitFor(() => run('!!publicationsTrigger()'), 'room publications entry');
    assert.equal(await run('publicationsTrigger().getAttribute("aria-haspopup") === "dialog" && publicationsTrigger().getAttribute("aria-expanded") === "false" && !document.querySelector(".room-publications")'), true);
    if (author) {
      await capture('01-files');
      await run('openPublications()');
      await waitFor(() => run('publicationsTrigger().getAttribute("aria-expanded") === "true" && !!document.querySelector(".room-publications[role=dialog]")'), 'closed entry opens the publications dialog');
      await capture('02-publish');
      await run('click("Опубликовать файл")');
      await waitFor(() => run('!!document.querySelector("[data-state=protected]")'), 'two verified copies');
      await run('click("Сохранить файл раздачи")');
      await waitFor(() => fs.existsSync(offered) && run('!document.querySelector(".room-publications [aria-busy=true]")'), 'offered .hvsh saved');
      await capture('03-protected');
      await run('closePublications()');
      await waitFor(() => run('!document.querySelector(".room-publications") && document.activeElement === publicationsTrigger() && publicationsTrigger().getAttribute("aria-expanded") === "false" && /1/.test(publicationsTrigger().textContent)'), 'Escape restores focus and the closed entry shows the publication count');
      fs.writeFileSync(path.join(output, 'author-ready.json'), JSON.stringify({ invite: room.invite, member: manager.getProfile().memberId }));
      await waitFor(() => fs.existsSync(path.join(output, 'guest-ready.json')), 'second room member');
    } else {
      await waitFor(() => run('/1/.test(publicationsTrigger().textContent)'), 'publication count in the closed room panel');
      fs.writeFileSync(path.join(output, 'guest-ready.json'), JSON.stringify({ member: manager.getProfile().memberId }));
      await waitFor(() => fs.existsSync(path.join(output, 'author-exited')), 'author process exit');
      const offeredManifest = JSON.parse(fs.readFileSync(offered, 'utf8'));
      const tampered = path.join(output, 'tampered.hvsh');
      fs.writeFileSync(tampered, JSON.stringify({ ...offeredManifest, name: 'Подмена.zip' }));
      await run(`osOpen(${JSON.stringify(tampered)})`);
      await waitFor(() => run('toasts.includes(t("rooms.publications.openError.invalid")) && !document.querySelector(".room-publications")'), 'tampered file rejected');

      await run('openPublications()');
      await waitFor(() => run('!!document.querySelector("[data-state=protected]")'), 'publication listed for another member');
      await run('click("Открыть файл раздачи")');
      await waitFor(() => run('openedRequests.length === 1 && openedRequests[0].roomId === room.roomId && document.activeElement?.hasAttribute("data-autofocus")'), 'file picker opens verified share');
      await capture('07-opened-manifest');
      await run('closePublications()');
      await waitFor(() => run('!document.querySelector(".room-publications")'), 'close imported preview');
      await run('dropManifest("offered.hvsh")');
      await waitFor(() => run('openedRequests.length === 2 && !!document.querySelector(".room-publications [data-autofocus]")'), 'dragged .hvsh opens the same share');
      const legacy = path.join(output, 'offered.havvn');
      fs.copyFileSync(offered, legacy);
      await run(`osOpen(${JSON.stringify(legacy)})`);
      await waitFor(() => run('openedRequests.length === 3 && openedRequests.every(item => item.publication.id === openedRequests[0].publication.id) && document.querySelectorAll("[data-room-publication-id]").length === 1'), 'reopening uses a single publication');
      assert.equal(fs.existsSync(saved), false);

      await run('click("Скачать")');
      await waitFor(() => downloadCanceled && run('!document.querySelector(".room-publications [aria-busy=true]")'), 'cancelled save');
      assert.equal(fs.existsSync(saved), false);
      await run('click("Скачать")');
      await waitFor(() => fs.existsSync(saved) && run('document.querySelector(".room-publications-feedback")?.textContent === "Файл сохранён."'), 'verified file saved');
      await capture('04-downloaded');
      await run('click("Сохранить файл раздачи")');
      await waitFor(() => fs.existsSync(descriptor) && run('!document.querySelector(".room-publications [aria-busy=true]")'), 'signed manifest saved');
      win.setSize(360, 660);
      await delay(125);
      assert.equal(await run(`(() => {
        const dialog = document.querySelector('.room-publications[role=dialog]');
        const bounds = dialog.getBoundingClientRect();
        return dialog.parentElement.parentElement === document.body && bounds.left >= 0 && bounds.right <= innerWidth + 1 &&
          bounds.top >= 0 && bounds.bottom <= innerHeight + 1 && dialog.scrollWidth <= dialog.clientWidth + 1;
      })()`), true);
      await capture('05-narrow-dialog');
      await run('closePublications()');
      await waitFor(() => run('!document.querySelector(".room-publications") && document.activeElement === publicationsTrigger()'), 'closing the narrow dialog restores focus');
      assert.equal(await run(`(() => {
        const trigger = publicationsTrigger().getBoundingClientRect();
        const add = document.querySelector('.room-file-add-group').getBoundingClientRect();
        const footer = document.querySelector('.room-files-actions').getBoundingClientRect();
        const files = document.querySelector('.room-files-scroll').getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth && trigger.left >= footer.left && trigger.right <= footer.right + 1 &&
          Math.abs(add.top - trigger.top) <= 1 && files.height >= 140 && footer.bottom <= innerHeight + 1;
      })()`), true);
      await capture('06-narrow-files');

      const encrypted = await manager.createRoom('Закрытая комната', true, false);
      await manager.leaveRoom(room.roomId, false);
      assert.deepEqual(await run(`ipc.invoke('rooms:publicationsOpen', ${JSON.stringify(offered)})`), { status: 'missing' });
      assert.equal(await run(`ipc.invoke('rooms:publicationsList', ${JSON.stringify(encrypted.roomId)})`), null);
      await run(`room = ${JSON.stringify({ ...encrypted, code: '', invite: '' })}; mount()`);
      await waitFor(() => run('!publicationsTrigger() && !document.querySelector(".room-publications")'), 'encrypted room hides local shares');
    }
    assert.deepEqual(errors, []);
    win.destroy();
  } finally { manager.destroy(); }
}

async function controller() {
  const { Server } = await import('bittorrent-tracker');
  const { createRoomService } = require('../research/havvn-p2p/room-service.cjs');
  const { loadManifest } = require('../research/havvn-p2p/manifest.cjs');
  const artifacts = path.join(root, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const output = fs.mkdtempSync(path.join(artifacts, 'havvn-room-publications-'));
  console.log('Room publication evidence:', output);
  const input = randomBytes(2 * 1024 ** 2 + 97);
  fs.mkdirSync(path.join(output, 'source'));
  fs.writeFileSync(path.join(output, 'source', 'Сборка демо.zip'), input);
  const token = randomBytes(32).toString('hex');
  const storage = path.join(output, 'storage');
  const service = await createRoomService(storage, token);
  await new Promise((resolve, reject) => service.server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const tracker = new Server({ http: false, udp: false, ws: true, interval: 150 });
  tracker.on('error', error => console.error(error.message));
  await new Promise(resolve => tracker.listen(0, '127.0.0.1', resolve));
  const children = [];
  function start(role, invite) {
    const log = fs.openSync(path.join(output, `${role}.log`), 'w');
    const env = { ...process.env, HAVVN_PUBLICATIONS_OUTPUT: output, HAVVN_PUBLICATIONS_ROLE: role,
      HAVVN_PUBLICATIONS_INVITE: invite, TH_INSTANCE: role === 'startup' ? 'publication-author' : `publication-${role}`,
      HAVVN_ROOM_TRACKERS: `ws://127.0.0.1:${tracker.http.address().port}`,
      HAVVN_ROOM_P2P_TOKEN: token, HAVVN_ROOM_P2P_PORT: String(service.server.address().port) };
    delete env.ELECTRON_RUN_AS_NODE;
    if (role === 'startup') delete env.NODE_ENV;
    const args = role === 'startup' ? [__filename, path.join(output, 'offered.hvsh')] : [__filename];
    const child = spawn(require('electron'), args, { env, windowsHide: true, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    children.push(child);
    return child;
  }
  const deadline = setTimeout(() => { for (const child of children) child.kill(); }, 150000);
  try {
    const author = start('author', '');
    await waitFor(() => fs.existsSync(path.join(output, 'author-ready.json')) || author.exitCode !== null, 'author publication');
    assert.equal(author.exitCode, null, fs.readFileSync(path.join(output, 'author.log'), 'utf8'));
    const authorInfo = JSON.parse(fs.readFileSync(path.join(output, 'author-ready.json'), 'utf8'));
    const guest = start('guest', authorInfo.invite);
    await waitFor(() => author.exitCode !== null || guest.exitCode !== null, 'author shutdown');
    assert.equal(author.exitCode, 0, fs.readFileSync(path.join(output, 'author.log'), 'utf8'));
    const guestInfo = JSON.parse(fs.readFileSync(path.join(output, 'guest-ready.json'), 'utf8'));
    assert.notEqual(authorInfo.member, guestInfo.member);
    const scope = path.join(storage, fs.readdirSync(storage)[0]);
    const publication = path.join(scope, fs.readdirSync(scope).find(name => /^[a-f0-9]{64}$/.test(name)));
    assert.ok(fs.readdirSync(scope).every(name => !name.startsWith('.incoming-')));
    fs.writeFileSync(path.join(output, 'author-exited'), '');
    await waitFor(() => guest.exitCode !== null, 'recipient shutdown');
    assert.equal(guest.exitCode, 0, fs.readFileSync(path.join(output, 'guest.log'), 'utf8'));
    const received = fs.readFileSync(path.join(output, 'Сборка демо.zip'));
    assert.deepEqual(received, input);
    const descriptorName = 'Сборка демо.hvsh';
    const descriptor = await loadManifest(path.join(output, descriptorName), fs.readFileSync(path.join(publication, 'author'), 'utf8'));
    assert.equal(descriptor.manifest.name, 'Сборка демо.zip');
    assert.equal(descriptor.manifest.fileHash, createHash('sha256').update(received).digest('hex'));
    const endpoint = `http://127.0.0.1:${service.server.address().port}/v1/rooms/${'f'.repeat(64)}/publications`;
    assert.equal((await fetch(endpoint)).status, 403);
    assert.deepEqual(await (await fetch(endpoint, { headers: { authorization: `Bearer ${token}` } })).json(), []);
    const verifyStartup = process.argv.includes('--full-app');
    if (verifyStartup) {
      const startup = start('startup', '');
      await waitFor(() => startup.exitCode !== null, 'production app startup with .hvsh');
      assert.equal(startup.exitCode, 0, fs.readFileSync(path.join(output, 'startup.log'), 'utf8'));
    }
    fs.rmSync(path.join(output, 'author-ready.json'));
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ twoProfiles: true, authorExitedBeforeDownload: true,
      validDescriptor: true, canceledSave: true, otherRoomIsolated: true, encryptedRoomExcluded: true, independentSourceRemoved: true,
      collapsedEntry: true, roomShareCount: true, escapeRestoresFocus: true, narrowAt360: true,
      openPicker: true, dragOpen: true, samePublicationOnReopen: true, openedLegacyManifest: true,
      invalidSignatureRejected: true, missingMembershipRejected: true,
      ...(verifyStartup ? { coldStartInProductionApp: true } : {}),
      descriptorName, bytes: received.length, sha256: descriptor.manifest.fileHash }, null, 2));
    console.log('Room publications passed:', output);
  } finally {
    clearTimeout(deadline);
    for (const child of children) if (child.exitCode === null) child.kill();
    await service.stop();
    await new Promise(resolve => tracker.close(resolve));
  }
}

async function startupClient() {
  const { app, BrowserWindow } = require('electron');
  const output = process.env.HAVVN_PUBLICATIONS_OUTPUT;
  app.setPath('userData', path.join(output, 'author'));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('in-process-gpu');
  require('../dist/electron/electron/main.js');
  await app.whenReady();
  const win = await waitFor(async () => {
    const window = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && /\/renderer\/index\.html$/.test(item.webContents.getURL()));
    if (!window) return false;
    return await window.webContents.executeJavaScript(`(() => {
      const rows = document.querySelectorAll('.room-publications [data-room-publication-id]');
      return !document.getElementById('th-splash') && rows.length === 1 && rows[0].querySelector('.room-publications-name')?.textContent === 'Сборка демо.zip' &&
        !!rows[0].querySelector('[data-state=protected]') && !!rows[0].querySelector('[data-autofocus]');
    })()`) && window;
  }, 'production app opens room publication from startup argument');
  fs.writeFileSync(path.join(output, '08-startup.png'), (await win.webContents.capturePage()).toPNG());
}

if (process.versions.electron) {
  const startup = process.env.HAVVN_PUBLICATIONS_ROLE === 'startup';
  (startup ? startupClient() : client()).then(() => {
    const { app } = require('electron');
    if (startup) app.quit(); else app.exit(0);
  }, error => { console.error(error); require('electron').app.exit(1); });
} else controller().catch(error => { console.error(error); process.exitCode = 1; });
