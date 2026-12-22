// Native Acrylic and real React controls; an isolated, synthetic local profile.
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', error => { console.error(error); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
  const root = path.resolve(__dirname, '..'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'havvn-appearance-'));
  const evidence = path.join(root, 'dist/windows11-glass'); fs.mkdirSync(evidence, { recursive: true });
  const recordReview = process.argv.includes('--lens-review') ? require('./fixtures/lens-review-output.cjs') : null;
  app.setPath('userData', path.join(out, 'profile'));
  const deadline = setTimeout(() => { console.error('Appearance test deadline'); app.exit(1); }, 120000);
  app.whenReady().then(async () => {
    const { WindowMaterial } = require(path.join(root, 'dist/electron/electron/utils/window-material.js'));
    const { supportsAcrylic } = require(path.join(root, 'dist/electron/shared/appearance.js'));
    const supported = supportsAcrylic(process.platform, os.release()), material = new WindowMaterial(supported);
    let readBackdrop;
    if (supported) {
      const dwm = require('koffi').load('dwmapi.dll');
      const getAttribute = dwm.func('long __stdcall DwmGetWindowAttribute(uintptr_t hwnd, uint32_t attribute, _Out_ int *value, uint32_t size)');
      readBackdrop = window => {
        const handle = window.getNativeWindowHandle(), value = [0];
        const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
        assert.equal(getAttribute(hwnd, 38, value, 4), 0, 'DWM backdrop query failed'); return value[0];
      };
    }
    const win = new BrowserWindow({ show: false, frame: false, width: 1100, height: 920,
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
    material.register(win);
    ipcMain.handle('fixture:acrylic:get', () => material.status());
    ipcMain.handle('fixture:acrylic:set', (_event, enabled, mode) => { assert.equal(typeof enabled, 'boolean');
      fs.writeFileSync(path.join(out, 'native.json'), JSON.stringify({ enabled, material: mode })); return material.setEnabled(enabled, mode); });
    win.webContents.setWindowOpenHandler(({ url, frameName }) => url === 'about:blank' && frameName === 'appearance-fixture'
      ? { action: 'allow', overrideBrowserWindowOptions: { show: false, frame: false, width: 430, height: 600, webPreferences: { backgroundThrottling: false } } } : { action: 'deny' });
    let detached;
    win.webContents.on('did-create-window', child => { detached = child; material.register(child); });
    const css = ['renderer/styles/variables.css','renderer/styles/base.css','renderer/styles/components.css','renderer/styles/layout.css',
      'renderer/styles/appearance-scenes.css','renderer/styles/appearance.css','renderer/components/Modal.css','renderer/components/AddDownloadsModal.css','renderer/components/Select.css','renderer/components/Toggle.css',
      'renderer/pages/settings/controls.css','renderer/pages/settings/shell.css','renderer/components/GlassControls.css','renderer/components/ThemeEditor.css',
      'renderer/components/PlayerControls.css','renderer/components/StreamPlayerModal.css','renderer/components/ContextMenu.css','renderer/pages/SearchPage.css']
      .map(p => fs.readFileSync(path.join(root,p),'utf8').replace(/^@import[^;]+;/gm,'')).join('\n');
    const html = path.join(out, 'appearance.html');
    fs.writeFileSync(html, `<html data-theme=dark><style>${css}\n*{animation:none!important}html:not([data-test-transitions]) *,html:not([data-test-transitions]) *::before,html:not([data-test-transitions]) *::after{transition:none!important}.fixture-main{padding:18px;overflow:auto}.sidebar{padding:24px}.stg-main{min-height:0}.popout-root{overflow:auto!important;padding:16px}@media(max-width:600px){.sidebar{display:none}.fixture-main{padding:12px}}</style><div id=root></div></html>`);
    await win.loadFile(html);
    const errors=[]; win.webContents.on('console-message', details => { if(details.level==='error') { errors.push(details.message); console.error('Renderer:',details.message); } });
    const run = async code => { try { return await win.webContents.executeJavaScript(code); } catch(error) { console.error('Failed UI step:',code.slice(0,200)); throw error; } };
    await run(`
      var root=${JSON.stringify(root)},fs=require('node:fs'),path=require('node:path'),ts=require(path.join(root,'node_modules/typescript'));
      var React=require(path.join(root,'node_modules/react')),ReactDOM=require(path.join(root,'node_modules/react-dom/client')),flush=require(path.join(root,'node_modules/react-dom')).flushSync;
      var dict=JSON.parse(fs.readFileSync(path.join(root,'renderer/i18n/ru.json'),'utf8')),t=k=>dict[k]||k,cache={};
      function load(p){if(cache[p])return cache[p].exports;var m={exports:{}};cache[p]=m;
        var js=ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
        new Function('require','module','exports',js)(s=>{
          if(s.endsWith('.css'))return {};if(s.includes('i18nContext'))return {useTranslation:()=>({t,language:'ru'})};
          if(s==='../../../components'||s==='../../components')return Object.assign({},...['Button','Icon','Select','Toggle'].map(n=>load(path.join(root,'renderer/components/'+n+'.tsx'))));
          if(s.startsWith('.')){var q=path.resolve(path.dirname(p),s);if(s.endsWith('.json'))return require(q);for(var ext of ['.tsx','.ts'])if(fs.existsSync(q+ext))return load(q+ext);throw Error(q);}
          return require(s.startsWith('node:')?s:path.join(root,'node_modules',s));
        },m,m.exports);return m.exports;}
      localStorage.setItem('language','ru');load(path.join(root,'renderer/utils/error-messages.ts')).registerErrorTranslations('ru',dict);
      var ipc=require('electron').ipcRenderer;window.api={appearance:{getAcrylic:()=>ipc.invoke('fixture:acrylic:get'),setAcrylic:(v,m)=>ipc.invoke('fixture:acrylic:set',v,m),onAcrylicChanged:()=>()=>{}}};
      var appearance=load(path.join(root,'renderer/utils/appearance.ts')),shared=load(path.join(root,'shared/appearance.ts'));
      var stop=appearance.bootAppearance(),Panel=load(path.join(root,'renderer/pages/settings/sections/AppearancePanel.tsx')).AppearancePanel;
      var ThemeContext=load(path.join(root,'renderer/components/ThemeEditorContext.tsx')),Glass=load(path.join(root,'renderer/components/GlassControls.tsx')).GlassControls;
      var Refraction=load(path.join(root,'renderer/components/GlassRefraction.tsx')).GlassRefraction;
      function GlassFixture(){var [prefs,setPrefs]=React.useState(appearance.readAppearance);React.useEffect(()=>{var sync=()=>setPrefs(appearance.readAppearance());window.addEventListener(appearance.APPEARANCE_EVENT,sync);return()=>window.removeEventListener(appearance.APPEARANCE_EVENT,sync);},[]);return React.createElement(Glass,{value:shared.getThemeGlass(prefs),onChange:glass=>appearance.saveAppearance({...appearance.readAppearance(),...glass})});}
      var mounted=ReactDOM.createRoot(document.getElementById('root')),popout;
      function View(){popout=load(path.join(root,'renderer/utils/popout.ts')).usePopout('appearance-fixture','Havvn glass');return React.createElement('div',{className:'app-shell'},
        React.createElement('div',{className:'titlebar'},'Havvn'),React.createElement('div',{className:'app-container'},
        React.createElement('aside',{className:'sidebar'},'Havvn — test navigation'),React.createElement('main',{className:'main-content fixture-main stg-main'},React.createElement(ThemeContext.ThemeEditorProvider,null,React.createElement(GlassFixture),React.createElement(Panel,{onProfileApplied:()=>{}})))),
        popout.portal(React.createElement('section',{className:'stg-card'},React.createElement('div',{className:'stg-card-b'},'Detached glass'))));}
      flush(()=>mounted.render(React.createElement(View)));
      window.button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
      window.glassPreset=key=>[...document.querySelectorAll('.glass-controls .ap-presets button')].find(b=>b.textContent.trim()===t('appearance.preset.'+key));
      window.switchFor=key=>document.querySelector('[aria-label='+JSON.stringify(t(key))+']');
      window.setInput=(selector,value)=>{var el=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));};
      true;
    `);
    const wait = () => new Promise(resolve => setTimeout(resolve, 180)); await wait();
    const pollForMain = async (condition, label) => {
      for (let attempt = 0; attempt < 35; attempt++) {
        if (await run(condition)) return;
        await wait();
      }
      assert.fail(label);
    };
    assert.equal(await run(`document.documentElement.dataset.material`),'solid');
    assert.equal(await run(`switchFor('appearance.nativeMaterial')===null`),true,'material choice stays hidden while native glass is off');
    await run(`button(t('appearance.lensWithBackground')).click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'lens');
    assert.equal(await run(`appearance.readAppearance().background`),'living');
    assert.equal(await run(`getComputedStyle(document.body,'::before').animationName`),'ap-background-drift');
    assert.match(await run(`getComputedStyle(document.body,'::before').backgroundImage`), /radial-gradient/, 'the scene collection must not mask the living background');
    assert.equal(await run(`document.querySelectorAll('.titlebar feOffset').length`),0,'the title bar has no spectral rim');
    assert.equal(await run(`document.querySelectorAll('.ap-preview-surface feOffset').length`),2,'the material preview shares the rim');
    await run(`var settingsCard=document.querySelector('.stg-card');
      var settingSwitch=switchFor('appearance.acrylic');
      settingSwitch.scrollIntoView({block:'center'});`);
    await pollForMain(`!!settingsCard.querySelector(':scope > .glass-refraction feOffset')`, 'settings card catches the shared rim');
    assert.equal(await run(`getComputedStyle(settingSwitch).borderRadius`),'99px');
    await pollForMain(`settingSwitch.querySelectorAll('.toggle-slider feOffset').length === 2`, 'thumb uses the shared spectral rim');
    assert.match(await run(`getComputedStyle(settingSwitch.querySelector('.toggle-slider > .glass-refraction')).backdropFilter`), /url\(/);
    const switchPaint = await run(`(() => {
      const style = document.documentElement.style, thumb = settingSwitch.querySelector('.toggle-slider');
      const glass = thumb.querySelector('feFlood[result="tonePlate"]');
      const palette = ['--color-bg-secondary','--color-accent-primary','--color-text-primary','--color-text-on-accent'];
      const before = palette.map(key => [style.getPropertyValue(key),style.getPropertyPriority(key)]);
      const active = settingSwitch.classList.contains('active');
      const canvas = document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      const measure = colors => {
        palette.forEach((key,index) => style.setProperty(key,colors[index]));
        canvas.clearRect(0,0,1,1);
        canvas.fillStyle = getComputedStyle(glass).floodColor;
        canvas.fillRect(0,0,1,1);
        return [...canvas.getImageData(0,0,1,1).data].slice(0,3);
      };
      try {
        settingSwitch.classList.remove('active');
        const red = measure(['#1c0e16','#ff6475','#fff1ec','#260711']);
        const blue = measure(['#0b2441','#4ecaff','#e9f7fe','#052135']);
        const light = measure(['#fff4f3','#a61f43','#310e19','#fff6f4']);
        settingSwitch.classList.add('active');
        const on = measure(['#fff4f3','#a61f43','#310e19','#fff6f4']);
        return {red,blue,light,on};
      } finally {
        palette.forEach((key,index) => before[index][0] ? style.setProperty(key,...before[index]) : style.removeProperty(key));
        settingSwitch.classList.toggle('active',active);
      }
    })()`);
    assert.ok(switchPaint.red[0] > switchPaint.red[2] + 30 && switchPaint.blue[2] > switchPaint.blue[0] + 30,
      'The optical thumb follows coloured palettes: ' + JSON.stringify(switchPaint));
    assert.ok(switchPaint.on[0] > switchPaint.light[0] + 30, 'The thumb reads against the active accent on a light theme');
    await wait();
    await run(`
      var switchStretch=0, switchProbe=settingSwitch.cloneNode(false), thumb=settingSwitch.querySelector('.toggle-slider').cloneNode(false);
      switchProbe.classList.remove('active');
      switchProbe.append(thumb);
      document.body.append(switchProbe);
      var readStretch=e=>{
        if(e.target!==thumb || e.propertyName!=='translate') return;
        const motion=thumb.getAnimations().find(a=>a.id==='lens-selection');
        if(!motion) return;
        motion.pause();
        motion.currentTime=56;
        requestAnimationFrame(()=> {
          switchStretch=parseFloat(getComputedStyle(thumb).scale);
          motion.play();
        });
      };
      document.addEventListener('transitionrun',readStretch);
      document.documentElement.dataset.testTransitions='';
      void getComputedStyle(thumb).translate;
      switchProbe.classList.add('active');`);
    await pollForMain('switchStretch > 1.15', 'switch glass stretches along its travel');
    await run(`document.removeEventListener('transitionrun',readStretch);
      delete document.documentElement.dataset.testTransitions;switchProbe.remove();`);
    await run(`document.querySelector('.ap-advanced').open=true;
      var motionSwitch=switchFor('appearance.motion');motionSwitch.focus();
      motionSwitch.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));`); await wait();
    assert.equal(await run(`motionSwitch.getAttribute('aria-checked')`),'false');
    await run(`motionSwitch.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));`); await wait();
    assert.equal(await run(`motionSwitch.getAttribute('aria-checked')`),'true');
    await run(`document.querySelector('.ap-advanced').open=false;
      switchFor('appearance.background').scrollIntoView({block:'center',behavior:'instant'});`); await wait();
    await run(`document.documentElement.dataset.reduceMotion='true'`);
    assert.equal(await run(`getComputedStyle(document.body,'::before').animationName`),'none');
    await run(`delete document.documentElement.dataset.reduceMotion;
      var chooseBackground=async key=>{switchFor('appearance.background').click();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        [...document.querySelectorAll('[role=option]')].find(el=>el.textContent.trim()===t('appearance.background.'+key)).click();};`);
    await run(`chooseBackground('none')`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'lens');
    assert.equal(await run(`document.documentElement.dataset.appBackground`),'none');
    await pollForMain(`!document.querySelector('feOffset')`, 'no shared rim without a background');
    assert.equal(await run(`getComputedStyle(settingSwitch.querySelector('.toggle-slider'),'::after').content`),'none');

    const makeBackgroundClip = (seconds, name, encoder) => {
      const file = path.join(out, name);
      const result = require('node:child_process').spawnSync(require('ffmpeg-static'),
        ['-loglevel','error','-f','lavfi','-i','testsrc2=size=160x90:rate=8','-t',String(seconds),'-c:v',encoder,'-threads','1',file], { windowsHide: true });
      assert.equal(result.status, 0, result.stderr?.toString() || String(result.error));
      return file;
    };
    const shortClip = makeBackgroundClip(3, 'short.webm', 'libvpx');
    const longClip = makeBackgroundClip(16, 'long.webm', 'libvpx');
    const mp4Clip = makeBackgroundClip(2, 'short.mp4', 'libx264');
    await run(`var importClip=file=>{const input=document.querySelector('input[accept*="video/webm"]'), transfer=new DataTransfer();
      transfer.items.add(new File([fs.readFileSync(file)],path.basename(file),{type:file.endsWith('.mp4')?'video/mp4':'video/webm'}));
      input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));};
      var backdropVideo=()=>document.querySelector('.ap-background-video');`);
    await run(`importClip(${JSON.stringify(shortClip)})`);
    await pollForMain(`document.documentElement.hasAttribute('data-app-video-ready')`, 'custom clip decoded');
    assert.equal(await run(`appearance.readAppearance().background`),'video');
    assert.deepEqual(await run(`[backdropVideo().loop,backdropVideo().muted,backdropVideo().duration]`),[true,true,3]);
    await run(`document.documentElement.toggleAttribute('data-glass-paused',true)`);
    await pollForMain(`backdropVideo().paused`, 'background clip pauses with the wallpaper');
    await run(`document.documentElement.removeAttribute('data-glass-paused')`);
    await pollForMain(`!backdropVideo().paused`, 'background clip resumes without reloading');
    await run(`var savedClip=document.documentElement.dataset.appBackgroundVideo;
      document.documentElement.dataset.reduceMotion='true';`); await wait();
    assert.equal(await run(`backdropVideo().paused`),true,'reduced motion pauses the clip');
    await run(`delete document.documentElement.dataset.reduceMotion; importClip(${JSON.stringify(longClip)})`);
    await pollForMain(`document.querySelector('[role=alert]')?.textContent===t('appearance.videoError')`, 'overlong video rejected');
    assert.equal(await run(`document.documentElement.dataset.appBackgroundVideo===savedClip`),true);
    await run(`chooseBackground('none')`); await wait();
    assert.equal(await run(`backdropVideo()===null`),true);
    await run(`chooseBackground('video')`);
    await pollForMain(`document.documentElement.hasAttribute('data-app-video-ready')`, 'stored clip can be reselected');
    await run(`importClip(${JSON.stringify(mp4Clip)})`);
    await pollForMain(`backdropVideo()?.duration===2`, 'MP4 can replace a WebM background');
    assert.equal(await run(`document.documentElement.dataset.appBackgroundVideo===savedClip`),false);
    assert.equal(await run(`load(path.join(root,'renderer/utils/appearance-video.ts'))
      .validateBackgroundVideo(new File([new Uint8Array(30_000_001)],'oversize.webm',{type:'video/webm'}))
      .then(clip=>clip===null)`),true,'oversized video rejected');
    await run(`popout.openPopout()`); await wait(); assert.ok(detached);
    const popoutVideo = () => detached.webContents.executeJavaScript(`document.querySelector('.ap-background-video')?.duration===2`);
    for (let attempt = 0; attempt < 20 && !await popoutVideo(); attempt++) await wait();
    assert.equal(await popoutVideo(),true,'detached windows mirror the custom background');
    detached.close();
    await run(`button(t('appearance.removeVideo')).click()`); await wait();
    assert.equal(await run(`backdropVideo()===null && !document.documentElement.dataset.appBackgroundVideo`),true);
    await run(`document.querySelector('.fixture-main').scrollTop=0`); await wait();

    await run(`appearance.saveAppearance({...appearance.readAppearance(),background:'aurora'})`); await wait();
    await run(`button(t('appearance.preset.liquid')).click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'liquid');
    assert.equal(await run(`getComputedStyle(document.querySelector('.sidebar')).backdropFilter.includes('blur')`),true);
    assert.equal(await run(`getComputedStyle(document.querySelector('.ap-preview-surface')).backgroundImage.includes('radial-gradient')`),true);
    await run(`var surface=document.querySelector('.ap-preview-surface'),bounds=surface.getBoundingClientRect();surface.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:bounds.left+20,clientY:bounds.top+20}));true;`);
    await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true}); await wait();
    assert.equal(await run(`!!document.querySelector('.ap-preview-surface').style.getPropertyValue('--ap-x')`),true);
    await run(`document.documentElement.dataset.reduceMotion='true'`); await wait();
    assert.equal(await run(`document.querySelector('.ap-preview-surface').style.getPropertyValue('--ap-x')`),'');
    await run(`delete document.documentElement.dataset.reduceMotion`);

    await run(`glassPreset('lens').click()`); await wait();
    await run(`var lensBackdrop=surface=>{
      const plate=surface.querySelector(':scope > .glass-refraction');
      if (!surface.hasAttribute('data-lens-tone') || !plate || getComputedStyle(plate).display==='none') return getComputedStyle(surface).backdropFilter;
      return surface.matches('[popover]')?getComputedStyle(surface,'::backdrop').backdropFilter:getComputedStyle(plate).backdropFilter;
    };
    var lensPressure=surface=>{
      const plate=surface.matches('[popover]')?getComputedStyle(surface,'::backdrop'):getComputedStyle(surface.querySelector(':scope > .glass-refraction'));
      const depth=Number(getComputedStyle(surface).getPropertyValue('--ap-press-depth'));
      const neutral=Number(getComputedStyle(surface.querySelector('feFlood')).floodOpacity);
      return {depth,neutral,scale:plate.scale,layout:[surface.offsetWidth,surface.offsetHeight]};
    };`);
    assert.equal(await run(`appearance.readAppearance().material`), 'lens');
    await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
    await pollForMain(`document.querySelector('.ap-preview-surface').hasAttribute('data-lens-tone')`,
      'preview must install its Lens map');
    assert.match(await run(`lensBackdrop(document.querySelector('.ap-preview-surface'))`), /url\(/);
    assert.ok(await run(`(()=>{
      const sample=document.querySelector('.ap-preview-surface');
      const button=sample.querySelector('.btn-primary');
      const r=sample.getBoundingClientRect();
      const fire=(type,x)=>sample.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,
        pointerId:9,pointerType:'mouse',button:0,buttons:1,clientX:x,clientY:r.top+25}));
      const before=lensBackdrop(sample);
      fire('pointerdown',r.left+20);
      fire('pointermove',r.right-35);
      const stable=!sample.querySelector('.glass-contact,[result=contactMap]') && before===lensBackdrop(sample);
      fire('pointerup',r.right-35);
      return stable && getComputedStyle(button).mixBlendMode==='normal';
    })()`),'Preview stays stable while dragging and keeps the accent label readable');
    assert.equal(await run(`lensBackdrop(document.querySelector('.titlebar'))`), 'none');
    await run(`
      var AddDownloads=load(path.join(root,'renderer/components/AddDownloadsModal.tsx')).AddDownloadsModal;
      var dialogHost=document.body.appendChild(document.createElement('div'));
      var dialogRoot=ReactDOM.createRoot(dialogHost);
      var dialogPrefs=appearance.readAppearance();
      var dialogCard=()=>dialogHost.querySelector('.um-card');
      var openDownloads=()=>flush(()=>dialogRoot.render(React.createElement(AddDownloads,{
        onClose:()=>dialogRoot.render(null),onConfirm:()=>{},onOpenHavvn:async()=>{}
      })));
      var dialogTrigger=button(t('appearance.lensWithBackground'));
      dialogTrigger.focus();
      appearance.paintAppearance({...dialogPrefs,background:'living'});
      openDownloads();
    `); await wait();
    const captureDialog = async (name) => {
      await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await wait();
      const frame=await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      fs.writeFileSync(path.join(evidence,name+'.png'),frame.toPNG());
    };
    win.setSize(820,640); await wait();
    await pollForMain(`dialogCard().hasAttribute('data-lens-tone')`,'Lens on the add downloads dialog');
    assert.match(await run(`lensBackdrop(dialogCard())`),/url\(/);
    assert.equal(await run(`dialogCard().querySelectorAll('feOffset').length`),2);
    assert.equal(await run(`document.activeElement===dialogCard().querySelector('textarea')`),true);
    await captureDialog('lens-dialog-dark');
    await run(`document.documentElement.dataset.theme='light'`);
    win.setSize(380,620); await wait();
    await captureDialog('lens-dialog-light');
    await run(`var queueField=dialogCard().querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(queueField,
        Array.from({length:20},(_,i)=>'https://example.org/'+i+'.torrent').join('\\n'));
      queueField.dispatchEvent(new Event('input',{bubbles:true}));`); await wait();
    assert.equal(await run(`dialogCard().querySelector('.um-foot .btn-primary').disabled`),false);
    assert.equal(await run(`(() => {
      const body=dialogCard().querySelector('.um-body'),foot=dialogCard().querySelector('.um-foot');
      body.scrollTop=body.scrollHeight;
      return body.scrollTop>0 && body.scrollWidth<=body.clientWidth+1 && foot.getBoundingClientRect().bottom<=innerHeight;
    })()`),true,'narrow dialogs scroll inside the card and keep the footer accessible');
    await run(`appearance.paintAppearance({...dialogPrefs,background:'none'})`);
    await pollForMain(`!dialogCard().querySelector('feOffset')`,'dialog rim follows the background toggle');
    assert.match(await run(`lensBackdrop(dialogCard())`),/url\(/);
    await run(`appearance.paintAppearance({...dialogPrefs,quality:'light'})`);
    await pollForMain(`!dialogCard().hasAttribute('data-lens-tone')`, 'light mode releases the optical layer');
    await run(`appearance.paintAppearance({...dialogPrefs,scopes:dialogPrefs.scopes.filter(scope=>scope!=='dialogs')})`); await wait();
    assert.equal(await run(`lensBackdrop(dialogCard())`),'none');
    await run(`appearance.paintAppearance(dialogPrefs);document.documentElement.dataset.theme='dark'`);
    await pollForMain(`dialogCard().hasAttribute('data-lens-tone')`, 'optics return when dialogs are re-enabled');
    await run(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await wait();
    assert.equal(await run(`!dialogCard() && document.activeElement===dialogTrigger`),true,'Escape closes and restores focus');
    await run(`dialogRoot.unmount();dialogHost.remove()`);
    win.setSize(1100,920); await wait();
    await run(`
      var PlayerControls=load(path.join(root,'renderer/components/PlayerControls.tsx')).PlayerControls;
      var lensStage=document.body.appendChild(document.createElement('div'));
      lensStage.className='player-stage';
      lensStage.style.cssText='position:fixed;left:40px;top:40px;width:580px;z-index:9999;background:#10141c;container:player / inline-size';
      var lensCanvas=document.createElement('canvas'); lensCanvas.width=580; lensCanvas.height=280;
      var lensCtx=lensCanvas.getContext('2d');
      var lensStream=lensCanvas.captureStream(0),lensTrack=lensStream.getVideoTracks()[0];
      function lensFrame(shift){
        lensCtx.setTransform(1,0,.85,1,shift,0);
        for(var x=-336;x<640;x+=24){lensCtx.fillStyle=x%48===0?'#f7dd99':'#205fd1';lensCtx.fillRect(x,0,24,280);}
        lensTrack.requestFrame();
      }
      function prismFrame(shift,light=false){
        lensCtx.setTransform(1,0,.66,1,shift,0);
        const brightWidth=light?48:32;
        for(var x=-320;x<640;x+=64){
          lensCtx.fillStyle='#eeeeee';lensCtx.fillRect(x,0,brightWidth,280);
          lensCtx.fillStyle='#161616';lensCtx.fillRect(x+brightWidth,0,64-brightWidth,280);
        }
        lensTrack.requestFrame();
      }
      function tintFrame(color){
        lensCtx.setTransform(1,0,0,1,0,0);
        lensCtx.fillStyle=color;lensCtx.fillRect(0,0,580,280);
        lensCtx.fillStyle='#888';lensCtx.fillRect(274,0,32,280);
        lensTrack.requestFrame();
      }
      function toneFrame(color,subtitles){
        lensCtx.setTransform(1,0,0,1,0,0);
        lensCtx.fillStyle=color;lensCtx.fillRect(0,0,580,280);
        if(subtitles){
          lensCtx.fillStyle='white';lensCtx.font='bold 19px sans-serif';lensCtx.textAlign='center';
          lensCtx.fillText('WHITE SUBTITLES OVER THE VIDEO',290,262);
        }
        lensTrack.requestFrame();
      }
      function LensPlayer({sourceDuration}){var [media,setMedia]=React.useState(null);return React.createElement(React.Fragment,null,
        React.createElement('video',{className:'player-video',muted:true,ref:setMedia}),React.createElement(PlayerControls,{media,sourceDuration}));}
      var lensRoot=ReactDOM.createRoot(lensStage);
      flush(()=>lensRoot.render(React.createElement(LensPlayer)));
      var lensVideo=lensStage.querySelector('video'); lensVideo.srcObject=lensStream;
      var lensBar=lensStage.querySelector('.pc');
      function nextLensFrame(draw){return new Promise((resolve,reject)=>{
        const repeated=setInterval(draw,60);
        const timeout=setTimeout(()=>{clearInterval(repeated);reject(new Error('Lens video did not render another frame'));},4000);
        lensVideo.requestVideoFrameCallback(()=>{
          clearInterval(repeated);clearTimeout(timeout);
          requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)));
        });
        draw();
      });}
      lensFrame(0);
      var startFrames=setInterval(()=>lensFrame(0),60);
      lensVideo.play().then(()=>true).finally(()=>clearInterval(startFrames));
    `);
    await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true}); await wait();
    assert.match(await run(`lensBackdrop(lensBar)`), /url\(/);
    assert.equal(await run(`lensBar.getBoundingClientRect().top < lensVideo.getBoundingClientRect().bottom`), true);
    const protocol = win.webContents.debugger;
    const withPress = async (selector, check) => {
      protocol.attach('1.3');
      try {
        await protocol.sendCommand('DOM.enable');
        await protocol.sendCommand('CSS.enable');
        const { root: document } = await protocol.sendCommand('DOM.getDocument');
        const { nodeId } = await protocol.sendCommand('DOM.querySelector', { nodeId: document.nodeId, selector });
        assert.ok(nodeId, `No control for ${selector}`);
        await check(active => protocol.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: active ? ['active'] : [] }));
      } finally { protocol.detach(); }
    };
    assert.equal(await run(`!!lensBar.querySelector('.pc-bar-static + .pc-grip')`),false);
    await run(`flush(()=>lensRoot.render(React.createElement(LensPlayer,{sourceDuration:120})))`);
    for (const control of ['.pc-bar', '.pc-vol']) {
      await withPress('.player-stage ' + control, async press => {
        await run(`var slider=lensBar.querySelector('${control}'), grip=slider.nextElementSibling`);
        assert.equal(await run(`lensBar.querySelectorAll('.pc-grip .glass-refraction').length`),0);
        await press(true);
        await pollForMain(`grip.hasAttribute('data-lens-tone')`, control + ' mounts its drag lens');
        assert.match(await run(`lensBackdrop(grip)`), /url\(/);
        assert.equal(await run(`lensBar.querySelectorAll('.pc-grip .glass-refraction').length`),1);
        assert.ok(await run(`(()=>{
          const r=grip.getBoundingClientRect(), track=slider.getBoundingClientRect();
          const x=slider.matches('.pc-vol') ? track.left+6+(track.width-12)*slider.valueAsNumber
            : slider.querySelector('.pc-fill').getBoundingClientRect().right;
          return r.width>=28 && Math.abs(r.left+r.width/2-x)<1 && Math.abs(r.top+r.height/2-track.top-track.height/2)<1;
        })()`), control + ' lens stays centred on the thumb');
        await press(false);
        await pollForMain(`!lensBar.querySelector('.pc-grip .glass-refraction')`, control + ' releases the filter');
      });
    }
    await run(`flush(()=>lensRoot.render(React.createElement(LensPlayer)))`);
    await withPress('.player-stage .pc-play', async press => {
      const resting = await run(`lensPressure(lensBar)`);
      const restingShadow = await run(`getComputedStyle(lensBar).boxShadow`);
      await press(true);
      assert.notEqual(await run(`getComputedStyle(lensBar).boxShadow`), restingShadow, 'pressing a player button illuminates the glass');
      const pressed = await run(`lensPressure(lensBar)`);
      assert.equal(pressed.depth, 1);
      assert.ok(pressed.neutral > resting.neutral + .5);
      assert.notEqual(pressed.scale, resting.scale);
      assert.deepEqual(pressed.layout, resting.layout);
      await run(`document.documentElement.dataset.testTransitions='';lensPressure(lensBar)`);
      await press(false);
      const release = await run(`(() => {
        lensPressure(lensBar);
        const transition=lensBar.getAnimations().find(item=>item.transitionProperty==='--ap-press-depth');
        if (!transition) return null;
        transition.pause();transition.currentTime=85;
        const midway=lensPressure(lensBar);
        transition.finish();
        return {midway,restored:lensPressure(lensBar)};
      })()`);
      assert.ok(release?.midway.depth > 0 && release.midway.depth < 1, 'release must pass through intermediate pressure');
      assert.deepEqual(release.restored, resting);
      await run(`delete document.documentElement.dataset.testTransitions;document.documentElement.dataset.reduceMotion='true'`);
      await press(true);
      assert.equal(await run(`lensPressure(lensBar).depth`), 0);
      assert.notEqual(await run(`getComputedStyle(lensBar).boxShadow`), restingShadow, 'reduced motion keeps the press feedback');
      await press(false);
      await run(`delete document.documentElement.dataset.reduceMotion`);
    });
    const rim = await run(`(() => {var rect=lensBar.getBoundingClientRect();return {x:Math.ceil(rect.left)+50,y:Math.ceil(rect.top)+4,width:440,height:8};})()`);
    const captureLens = async clip => {
      await win.webContents.capturePage(clip, { stayHidden: true, stayAwake: true }); await wait();
      return win.webContents.capturePage(clip, { stayHidden: true, stayAwake: true });
    };
    const warmBias = async clip => {
      const bitmap = (await captureLens(clip)).toBitmap();
      let sum = 0;
      for (let i=0;i<bitmap.length;i+=4) sum += bitmap[i+2] - bitmap[i]; // NativeImage uses BGRA.
      return 4 * sum / bitmap.length;
    };
    await run(`lensBar.style.setProperty('--ap-tone-density','0')`);
    const refracted = (await captureLens(rim)).toBitmap();
    fs.writeFileSync(path.join(evidence, 'lens-player.png'), (await captureLens({ x: 40, y: 40, width: 580, height: 280 })).toPNG());
    await run(`var lensFilter=lensBar.style.getPropertyValue('--ap-refraction');lensBar.style.setProperty('--ap-refraction','saturate(1)')`);
    const blurred = (await captureLens(rim)).toBitmap();
    assert.equal(refracted.length, blurred.length);
    assert.ok(refracted.reduce((sum, channel, index) => sum + Math.abs(channel - blurred[index]), 0) > 4000, 'Lens must change backdrop pixels at its rim');
    await run(`lensBar.style.setProperty('--ap-refraction',lensFilter);nextLensFrame(()=>lensFrame(12))`);
    assert.notDeepEqual((await captureLens(rim)).toBitmap(), refracted, 'refraction updates with new video frames');
    const tintSample = await run(`(() => {
      lensBar.style.setProperty('--ap-blur','0px');
      const rect=lensBar.getBoundingClientRect();
      return {x:Math.floor(rect.left+rect.width/2)-5,y:Math.ceil(rect.top)+4,width:10,height:6};
    })()`);
    await run(`nextLensFrame(()=>tintFrame('#bf553f'))`);
    const warmVideo = await warmBias(tintSample);
    await run(`nextLensFrame(()=>tintFrame('#405fc6'))`);
    const coolVideo = await warmBias(tintSample);
    assert.ok(warmVideo - coolVideo > 5, `nearby video color must reach a neutral lane with CSS blur off (${warmVideo}, ${coolVideo})`);
    await run(`lensBar.style.removeProperty('--ap-blur');lensBar.style.removeProperty('--ap-tone-density')`);

    const prismClips = await run(`(() => {
      const plate=lensBar.querySelector('.glass-refraction').getBoundingClientRect();
      const lane={x:Math.floor(plate.left)+50,width:Math.floor(plate.width)-100,height:7};
      return {rim:{...lane,y:Math.floor(plate.bottom)-7},body:{...lane,y:Math.ceil(plate.top)+1}};
    })()`);
    await run(`var prismOffsets=[...lensBar.querySelectorAll('feOffset')];
      var rimShift=prismOffsets.map(offset=>offset.getAttribute('dx'));
      var enableSpectrum=on=>prismOffsets.forEach((offset,index)=>offset.setAttribute('dx',on?rimShift[index]:'0'));`);
    assert.deepEqual(await run(`rimShift`), ['-1.75','1.75']);
    const spectrum = async (frame, clip) => {
      await run(`nextLensFrame(()=>${frame})`);
      await run(`enableSpectrum(false)`);
      const plain = (await captureLens(clip)).toBitmap();
      await run(`enableSpectrum(true)`);
      const split = (await captureLens(clip)).toBitmap();
      const chroma = [];
      for (let i=0;i<plain.length;i+=4) chroma.push((split[i+2]-split[i])-(plain[i+2]-plain[i]));
      return chroma;
    };
    const rimSpectrum = await spectrum('prismFrame(0)', prismClips.rim);
    const movingSpectrum = await spectrum('prismFrame(12)', prismClips.rim);
    const bodySpectrum = await spectrum('prismFrame(12)', prismClips.body);
    const lightSpectrum = await spectrum('prismFrame(0,true)', prismClips.rim);
    const flatSpectrum = await spectrum("toneFrame('#909090',false)", prismClips.rim);
    const saturatedSpectrum = await spectrum("toneFrame('#00cb85',false)", prismClips.rim);
    assert.ok(rimSpectrum.filter(value=>Math.abs(value)>=7).length>55, 'black and white video creates visible colour separation at the lower edge');
    assert.ok(lightSpectrum.filter(value=>Math.abs(value)>=7).length>55, 'the colour split stays visible on light glass');
    assert.ok(rimSpectrum.filter((value,index)=>Math.abs(value-movingSpectrum[index])>=7).length>70, 'the colour split moves with the video');
    assert.ok(bodySpectrum.every(value=>Math.abs(value)<3), 'the upper face stays neutral');
    assert.ok(flatSpectrum.every(value=>Math.abs(value)<3), 'a flat video frame stays free of rainbow colour');
    assert.ok(saturatedSpectrum.every(value=>Math.abs(value)<3), 'a saturated flat field stays free of rainbow colour');
    await run(`chooseBackground('none')`);
    await pollForMain("!lensBar.querySelector('feOffset')",'no background removes the split over playing video');
    assert.match(await run(`lensBackdrop(lensBar)`),/url\(/,'the player still refracts the video');
    await run(`chooseBackground('aurora')`); await wait();

    const toneRegions = await run(`(() => {
      const plate=lensBar.getBoundingClientRect();const icon=lensBar.querySelector('.pc-play svg').getBoundingClientRect();
      const text=lensBar.querySelector('.pc-time').getBoundingClientRect();
      const clip=r=>({x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)});
      return {plate:{x:Math.floor(plate.left+50),y:Math.floor(plate.top+5),width:10,height:6},icon:clip(icon),text:clip(text)};
    })()`);
    const grayLevels = async clip => {
      const bitmap=(await captureLens(clip)).toBitmap();
      const level=[];
      for (let i=0;i<bitmap.length;i+=4) level.push(Math.round((bitmap[i]+bitmap[i+1]+bitmap[i+2])/3));
      level.sort((a,b)=>a-b);
      return {low:level[Math.floor(level.length*.04)],high:level[Math.floor(level.length*.96)],median:level[Math.floor(level.length*.5)]};
    };
    const showToneFrame = (color, subtitles = false) => run(`(async () => {
      const draw = () => toneFrame('${color}',${subtitles});
      const frames = setInterval(draw, 45);
      try {
        await nextLensFrame(draw);
        await new Promise(resolve => setTimeout(resolve, 330));
        return lensBar.querySelector('feFuncA').getAttribute('tableValues');
      } finally { clearInterval(frames); }
    })()`);
    assert.equal(await showToneFrame('#121620'), '0 0');
    const darkMode={plate:await grayLevels(toneRegions.plate),icon:await grayLevels(toneRegions.icon),text:await grayLevels(toneRegions.text)};
    fs.writeFileSync(path.join(evidence, 'lens-tone-player-dark.png'), (await captureLens({ x:40,y:182,width:580,height:138 })).toPNG());
    assert.equal(await showToneFrame('#f4f6fb'), '1 1');
    const lightMode={plate:await grayLevels(toneRegions.plate),icon:await grayLevels(toneRegions.icon),text:await grayLevels(toneRegions.text)};
    fs.writeFileSync(path.join(evidence, 'lens-tone-player-light.png'), (await captureLens({ x:40,y:182,width:580,height:138 })).toPNG());
    assert.ok(darkMode.plate.median < 80 && darkMode.icon.high > 155 && darkMode.text.high > 155, `dark glass needs light icon and text ${JSON.stringify(darkMode)}`);
    assert.ok(lightMode.plate.median > 175 && lightMode.icon.low < 100 && lightMode.text.low < 100, `light glass needs dark icon and text ${JSON.stringify(lightMode)}`);

    assert.equal(await showToneFrame('#22252d'), '0 0');
    const videoLighting = () => run(`[lensBar.dataset.lensVideoTone, getComputedStyle(lensBar).boxShadow]`);
    const nightLighting = await videoLighting();
    assert.equal(nightLighting[0], 'dark');
    await new Promise(resolve => setTimeout(resolve, 115));
    await run(`nextLensFrame(()=>toneFrame('#fff',false))`);
    assert.deepEqual(await videoLighting(), nightLighting, 'a brief flash must leave the glass and its contact shadow unchanged');
    for (const [color, captions] of [['#929292',false],['#a4a4a4',true],['#929292',true],['#a4a4a4',false]]) {
      assert.equal(await showToneFrame(color, captions), '0 0', `near-threshold video must keep a dark pane even with subtitles (${color})`);
    }
    const darkNearThreshold = { icon: await grayLevels(toneRegions.icon), text: await grayLevels(toneRegions.text) };
    assert.deepEqual(await videoLighting(), nightLighting, 'Subtitles must not pump the glass shadow');
    assert.ok(darkNearThreshold.icon.high > 150 && darkNearThreshold.text.high > 150, 'a stabilized dark plate keeps the ink visible');
    assert.equal(await showToneFrame('#eef2fa'), '1 1', 'a clearly bright cut must switch the plate');
    const dayLighting = await videoLighting();
    assert.equal(dayLighting[0], 'light');
    assert.notEqual(dayLighting[1], nightLighting[1], 'A bright shot needs a different contact shadow');
    assert.equal(await run(`getComputedStyle(lensBar.querySelector('.pc-time')).mixBlendMode`), 'normal',
      'stabilized text must keep a distinct ink color instead of blending with bright pixels');
    for (const color of ['#929292','#a4a4a4','#929292']) {
      assert.equal(await showToneFrame(color, true), '1 1', `the same near-threshold video must retain a light pane after a bright cut (${color})`);
    }
    const lightNearThreshold = { icon: await grayLevels(toneRegions.icon), text: await grayLevels(toneRegions.text) };
    assert.deepEqual(await videoLighting(), dayLighting);
    assert.ok(lightNearThreshold.icon.low < 105 && lightNearThreshold.text.low < 105, 'a stabilized light plate keeps the ink visible');
    assert.equal(await showToneFrame('#242630'), '0 0', 'a clearly dark cut must switch the plate back');

    if (recordReview) {
      await run(`
        function reviewFrame(index){
          const light=index>=15, shift=(index*12)%68;
          lensCtx.setTransform(1,0,0,1,0,0);
          const sky=lensCtx.createLinearGradient(0,0,580,280);
          sky.addColorStop(0,light?'#dcebf6':'#081c3b');
          sky.addColorStop(.58,light?'#f7f5eb':'#283154');
          sky.addColorStop(1,light?'#c3d6e0':'#163b54');
          lensCtx.fillStyle=sky;lensCtx.fillRect(0,0,580,280);
          lensCtx.setTransform(1,0,.62,1,shift,0);
          for(let x=-242;x<650;x+=68){
            lensCtx.fillStyle=light?'#579ea321':'#6dc8f438';lensCtx.fillRect(x,0,24,280);
            lensCtx.fillStyle=light?'#337c9b50':'#eea768a0';lensCtx.fillRect(x+24,0,3,280);
          }
          lensTrack.requestFrame();
        }
      `);
      await recordReview({
        frames: 31, fps: 12, folder: path.join(out, 'video-review'), file: path.join(evidence, 'lens-video-review.gif'),
        capture: async index => {
          await run(`nextLensFrame(()=>reviewFrame(${index}))`);
          return captureLens({ x: 40, y: 40, width: 580, height: 280 });
        },
      });
    }

    await run(`var aimLens = (surface, fraction) => {
      const rect=surface.getBoundingClientRect();
      surface.dispatchEvent(new PointerEvent('pointermove', {bubbles:true,pointerType:'mouse',
        clientX:rect.left+rect.width*fraction,clientY:rect.top+2}));
    }`);
    const edgeSample = await run(`(() => {
      const rect=lensBar.querySelector('.glass-refraction').getBoundingClientRect();
      return {x:Math.floor(rect.left),y:Math.ceil(rect.top),width:Math.floor(rect.width),height:3};
    })()`);
    for (const [mode, color] of [['dark', '#121620'], ['light', '#f4f6fb']]) {
      assert.equal(await showToneFrame(color), mode === 'light' ? '1 1' : '0 0', 'The shot must settle before sampling the moving rim');
      const shot = async fraction => {
        await run(`aimLens(lensBar, ${fraction})`);
        return (await captureLens(edgeSample)).toBitmap();
      };
      const left = await shot(.25), right = await shot(.75);
      assert.equal(await run(`lensBar.hasAttribute('data-lens-pointer')`), true);
      const delta = fraction => {
        const center = Math.round(edgeSample.width * fraction);
        let sum = 0;
        for (let y=0;y<edgeSample.height;y++) for (let x=center-8;x<center+8;x++) {
          const pixel = (y * edgeSample.width + x) * 4;
          for (let channel=0;channel<3;channel++) sum += Math.abs(left[pixel+channel] - right[pixel+channel]);
        }
        return sum / (edgeSample.height * 16 * 3);
      };
      assert.ok(delta(.25) > 2 && delta(.75) > 2 && delta(.5) < 2,
        `${mode} rim reflection must move between the pointer positions (${delta(.25)}, ${delta(.5)}, ${delta(.75)})`);
    }
    await run(`document.documentElement.dataset.reduceMotion='true'`); await wait();
    await run(`aimLens(lensBar, .5)`);
    await captureLens(edgeSample);
    assert.deepEqual(await run(`[lensBar.hasAttribute('data-lens-pointer'),lensBar.style.getPropertyValue('--ap-edge-top')]`), [false,'']);
    await run(`delete document.documentElement.dataset.reduceMotion`);

    await run(`lensStage.style.width='380px';lensVideo.appendChild(document.createElement('track'))`); await wait();
    assert.equal(await run(`lensBar.getBoundingClientRect().top >= lensVideo.getBoundingClientRect().bottom`), true, 'the bar leaves the subtitle area clear');
    assert.equal(await run(`lensBar.querySelector('feFuncA').getAttribute('tableValues')`), '0 0 0 1 1', 'a bar below video reads the actual UI backdrop');
    assert.equal(await run(`lensBar.scrollWidth <= lensBar.clientWidth`), true, 'Lens controls fit the narrow player');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),quality:'light'})`); await wait();
    assert.match(await run(`lensBackdrop(lensBar)`), /^blur\(4px\)/);
    assert.doesNotMatch(await run(`lensBackdrop(lensBar)`), /url\(/);
    await run(`appearance.saveAppearance({...appearance.readAppearance(),scopes:[]})`); await wait();
    assert.equal(await run(`lensBackdrop(lensBar)`), 'none');
    await run(`lensRoot.unmount();lensStream.getTracks().forEach(track=>track.stop());lensStage.remove();glassPreset('lens').click()`); await wait();

    await run(`
      var Dropdown=load(path.join(root,'renderer/components/DropdownMenu.tsx')).DropdownMenu;
      var navLens=document.body.appendChild(document.createElement('div'));
      navLens.className='search-page';
      navLens.style.cssText='position:fixed;left:45px;top:80px;width:480px;height:340px;z-index:500;background:var(--color-bg-primary)';
      var navRoot=ReactDOM.createRoot(navLens),navActions=0;
      var scrollBackdrop=React.createRef();
      flush(()=>navRoot.render(React.createElement(React.Fragment,null,
        React.createElement('div',{className:'page-header'},React.createElement(Refraction,{strength:1.2,scrollBackdrop}),
          React.createElement('h1',{className:'page-title'},t('search.title')),
          React.createElement(Dropdown,{portal:true,
            items:[{key:'one',label:t('downloads.addTorrent'),onSelect:()=>navActions++},{key:'two',label:t('downloads.speedLimits'),onSelect:()=>navActions++}],
            renderTrigger:({toggle})=>React.createElement('button',{id:'lens-menu-trigger',className:'btn btn-secondary',onClick:toggle},t('downloads.tools'))})),
        React.createElement('div',{className:'page-content',ref:scrollBackdrop},React.createElement('div',{style:{minHeight:600,background:'repeating-linear-gradient(130deg,#e1bc6e 0 23px,#2763b6 23px 46px)'}})))));
      var upperLens=navLens.querySelector('.page-header'),lensScroll=navLens.querySelector('.page-content');
      lensScroll.scrollTop=70;
    `);
    await captureLens({ x: 45, y: 80, width: 480, height: 340 });
    const reveal = await run(`(() => {
      window.lensTrigger=document.getElementById('lens-menu-trigger');
      lensTrigger.parentElement.style.padding='4px 7px';
      lensTrigger.focus();flush(()=>lensTrigger.click());
      const menu = document.querySelector('.dropdown-menu.glass-lens-menu');
      const animation = menu?.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
      if (!animation) return null;
      const bridge=document.querySelector('.glass-menu-bridge');
      const join=bridge?.getAnimations()[0];
      if (!join) return null;
      join.pause();
      const neck=time=>{
        join.currentTime=time;
        return bridge.getBoundingClientRect().width;
      };
      const profile=[neck(0),neck(58),neck(135),neck(230)];
      const passive=bridge.getAttribute('aria-hidden')==='true' && getComputedStyle(bridge).pointerEvents==='none';
      const surface=menu.hasAttribute('data-lens-tone') ? menu.querySelector('.glass-refraction') : menu;
      const readOptics=()=>({thickness:Number(getComputedStyle(menu).getPropertyValue('--ap-menu-thickness')),
        neutral:Number(getComputedStyle(menu.querySelector('feFlood')).floodOpacity)});
      animation.pause();animation.currentTime=0;
      const from=getComputedStyle(surface).translate,shape=getComputedStyle(surface).clipPath;
      const start=surface.getBoundingClientRect(),button=lensTrigger.getBoundingClientRect();
      const inset=side=>parseFloat(menu.style.getPropertyValue('--ap-menu-reveal-'+side));
      const originLeft=start.left+inset('left'),originRight=start.right-inset('right');
      const originError=Math.max(Math.abs(start.top+inset('top')-button.bottom),
        Math.abs(start.bottom-inset('bottom')-button.bottom),
        Math.abs((originLeft+originRight-button.left-button.right)/2));
      const clearOfButton=[10,20,30,40].every(time=>{
        animation.currentTime=join.currentTime=time;
        const neck=bridge.getBoundingClientRect();
        return surface.getBoundingClientRect().top>=button.bottom-.5 &&
          Math.abs(neck.top-button.bottom)<.5 && neck.left>=button.left && neck.right<=button.right;
      });
      animation.currentTime=0;
      const thin=readOptics();
      animation.currentTime=47;
      join.currentTime=47;
      const joint=bridge.getBoundingClientRect();
      const triggerEdge=lensTrigger.getBoundingClientRect().bottom;
      const menuEdge=surface.getBoundingClientRect().top;
      const attached=clearOfButton && Math.abs(joint.top-triggerEdge)<.5 && joint.bottom>menuEdge && menuEdge>triggerEdge+4;
      const stretched=joint.height>bridge.offsetHeight+1;
      animation.currentTime=90;
      const forming=readOptics();
      animation.finish();
      return {from,to:getComputedStyle(surface).translate,shape,thin,forming,settled:readOptics(),profile,passive,originError,
        attached,stretched,triggerEdge,menuEdge,joint:joint.toJSON(),duration:animation.effect.getTiming().duration};
    })()`);
    assert.ok(reveal, 'Lens menu should reveal from its anchor');
    assert.ok(reveal.originError<1, 'Initial clip starts at the centre of the bottom edge inside a padded wrapper '+JSON.stringify(reveal));
    const [closed,wide,narrow,released]=reveal.profile;
    assert.ok(reveal.passive && closed<1 && wide>narrow && narrow>released && released<2,JSON.stringify(reveal));
    assert.ok(reveal.attached && reveal.stretched, 'the neck must span both moving edges '+JSON.stringify(reveal));
    assert.equal(await run(`!!document.querySelector('.glass-menu-bridge,[data-glass-fusion]')`),false,'no bridge remains after opening');
    assert.notEqual(reveal.from, reveal.to);
    assert.match(reveal.shape, /^inset\(/);
    assert.ok(reveal.thin.thickness < reveal.forming.thickness && reveal.forming.thickness < reveal.settled.thickness);
    assert.ok(reveal.thin.neutral > reveal.forming.neutral && reveal.forming.neutral > reveal.settled.neutral);
    assert.equal(reveal.settled.neutral, 0);
    const navigationShot = await captureLens({ x: 45, y: 80, width: 480, height: 340 });
    assert.match(await run(`lensBackdrop(upperLens)`), /url\(/);
    assert.match(await run(`lensBackdrop(document.querySelector('.dropdown-menu.glass-lens-menu'))`), /url\(/);
    assert.equal(await run(`getComputedStyle(document.querySelector('.dropdown-menu.glass-lens-menu'))
      .transitionProperty.includes('box-shadow')`), false, 'The menu shell must not fade a full-size shadow over the reveal');
    assert.equal(await run(`getComputedStyle(upperLens).borderTopLeftRadius`), '20px');
    assert.equal(await run(`getComputedStyle(document.querySelector('.dropdown-menu.glass-lens-menu')).borderTopLeftRadius`), '18px');
    assert.equal(await run(`lensScroll.scrollTop > 0 && upperLens.getBoundingClientRect().bottom - lensScroll.getBoundingClientRect().top >= 50`), true);
    assert.match(await run(`getComputedStyle(lensScroll).maskImage`), /^linear-gradient/);
    assert.equal(await run(`document.activeElement?.getAttribute('role')`), 'menuitem', 'the refraction surface cannot take menu focus');
    fs.writeFileSync(path.join(evidence, 'lens-navigation.png'), navigationShot.toPNG());
    const menuEdge = await run(`(() => {
      const menu=document.querySelector('.dropdown-menu.glass-lens-menu');
      const rect=menu.getBoundingClientRect();
      menu.style.setProperty('--ap-menu-opacity','68%');
      menu.style.setProperty('--ap-optical-blur','0px');
      menu.style.setProperty('--ap-lens-rim','transparent');
      menu.style.setProperty('--ap-lens-shadow-depth','0');
      menu.style.setProperty('--ap-tone-density','0');
      return {x:Math.floor(rect.left)+22,y:Math.floor(rect.top)+4,width:Math.floor(rect.width)-44,height:8};
    })()`);
    const curved = (await captureLens(menuEdge)).toBitmap();
    await run(`document.querySelector('.dropdown-menu.glass-lens-menu').style.setProperty('--ap-menu-thickness','.28')`);
    const flatter = (await captureLens(menuEdge)).toBitmap();
    assert.equal(curved.length, flatter.length);
    assert.ok(curved.reduce((sum, channel, index) => sum + Math.abs(channel - flatter[index]), 0) > 400, 'menu thickness must change refraction even at a fixed tint and blur');
    await run(`(() => {
      const style=document.querySelector('.dropdown-menu.glass-lens-menu').style;
      for (const name of ['--ap-menu-thickness','--ap-menu-opacity','--ap-optical-blur','--ap-lens-rim','--ap-lens-shadow-depth','--ap-tone-density']) style.removeProperty(name);
    })()`);
    const roundTrip = await run(`(() => {
      flush(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
      const menu=document.querySelector('.dropdown-menu.glass-lens-menu');
      const tween=()=>menu?.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
      const close=tween();
      if (!close) return null;
      const plate=menu.querySelector('.glass-refraction');
      close.currentTime=close.effect.getTiming().duration;
      const result={inert:menu.inert,pointerEvents:getComputedStyle(menu).pointerEvents,focusReturned:document.activeElement===lensTrigger,
        end:getComputedStyle(plate).translate,duration:close.effect.getTiming().duration};
      const closingBridge=document.querySelector('.glass-menu-bridge');
      const bridgeMotion=closingBridge.getAnimations()[0];
      // Sample between bridge keyframes, where both axes are interpolated.
      for (const motion of [close,bridgeMotion]) {
        motion.pause();
        motion.effect.updateTiming({easing:'linear'});
        motion.currentTime=motion.effect.getTiming().duration*.61;
      }
      const midBridge=closingBridge.getBoundingClientRect();
      const midClose=getComputedStyle(plate).translate;
      const midThickness=Number(getComputedStyle(menu).getPropertyValue('--ap-menu-thickness'));
      flush(()=>lensTrigger.click());
      const reopen=tween();
      result.reopened=!menu.inert && !!reopen;
      result.returnDuration=reopen?.effect.getTiming().duration;
      result.reusedPose=getComputedStyle(plate).translate===midClose;
      result.reusedThickness=Number(reopen?.effect.getKeyframes()[0]['--ap-menu-thickness'])===midThickness;
      const joins=document.querySelectorAll('.glass-menu-bridge');
      const nextBridge=joins[0]?.getBoundingClientRect();
      result.bridgeError=nextBridge ? Math.max(...['width','height','top'].map(key=>Math.abs(nextBridge[key]-midBridge[key]))) : null;
      result.reusedBridge=joins.length===1 && midBridge.width>0 && result.bridgeError<.05;
      reopen?.finish();
      return result;
    })()`);
    assert.ok(roundTrip, 'Escape should animate closing the Lens menu');
    assert.equal(roundTrip.inert, true);
    assert.equal(roundTrip.pointerEvents, 'none');
    assert.equal(roundTrip.focusReturned, true);
    assert.equal(roundTrip.end, reveal.from);
    assert.ok(roundTrip.duration < 240);
    assert.equal(roundTrip.reopened, true);
    assert.ok(roundTrip.returnDuration > 0 && roundTrip.returnDuration < reveal.duration,
      'Reversing a partly closed menu takes less time than a full entrance');
    assert.equal(roundTrip.reusedPose, true);
    assert.equal(roundTrip.reusedThickness, true);
    assert.equal(roundTrip.reusedBridge, true, JSON.stringify(roundTrip));
    if (recordReview) {
      await run(`
        flush(()=>lensTrigger.click());
      `);
      await pollForMain(`!document.querySelector('.dropdown-menu.glass-lens-menu')`,'close menu for motion preview');
      await run(`
        flush(()=>lensTrigger.click());
        var reviewMenu=document.querySelector('.dropdown-menu.glass-lens-menu');
        var reviewMenuMotion=reviewMenu.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
        var reviewBridgeMotion=document.querySelector('.glass-menu-bridge').getAnimations()[0];
        reviewMenuMotion.pause();reviewBridgeMotion.pause();
      `);
      await recordReview({
        frames: 22, fps: 14, folder: path.join(out, 'menu-review'), file: path.join(evidence, 'lens-menu-review.gif'),
        capture: async index => {
          await run(`
            reviewMenuMotion.currentTime=reviewBridgeMotion.currentTime=
              reviewMenuMotion.effect.getTiming().duration*Math.min(.999,${index}/17);
          `);
          return captureLens({ x: 45, y: 80, width: 480, height: 340 });
        },
      });
      await run('reviewMenuMotion.finish()');
    }
    const pointerThrough = await run(`(() => {
      const menu=document.querySelector('.dropdown-menu.glass-lens-menu');
      const bounds=menu.getBoundingClientRect();
      const target=document.body.appendChild(document.createElement('button'));
      target.textContent='Click';
      target.style.cssText='position:fixed;z-index:900;left:'+bounds.left+'px;top:'+bounds.top+'px;width:50px;height:24px';
      let clicks=0;target.onclick=()=>clicks++;
      flush(()=>document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})));
      const underCursor=document.elementFromPoint(bounds.left+24,bounds.top+12);
      underCursor?.focus();underCursor?.click();
      const stillHasFocus=document.activeElement===target;
      const motion=menu.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
      motion?.finish();target.remove();
      return clicks===1 && stillHasFocus && !!motion;
    })()`);
    assert.equal(pointerThrough, true, 'a closing menu must let the next click reach what is behind it');
    await wait();
    assert.equal(await run(`!!document.querySelector('.dropdown-menu.glass-lens-menu')`), false);
    const headerTintSample = await run(`(() => {
      lensScroll.firstElementChild.style.background='linear-gradient(#bf553f 0 170px,#405fc6 170px)';
      upperLens.style.setProperty('--ap-tone-density','0');
      lensScroll.scrollTo({top:92,behavior:'instant'});
      const rect=upperLens.getBoundingClientRect();
      return {x:Math.floor(rect.left+rect.width/2)-8,y:Math.floor(rect.bottom)-13,width:16,height:7};
    })()`);
    const warmHeader = await warmBias(headerTintSample);
    await run(`lensScroll.scrollTo({top:265,behavior:'instant'})`);
    const coolHeader = await warmBias(headerTintSample);
    assert.ok(warmHeader - coolHeader > 12, `scrolling underneath the toolbar must update its color (${warmHeader}, ${coolHeader})`);

    await run(`var readScrollBend=()=>{
      const bounds=upperLens.getBoundingClientRect();
      const neutral=Number(getComputedStyle(upperLens.querySelector('feFlood')).floodOpacity);
      const bend=Number(getComputedStyle(upperLens).getPropertyValue('--ap-scroll-bend'));
      return {bend,neutral,bounds:[bounds.x,bounds.y,bounds.width,bounds.height]};
    };
    var scrollLensTo=top=>new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Search scroll event did not arrive')),1500);
      lensScroll.addEventListener('scroll',()=>{clearTimeout(timeout);resolve(readScrollBend());},{once:true});
      lensScroll.scrollTo({top,behavior:'instant'});
    })`);
    const still = await run(`readScrollBend()`);
    const slowScroll = await run(`scrollLensTo(lensScroll.scrollTop - 1)`);
    const fastScroll = await run(`scrollLensTo(70)`);
    assert.equal(slowScroll.bend, 0);
    assert.equal(fastScroll.bend, 1);
    assert.ok(fastScroll.neutral < still.neutral - .25, 'fast scroll must increase the displacement driven by the bevel');
    assert.deepEqual(fastScroll.bounds, still.bounds, 'scroll feedback must keep the toolbar in place');
    await wait();
    assert.deepEqual(await run(`readScrollBend()`), still, 'stopping must return the bevel to its resting strength');
    await run(`document.documentElement.dataset.reduceMotion='true'`);
    assert.deepEqual(await run(`scrollLensTo(265)`), still, 'reduced motion must keep the resting strength while scrolling');
    await run(`delete document.documentElement.dataset.reduceMotion`);

    await run(`upperLens.style.removeProperty('--ap-tone-density');lensScroll.firstElementChild.style.background='#121620';lensTrigger.click()`); await wait();
    await captureLens({ x:45,y:80,width:480,height:238 });
    const menuToneRegions = await run(`(() => {
      const menu=document.querySelector('.dropdown-menu.glass-lens-menu');
      const rect=menu.getBoundingClientRect();const text=menu.querySelector('button > span').getBoundingClientRect();
      return {plate:{x:Math.floor(rect.left)+28,y:Math.floor(rect.bottom)-8,width:20,height:5},
        text:{x:Math.floor(text.x),y:Math.floor(text.y),width:Math.ceil(text.width),height:Math.ceil(text.height)}};
    })()`);
    const headerToneText = await run(`(() => {
      const rect=upperLens.querySelector('.page-title').getBoundingClientRect();
      return {x:Math.floor(rect.x),y:Math.floor(rect.y),width:Math.ceil(rect.width),height:Math.ceil(rect.height)};
    })()`);
    const menuDark={plate:await grayLevels(menuToneRegions.plate),text:await grayLevels(menuToneRegions.text)};
    const headerDark=await grayLevels(headerToneText);
    fs.writeFileSync(path.join(evidence, 'lens-tone-menu-dark.png'), (await captureLens({ x:45,y:80,width:480,height:165 })).toPNG());
    await run(`var menuRows=[...document.querySelectorAll('.dropdown-menu.glass-lens-menu [role="menuitem"]')];
      var hoverRow=row=>row.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',bubbles:true}));
      var navRow=(row,key)=>row.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      var indicatorY=ink=>Number.parseFloat(getComputedStyle(ink,'::before').translate.split(' ')[1]);`);
    const indicatorRegion = await run(`(() => {
      const rect=menuRows[0].getBoundingClientRect();
      return {x:Math.floor(rect.right)-33,y:Math.floor(rect.top+rect.height/2)-3,width:16,height:6};
    })()`);
    const darkIndicator = await grayLevels(indicatorRegion);
    await run(`hoverRow(menuRows[1])`);
    assert.equal(await run(`menuRows[1].hasAttribute('data-lens-highlighted')`), true);
    assert.ok(darkIndicator.median > (await grayLevels(indicatorRegion)).median + 6, 'the indicator brightens dark glass');
    await run(`menuRows[1].closest('.glass-lens-menu').dispatchEvent(new PointerEvent('pointerleave'))`);
    await run(`navLens.style.background='#f4f6fb';lensScroll.firstElementChild.style.background='#f4f6fb'`);
    const menuLight={plate:await grayLevels(menuToneRegions.plate),text:await grayLevels(menuToneRegions.text)};
    const headerLight=await grayLevels(headerToneText);
    fs.writeFileSync(path.join(evidence, 'lens-tone-menu-light.png'), (await captureLens({ x:45,y:80,width:480,height:165 })).toPNG());
    assert.ok(menuDark.plate.median < 80 && menuDark.text.high > 155, `dark menu needs light text ${JSON.stringify(menuDark)}`);
    assert.ok(menuLight.plate.median > 175 && menuLight.text.low < 100, `light menu needs dark text ${JSON.stringify(menuLight)}`);
    assert.ok(headerDark.median < 80 && headerDark.high > 155, `dark header needs light text ${JSON.stringify(headerDark)}`);
    assert.ok(headerLight.median > 175 && headerLight.low < 100, `light header needs dark text ${JSON.stringify(headerLight)}`);
    const lightIndicator = await grayLevels(indicatorRegion);
    await run(`hoverRow(menuRows[1])`);
    assert.ok(lightIndicator.median < (await grayLevels(indicatorRegion)).median - 6, 'the indicator darkens light glass');
    await run(`navRow(menuRows[0], 'Home')`);
    await captureLens({ x:45,y:80,width:480,height:165 });
    await run(`var menuStretch=0;
      document.addEventListener('transitionrun',e=>{
        if (e.propertyName!=='translate' || !e.target.hasAttribute('data-lens-menu-highlight')) return;
        const motion=e.target.getAnimations({subtree:true}).find(a=>a.id==='lens-selection');
        if (!motion) return;
        motion.currentTime=56;
        menuStretch=Number(getComputedStyle(e.target,'::before').scale.split(' ')[1]);
      });void 0`);
    const movement = await run(`(() => {
      const ink=menuRows[0].closest('.glass-menu-ink');
      document.documentElement.dataset.testTransitions='';
      const start=indicatorY(ink);
      navRow(menuRows[0], 'ArrowDown');
      indicatorY(ink);
      const transition=ink.getAnimations({subtree:true}).find(item=>item.transitionProperty==='translate');
      const focused=document.activeElement===menuRows[1];
      if (!transition) return {start,end:indicatorY(ink),focused};
      transition.pause();transition.currentTime=45;
      const midpoint=indicatorY(ink);
      transition.finish();
      return {start,midpoint,end:indicatorY(ink),focused};
    })()`);
    assert.ok(movement.focused && movement.start < movement.midpoint && movement.midpoint < movement.end,
      `keyboard navigation must slide the same indicator ${JSON.stringify(movement)}`);
    await captureLens({ x:45,y:80,width:480,height:165 });
    assert.ok(await run('menuStretch>1.1'), 'menu highlight stretches along its travel');
    await run(`document.documentElement.dataset.reduceMotion='true';navRow(menuRows[1],'ArrowUp')`);
    await captureLens({ x:45,y:80,width:480,height:165 });
    assert.deepEqual(await run(`(() => {
      const ink=menuRows[0].closest('.glass-menu-ink');
      const duration=parseFloat(getComputedStyle(ink,'::before').transitionDuration);
      return [menuRows[0].hasAttribute('data-lens-highlighted'),indicatorY(ink),duration<.001];
    })()`), [true,movement.start,true]);
    await run(`delete document.documentElement.dataset.reduceMotion;delete document.documentElement.dataset.testTransitions`);
    await run(`menuRows[1].disabled=true;hoverRow(menuRows[1])`);
    assert.equal(await run(`menuRows[1].hasAttribute('data-lens-highlighted')`), false);
    await run(`menuRows[1].disabled=false`);
    await run(`aimLens(document.querySelector('.dropdown-menu.glass-lens-menu'), .5)`);
    await captureLens({ x:45,y:80,width:480,height:165 });
    assert.equal(await run(`getComputedStyle(document.querySelector('.dropdown-menu.glass-lens-menu > .glass-refraction')).backgroundImage.split('radial-gradient').length - 1`), 5);
    await run(`document.dispatchEvent(new PointerEvent('pointerleave'))`);
    await withPress('.dropdown-menu.glass-lens-menu [role="menuitem"]', async press => {
      const menu = `document.querySelector('.dropdown-menu.glass-lens-menu')`;
      const resting = await run(`lensPressure(${menu})`);
      await press(true);
      const pressed = await run(`lensPressure(${menu})`);
      assert.ok(pressed.neutral > resting.neutral + .5);
      assert.notEqual(pressed.scale, resting.scale);
      assert.deepEqual(pressed.layout, resting.layout);
      await press(false);
      assert.deepEqual(await run(`lensPressure(${menu})`), resting);
    });

    await run(`
      var SelectFixture=load(path.join(root,'renderer/components/Select.tsx')).Select;
      var selectToneHost=document.body.appendChild(document.createElement('div'));
      selectToneHost.style.cssText='position:fixed;left:650px;top:80px;width:300px;height:220px;z-index:600;padding:14px;background:#121620';
      var selectToneRoot=ReactDOM.createRoot(selectToneHost);
      flush(()=>selectToneRoot.render(React.createElement(SelectFixture,{
        value:'one',ariaLabel:'Tone fixture',onChange:()=>{},options:[{value:'one',label:'One',icon:'folder'},{value:'two',label:'Two'}],
      })));
      selectToneHost.querySelector('button').click();
    `); await wait();
    await captureLens({ x:650,y:80,width:300,height:220 });
    const nativeRegions = await run(`(() => {
      const menu=selectToneHost.querySelector('.custom-select-dropdown:popover-open');
      const rect=menu.getBoundingClientRect(),text=menu.querySelector('.custom-select-option span').getBoundingClientRect();
      return {plate:{x:Math.floor(rect.right)-50,y:Math.floor(rect.bottom)-12,width:12,height:6},
        text:{x:Math.floor(text.x),y:Math.floor(text.y),width:Math.ceil(text.width),height:Math.ceil(text.height)}};
    })()`);
    const nativeDark={plate:await grayLevels(nativeRegions.plate),text:await grayLevels(nativeRegions.text)};
    await run(`selectToneHost.style.background='#f4f6fb'`);
    const nativeLight={plate:await grayLevels(nativeRegions.plate),text:await grayLevels(nativeRegions.text)};
    assert.ok(nativeDark.plate.median < 80 && nativeDark.text.high > 155, `dark native popover needs light text ${JSON.stringify(nativeDark)}`);
    assert.ok(nativeLight.plate.median > 175 && nativeLight.text.low < 100, `light native popover needs dark text ${JSON.stringify(nativeLight)}`);
    await run(`flush(()=>navRow(selectToneHost.querySelector('button'), 'ArrowDown'))`);
    assert.equal(await run(`selectToneHost.querySelector('[data-lens-highlighted]')?.textContent.trim()`), 'Two');
    await run(`flush(()=>navRow(selectToneHost.querySelector('button'), 'ArrowUp'))`);
    await run(`aimLens(selectToneHost.querySelector('.custom-select-dropdown:popover-open'), .5)`);
    await captureLens({ x:650,y:80,width:300,height:220 });
    assert.equal(await run(`getComputedStyle(selectToneHost.querySelector('.custom-select-dropdown:popover-open'), '::backdrop').backgroundImage.split('radial-gradient').length - 1`), 5);
    await run(`document.dispatchEvent(new PointerEvent('pointerleave'))`);
    await withPress('.custom-select-dropdown:popover-open [role="option"]', async press => {
      const menu = `selectToneHost.querySelector('.custom-select-dropdown:popover-open')`;
      const resting = await run(`lensPressure(${menu})`);
      await press(true);
      const pressed = await run(`lensPressure(${menu})`);
      assert.ok(pressed.neutral > resting.neutral + .5);
      assert.notEqual(pressed.scale, resting.scale);
      assert.deepEqual(pressed.layout, resting.layout);
      await press(false);
    });
    await run(`
      selectToneHost.style.cssText='position:fixed;right:9px;bottom:9px;width:230px;z-index:600';
      flush(()=>selectToneRoot.render(React.createElement(SelectFixture,{
        key:'long',value:'34',ariaLabel:'Long menu fixture',onChange:()=>{},
        options:Array.from({length:42},(_,i)=>({value:String(i),label:'Option '+(i+1)})),
      })));
      var longTrigger=selectToneHost.querySelector('button');
      var longKey=key=>flush(()=>navRow(longTrigger,key));
      var longMenu=()=>selectToneHost.querySelector('.custom-select-dropdown:popover-open');
      var longList=()=>longMenu().querySelector('.custom-select-list');
      var longTween=()=>longMenu()?.getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k));
      longTrigger.focus();
      longKey('ArrowDown');
    `);
    const upward = await run(`(()=>{
      const menu=longMenu(), list=longList(), trigger=longTrigger.getBoundingClientRect();
      const top=parseFloat(menu.style.top), left=parseFloat(menu.style.left);
      const bridge=document.querySelector('.glass-menu-bridge');
      longTween().pause();
      longTween().currentTime=55;
      list.dispatchEvent(new Event('scroll'));
      return {up:menu.classList.contains('drop-up') && top+menu.offsetHeight<trigger.top,
        fits:left>=0 && left+menu.offsetWidth<=innerWidth && top>=0,
        scrolling:list.scrollTop>0 && list.scrollHeight>list.clientHeight,
        contained:getComputedStyle(list).overscrollBehaviorY==='contain',
        joined:!!bridge?.isConnected && Math.abs(bridge.offsetTop+bridge.offsetHeight-trigger.top)<1};
    })()`);
    assert.deepEqual(upward,{up:true,fits:true,scrolling:true,contained:true,joined:true},'List scrolling must preserve the upward bridge');
    await pollForMain(`longMenu()?.hasAttribute('data-lens-tone') && !!document.querySelector('.glass-menu-bridge')`,'native drop-up keeps its bridge after scroll dispatch');
    const upwardMenuClip=await run(`({x:innerWidth-280,y:innerHeight-350,width:280,height:350})`);
    await run(`(() => {
      const neck=document.querySelector('.glass-menu-bridge').getAnimations()[0];
      neck.pause();neck.currentTime=55;
    })()`);
    fs.writeFileSync(path.join(evidence,'lens-menu-upward-opening.png'), (await captureLens(upwardMenuClip)).toPNG());
    await run(`longTween().finish()`);
    await pollForMain(`!!longList().querySelector('[data-lens-highlighted]') && !document.querySelector('.glass-menu-bridge')`,'long menu settles on the selected row');
    const navigation = await run(`(async()=>{
      const doc=document.documentElement;
      doc.dataset.testTransitions='';
      const list=longList();
      const read=()=>{
        const row=list.querySelector('[data-active="true"]');
        const expected=row.getBoundingClientRect().top-list.getBoundingClientRect().top-list.clientTop+list.scrollTop+2;
        const visible=row.getBoundingClientRect().top>=list.getBoundingClientRect().top-1 &&
          row.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
        return {aligned:Math.abs(indicatorY(list)-expected)<1,visible,scroll:list.scrollTop,
          active:document.getElementById(longTrigger.getAttribute('aria-activedescendant'))===row,
          end:Math.abs(list.scrollTop-(list.scrollHeight-list.clientHeight))<1};
      };
      indicatorY(list);
      longKey('Home');
      await Promise.resolve();
      const first=read();
      longKey('End');
      await Promise.resolve();
      const last=read();
      delete doc.dataset.testTransitions;
      return {first,last,focused:document.activeElement===longTrigger};
    })()`);
    assert.ok(navigation.focused && navigation.first.scroll===0 && navigation.last.scroll>0 && navigation.last.end &&
      [navigation.first,navigation.last].every(row=>row.aligned && row.visible && row.active),JSON.stringify(navigation));
    fs.writeFileSync(path.join(evidence,'lens-menu-upward.png'), (await captureLens(upwardMenuClip)).toPNG());
    await run(`longKey('Escape')`);
    assert.equal(await run(`longMenu()?.inert && document.activeElement===longTrigger`),true);
    await pollForMain(`!longMenu() && !document.querySelector('.glass-menu-bridge')`,'Escape releases the long menu and bridge');
    await run(`selectToneRoot.unmount();selectToneHost.remove();if (!document.querySelector('.dropdown-menu.glass-lens-menu')) lensTrigger.click()`); await wait();
    await run(`document.documentElement.dataset.acrylic='active';document.documentElement.dataset.appBackground='none'`); await wait();
    assert.equal(await run(`lensBackdrop(document.querySelector('.titlebar'))`), 'none', 'the frame must leave the native acrylic to DWM');
    assert.match(await run(`lensBackdrop(upperLens)`), /url\(/, 'page content remains available inside an acrylic window');
    const reopenLensMenu = async () => {
      await run(`if (!document.querySelector('.dropdown-menu.glass-lens-menu')) document.getElementById('lens-menu-trigger').click()`);
      await captureLens({ x: 45, y: 80, width: 480, height: 340 });
    };
    await run(`appearance.saveAppearance({...appearance.readAppearance(),quality:'light'})`); await wait();
    await reopenLensMenu();
    assert.doesNotMatch(await run(`lensBackdrop(upperLens)`), /url\(/);
    assert.doesNotMatch(await run(`lensBackdrop(document.querySelector('.dropdown-menu.glass-lens-menu'))`), /url\(/);
    await run(`appearance.saveAppearance({...appearance.readAppearance(),quality:'full',scopes:['menus']})`); await wait();
    await reopenLensMenu();
    assert.doesNotMatch(await run(`lensBackdrop(upperLens)`), /url\(/);
    assert.equal(await run(`getComputedStyle(lensScroll).maskImage`), 'none');
    assert.match(await run(`lensBackdrop(document.querySelector('.dropdown-menu.glass-lens-menu'))`), /url\(/);
    await run(`appearance.saveAppearance({...appearance.readAppearance(),scopes:['header']})`); await wait();
    await reopenLensMenu();
    assert.match(await run(`lensBackdrop(upperLens)`), /url\(/);
    assert.doesNotMatch(await run(`lensBackdrop(document.querySelector('.dropdown-menu.glass-lens-menu'))`), /url\(/);
    await run(`document.activeElement.click()`); await wait();
    assert.equal(await run(`navActions === 1 && !document.querySelector('.dropdown-menu.glass-lens-menu')`), true);
    await run(`appearance.saveAppearance({...appearance.readAppearance(),scopes:['header','menus']});document.documentElement.dataset.reduceMotion='true'`); await wait();
    await run(`document.getElementById('lens-menu-trigger').click()`);
    assert.equal(await run(`document.querySelector('.dropdown-menu.glass-lens-menu')?.hasAttribute('data-glass-reveal')`), false);
    assert.equal(await run(`!!document.querySelector('.glass-menu-bridge')`),false,'reduced motion skips the bridge');
    await run(`flush(()=>lensTrigger.click())`);
    assert.equal(await run(`!!document.querySelector('.dropdown-menu.glass-lens-menu')`), false, 'reduced motion removes the menu immediately');
    await run(`delete document.documentElement.dataset.reduceMotion`);
    await run(`navRoot.unmount();navLens.remove()`);

    await run(`
      var ContextFixture=load(path.join(root,'renderer/components/ContextMenu.tsx')).ContextMenu;
      var contextHost=document.body.appendChild(document.createElement('div'));
      contextHost.style.cssText='position:fixed;inset:0;z-index:250;background:linear-gradient(132deg,#182637,#2d3f58 57%,#3f3048)';
      var contextRoot=ReactDOM.createRoot(contextHost),contextActions=0,contextCloses=0;
      function ContextDemo(){
        const [point,setPoint]=React.useState(null);
        return React.createElement(React.Fragment,null,
          React.createElement('div',{className:'context-hit-area',style:{position:'absolute',inset:0},onContextMenu:event=>{
            event.preventDefault();setPoint({x:event.clientX,y:event.clientY});
          }}),
          point&&React.createElement(ContextFixture,{anchor:point,autoFocus:true,onClose:()=>{contextCloses++;setPoint(null);},items:[
            {label:t('downloads.openFolder'),icon:'folder',onClick:()=>contextActions++},
            {label:t('downloads.pause'),icon:'pause',onClick:()=>contextActions++},
            {label:t('downloads.speedLimits'),onClick:()=>contextActions++},
            {divider:true},{label:t('common.delete'),danger:true,onClick:()=>contextActions++}
          ]}));
      }
      flush(()=>contextRoot.render(React.createElement(ContextDemo)));
      var contextMenu=()=>document.querySelector('.context-menu.glass-lens-menu');
      var contextTween;
      var contextOpen=(x,y)=>{
        flush(()=>contextHost.querySelector('.context-hit-area').dispatchEvent(new MouseEvent('contextmenu',{
          bubbles:true,cancelable:true,button:2,clientX:x,clientY:y
        })));
        contextTween=contextMenu()?.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
        if (contextTween) { contextTween.pause();contextTween.currentTime=0; }
        return !!contextTween;
      };
      var contextPose=time=>{
        contextTween.currentTime=time;
        const plate=contextMenu().querySelector('.glass-refraction');
        const rect=plate.getBoundingClientRect(), computed=getComputedStyle(plate);
        const insets=computed.clipPath.slice(6).split(' round ')[0].trim().split(/\\s+/).map(parseFloat);
        const [top,right=top,bottom=top,left=right]=insets;
        const width=rect.width-left-right,height=rect.height-top-bottom;
        return {x:rect.left+left+width/2,y:rect.top+top+height/2,width,height,
          thickness:Number(computed.getPropertyValue('--ap-menu-thickness'))};
      };
      var contextDismiss=(source='escape')=>{
        flush(()=>source==='outside'
          ? document.querySelector('.context-menu-backdrop').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))
          : document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
        contextTween=contextMenu()?.getAnimations().find(item=>item.effect.getTiming().duration===155);
        if (contextTween) { contextTween.pause();contextTween.currentTime=0; }
        return !!contextTween;
      };
      true;
    `);
    const viewport = await run(`({width:innerWidth,height:innerHeight})`);
    for (const [x,y] of [[150,115],[viewport.width-16,viewport.height-14]]) {
      assert.equal(await run(`contextOpen(${x},${y})`), true);
      await captureLens({ x:0,y:0,width:viewport.width,height:viewport.height });
      const { first, middle, last, focus, hit } = await run(`(() => {
        const first=contextPose(0),middle=contextPose(85),last=contextPose(239);
        const action=contextMenu().querySelector('[role="menuitem"]');
        const rect=action.getBoundingClientRect();
        const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
        return {first,middle,last,focus:contextMenu().contains(document.activeElement),hit:action.contains(hit)};
      })()`);
      assert.ok(Math.abs(first.x-x)<3 && Math.abs(first.y-y)<3 && first.width<13 && first.height<13,
        `context menu must start at the click (${x}, ${y}), received ${JSON.stringify(first)}`);
      assert.ok(first.width<middle.width && middle.width<last.width && first.thickness<middle.thickness && middle.thickness<last.thickness);
      assert.ok(last.x-last.width/2>=7 && last.y-last.height/2>=7 && last.x+last.width/2<=viewport.width-7 && last.y+last.height/2<=viewport.height-7);
      assert.ok(focus && hit, 'the opened menu keeps focus and receives pointer input');
      if (x>viewport.width/2) assert.ok(last.x<first.x-30 && last.y<first.y-30, 'the corner menu unfolds inward');
      else await run(`contextTween.currentTime=85;contextTween.play()`);
    }
    const closing = await run(`(() => {
      contextTween.currentTime=85;contextTween.play();
      const before=contextPose(85);
      if (!contextDismiss('outside')) return null;
      const first=contextPose(0),last=contextPose(154);
      const hit=document.elementFromPoint(first.x,first.y);
      return {before,first,last,inert:contextMenu().inert,backdrop:!!document.querySelector('.context-menu-backdrop'),
        passesInput:hit?.classList.contains('context-hit-area'),closed:contextCloses};
    })()`);
    assert.ok(closing?.inert && !closing.backdrop && closing.passesInput && closing.closed===0,
      `closing must hand input back before removing the menu ${JSON.stringify(closing)}`);
    assert.ok(Math.abs(closing.before.thickness-closing.first.thickness)<.04 && closing.first.width>closing.last.width);
    assert.ok(Math.abs(closing.last.x-(viewport.width-16))<3 && Math.abs(closing.last.y-(viewport.height-14))<3);

    const reversal = await run(`(() => {
      contextTween.currentTime=70;contextTween.play();
      const before=contextPose(70);
      if (!contextOpen(innerWidth-16,innerHeight-14)) return null;
      return {before,after:contextPose(0),inert:contextMenu().inert};
    })()`);
    assert.ok(reversal && !reversal.inert && Math.abs(reversal.before.thickness-reversal.after.thickness)<.04,
      `a new click at the same position must reverse the in-flight close ${JSON.stringify(reversal)}`);
    await run(`contextTween.finish()`); await wait();
    assert.equal(await run(`contextCloses`),0);
    assert.equal(await run(`contextDismiss()`), true);
    await run(`contextTween.finish()`); await wait();
    assert.equal(await run(`contextCloses===1 && !contextMenu()`), true);

    assert.equal(await run(`contextOpen(150,115)`), true);
    await run(`contextTween.finish()`); await wait();
    await run(`flush(()=>contextMenu().querySelector('button').click())`);
    assert.equal(await run(`contextActions===1 && contextMenu()?.inert`), true);
    await run(`contextMenu().getAnimations().find(item=>item.effect.getTiming().duration===155).finish()`); await wait();
    assert.equal(await run(`contextCloses===2 && !contextMenu()`), true);
    await run(`document.documentElement.dataset.reduceMotion='true'`);
    assert.equal(await run(`contextOpen(150,115)`), false);
    assert.equal(await run(`contextMenu().hasAttribute('data-glass-reveal')`), false);
    await run(`flush(()=>contextMenu().querySelector('button').click())`);
    assert.equal(await run(`contextActions===2 && contextCloses===3 && !contextMenu()`), true);
    await run(`delete document.documentElement.dataset.reduceMotion;contextRoot.unmount();contextHost.remove();button(t('appearance.preset.liquid')).click()`); await wait();

    await run(`switchFor('appearance.acrylic').click()`); await wait();
    assert.equal(material.status().enabled,true); assert.equal(material.status().active,supported);
    assert.equal(await run(`document.documentElement.dataset.acrylic`),supported?'active':'off');
    assert.equal(JSON.parse(fs.readFileSync(path.join(out,'native.json'))).enabled,true);
    const dwmValues = {};
    if (supported) { dwmValues.acrylic = readBackdrop(win); assert.equal(dwmValues.acrylic, 3); }
    await pollForMain(`switchFor('appearance.nativeMaterial')?.disabled===false`, 'native material selector did not become ready');
    await run(`switchFor('appearance.nativeMaterial').click()`);
    const micaOption = `[...document.querySelectorAll('[role=option]')].find(el=>el.textContent.trim()===t('appearance.nativeMaterial.mica'))`;
    await pollForMain(`!!${micaOption}`, 'native material menu did not offer Mica');
    await run(`${micaOption}.click()`); await wait();
    assert.equal(material.status().material, 'mica');
    assert.equal(await run(`appearance.readAppearance().nativeMaterial`), 'mica');
    if (supported) { dwmValues.mica = readBackdrop(win); assert.equal(dwmValues.mica, 2); }
    await run(`switchFor('appearance.acrylic').click()`); await wait();
    assert.equal(await run(`switchFor('appearance.nativeMaterial')===null`),true);
    assert.equal(await run(`appearance.readAppearance().nativeMaterial`),'mica','turning glass off preserves the chosen material');
    await run(`switchFor('appearance.acrylic').click()`); await wait();
    assert.equal(await run(`switchFor('appearance.nativeMaterial').textContent.includes(t('appearance.nativeMaterial.mica'))`),true,'the selected material returns when glass is enabled');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),background:'none'})`); await wait();
    if (supported) assert.equal(await run(`getComputedStyle(document.querySelector('.sidebar')).backdropFilter`),'none','native navigation must not blur DWM twice');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),nativeMaterial:'acrylic',background:'aurora'})`); await wait();
    // Snapshots use synthetic gradients only, never the native desktop backdrop.
    await run(`switchFor('appearance.acrylic').click()`); await wait();
    if (supported) { dwmValues.off = readBackdrop(win); assert.equal(dwmValues.off, 1); }
    await run(`document.querySelectorAll('.ap-advanced')[0].open=true;switchFor('appearance.scope.sidebar').click()`); await wait();
    assert.equal(await run(`getComputedStyle(document.querySelector('.sidebar')).backdropFilter`),'none');
    await run(`switchFor('appearance.scope.sidebar').click();appearance.saveAppearance({...appearance.readAppearance(),radii:{panels:16,cards:18,buttons:10,inputs:12}})`); await wait();
    assert.equal(await run(`getComputedStyle(document.querySelector('.stg-card')).borderRadius`),'18px');
    await run(`document.documentElement.style.setProperty('--radius-scale','14px');appearance.saveAppearance({...appearance.readAppearance(),radii:{panels:null,cards:null,buttons:null,inputs:null}})`); await wait();
    assert.equal(await run(`getComputedStyle(document.querySelector('.stg-card')).borderRadius`),'14px');
    await run(`document.querySelectorAll('.ap-advanced')[1].open=true;setInput('.ap-advanced input[type=text]','Fixture Aero')`); await wait();
    await run(`button(t('appearance.saveProfile')).click()`); await wait();
    assert.equal(await run(`load(path.join(root,'renderer/utils/appearance-profiles.ts')).loadAppearanceProfiles()[0].name`),'Fixture Aero');
    // Exercise real download/export and file input/import, including invalid JSON.
    const exported = new Promise((resolve,reject) => {
      win.webContents.session.once('will-download', (_event,item) => {
        const destination=path.join(out,'export.appearance.json'); item.setSavePath(destination);
        item.once('done',(_event,state)=>state==='completed'?resolve(destination):reject(Error(state)));
      });
    });
    await run(`button(t('appearance.export')).click()`);
    const exportedPath = await exported;
    const profile=JSON.parse(fs.readFileSync(exportedPath,'utf8')); assert.equal(profile.name,'Fixture Aero');
    await run(`var imported=${JSON.stringify({...profile,name:'Imported look'})};var input=document.querySelector('.ap-advanced input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(imported)],'profile.json',{type:'application/json'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));true;`); await wait();
    assert.equal(await run(`load(path.join(root,'renderer/utils/appearance-profiles.ts')).loadAppearanceProfiles().length`),2);
    await run(`var transfer=new DataTransfer();transfer.items.add(new File(['invalid'],'bad.json',{type:'application/json'}));var input=document.querySelector('.ap-advanced input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));true;`); await wait();
    assert.equal(await run(`document.querySelector('[role=alert]').textContent`),await run(`t('appearance.profileError')`));
    await run(`var canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;canvas.getContext('2d').fillRect(0,0,64,64);new Promise(resolve=>canvas.toBlob(blob=>{var transfer=new DataTransfer();transfer.items.add(new File([blob],'wallpaper.png',{type:'image/png'}));var input=document.querySelector('.ap-actions input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));resolve();},'image/png'));`); await wait();
    assert.equal(await run(`appearance.readAppearance().background`),'image');
    assert.equal(await run(`appearance.readAppearance().wallpaper.startsWith('data:image/png;base64,')`),true);
    assert.equal(await run(`JSON.parse(localStorage.getItem('havvn.appearance.v1')).wallpaper`),'','sliders must not rewrite the image');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),blur:17})`); await wait();
    assert.equal(await run(`appearance.readAppearance().wallpaper.startsWith('data:image/png;base64,')`),true);
    await run(`button(t('appearance.removeImage')).click()`); await wait();
    assert.equal(await run(`appearance.readAppearance().wallpaper`),'');
    assert.equal(await run(`localStorage.getItem('havvn.appearance.wallpaper.v1')`),null);
    await run(`load(path.join(root,'renderer/utils/appearance-profiles.ts')).applyAppearanceProfile(load(path.join(root,'renderer/utils/appearance-profiles.ts')).loadAppearanceProfiles()[0])`); await wait();
    assert.equal(await run(`appearance.readAppearance().background`),'aurora');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),intensity:0})`); await wait();
    assert.equal(await run(`getComputedStyle(document.querySelector('.sidebar')).backdropFilter`),'none');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),intensity:70})`); await wait();
    await run(`appearance.saveAppearance({...appearance.readAppearance(),quality:'light'})`); await wait();
    assert.equal(await run(`getComputedStyle(document.querySelector('.sidebar')).backdropFilter.includes('blur(8px)')`),true);
    await run(`appearance.saveAppearance({...appearance.readAppearance(),quality:'full'});document.querySelectorAll('.ap-advanced')[0].open=false;document.querySelectorAll('.ap-advanced')[1].open=false;document.querySelector('.fixture-main').scrollTop=0`); await wait();
    const capture=async name=>{await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});await wait();const image=await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});assert.equal(image.isEmpty(),false);fs.writeFileSync(path.join(out,name+'.png'),image.toPNG());fs.writeFileSync(path.join(evidence,name+'.png'),image.toPNG());};
    // UI captures use an in-app gradient. DWM is verified independently above;
    // a screenshot of Chromium cannot demonstrate the desktop compositor's pixels.
    const captureNativeControls = async () => {
      win.setSize(1100,920);
      await run(`document.querySelector('.fixture-main').scrollTop=0;appearance.applyThemeGlass(shared.getThemeGlass(shared.APPEARANCE_PRESETS.liquid));appearance.saveAppearance({...appearance.readAppearance(),acrylic:false,nativeMaterial:'acrylic',background:'aurora'})`); await wait();
      await capture('windows11-glass-settings-off');
      await run(`document.querySelector('.fixture-main').scrollTop=0;appearance.applyThemeGlass(shared.getThemeGlass(shared.APPEARANCE_PRESETS.liquid));appearance.saveAppearance({...appearance.readAppearance(),acrylic:true,nativeMaterial:'acrylic',background:'aurora'})`); await wait();
      await capture('windows11-glass-settings-wide');
      win.setSize(520,860); await wait();
      assert.equal(await run(`document.documentElement.scrollWidth<=innerWidth`),true);
      await capture('windows11-glass-settings-narrow');
    };
    await capture('liquid-dark');
    const theme=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    await run(`load(path.join(root,'renderer/utils/theme-library.ts')).applyThemeObject(${JSON.stringify(theme)});button(t('appearance.preset.aero')).click()`); await wait();
    await capture('aero');
    await run(`localStorage.setItem('theme','light');load(path.join(root,'renderer/utils/theme-library.ts')).deactivateTheme()`); await wait(); await capture('liquid-light');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),acrylic:true,nativeMaterial:'mica',background:'none'})`); await wait();
    await capture('native-light-surface');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),acrylic:false,background:'aurora'})`); await wait();
    await run(`popout.openPopout()`); await wait(); assert.ok(detached);
    await run(`appearance.saveAppearance({...appearance.readAppearance(),acrylic:true,nativeMaterial:'mica'})`); await wait();
    if (supported) { dwmValues.detachedMica = readBackdrop(detached); assert.equal(dwmValues.detachedMica, 2); }
    await run(`appearance.saveAppearance({...appearance.readAppearance(),acrylic:false})`); await wait();
    assert.equal(await detached.webContents.executeJavaScript(`document.documentElement.dataset.material`),'liquid');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),material:'frosted',radii:{panels:null,cards:20,buttons:null,inputs:null}})`); await wait();
    assert.equal(await detached.webContents.executeJavaScript(`document.documentElement.dataset.material`),'frosted');
    assert.equal(await detached.webContents.executeJavaScript(`getComputedStyle(document.querySelector('.stg-card')).borderRadius`),'20px');
    await run(`popout.closePopout()`); await wait(); win.setSize(380,920); await wait();
    assert.equal(await run(`document.documentElement.scrollWidth<=innerWidth`),true,'narrow viewport overflow'); await capture('glass-narrow');
    win.setSize(1100,920); await wait();
    await run(`
      var library=load(path.join(root,'renderer/utils/theme-library.ts')),profiles=load(path.join(root,'renderer/utils/appearance-profiles.ts'));
      library.deactivateTheme();library.saveLibrary([]);localStorage.setItem('theme','dark');
      appearance.saveAppearance({...structuredClone(shared.DEFAULT_APPEARANCE),background:'sunset'});
      var Editor=load(path.join(root,'renderer/components/ThemeEditor.tsx')).ThemeEditor;
      var exportedTheme,importedTheme;
      window.api.themes={export:async(theme)=>{exportedTheme=JSON.parse(JSON.stringify(theme));return {success:true};},import:async()=>({success:true,data:importedTheme})};
      function ActualView(){var ctx=ThemeContext.useThemeEditor();return React.createElement('div',{className:'app-container'},React.createElement('aside',{className:'sidebar'},'Navigation'),
        React.createElement('main',{className:'main-content fixture-main stg-main'},React.createElement(Panel,{onProfileApplied:()=>{},profilesLocked:ctx.open})),
        ctx.open?React.createElement(Editor,{onClose:ctx.closeEditor,initialTab:ctx.initialTab}):null);}
      flush(()=>mounted.render(React.createElement(ThemeContext.ThemeEditorProvider,null,React.createElement(ActualView))));true;
    `); await wait();
    assert.equal(await run(`!!button(t('appearance.preset.liquid'))`),false,'glass controls must leave Settings');
    await run(`button(t('appearance.editGlass')).click()`); await wait();
    assert.equal(await run(`document.querySelector('[role=tab][aria-selected=true]').textContent.trim()`),await run(`t('appearance.glassTab')`));
    await run(`button(t('appearance.preset.liquid')).click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'liquid');
    assert.equal(await run(`appearance.readAppearance().material`),'solid','preview cannot persist window settings');
    assert.equal(await run(`appearance.readAppearance().background`),'sunset','presets cannot change the window backdrop');
    await run(`document.querySelector('[aria-label='+JSON.stringify(t('settings.theme.undo'))+']').click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'solid');
    await run(`document.querySelector('[aria-label='+JSON.stringify(t('settings.theme.redo'))+']').click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'liquid');
    await run(`document.querySelector('.ted [aria-label='+JSON.stringify(t('common.close'))+']').click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'solid','cancel restores the active material');
    await run(`button(t('appearance.editGlass')).click()`); await wait();
    await run(`button(t('appearance.preset.aero')).click();setInput('.ted-glass input[type=text]','Theme Aero')`); await wait();
    await run(`button(t('settings.theme.save')).click()`); await wait();
    assert.equal(await run(`library.getActiveTheme().glass.material`),'liquid');
    assert.equal(await run(`library.getActiveTheme().name`),'Theme Aero');
    await run(`button(t('settings.theme.export')).click()`); await wait();
    assert.equal(await run(`JSON.stringify(exportedTheme.glass)===JSON.stringify(library.getActiveTheme().glass)`),true);
    assert.equal(await run(`'acrylic' in exportedTheme.glass || 'wallpaper' in exportedTheme.glass`),false);
    await capture('theme-editor-glass');
    await run(`button(t('appearance.preset.minimal')).click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'solid');
    await run(`document.querySelector('.ted [aria-label='+JSON.stringify(t('common.close'))+']').click()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'liquid','cancel restores SAVED glass');
    await run(`appearance.saveAppearance({...appearance.readAppearance(),backgroundDim:42});library.bootApplyActiveTheme()`); await wait();
    assert.equal(await run(`document.documentElement.dataset.material`),'liquid','window changes and boot preserve active theme glass');
    assert.equal(await run(`profiles.captureAppearanceProfile('Glass profile').appearance.material`),'liquid');
    await run(`button(t('appearance.editGlass')).click()`); await wait();
    await run(`importedTheme={...exportedTheme,name:'Imported Glass'};button(t('settings.theme.import')).click()`); await wait();
    assert.equal(await run(`library.loadLibrary().find(t=>t.name==='Imported Glass').glass.material`),'liquid');
    await run(`button(t('appearance.glassTab')).click()`); await wait();
    win.setSize(380,920); await wait();
    assert.equal(await run(`document.querySelector('.ted').scrollWidth<=document.querySelector('.ted').clientWidth`),true,'glass editor must fit narrow dock');
    assert.equal(await run(`var r=document.querySelector('.ted').getBoundingClientRect();r.left>=0&&r.right<=innerWidth`),true,'dock must stay inside the viewport after resize');
    await capture('theme-editor-glass-narrow');
    await run(`document.querySelector('.ted [aria-label='+JSON.stringify(t('common.close'))+']').click()`); await wait();
    await run(`var solid={id:'solid',name:'Solid',dark:{},light:{},glass:shared.getThemeGlass(shared.DEFAULT_APPEARANCE)};library.saveLibrary([...library.loadLibrary(),solid]);library.activateTheme(solid)`);
    assert.equal(await run(`document.documentElement.dataset.material`),'solid','switching themes changes glass');
    await captureNativeControls();
    await run(`stop();flush(()=>mounted.unmount())`); assert.deepEqual(errors,[]); win.destroy(); clearTimeout(deadline);
    fs.writeFileSync(path.join(evidence,'acceptance.json'),JSON.stringify({passed:true,os:os.release(),electron:process.versions.electron,nativeSupported:supported,dwmValues,screenshotsUseSyntheticBackgrounds:true,nativeCompositorPixelsCaptured:false},null,2));
    console.log(JSON.stringify({passed:true,nativeSupported:supported,checks:['native enable/disable','palette inheritance','scope controls','radii override/reset',
      'profile export/import/apply','invalid file errors','wallpaper import/removal','motion settings','quality',
      'shared Lens rim follows the live background toggle','local clip import, duration validation, playback and reuse',
      'Lens dialog refraction, scope, scrolling, focus and narrow layout',
      'Lens video refraction and press feedback','Lens lower rim splits the colours of moving video detail','Lens tint follows video and scroll content','Lens tone and ink adapt in the player and menus','Lens video tone stays stable near the thresholds','Lens rim reflection follows the pointer','Lens refraction responds to search scroll speed','Lens menu highlight tracks pointer and keyboard','Lens context menu unfolds and returns to the click point','Lens scroll-edge fade and variable refraction in reversible menus','dark/light/Aero screenshots','real detached window mirroring','380px layout','theme editor shortcut and relocation','theme glass undo/redo/cancel','theme save/export/import','theme switch and boot','native/background isolation'],output:out})); app.quit();
  }).catch(error=>{console.error(error);clearTimeout(deadline);app.exit(1);});
}
