// Actual React controls and Electron desktop capture, using an isolated profile
// and only an owned synthetic window. No user's screen or microphone is captured.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', error => { console.error(error); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, desktopCapturer } = require('electron');
  const { pathToFileURL } = require('node:url');
  const root = path.resolve(__dirname, '..'), out = path.resolve(root, process.env.HAVVN_SCREEN_SHARE_ARTIFACTS || 'artifacts/screen-share-settings-20261031');
  fs.mkdirSync(out, { recursive: true });
  app.setPath('userData', fs.mkdtempSync(path.join(out, 'profile-')));
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  const windows = [], result = { runtime: process.versions.electron, ui: [], capture: [], microphoneUsed: false, captureSource: 'owned synthetic window only' };
  const deadline = setTimeout(() => { console.error('Screen settings smoke deadline'); app.exit(1); }, 60000);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  app.whenReady().then(async () => {
    const styles = ['renderer/styles/variables.css', 'renderer/styles/base.css', 'renderer/styles/components.css', 'renderer/styles/layout.css', 'renderer/components/Modal.css', 'renderer/components/Select.css', 'renderer/components/ScreenShare.css', 'renderer/components/ScreenQualitySettings.css', 'renderer/styles/appearance.css'];
    const css = require('./smoke-ui-fonts.cjs')(root) + styles.map(file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^@import[^;]+;/gm, '')).join('\n');
    const page = path.join(out, 'ui.html');
    fs.writeFileSync(page, '<html lang="ru" data-theme="dark"><meta charset="utf-8"><style>' + css + '</style><div id="root"></div></html>');
    const win = new BrowserWindow({ show: false, width: 900, height: 820, useContentSize: true, webPreferences: { nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    windows.push(win);
    win.webContents.on('console-message', details => { if (details.level === 'error') console.error(details.message); });
    await win.loadFile(page);
    const run = code => win.webContents.executeJavaScript(`try { ${code} } catch (e) { console.error(e.stack || String(e)); throw e; }`);
    await run(`var root=${JSON.stringify(root)},fs=require('node:fs'),path=require('node:path'),pr=require('node:module').createRequire(path.join(root,'package.json')),ts=pr('typescript'),React=pr('react'),dom=pr('react-dom'),createRoot=pr('react-dom/client').createRoot,cache={};
      var language='ru',dict=JSON.parse(fs.readFileSync(path.join(root,'renderer/i18n/ru.json'))),selectedCalls=[],closeCalls=0,sourceFailure=false,sourceCalls=0,previewJobs=[],launchJobs=[];
      var sources=[{id:'screen:1:0',name:'Основной экран · 2560 × 1440',display:true,systemAudioSupported:true},
        {id:'window:12:0',name:'Документы Havvn — демонстрация выбора источника',display:false,systemAudioSupported:true},
        {id:'window:13:0',name:'Архив проекта',display:false,systemAudioSupported:false}];
      var snapshotCanvas=document.createElement('canvas');snapshotCanvas.width=256;snapshotCanvas.height=144;
      var snapshotCtx=snapshotCanvas.getContext('2d');snapshotCtx.fillStyle='#192e43';snapshotCtx.fillRect(0,0,256,144);
      snapshotCtx.fillStyle='#87dbcf';snapshotCtx.fillRect(14,14,228,22);snapshotCtx.font='bold 14px sans-serif';snapshotCtx.fillText('Документы Havvn',18,60);
      for(let y=78;y<132;y+=13){snapshotCtx.fillStyle='#49687e';snapshotCtx.fillRect(18,y,204-y/2,4);}
      var snapshot=snapshotCanvas.toDataURL();
      window.api={rooms:{screen:{
        sources:async()=>{sourceCalls++;if(sourceFailure)throw Error('fixture sources failure');return sources;},
        previewSource:id=>new Promise((resolve,reject)=>previewJobs.push({id,resolve,reject})),
      }}};
      function load(file){if(cache[file])return cache[file].exports;var m={exports:{}};cache[file]=m;var js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
        new Function('require','module','exports',js)(name=>{if(name.endsWith('.css'))return {};if(name.includes('i18nContext'))return {useTranslation:()=>({t:key=>dict[key]||key,language})};if(name.includes('hostToast'))return {useHostToast:()=>({error:()=>{}})};if(name.startsWith('.')){var base=path.resolve(path.dirname(file),name);if(name.endsWith('.json'))return pr(base);for(var ext of ['.ts','.tsx'])if(fs.existsSync(base+ext))return load(base+ext);throw Error('Missing fixture module '+base);}return pr(name);},m,m.exports);return m.exports;}
      var Picker=load(path.join(root,'renderer/components/ScreenShare.tsx')).ScreenSourcePicker,tree;
      function mount(){if(tree)dom.flushSync(()=>tree.unmount());tree=createRoot(document.querySelector('#root'));dom.flushSync(()=>tree.render(React.createElement(Picker,{onClose:()=>closeCalls++,onPick:(...args)=>{selectedCalls.push(args);return new Promise((resolve,reject)=>launchJobs.push({resolve,reject}));},bitrateLimitKbps:2500})));}
      function setLanguage(value){language=value;dict=JSON.parse(fs.readFileSync(path.join(root,'renderer/i18n/'+value+'.json')));document.documentElement.lang=value;}
      function choose(index,value){dom.flushSync(()=>document.querySelectorAll('[role=combobox]')[index].click());var option=[...document.querySelectorAll('[role=option]')].find(el=>el.textContent===value);if(!option)throw Error('Missing option '+value);dom.flushSync(()=>option.click());}
      function click(selector,index=0){dom.flushSync(()=>document.querySelectorAll(selector)[index].click());}
      function lens(){var palette=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json')));for(const [key,value] of Object.entries(palette.dark))document.documentElement.style.setProperty(key,value);
        var preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;load(path.join(root,'renderer/utils/appearance.ts')).paintAppearance({...preset,motion:false,background:'aurora'});}
      mount();true;`);
    for (const language of ['ru', 'en']) for (const width of [320, 640, 900]) {
      win.setContentSize(width, width === 320 ? 460 : 820);
      await run(`setLanguage('${language}');mount();true;`); await pause(200);
      const geometry = await run(`(()=>{const dialog=document.querySelector('[role=dialog]'),r=dialog.getBoundingClientRect(),start=document.querySelector('.ssp-start'),b=start.getBoundingClientRect();
        return {inside:r.left>=-1&&r.right<=innerWidth+1&&b.bottom<=innerHeight+1&&b.height>=38,selectors:document.querySelectorAll('[role=combobox]').length,startDisabled:start.disabled,overflow:dialog.scrollWidth>dialog.clientWidth+1};})()`);
      assert(geometry.inside && !geometry.overflow && geometry.selectors === 3 && geometry.startDisabled, JSON.stringify(geometry));
      result.ui.push({ language, width, ...geometry });
      if (language === 'ru' && width === 900) fs.writeFileSync(path.join(out, 'picker-ru.png'), (await win.webContents.capturePage()).toPNG());
      if (language === 'en' && width === 320) fs.writeFileSync(path.join(out, 'picker-en-narrow.png'), (await win.webContents.capturePage()).toPNG());
    }
    await run(`choose(0,'720p');true;`); await pause(100);
    await run(`choose(1,'60 FPS');true;`); await pause(100);
    await run(`choose(2,'1 '+dict['rooms.screen.mbps']);true;`); await pause(100);
    await run(`click('.ssp-kinds button',1);click('.ssp-tile');click('.ssp-audio input');true;`); await pause(100);
    assert.equal(await run(`previewJobs.length===0 && !document.querySelector('.ssp-thumb, .ssp-dialog video')
      && document.querySelector('.ssp-sound-state').textContent===dict['rooms.screen.audioOn']`), true);
    await run("click('.ssp-preview-btn');click('.ssp-preview-btn');true;");
    assert.deepEqual(await run('previewJobs.map(job=>job.id)'), ['window:12:0']);
    await run("click('.ssp-tile',1);previewJobs[0].resolve(snapshot);true;"); await pause(80);
    assert.equal(await run("!document.querySelector('.ssp-thumb')&&document.querySelector('.ssp-audio input').disabled"), true);
    await run("click('.ssp-tile');click('.ssp-audio input');click('.ssp-preview-btn');previewJobs[1].resolve(snapshot);true;"); await pause(90);
    assert.equal(await run("document.querySelector('.ssp-thumb').naturalWidth===256"), true);
    await run("click('.ssp-start');click('.ssp-start');true;"); await pause(80);
    assert.deepEqual(await run('selectedCalls'), [['window:12:0', true, { height: 720, fps: 60, bitrateKbps: 1000 }]]);
    assert.deepEqual(await run("({start:document.querySelector('.ssp-start').disabled,close:document.querySelector('.um-x').disabled,closeCalls})"), { start: true, close: true, closeCalls: 0 });
    await run("launchJobs[0].reject(Error('Fixture launch failure'));true;"); await pause(90);
    assert.equal(await run("!!document.querySelector('.ssp-start-error[role=alert]')&&!document.querySelector('.ssp-start').disabled"), true);
    await run("click('.ssp-start');launchJobs[1].resolve();true;"); await pause(90);
    assert.equal(await run('selectedCalls.length===2&&closeCalls===1'), true);
    result.selectionReachesStartCallback = true;
    await run('mount();true;'); await pause(150);
    assert.deepEqual(await run(`[...document.querySelectorAll('[role=combobox]')].map(el=>el.textContent.trim())`), ['720p', '60 FPS', '1 Mbit/s']);
    assert.equal(await run('document.querySelector(".ssp-audio input").checked'), false);
    result.qualityRememberedAndAudioOptInReset = true;
    await run(`sources=sources.map(s=>({...s,systemAudioSupported:false}));mount();true;`); await pause(150);
    await run("click('.ssp-tile');true;");
    assert.equal(await run('document.querySelector(".ssp-audio input").disabled'), true);
    result.linuxAudioToggleDisabled = true;
    await run(`document.querySelector('.ssp-tile').click();true;`); await pause(100);
    await run(`sources=[];document.querySelector('.ssp-refresh').click();true;`); await pause(150);
    assert.equal(await run('document.querySelector(".ssp-footer .btn").disabled'), true);
    result.removedSourceCannotStart = true;
    await run(`sourceFailure=true;document.querySelector('.ssp-refresh').click();true;`); await pause(150);
    assert.equal(await run('!!document.querySelector(".ssp-error[role=alert]")'), true);
    result.sourceErrorShown = true;

    win.setContentSize(320, 520); await pause(100);
    await run(`sourceFailure=false; setLanguage('ru'); lens();
      sources=[{id:'window:2:0',name:'Документы Havvn — окно проекта',display:false,systemAudioSupported:true},
        {id:'window:3:0',name:'Заметки к выпуску',display:false,systemAudioSupported:true}];mount();true;`);
    await pause(150);
    await run(`click('.ssp-tile');click('.ssp-audio input');click('.ssp-preview-btn');previewJobs.at(-1).resolve(snapshot);true;`);
    await pause(150);
    const idle = await run(`({sources:sourceCalls, previews:previewJobs.length, filter:['.ssp-dialog','.um-backdrop'].map(s=>getComputedStyle(document.querySelector(s)).backdropFilter), images:document.querySelectorAll('.ssp-thumb').length, video:document.querySelectorAll('.ssp-dialog video').length})`);
    app.getAppMetrics(); await pause(1500);
    const cpu = app.getAppMetrics().reduce((sum, proc) => sum + proc.cpu.percentCPUUsage, 0);
    assert.deepEqual(await run('({sources:sourceCalls,previews:previewJobs.length})'), { sources: idle.sources, previews: idle.previews });
    assert.deepEqual(idle.filter, ['none', 'none']);
    assert.equal(idle.images, 1); assert.equal(idle.video, 0);
    assert.equal(await run(`(()=>{const b=document.querySelector('.ssp-start').getBoundingClientRect();return b.bottom<=innerHeight && b.width>=250 && !document.querySelector('.ssp-dialog .glass-refraction');})()`), true);
    result.snapshotIdle = { count: idle.images, repeatedRequests: 0, cpu: +cpu.toFixed(2) };
    win.webContents.invalidate(); await pause(150);
    fs.writeFileSync(path.join(out, 'picker-ru-narrow-preview.png'), (await win.webContents.capturePage()).toPNG());
    await run(`[...document.querySelectorAll('.screen-quality-presets button')].find(button=>button.textContent===dict['rooms.screen.preset.economy']).click();true;`);
    await pause(120);
    assert.equal(await run(`document.querySelector('[data-screen-quality-summary]').textContent.includes('480p · 15 FPS · 750')
      && document.querySelectorAll('[role=combobox]')[2].textContent.trim().startsWith('0,75')
      && document.querySelector('.ssp-audio input').checked`), true);
    await run("document.querySelector('.screen-quality-settings').scrollIntoView({block:'start'});true;");
    win.webContents.invalidate(); await pause(150);
    fs.writeFileSync(path.join(out, 'picker-ru-economy.png'), (await win.webContents.capturePage()).toPNG());

    // Capture only our own visible fixture, through the actual room engine policy.
    const title = 'Havvn owned quality fixture';
    const fixture = new BrowserWindow({ width: 1100, height: 750, show: true, focusable: false, skipTaskbar: true, title, webPreferences: { sandbox: true } });
    windows.push(fixture);
    await fixture.loadURL('data:text/html,' + encodeURIComponent('<title>' + title + '</title><style>@keyframes slide{to{transform:translateX(600px)}}i{display:block;width:60px;height:60px;background:#67e1d5;animation:slide 2s linear infinite}</style><body style="background:#16324f;color:white;font:32px sans-serif">Havvn synthetic capture quality<i></i></body>'));
    const source = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })).find(s => s.name === title);
    assert(source, 'owned fixture must be capturable');
    const engine = new BrowserWindow({ show: false, webPreferences: { partition: 'quality-capture-fixture', sandbox: true, contextIsolation: true } });
    windows.push(engine);
    const enginePage = path.join(root, 'dist/electron/electron/sharing/room-engine.html');
    require(path.join(root, 'dist/electron/electron/sharing/room-engine-policy.js')).installRoomEnginePolicy(engine, pathToFileURL(enginePage).href, () => ({ audio: false, video: true }));
    await engine.loadFile(enginePage);
    const quality = require(path.join(root, 'dist/electron/shared/screen-share.js'));
    const voiceSource = fs.readFileSync(path.join(root, 'electron/sharing/room-voice.ts'), 'utf8');
    const begin = voiceSource.indexOf('async function applyShareCaps('), end = voiceSource.indexOf('// Voice-link quality poll', begin);
    assert(begin >= 0 && end > begin);
    const applyCaps = require('typescript').transpileModule(voiceSource.slice(begin, end), { compilerOptions: { target: require('typescript').ScriptTarget.ES2022 } }).outputText;
    for (const options of [quality.SCREEN_SHARE_PRESETS.economy, { height: 1080, fps: 60, bitrateKbps: 5000 }]) {
      const video = quality.screenCaptureVideo(source.id, options);
      const actual = await engine.webContents.executeJavaScript(`(async()=>{${applyCaps}
        const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:${JSON.stringify(video)}}),track=stream.getVideoTracks()[0],pc=new RTCPeerConnection({iceServers:[]});
        try{const sender=pc.addTrack(track,stream);await pc.setLocalDescription();let failed=false;await applyShareCaps(sender,${options.bitrateKbps * 1000},${options.fps},()=>failed=true);return {capture:track.getSettings(),encodings:sender.getParameters().encodings,capFailed:failed};}
        finally{pc.close();stream.getTracks().forEach(track=>track.stop());}})()`);
      assert(!actual.capFailed, JSON.stringify(actual));
      assert(actual.capture.width <= video.mandatory.maxWidth && actual.capture.height <= options.height, JSON.stringify(actual));
      assert(actual.capture.frameRate <= options.fps + 0.1, JSON.stringify(actual));
      assert.equal(actual.encodings[0].maxFramerate, options.fps);
      assert.equal(actual.encodings[0].maxBitrate, options.bitrateKbps * 1000);
      result.capture.push({ requested: options, actual });
    }
    const economy = quality.SCREEN_SHARE_PRESETS.economy;
    const videoPreset = quality.SCREEN_SHARE_PRESETS.video;
    const changes = [videoPreset, economy].map(preset => ({
      constraints: quality.screenTrackConstraints(preset), bitrate: preset.bitrateKbps * 1000, fps: preset.fps,
    }));
    result.liveQuality = await engine.webContents.executeJavaScript(`(async () => {
      ${applyCaps}
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: ${JSON.stringify(quality.screenCaptureVideo(source.id, economy))} });
      const track = stream.getVideoTracks()[0], senderPeer = new RTCPeerConnection({iceServers: []}), receiverPeer = new RTCPeerConnection({iceServers: []});
      const display = document.createElement('video'); display.muted = true; display.autoplay = true; display.playsInline = true; document.body.append(display);
      const waitFor = async (label, condition) => {
        const deadline = Date.now() + 7000;
        while (!condition()) {
          if (Date.now() >= deadline) throw Error(label);
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      };
      const queued = new Map([[senderPeer, []], [receiverPeer, []]]);
      function route(from, to) {
        from.onicecandidate = ({candidate}) => {
          if (candidate) {
            if (to.remoteDescription) void to.addIceCandidate(candidate).catch(() => {});
            else queued.get(to).push(candidate);
          }
        };
      }
      route(senderPeer, receiverPeer); route(receiverPeer, senderPeer);
      receiverPeer.ontrack = event => { display.srcObject = event.streams[0]; void display.play().catch(() => {}); };
      let negotiations = 0;
      senderPeer.onnegotiationneeded = () => { negotiations++; };
      const sender = senderPeer.addTrack(track, stream);
      try {
        await senderPeer.setLocalDescription();
        await receiverPeer.setRemoteDescription(senderPeer.localDescription);
        for (const candidate of queued.get(receiverPeer).splice(0)) await receiverPeer.addIceCandidate(candidate);
        await receiverPeer.setLocalDescription();
        await senderPeer.setRemoteDescription(receiverPeer.localDescription);
        for (const candidate of queued.get(senderPeer).splice(0)) await senderPeer.addIceCandidate(candidate);
        await waitFor('Native loopback did not start', () => senderPeer.connectionState === 'connected' && receiverPeer.connectionState === 'connected'
          && display.getVideoPlaybackQuality().totalVideoFrames > 2);
        const streamAtStart = display.srcObject, receiverTrack = streamAtStart.getVideoTracks()[0], before = track.getSettings(), negotiationBaseline = negotiations;
        const reports = [];
        for (const change of ${JSON.stringify(changes)}) {
          const previousFrames = display.getVideoPlaybackQuality().totalVideoFrames;
          await track.applyConstraints(change.constraints);
          let capFailed = false; await applyShareCaps(sender, change.bitrate, change.fps, () => { capFailed = true; });
          await waitFor('The stream stopped delivering frames after a quality change', () => display.getVideoPlaybackQuality().totalVideoFrames > previousFrames + 2);
          const { height, frameRate } = track.getSettings(), caps = sender.getParameters().encodings[0];
          reports.push({ height, frameRate, bitrate: caps.maxBitrate, fpsCap: caps.maxFramerate, capFailed,
            sameMedia: display.srcObject === streamAtStart && streamAtStart.getVideoTracks()[0] === receiverTrack && sender.track === track,
            connected: senderPeer.connectionState === 'connected' && receiverPeer.connectionState === 'connected',
            renegotiated: negotiations !== negotiationBaseline,
          });
        }
        return { initial: { height: before.height, frameRate: before.frameRate }, changes: reports };
      } finally { senderPeer.close(); receiverPeer.close(); stream.getTracks().forEach(item => item.stop()); display.remove(); }
    })()`);
    const live = result.liveQuality;
    assert(live.initial.height <= 480 && live.initial.frameRate <= 15.1, JSON.stringify(live));
    assert(live.changes[0].height > live.initial.height && live.changes[0].height <= 720 && live.changes[0].frameRate <= 60.1, JSON.stringify(live));
    assert(live.changes[1].height <= 480 && live.changes[1].frameRate <= 15.1, JSON.stringify(live));
    for (const [index, report] of live.changes.entries()) {
      assert(report.connected && report.sameMedia && !report.renegotiated && !report.capFailed, JSON.stringify(live));
      assert.equal(report.bitrate, changes[index].bitrate);
      assert.equal(report.fpsCap, changes[index].fps);
    }
    result.status = 'passed';
  }).catch(error => { console.error(error); result.status = 'failed'; result.error = String(error); }).finally(() => {
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    clearTimeout(deadline);
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2)); app.exit(result.status === 'passed' ? 0 : 1);
  });
}
