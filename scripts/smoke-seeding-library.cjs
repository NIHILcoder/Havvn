// Two Electron processes share an isolated profile. The second exercises the real Downloads UI.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const prefix = 'havvn-seeding-library-';

if (!process.versions.electron) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const launch = phase => new Promise((resolve, reject) => {
    const env = { ...process.env, HAVVN_SEED_LIBRARY_DIR: scratch, HAVVN_SEED_LIBRARY_PHASE: phase };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = require('node:child_process').spawn(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error('Electron phase ' + phase + ' failed: ' + code)));
  });
  launch('save').then(() => launch('reopen')).catch(error => {
    console.error(error); process.exitCode = 1;
  }).finally(() => {
    const target = path.resolve(scratch);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith(prefix)) throw Error('Unexpected fixture root');
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
} else {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const root = path.resolve(__dirname, '..'), scratch = path.resolve(process.env.HAVVN_SEED_LIBRARY_DIR || '');
  if (path.dirname(scratch) !== path.resolve(os.tmpdir()) || !path.basename(scratch).startsWith(prefix)) throw Error('Missing isolated profile');
  const profile = path.join(scratch, 'profile'), files = path.join(scratch, 'downloads');
  const output = path.join(root, 'dist', 'seeding-library');
  const recordFile = path.join(scratch, 'records.json');
  const phase = process.env.HAVVN_SEED_LIBRARY_PHASE;
  app.setPath('userData', profile); app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  const deadline = setTimeout(() => { console.error('Seeding library deadline'); app.exit(1); }, 90000);
  app.whenReady().then(async () => {
    const compiled = file => require(path.join(root, 'dist', 'electron', file + '.js'));
    const { registerDownloadRemovalIpc } = compiled('electron/ipc/download-removal');
    const { readSeedingLibrary, writeSeedingLibrary } = compiled('electron/db/seeding-library-store');
    const { encryptSecret, decryptSecretStrict } = compiled('electron/db/secrets');
    const { restoreDownloadInMap } = compiled('shared/download-removal');
    const { readSettingsImportState } = compiled('electron/db/store');
    let window, chooseCalls = 0, starts = 0;
    const records = phase === 'save' ? {} : JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    const names = ['Ubuntu 24.04 LTS.iso', 'Debian 13 Live.iso', 'Fedora Workstation 43', 'Linux Mint 22.3.iso', 'OpenSUSE Leap.iso'];
    const ids = ['hidden', 'active', 'archived', 'missing', 'deleted'];
    const save = () => fs.writeFileSync(recordFile, JSON.stringify(records));
    const content = id => id === 'missing' ? 'linuxmint.iso' : id + '.iso';
    if (phase === 'save') {
      fs.mkdirSync(files, { recursive: true });
      ids.forEach((id, index) => {
        const infoHash = String(index + 1).repeat(40);
        records[id] = {
          id, name: names[index], infoHash, sourceType: 'torrent_file', sourceUri: 'PRIVATE_FIXTURE_' + id,
          torrentFilePath: null, savePath: files, status: index < 2 ? 'seeding' : 'completed', progress: 1,
          totalSize: (index + 2) * 1024 ** 3, downloadedBytes: 2 * 1024 ** 3, uploadedBytes: 12 * 1024 ** 2,
          downSpeedBps: 0, upSpeedBps: 0, etaSeconds: null, peers: 0, seeds: 0, priority: 2,
          category: null, createdAt: new Date(Date.now() + index * 1000), updatedAt: new Date(), lastError: null,
        };
        fs.writeFileSync(path.join(files, content(id)), 'fixture');
      });
      save();
    }
    const engine = {
      captureDownloadRemoval: async id => ({
        download: structuredClone(records[id]), signature: id, metadata: Buffer.from('PRIVATE_FIXTURE_TORRENT').toString('base64'),
        files: [{ path: content(id), priority: 'normal', length: 7, downloaded: 7 }],
        existingFiles: [{ path: path.join(files, content(id)), size: 7 }],
      }),
      removeDownload: async id => { delete records[id]; save(); },
      restoreRemovedDownload: async snapshot => {
        restoreDownloadInMap(records, { ...snapshot.download, status: 'paused' }, []);
        save();
        return { warnings: [] };
      },
      activateRestoredDownload: async id => { records[id].status = 'seeding'; starts++; save(); },
    };
    const registered = registerDownloadRemovalIpc(() => window, engine, async () => [], {
      storage: { read: readSeedingLibrary, write: writeSeedingLibrary, protect: encryptSecret, unprotect: decryptSecretStrict },
      downloads: async () => Object.values(records),
      chooseDirectory: async () => { chooseCalls++; return null; },
    });
    ipcMain.handle('downloads:remove', (event, id, deleteFiles) => { registered.trusted(event); return registered.journal.remove(id, deleteFiles); });
    ipcMain.handle('downloads:get', () => Object.values(records));
    const html = path.join(scratch, phase + '.html');
    fs.writeFileSync(html, '<!doctype html><meta charset="utf-8">Seeding library fixture');
    window = new BrowserWindow({ show: false, webPreferences: {
      sandbox: true, contextIsolation: true, preload: path.join(root, 'dist/electron/electron/preload.js'),
    } });
    await window.loadFile(html);
    let run = code => window.webContents.executeJavaScript(code);
    const checks = [];
    const check = async (label, predicate) => {
      for (let attempt = 0; attempt < 55; attempt++) {
        if (await predicate()) { checks.push(label); console.log('PASS ' + label); return; }
        await new Promise(resolve => setTimeout(resolve, 70));
      }
      throw Error(label);
    };
    const done = () => { registered.dispose(); window.destroy(); clearTimeout(deadline); app.exit(0); };
    if (phase === 'save') {
      await run("window.api.seedingLibrary.hide('hidden', true)");
      await run("window.api.removeDownload('archived', false)");
      await run("window.api.removeDownload('missing', false)");
      await run("window.api.removeDownload('deleted', true)");
      assert.equal(records.hidden.status, 'seeding');
      const saved = readSeedingLibrary();
      assert.equal(saved.archived.length, 2);
      assert(saved.archived.every(entry => entry.protectedSnapshot.startsWith('enc:v1:')));
      assert(!fs.readFileSync(path.join(profile, 'seeding-library.json'), 'utf8').includes('PRIVATE_FIXTURE'));
      fs.unlinkSync(path.join(files, content('missing')));
      console.log('PASS hidden seeds keep their engine state and archive snapshots are encrypted');
      done(); return;
    }

    assert.equal((await run('window.api.getDownloadUndo()')).items.length, 0);
    const persisted = await run('window.api.seedingLibrary.list()');
    assert.deepEqual(persisted.hiddenIds, ['hidden']);
    assert.deepEqual(persisted.archived.map(item => item.id).sort(), ['archived', 'missing']);
    assert(!JSON.stringify(persisted).match(/protectedSnapshot|infoHash|sourceUri|savePath/));
    checks.push('Production preload reads the archive and hidden seeds after a real app restart');

    window.destroy();
    const css = require('./smoke-ui-fonts.cjs')(root) + [
      'renderer/styles/variables.css', 'renderer/styles/base.css', 'renderer/styles/components.css',
      'renderer/styles/layout.css', 'renderer/styles/appearance.css', 'renderer/pages/DownloadsPage.css',
      'renderer/pages/DownloadViewsBar.css', 'renderer/pages/SeedingLibraryPanel.css',
      'renderer/components/Modal.css', 'renderer/components/Select.css', 'renderer/components/Toast.css', 'renderer/components/ContextMenu.css',
    ].map(file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^@import[^;]+;/gm, '')).join('\n');
    fs.writeFileSync(html, '<html lang="ru" data-theme="dark"><meta charset="utf-8"><style>' + css
      + '*{animation:none!important;transition:none!important}#root{height:100vh}</style><div id="root"></div></html>');
    window = new BrowserWindow({ show: false, width: 1120, height: 780, webPreferences: {
      nodeIntegration: true, contextIsolation: false, backgroundThrottling: false,
    } });
    const errors = [];
    window.webContents.on('console-message', message => { if (message.level === 'error') errors.push(message.message); });
    await window.loadFile(html);
    await run(`var fixtureRoot=${JSON.stringify(root)},settingsFixture=${JSON.stringify(readSettingsImportState())},testSavedViews=true,testDownloadUndo=true;
      var ipc=require('electron').ipcRenderer;
      var fixtureApiOverrides={getDownloads:()=>ipc.invoke('downloads:get'),
        getAppVersion:async()=>${JSON.stringify(require(path.join(root, 'package.json')).version)},
        seedingLibrary:{list:()=>ipc.invoke('downloads:seeding:list'),
          hide:(id,value)=>ipc.invoke('downloads:seeding:hide',id,value),
          restore:(id,mode)=>ipc.invoke('downloads:seeding:restore',id,mode),forget:id=>ipc.invoke('downloads:seeding:forget',id),
          onChanged:fn=>{var listener=()=>fn();ipc.on('downloads:seeding:changed',listener);return()=>ipc.removeListener('downloads:seeding:changed',listener);}}};
      ${fs.readFileSync(path.join(__dirname, 'fixtures/command-palette-ui.cjs'), 'utf8')}
      function button(key,scope=document){return [...scope.querySelectorAll('button')].find(node=>node.textContent.trim()===t(key));}
      function row(id){return document.querySelector('[data-download-id="'+id+'"]');}
      function menu(key){return [...document.querySelectorAll('[role=menuitem]')].find(node=>node.textContent.trim()===t(key));}
      function seedItem(name){return [...document.querySelectorAll('.seed-library-item')].find(node=>node.querySelector('strong').textContent===name);}
      true;`);
    fs.mkdirSync(output, { recursive: true });
    const capture = async filename => {
      await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      await new Promise(resolve => setTimeout(resolve, 120));
      fs.writeFileSync(path.join(output, filename), (await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
    };
    await check('Hidden seed is absent from Downloads after restart', () => run("!!row('active')&&!row('hidden')"));
    await run("row('active').querySelector('.download-item').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:365,clientY:245}))");
    await check('Active row offers hide and keep seeding', () => run("!!menu('seedArchive.hide')"));
    await run("menu('seedArchive.hide').focus();true;");
    await capture('hide-seeding-ru.png');
    await run("menu('seedArchive.hide').click()");
    await check('Hiding the active download removes only its row', () => run("!row('active')"));
    assert.equal(records.active.status, 'seeding');
    await run("button('seedArchive.open').click()");
    await check('Seeding archive shows hidden active and removed torrents', () => run(`!!seedItem(${JSON.stringify(names[0])})&&!!seedItem(${JSON.stringify(names[2])})`));
    await capture('seeding-archive-ru.png');
    await run("document.querySelector('.toast-close')?.click();true;");
    await check('Only the recovery panel is shown in the missing-file capture', () => run("!document.querySelector('.toast-close')"));
    await run(`button('seedArchive.restore',seedItem(${JSON.stringify(names[3])})).click()`);
    await check('Missing torrent data is named before any seeding starts', () => run("document.querySelector('.seed-library-missing')?.textContent.includes('linuxmint.iso')"));
    assert.equal(starts, 0);
    window.setSize(540, 800);
    await check('Recovery actions fit at narrow desktop width', () => run(`(() => {
      const details=document.querySelector('.seed-library-missing');
      return innerWidth<560 && details.getBoundingClientRect().right<=innerWidth+1
        && [...details.querySelectorAll('button')].every(node=>node.getBoundingClientRect().right<=innerWidth+1);
    })()`));
    window.setSize(820, 900);
    await run("document.querySelector('.seed-library-missing').scrollIntoView({block:'center'});true;");
    await capture('missing-files-ru.png');
    await run("button('seedArchive.locate').click()");
    await check('Choose folder hands control to the native picker', () => chooseCalls === 1);
    await check('Cancelling the picker keeps paused recovery available', () => run("button('seedArchive.restorePaused')?.disabled===false"));
    await run("button('seedArchive.restorePaused').click()");
    await check('Recovery can add the torrent on pause when bytes are missing', () => run("!!row('missing')"));
    assert.equal(records.missing.status, 'paused'); assert.equal(starts, 0);
    await run("button('seedArchive.open').click()");
    await check('Completed archive remains available', () => run(`!!seedItem(${JSON.stringify(names[2])})`));
    await run(`button('seedArchive.restore',seedItem(${JSON.stringify(names[2])})).click()`);
    await check('Verified archive returns to Downloads and resumes seeding', () => run("!!row('archived')"));
    assert.equal(records.archived.status, 'seeding'); assert.equal(starts, 1);
    await run("button('seedArchive.open').click()");
    await check('Hidden torrents can be returned to Downloads', () => run(`!!seedItem(${JSON.stringify(names[0])})`));
    await run(`button('seedArchive.show',seedItem(${JSON.stringify(names[0])})).click()`);
    await run("button('seedArchive.back').click()");
    await check('Showing a hidden row preserves the seed', () => run("!!row('hidden')"));
    assert.equal(records.hidden.status, 'seeding');
    await check('Sidebar count matches the visible list', () => run(`document.querySelector('.sidebar-nav .nav-subitem.active .nav-subitem-badge')?.textContent === '3'`));
    await run("button('seedArchive.open').click()");
    await check('Sidebar clears the active download filter in the archive', () => run(`!document.querySelector('.sidebar-nav .nav-subitem.active')`));
    await run("document.querySelector('.sidebar-nav .nav-subitem').click()");
    await check('Clicking the All filter opens the Downloads list', () => run("!!row('hidden')&&!document.querySelector('.seed-library')"));
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ passed: true, checks }, null, 2));
    await run('tree.unmount();true;');
    done();
  }).catch(error => { console.error(error); clearTimeout(deadline); app.exit(1); });
}
