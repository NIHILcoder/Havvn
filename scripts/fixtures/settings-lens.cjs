const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

exports.styles = [
  'renderer/styles/appearance-scenes.css', 'renderer/components/GlassControls.css',
  'renderer/components/ThemeEditor.css', 'renderer/components/AppearanceCollection.css',
];

exports.check = async ({ win, run, wait, pause, output }) => {
  const { app } = require('electron');
  const idle = async quality => {
    await pause(500);
    app.getAppMetrics();
    await pause(3000);
    const cpu = app.getAppMetrics().reduce((sum, proc) => sum + proc.cpu.percentCPUUsage, 0);
    const layers = await run('document.querySelectorAll(".stg-glass[data-lens-tone]").length');
    console.log(JSON.stringify({quality, layers, idleCpu: +cpu.toFixed(2)}));
    assert.equal(layers,quality === 'full' ? 2 : 0);
  };
  const resize = async (width,height) => {
    win.setContentSize(width,height);
    await wait(`innerWidth===${width} && innerHeight===${height}`);
    await win.webContents.capturePage();
    await pause(350);
  };
  const capture = async name => {
    await pause(350);
    const shot = await win.webContents.capturePage();
    assert.equal(shot.getSize().width,await run('innerWidth'));
    fs.writeFileSync(path.join(output, name + '.png'), shot.toPNG());
  };
  win.showInactive();
  await resize(1200,830);
  await run(`
    var optics=load(path.join(fixtureRoot,'renderer/utils/appearance.ts')),
        preset=load(path.join(fixtureRoot,'shared/appearance.ts')).APPEARANCE_PRESETS.lens,
        editorContext=load(path.join(fixtureRoot,'renderer/components/ThemeEditorContext.tsx')),
        Editor=load(path.join(fixtureRoot,'renderer/components/ThemeEditor.tsx')).ThemeEditor,
        h=React.createElement, q=s=>document.querySelector(s);
    window.api.appearance={getAcrylic:async()=>({enabled:false,supported:true}),
      setAcrylic:async(enabled,material)=>({enabled,material,supported:true}),onAcrylicChanged:()=>()=>{}};
    function Dock(){
      const {open,initialTab,closeEditor}=editorContext.useThemeEditor();
      return open ? h(Editor,{initialTab,onClose:closeEditor}) : null;
    }
    var stopMotion=optics.installAppearanceMotion(document);
    localStorage.setItem('theme','dark');
    optics.saveAppearance({...preset,background:'living',backgroundDim:8});
    dom.flushSync(()=>tree.render(h(FixtureI18nProvider,null,h(ThemeProvider,null,
      h('div',{className:'app-container'},h('main',{className:'main-content'},h(Settings))),h(Dock)))));
    true;`);
  await wait('!!q(".stg-nav")');
  await run(`nav('connection');true;`);
  await wait('!!row("settings.downSpeed")');
  await run(`input(row('settings.downSpeed').querySelector('input'),'777');true;`);
  await wait('!!q(".stg-save[data-lens-tone]") && !!q(".stg-nav-selection[data-lens-tone]")');
  assert.equal(await run('document.querySelectorAll(".stg-nav .glass-refraction").length'), 1);
  await capture('settings-lens');
  const checkTravel = async () => {
    const result = await run(`(() => {
      const plate=q('.stg-nav-selection'), filter=plate.querySelector('feDisplacementMap');
      const motion=()=>plate.getAnimations().find(a=>a.id==='lens-selection');
      const rect=()=>plate.getBoundingClientRect();
      const error=(a,b)=>Math.max(...['left','top','width','height'].map(k=>Math.abs(a[k]-b[k])));
      nav('downloads');
      const outbound=motion();
      outbound.pause(); outbound.currentTime=85;
      const midway=rect();
      nav('connection');
      const reverse=motion();
      reverse.pause(); reverse.currentTime=0;
      const jump=error(midway,rect());
      reverse.finish();
      const resting=error(rect(),q('.stg-nav-item.on').getBoundingClientRect());
      document.documentElement.dataset.reduceMotion='true';
      nav('downloads');
      const still=!motion() && !q('.stg-head h1').getAnimations().length;
      nav('connection');
      delete document.documentElement.dataset.reduceMotion;
      return {jump,resting,still,reused:!!filter && filter===q('.stg-nav-selection feDisplacementMap')};
    })()`);
    assert.ok(result.jump<1 && result.resting<1 && result.still && result.reused, JSON.stringify(result));
  };
  await checkTravel();
  await resize(540,760);
  await checkTravel();
  await resize(1200,830);
  // The two ends of the same pane should react independently. Keep the
  // backdrop fixed and compare with just the lip disabled, not a new theme.
  const strip = await run(`(() => {
    q('.stg-scroll').scrollTop=0;
    window.testPane=q('.stg-card[data-lens-tone] > [data-panel-glass]');
    const r=testPane.getBoundingClientRect();
    window.testLight=document.head.appendChild(document.createElement('style'));
    testLight.textContent='html body::before{inset:0!important;animation:none!important;background:linear-gradient(to right,#080808 '+r.left+'px,#080808 '+(r.left+r.width*.45)+'px,white '+(r.left+r.width*.55)+'px)!important}';
    return {x:Math.ceil(r.left), y:Math.ceil(r.top), width:Math.floor(r.width)-2, height:29};
  })()`);
  const readLip = async () => {
    await pause(180);
    const image = await win.webContents.capturePage(strip);
    const pixels = image.toBitmap();
    const {width,height} = image.getSize();
    const luminance = (fraction, y) => {
      const offset=4*(Math.floor(y*height/strip.height)*width+Math.floor(fraction*width));
      return (pixels[offset]+pixels[offset+1]+pixels[offset+2])/3;
    };
    return [luminance(.25,2),luminance(.75,2),luminance(.75,26)];
  };
  const lit = await readLip();
  await run("testPane.style.setProperty('--ap-workspace-face','var(--ap-workspace-fill)')");
  const plain = await readLip();
  await run("testPane.style.removeProperty('--ap-workspace-face');testLight.remove();delete window.testLight;delete window.testPane");
  assert.ok(Math.abs(lit[0]-plain[0])>2 && Math.abs(lit[1]-plain[1])>2 && Math.abs(lit[2]-plain[2])<2,
    'The workspace bevel changes both ends of the rim without changing the body '+JSON.stringify({lit,plain}));
  await run(`nav('interface');true;`);
  await wait('!!btn("settings.theme.openEditor")');
  await run(`btn('settings.theme.openEditor').click();true;`);
  await wait('!!q(".ted-appearance")');
  await run(`function openBackgroundPicker(){
    const select=row('appearance.background').querySelector('[role=combobox]');
    select.scrollIntoView({block:'center',behavior:'instant'}); select.click();
  }
  openBackgroundPicker();true;`);
  await wait('!!q(".custom-select-list [data-scene=none]")');
  await run(`q('.custom-select-list [data-scene=none]').click();true;`);
  await wait('document.documentElement.dataset.appBackground==="none" && !q(".stg-glass .glass-panel-rim")');
  await run('openBackgroundPicker();true;');
  await wait('!!q(".custom-select-list [data-scene=living]")');
  await run(`q('.custom-select-list [data-scene=living]').click();true;`);
  await wait('!!q(".stg-nav-selection .glass-panel-rim")');
  await capture('appearance-lens');
  await run('openBackgroundPicker();true;');
  await wait('!!q(".custom-select-list .ap-background-swatch")');
  await capture('background-picker');
  await run(`q('.custom-select-list [data-scene=sunset]').click();true;`);
  await wait('document.documentElement.dataset.appBackground==="sunset"');
  await resize(540,760);
  await wait('!!q(".stg-nav-selection[data-lens-tone]")');
  assert.equal(await run('q(".ted-appearance").scrollWidth<=q(".ted-appearance").clientWidth+1'),true);
  await capture('appearance-small');
  await resize(1340,900);
  await run(`btn('appearance.glassTab',q('.ted-tabs')).click();true;`);
  await wait('!!q(".ted .ap-preview-surface[data-lens-tone]")');
  await run(`q('.ap-preview').scrollIntoView({block:'center',behavior:'instant'});true;`);
  await wait('!!q(".ap-presets [aria-pressed=true]")');
  await capture('editor-lens');
  await idle('full');
  const before = await run('JSON.stringify(optics.readAppearance())');
  const shift = value => run(`input(q('.ap-preview-shift input'),'${value}');getComputedStyle(q('.ap-preview')).backgroundPositionX`);
  assert.notEqual(await shift(0),await shift(100));
  assert.equal(await run('JSON.stringify(optics.readAppearance())'),before);
  assert.equal(await run('q(".ted-glass .te-tool").disabled'),true);
  await run(`input(q('.glass-controls .ap-slider input'),'63');true;`);
  await wait('!q(".ap-presets [aria-pressed=true]")');
  await run(`q('.ted-glass .te-tool').click();true;`);
  await wait('!!q(".ap-presets [aria-pressed=true]")');
  await run('q(".ap-preview").scrollIntoView({block:"center",behavior:"instant"});true;');
  await pause(500);
  await run(`q('.glass-controls details').open=true;true;`);
  await run(`q('.glass-controls details [role=combobox]').click();true;`);
  await wait('!!q(".glass-controls [role=option]")');
  await run(`q('.glass-controls [role=option]:last-child').click();true;`);
  await wait('document.documentElement.dataset.glassQuality==="light" && !q(".stg-glass .glass-refraction")');
  await run('q(".ap-preview").scrollIntoView({block:"center",behavior:"instant"});true;');
  await idle('light');
  console.log('PASS Settings Lens, wallpaper, narrow layout, preview isolation, undo and light quality');
};
