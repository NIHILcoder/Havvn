// Full history page + actual media/FFmpeg over the read-only playback service.
// Runs in a separate Electron profile; never opens the user's downloads/account.
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', error => { console.error(error); process.exitCode = 1; }); child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
  const root = path.resolve(__dirname, '..'), out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'havvn-watch-history-'));
  const benchmark = process.argv.includes('--lens-performance');
  const playerLens = process.argv.includes('--player-lens');
  app.setPath('userData', path.join(out, 'profile'));
  if (!benchmark && !playerLens) app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  const deadline = setTimeout(() => { console.error('watch history deadline'); app.exit(1); }, playerLens ? 150000 : 95000);
  app.on('window-all-closed', () => {}); let service;
  app.whenReady().then(async () => {
    const ffmpeg = require('ffmpeg-static');
    const source = path.join(out, 'S01E01.mp4'), second = path.join(out, 'S01E02.mp4');
    const picture = playerLens
      ? 'gradients=s=1280x720:r=24:d=15:c0=0x141839:c1=0x627af5:c2=0xff785b:c3=0x12102e:n=4:type=spiral:speed=0.03:seed=89,format=yuv420p'
      : 'color=c=gray:s=320x180:r=10:d=15';
    require('node:child_process').execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', picture,
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=15', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=15',
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
      '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=rus', '-disposition:a:0', 'default', '-disposition:a:1', '0', '-movflags', '+faststart', source], { windowsHide: true, timeout: playerLens ? 60000 : 15000 });
    fs.copyFileSync(source, second);
    let d = { id: 'test', infoHash: 'abc', name: 'Test series', status: 'paused', progress: 1, savePath: out, peers: 0 };
    let files = [source, second].map(p => ({ name: path.basename(p), path: path.basename(p), length: fs.statSync(p).size, downloaded: fs.statSync(p).size, progress: 1 }));
    const externalOpened = []; let externalKind = 'default';
    const cache = new Map(); let streamStarts = 0, libraryLookups = 0;
    let relocatedRecords = [], relocationChoice = source;
    const relocation = new (require(path.join(root, 'dist/electron/electron/services/media-relocations.js')).MediaRelocations)(() => relocatedRecords, records => { relocatedRecords = records; });
    ipcMain.handle('test:relocations', () => relocation.list());
    ipcMain.handle('test:chooseRelocation', (_event, target) => relocation.preview(target, relocationChoice));
    ipcMain.handle('test:confirmRelocation', (_event, token) => relocation.confirm(token));
    ipcMain.handle('test:cancelRelocation', (_event, token) => relocation.cancel(token));
    service = new (require(path.join(root, 'dist/electron/electron/services/history-playback.js')).HistoryPlayback)({
      relocations: relocation,
      download: async id => d?.id === id ? d : null, files: async () => files,
      stream: async () => { streamStarts++; throw Error('Must not start torrents'); }, ffmpeg: () => ffmpeg,
      cached: k => cache.get(k) || [], cache: (k, f) => cache.set(k, f),
    });
    for (const method of ['files', 'libraryFiles', 'stream', 'audio', 'subtitles', 'vtt', 'duration', 'stop']) ipcMain.handle('test:' + method, async (_e, ...args) => {
      if (method === 'libraryFiles') {
        libraryLookups++;
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      return service[method](...args);
    });
    ipcMain.handle('test:downloads', () => d ? [d] : []);
    ipcMain.handle('test:externalConfig', () => ({ kind: externalKind, executable: externalKind === 'mpv' ? 'fixture-mpv' : null, available: true }));
    ipcMain.handle('test:externalTarget', (_e, id, rel) => service.watchTarget(id, rel));
    ipcMain.handle('test:externalOpen', async (_event, id, relativePath, position, session) => {
      const file = await service.localFile(id, relativePath); if (!file.ok) return file;
      externalOpened.push({ id, relativePath, position, session });
      const target = session ? await service.watchTarget(id, relativePath) : null;
      return { ok: true, kind: externalKind, startTime: position, ...(target ? { update: { id: 'handoff', session, entry: { ...target,
        position: 8, duration: 15, completed: false, lastOpened: Date.now(), updatedAt: Date.now() } } } : {}) };
    });
    const css = require('./smoke-ui-fonts.cjs')(root) + ['renderer/styles/variables.css', 'renderer/styles/base.css', 'renderer/styles/components.css',
      'renderer/styles/appearance-scenes.css', 'renderer/styles/appearance.css', 'renderer/pages/WatchHistoryPage.css',
      'renderer/components/StreamPlayerModal.css', 'renderer/components/PlayerControls.css', 'renderer/components/MediaBufferStatus.css', 'renderer/components/PlayerPreferencesPanel.css', 'renderer/components/Modal.css', 'renderer/components/ExternalPlayer.css', 'renderer/components/Select.css']
      .map(p => fs.readFileSync(path.join(root, p), 'utf8').replace(/^@import[^;]+;/gm, '')
        .replace(/\.\.\/assets\/scenes\/([a-z]+\.svg)/g, (_, file) => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(root, 'renderer/assets/scenes', file)).toString('base64'))).join('\n');
    const page = path.join(out, 'preview.html'); fs.writeFileSync(page, '<html data-theme="dark"><meta charset="utf-8"><style>' + css + 'body{background:#101114}#root{height:100vh}</style><div id="root"></div></html>');
    const win = new BrowserWindow({ show: false, width: 1050, height: 720, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
    const rendererErrors = [];
    win.webContents.on('console-message', event => { console.log('[renderer]', event.message); if (event.level === 'error') rendererErrors.push(event.message); });
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false, ...(playerLens ? { width: 460, height: 690, useContentSize: true } : {}), webPreferences: { offscreen: !playerLens, backgroundThrottling: false } } }));
    await win.loadFile(page);
    const run = async code => { try { return await win.webContents.executeJavaScript(code); } catch(error) { console.error('Failed renderer step:', code); throw error; } };
    const wait = async expression => {
      for (let i = 0; i < 100; i++) { if (await run(expression)) return; await new Promise(r => setTimeout(r, 100)); }
      console.log('Failure state', await run(`JSON.stringify({calls,toasts,active:document.activeElement?.className,video:current()?{time:current().currentTime,ready:current().readyState,paused:current().paused}:null,error:document.querySelector('.player-message')?.textContent})`),out);
      fs.writeFileSync(path.join(out, 'failure.png'), (await win.webContents.capturePage()).toPNG());
      throw Error('UI wait failed: ' + expression);
    };
    const bootstrap = `
      var root=${JSON.stringify(root)},fs=require('fs'),path=require('path'),ts=require(path.join(root,'node_modules/typescript'));
      var React=require(path.join(root,'node_modules/react')),ReactDOM=require(path.join(root,'node_modules/react-dom/client')),portal=require(path.join(root,'node_modules/react-dom')).createPortal;
      var dict=JSON.parse(fs.readFileSync(path.join(root,'renderer/i18n/ru.json'),'utf8')),translate=k=>dict[k]||k,cache={},ipc=require('electron').ipcRenderer;
      var calls=[],subscribers=[],toasts=[],successes=[];
      var testRealPopout=${process.argv.includes('--rim-review')};
      if(testRealPopout){
        const open=window.open.bind(window);
        window.open=(...args)=>{window.testPopout=open(...args);return window.testPopout;};
      }
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
      var unavailable=()=>{throw Error('Normal torrent API must not run in history')};
      window.api={getDownloads:()=>ipc.invoke('test:downloads'),getTorrentFiles:unavailable,getStreamUrl:unavailable,
        stopStream:async()=>{},audioTracks:{list:unavailable},subtitles:{list:unavailable,get:unavailable},
        onDownloadStats:fn=>{subscribers.push(fn);return()=>{subscribers=subscribers.filter(f=>f!==fn)}}};
      window.api.historyPlayback=Object.fromEntries(['files','libraryFiles','stream','audio','subtitles','vtt','duration','stop'].map(method=>[method, (...args)=>{if(method==='stream')calls.push(args);return ipc.invoke('test:'+method,...args)}]));
      window.api.externalPlayer={inspect:async()=> 'local',sessions:async()=>[],stop:async()=>{},watchTarget:(id,rel)=>ipc.invoke('test:externalTarget',id,rel),watchUpdates:async()=>[],acknowledgeWatch:async()=>{},getConfig:()=>ipc.invoke('test:externalConfig'),useDefault:()=>ipc.invoke('test:externalConfig'),choose:async()=>({ok:true,config:null}),open:(...args)=>ipc.invoke('test:externalOpen',...args).then(result=>{if(result.update)watchStore.applyExternalWatch(result.update);return result})};
      function usePopout(){const[child,setChild]=React.useState(null);return{popout:child,portal:body=>child?portal(React.createElement(load(path.join(root,'renderer/utils/hostWindow.tsx')).HostWindowProvider,{window:child},body),child.document.body):null,
        openPopout:()=>{const w=window.open('about:blank','history-player');if(!w)return false;w.document.head.innerHTML=document.head.innerHTML;window.testPopout=w;setChild(w);return true;},
        closePopout:()=>{setChild(null);child?.close();}}}
      function load(p){if(cache[p])return cache[p].exports;const m={exports:{}};cache[p]=m;
        const source=ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
        new Function('require','module','exports',source)(s=>{if(s.endsWith('.css'))return{};if(s.includes('i18nContext'))return{useTranslation:()=>({t:translate,language:'ru'})};
          if(!testRealPopout&&s.endsWith('/popout'))return{usePopout};if(s.includes('dockWindowChrome'))return{useDockWindowMaximized:()=>false};
          if(s.endsWith('ConfirmDialog'))return{useConfirm:()=>({confirm:async()=>true})};if(s==='./QRCode')return{QRCode:()=>null};if(s.includes('WindowControls'))return{WindowControls:()=>null};
          if(s==='react-hot-toast')return{__esModule:true,default:Object.assign(()=>{},{error:message=>toasts.push(message),success:message=>successes.push(message)})};
          if(s.startsWith('.')){const q=path.resolve(path.dirname(p),s);for(const ext of ['.tsx','.ts'])if(fs.existsSync(q+ext))return load(q+ext);throw Error(q)}return require(path.join(root,'node_modules',s));},m,m.exports);return m.exports;}
      var History=load(path.join(root,'renderer/pages/WatchHistoryPage.tsx')).default,watchStore=load(path.join(root,'renderer/utils/watchHistory.ts'));
      var historyKey='havvn.watchHistory.v1';
      if(!localStorage.getItem(historyKey)){localStorage.clear();localStorage.setItem('playerAutoNext','1');localStorage.setItem('playPositions',JSON.stringify({'abc:0':{t:6,d:15,at:100}}));}
      function mount(){window.reactRoot=ReactDOM.createRoot(document.getElementById('root'));reactRoot.render(React.createElement(History));}
      function button(text,doc=document){return [...doc.querySelectorAll('button')].find(b=>b.textContent.trim()===translate(text)||b.title===translate(text));}
      function playerExternal(doc=document){return [...doc.querySelectorAll('.player-cast-btn')].find(b=>b.title===translate('external.title'));}
      function current(){return window.testPopout&&!testPopout.closed?testPopout.document.querySelector('video'):document.querySelector('video');}
      mount();
    `;
    await run(bootstrap);
    await run(`Object.assign(window.api.historyPlayback,{relocations:()=>ipc.invoke('test:relocations'),chooseRelocation:target=>ipc.invoke('test:chooseRelocation',target),confirmRelocation:token=>ipc.invoke('test:confirmRelocation',token),cancelRelocation:token=>ipc.invoke('test:cancelRelocation',token)});void 0;`);
    await run(`var statsStore=load(path.join(root,'renderer/state/downloads.ts')).downloadsModel.store, speed=0;
      var updateSpeed=setInterval(()=>statsStore.setState({downloads:[{...${JSON.stringify(d)},downSpeedBps:++speed}]}),20);
      setTimeout(()=>clearInterval(updateSpeed),800);void 0;`);
    await wait(`document.querySelector('.watch-history-card')&&!!button('history.resume')&&!button('history.resume').disabled`);
    assert.ok(libraryLookups <= 2, 'Speed-only ticks must not restart media availability checks');
    if (benchmark || playerLens) {
      const checkLens = playerLens ? require('./fixtures/player-lens.cjs') : require('./fixtures/library-lens.cjs');
      await checkLens({ app, win, run, wait, root });
      assert.deepEqual(rendererErrors, []);
      service.close(); clearTimeout(deadline); app.exit(0);
      return;
    }
    const openActions = async () => {
      await run(`document.querySelector('.media-more').click()`);
      await wait(`!!document.querySelector('[role=menuitem]')`);
    };
    assert.ok((await run(`document.querySelector('.watch-history-meta').textContent`)).includes('0:06'));
    await run(`button('external.title').click()`); await wait(`button('external.open')&&!button('external.open').disabled`);
    await run(`button('common.cancel').click()`); await wait(`!button('external.open')`); assert.equal(await run(`!!current()`), false);
    await run(`button('history.resume').click()`);
    await wait(`current()?.readyState>=3&&current().currentTime>=6`);
    await run(`current().pause();current().currentTime=7;`);
    await wait(`watchStore.watchEntries()[0].position>=7`);
    await run(`playerExternal().click()`); await wait(`!!document.querySelector('.external-player-backdrop')`);
    await run(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
    await wait(`!document.querySelector('.external-player-backdrop')&&!!current()`);
    externalKind = 'mpv';
    await run(`playerExternal().click()`); await wait(`button('external.open')&&!button('external.open').disabled`);
    await run(`button('external.open').click()`); await wait(`!current()&&!document.querySelector('.external-player-backdrop')`);
    assert.equal(externalOpened.length, 1); assert.equal(externalOpened[0].relativePath, 'S01E01.mp4'); assert.ok(externalOpened[0].position >= 7);
    assert(externalOpened[0].session, 'The mpv handoff must pass a history guard');
    assert.equal(await run(`watchStore.watchEntries()[0].position`), 8, 'Closing the old builtin player cannot overwrite mpv history');
    externalKind = 'default';
    await run(`button('history.resume').click()`); await wait(`current()?.readyState>=3`); await run(`current().pause();current().currentTime=7`);
    assert.equal(await run(`calls[0][1]`), 0);
    assert.equal(await run(`calls[0][2].startTime`), 6);
    const countdownCalls = await run(`calls.length`);
    await run(`current().currentTime=14.7;`);
    await wait(`current().currentTime>=14.6&&!current().seeking`);
    await run(`current().dispatchEvent(new Event('ended'));`);
    await wait(`!!document.querySelector('[data-next-countdown]')`);
    await wait(`(()=>{const el=document.querySelector('[data-next-countdown]'),r=el?.getBoundingClientRect();return r?.width>100&&r.height>50&&document.elementFromPoint(r.left+r.width/2,r.top+10)?.closest('[data-next-countdown]')===el})()`);
    assert.equal(await run(`calls.length`), countdownCalls, 'Completed episode shows countdown before requesting another stream');
    assert.ok(await run(`document.querySelector('[data-next-countdown]').getBoundingClientRect().bottom <=
      document.querySelector('.player-stage .pc').getBoundingClientRect().top`), 'Countdown leaves transport controls accessible');
    await new Promise(resolve => setTimeout(resolve, 150));
    fs.writeFileSync(path.join(out, 'next-episode-countdown.png'), (await win.webContents.capturePage()).toPNG());
    await run(`button('player.nextCancel').click()`); await wait(`!document.querySelector('[data-next-countdown]')`);
    await new Promise(resolve => setTimeout(resolve, 8300));
    assert.equal(await run(`calls.length`), countdownCalls, 'Cancellation lasts beyond the real eight-second deadline');
    await run(`current().currentTime=7;current().dispatchEvent(new Event('pause'));`);
    await wait(`Math.abs(current().currentTime-7)<0.1&&!current().seeking`);
    // Source remount must retain the absolute clock, including live transcoding.
    await wait(`!!button('player.audioTracks')`);
    await run(`button('player.audioTracks').click()`);
    await wait(`[...document.querySelectorAll('.player-sub-item')].some(b=>b.textContent.includes('RUS'))`);
    await run(`[...document.querySelectorAll('.player-sub-item')].find(b=>b.textContent.includes('RUS')).click()`);
    await wait(`current()?.readyState>=3&&current().paused&&calls.at(-1)[2].audioTrack===1`);
    assert.ok(Math.abs(await run(`calls.at(-1)[2].startTime`) - 7) < 0.15);
    const callCount = await run(`calls.length`);
    await run(`current().dispatchEvent(new Event('ended'))`);
    await new Promise(r => setTimeout(r, 150));
    assert.equal(await run(`calls.length`), callCount, 'Truncated transcode must not advance to another episode');
    await run(`button('player.detach').click()`);
    await wait(`window.testPopout?.document.querySelector('video')?.readyState>=3`);
    await wait(`current().paused`);
    await run(`testPopout.dispatchEvent(new testPopout.KeyboardEvent('keydown',{code:'Space',key:' '}))`);
    await wait(`!current().paused`);
    await run(`testPopout.dispatchEvent(new testPopout.KeyboardEvent('keydown',{code:'Space',key:' '}))`);
    await wait(`current().paused`);
    await wait(`!testPopout.document.pictureInPictureEnabled || !!button('player.pip',testPopout.document)`);
    await run(`playerExternal(testPopout.document).click()`);
    await wait(`!!testPopout.document.querySelector('.external-player-backdrop')`);
    assert.equal(await run(`!!document.querySelector('.external-player-backdrop')`), false);
    await run(`testPopout.dispatchEvent(new testPopout.KeyboardEvent('keydown',{key:'Escape'}))`);
    await wait(`!testPopout.document.querySelector('.external-player-backdrop')&&!!testPopout.document.querySelector('video')`);
    assert.ok((await run(`watchStore.watchEntries()[0].position`)) >= 6.8);
    await run(`button('player.attach',testPopout.document).click()`);
    await wait(`document.querySelector('video')?.readyState>=3&&document.querySelector('video').paused`);
    await run(`reactRoot.unmount()`);
    await run(`mount()`); await wait(`!!document.querySelector('.media-more')`);
    await openActions();
    const beforeCorrection = await run(`watchStore.watchEntries()[0].position`);
    await run(`button('library.edit').click()`); await wait(`!!document.querySelector('.media-library-editor')`);
    await run(`var titleInput=document.querySelector('.media-library-editor input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(titleInput,'Corrected series');titleInput.dispatchEvent(new Event('input',{bubbles:true}));`);
    await run(`var detailInputs=document.querySelectorAll('.media-library-editor input');for(const [index,value]of [[1,'2'],[2,'3']]){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(detailInputs[index],value);detailInputs[index].dispatchEvent(new Event('input',{bubbles:true}));}`);
    win.setSize(440, 820); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await run(`Array.from(document.querySelectorAll('.media-library-editor input,.um-foot button')).every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1})`), true);
    assert.equal(await run(`document.querySelectorAll('.media-library-editor input[type=number]').length`), 0);
    fs.writeFileSync(path.join(out, 'library-editor-440.png'), (await win.webContents.capturePage()).toPNG());
    await run(`button('common.save').click()`); await wait(`!document.querySelector('.media-library-editor')`);
    assert.deepEqual(await run(`JSON.parse(localStorage.getItem('havvn.mediaLibrary.v1')).items.find(i=>i.manual)?.manual`), {kind:'series',title:'Corrected series',season:2,episode:3});
    assert.equal(await run(`watchStore.watchEntries()[0].position`), beforeCorrection);
    await run(`document.querySelector('[data-library-view=watching]').click()`); await wait(`document.querySelectorAll('.watch-history-card').length===1`);
    await run(`document.querySelector('[data-library-view=completed]').click()`); await wait(`!!document.querySelector('.watch-history-empty')`);
    await run(`document.querySelector('[data-library-view=all]').click()`); await wait(`document.querySelectorAll('.watch-history-card').length===2`);
    await run(`var search=document.querySelector('.media-library-search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'S01E02');search.dispatchEvent(new Event('input',{bubbles:true}));`);
    await wait(`document.querySelectorAll('.watch-history-card').length===1`);
    assert.equal(await run(`document.querySelector('.watch-history-path').textContent`), 'S01E02.mp4');
    await run(`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'no-matching-title');search.dispatchEvent(new Event('input',{bubbles:true}));`);
    await wait(`!!button('library.clearSearch')`);
    await run(`button('library.clearSearch').click()`);
    await wait(`document.querySelectorAll('.watch-history-card').length===2&&document.activeElement===search`);
    await run(`reactRoot.unmount()`);
    win.setSize(1050, 720);
    d = { ...d, id: 'readded', name: 'Renamed series' }; files.reverse();
    await win.loadFile(page); await run(bootstrap); // new renderer realm, persistent position/track choices

    await wait(`!!button('history.resume')&&!button('history.resume').disabled`);
    assert.equal(await run(`document.querySelector('.watch-history-card h2').textContent`), 'Corrected series');
    await run(`document.querySelector('[data-library-view=all]').click()`);
    await wait(`!![...document.querySelectorAll('button')].find(b=>b.textContent===translate('library.restoreHidden')+' (1)')`);
    assert.equal(await run(`document.querySelectorAll('.watch-history-card').length`), 1, 'Hidden cards do not return on a renderer restart');
    await run(`[...document.querySelectorAll('button')].find(b=>b.textContent===translate('library.restoreHidden')+' (1)').click()`);
    await wait(`document.querySelectorAll('.watch-history-card').length===2`);
    await run(`document.querySelector('[data-library-view=continue]').click()`);
    fs.writeFileSync(path.join(out, 'history-1050.png'), (await win.webContents.capturePage()).toPNG());
    await run(`button('history.resume').click()`);
    await wait(`current()?.readyState>=3`);
    assert.equal(await run(`calls.at(-1)[1]`), 1); // path wins over the stale index
    assert.ok((await run(`calls.at(-1)[2].startTime`)) >= 6.8);
    await run(`current().play()`); await run(`playerExternal().click()`);
    await wait(`!!document.querySelector('.external-player-backdrop')&&current()?.paused===true`);
    await run(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
    await wait(`!document.querySelector('.external-player-backdrop')&&current()?.paused===false`);
    await run(`document.querySelector('.player-close').click()`);
    await wait(`!document.querySelector('video')`);
    await openActions();
    await run(`button('history.markWatched').click()`);
    await wait(`!document.querySelector('.watch-history-card')`);
    await run(`document.querySelectorAll('[role=tab]')[1].click()`);
    await wait(`!!button('history.replay')`);
    await openActions();
    await run(`button('history.start').click()`);
    await wait(`current()?.readyState>=3`);
    assert.ok((await run(`calls.at(-1)[2].startTime`)) < 0.2); // default audio may play a frame before the saved track is selected
    await run(`document.querySelector('.player-close').click();reactRoot.unmount();`);
    // Windows releases FFmpeg's input handle shortly after the close IPC arrives.
    await service.stop(d.id);
    const movedDirectory = path.join(out, 'moved'); fs.mkdirSync(movedDirectory); relocationChoice = path.join(movedDirectory, 'renamed.mp4');
    for (let i = 0; i < 20; i++) {
      try { fs.renameSync(source, relocationChoice); break; } catch (error) { if (error.code !== 'EBUSY' || i === 19) throw error; await new Promise(r => setTimeout(r, 50)); }
    }
    await run(`mount()`);
    await wait(`!!document.querySelector('.watch-history-tabs')`);
    await run(`document.querySelector('[data-library-view=all]').click()`);
    await wait(`document.querySelector('.watch-history-card')&&document.querySelector('.media-play').disabled`);
    win.setSize(440, 720);
    await new Promise(r => setTimeout(r, 100));
    assert.ok(await run(`document.documentElement.scrollWidth<=innerWidth`));
    fs.writeFileSync(path.join(out, 'history-440.png'), (await win.webContents.capturePage()).toPNG());
    await run(`button('history.clear').click()`);
    await wait(`watchStore.watchEntries().length===0`);
    assert.ok(await run(`successes.includes(translate('history.cleared'))`), 'A successful clear gets visible feedback');
    assert.ok(await run(`!!document.querySelector('.watch-history-card')`), 'Clearing positions keeps the media index');
    await run(`document.querySelector('[data-library-view=continue]').click()`);
    await wait(`!document.querySelector('.watch-history-card')`);
    await run(`reactRoot.unmount();mount()`);
    await wait(`!!document.querySelector('.watch-history-empty')`);
    assert.equal(await run(`watchStore.watchEntries().length`), 0); assert.equal(streamStarts, 0);
    await run(`document.querySelector('[data-library-view=all]').click()`);
    await wait(`document.querySelectorAll('.watch-history-card').length===2`);
    assert.equal(await run(`JSON.parse(localStorage.getItem('havvn.mediaLibrary.v1')).items.find(i=>i.manual)?.manual.title`), 'Corrected series');
    d = null; await run(`reactRoot.unmount();mount()`); await wait(`!!document.querySelector('.watch-history-tabs')`);
    await run(`document.querySelector('[data-library-view=all]').click()`);
    await wait(`[...document.querySelectorAll('[data-media-availability]')].length===2&&[...document.querySelectorAll('[data-media-availability]')].every(e=>e.dataset.mediaAvailability==='missing')`);
    assert.equal(await run(`[...document.querySelectorAll('.media-play')].every(b=>b.disabled)`), true);
    await run(`watchStore.saveWatch({identity:'abc',downloadId:'test',title:'Test series',path:'S01E01.mp4',fileIndex:0,position:6,duration:15,lastOpened:Date.now(),updatedAt:Date.now(),completed:false},watchStore.beginWatch('abc','S01E01.mp4'));void 0;`);
    await wait(`!!button('history.start')`);
    assert.equal(await run(`button('history.start').disabled`), true, 'An unavailable file cannot reset the saved position');
    assert.equal(await run(`watchStore.watchEntries()[0].position`), 6);
    await run(`Object.assign(window.api.historyPlayback,{relocations:()=>ipc.invoke('test:relocations'),chooseRelocation:target=>ipc.invoke('test:chooseRelocation',target),confirmRelocation:token=>ipc.invoke('test:confirmRelocation',token),cancelRelocation:token=>ipc.invoke('test:cancelRelocation',token)});void 0;`);
    await run(`[...document.querySelectorAll('.watch-history-card')].find(card=>card.textContent.includes('S01E01')).querySelector('[data-relocate-media]').click()`);
    await wait(`!!button('library.relocate.chooseFile')`); await run(`button('library.relocate.chooseFile').click()`);
    await wait(`!!document.querySelector('.media-relocation-review')`);
    assert.equal(await run(`button('library.relocate.linkResume').disabled`), true, 'File selection alone cannot change the binding');
    fs.writeFileSync(path.join(out, 'media-relocation-review.png'), (await win.webContents.capturePage()).toPNG());
    await run(`document.querySelector('.media-relocation-review input').click()`); await run(`button('library.relocate.linkResume').click()`);
    await wait(`current()?.readyState>=3&&current().currentTime>=6`);
    assert.equal(await run(`watchStore.watchEntries().find(e=>e.path==='S01E01.mp4').identity`), 'abc', 'Relocation preserves the original history identity even without the torrent row');
    assert.equal(streamStarts, 0, 'Relocation never starts torrent streaming');
    await run(`reactRoot.unmount()`);
    d = { id:'readded',infoHash:'abc',name:'Test series',status:'paused',progress:1,savePath:out,peers:0 };
    await run(`var Playback=load(path.join(root,'renderer/components/StreamPlayerModal.tsx')).StreamPlayerModal;reactRoot=ReactDOM.createRoot(document.getElementById('root'));reactRoot.render(React.createElement(Playback,{downloadId:'readded',downloadName:'Series',historyPlayback:true,historyIdentity:'abc',initialFilePath:'S01E01.mp4',onClose:()=>{}}));`);
    await wait(`current()?.readyState>=3&&!!button('player.audioTracks')`);
    await run(`button('player.audioTracks').click()`); await wait(`!!button('player.audioDefault')`);
    await run(`button('player.audioDefault').click()`);
    await wait(`current()?.readyState>=3&&calls.at(-1)[2].transcode===false`);
    await run(`current().pause();current().currentTime=14.7;`);
    await wait(`current().currentTime>=14.6&&!current().seeking`);
    await run(`current().dispatchEvent(new Event('ended'));`);
    await wait(`!!document.querySelector('[data-next-countdown]')`);
    await run(`button('player.nextNow').click()`);
    await wait(`current()?.readyState>=3&&calls.at(-1)[1]===0`);
    await run(`current().pause();current().currentTime=14.7;`);
    await wait(`current().currentTime>=14.6&&!current().seeking`);
    await run(`current().dispatchEvent(new Event('ended'));`);
    await new Promise(resolve => setTimeout(resolve,300));
    assert.equal(await run(`!!document.querySelector('[data-next-countdown]')`), false, 'Last episode has no countdown or wrap-around');
    await run(`reactRoot.unmount()`);
    await run(`watchStore.saveWatch({identity:'abc',downloadId:'readded',title:'Test series',path:'S01E01.mp4',fileIndex:1,position:6,duration:15,lastOpened:Date.now(),updatedAt:Date.now(),completed:false},watchStore.beginWatch('abc','S01E01.mp4'));reactRoot=ReactDOM.createRoot(document.getElementById('root'));reactRoot.render(React.createElement(Playback,{downloadId:'readded',downloadName:'Series',historyPlayback:true,historyIdentity:'abc',initialFilePath:'S01E01.mp4',onClose:()=>{}}));`);
    await wait(`current()?.readyState>=3&&calls.at(-1)[1]===1&&calls.at(-1)[2].transcode===false`);
    await run(`current().pause();current().currentTime=14.7;`); await wait(`current().currentTime>=14.6&&!current().seeking`);
    const beforeAutomatic = await run(`calls.length`);
    await run(`current().dispatchEvent(new Event('ended'));`); await wait(`!!document.querySelector('[data-next-countdown]')`);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await run(`calls.length`), beforeAutomatic, 'Automatic transition waits for its deadline');
    await wait(`calls.length>${beforeAutomatic}&&calls.at(-1)[1]===0&&current()?.readyState>=3`);
    await run(`reactRoot.unmount()`);
    assert.deepEqual(rendererErrors, [], 'No errors from the actual player and history surfaces');
    fs.writeFileSync(path.join(out, 'acceptance.json'), JSON.stringify({passed:true,checkedAt:new Date().toISOString(),streamStarts,
      scope:'One Windows PC, private Electron profile and real generated media; no user downloads or external metadata',
      checks:['legacy-position-migration','builtin-resume-and-tracks','external-handoff-and-cancel','popout-controls','renderer-restart','readd-and-index-reorder','manual-title-season-episode','manual-edit-keeps-position','four-library-views-and-search','hide-persists-across-restart-and-restore','missing-file-disabled','unavailable-file-cannot-reset-position','clear-positions-keeps-index-and-classification','removed-source-unavailable','layout-1050-440-and-editor-without-native-spinners','completed-episode-countdown','cancel-persists-beyond-eight-seconds','truncated-transcode-no-advance','native-relocation-requires-confirmation','relocation-resumes-original-identity-and-time-without-torrent','next-now-and-no-last-episode-wrap','automatic-transition-after-real-deadline','no-renderer-errors'].map(id=>({id,passed:true}))},null,2));
    console.log('PASS watch history: migration, renderer restart, resume, paused local file, tracks, popout, external handoff/pause/cancel/Escape in both windows, truncated end, re-add/index/name, watched/start, missing file, clear, 1050/440 layout; screenshots: ' + out);
    service.close(); clearTimeout(deadline); app.exit(0);
  }).catch(error => { console.error(error); service?.close(); clearTimeout(deadline); app.exit(1); });
}
