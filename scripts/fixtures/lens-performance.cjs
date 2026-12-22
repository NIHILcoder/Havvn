// node scripts/smoke-download-layout.cjs --lens-performance
// Use the same isolated Electron window and virtualized list for every pass.
const { app, contentTracing } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function measureLens({ win, run, pause, out, temp }) {
  const rows = [];
  win.showInactive();
  const traceFile = path.join(temp, 'lens-trace.json');
  await run(`
    var optics = load(path.join(fixtureRoot, 'renderer/utils/appearance.ts'));
    var preset = load(path.join(fixtureRoot, 'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var stopMotion = optics.installAppearanceMotion(document);
    var scene = document.getElementById('root');
    scene.classList.add('main-content');
    var sweepLens = () => {
      const card = document.querySelectorAll('.download-item')[1];
      const rect = card.getBoundingClientRect();
      const start = performance.now();
      const tick = () => {
        const time = performance.now() - start;
        const phase = time * Math.PI / 1000;
        card.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerType:'mouse',
          clientX:rect.left + rect.width * (.5 - .45 * Math.cos(phase)),
          clientY:rect.top + rect.height * (.5 - .4 * Math.sin(phase))}));
        if (time < 3950) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    var startScroll = () => {
      const start = performance.now();
      const tick = () => {
        const time = performance.now() - start;
        scrollList(Math.min(time, 4000) * .85);
        if (time < 4000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    void 0;`);
  const round = n => Math.round(n * 100) / 100;
  const sweepOnly = process.argv.includes('--sweep-only');
  const switchOnly = process.argv.includes('--switch-only');
  const menuOnly = process.argv.includes('--menu-only');
  const buttonOnly = process.argv.includes('--button-only');
  const contactOnly = process.argv.includes('--contact-only');
  const workspace = menuOnly || switchOnly || buttonOnly || contactOnly;
  await run('mountLensWorkspace();paintLens({motion:true,background:"aero"})');
  const scenarios = contactOnly ? ['drag', 'held', 'settled'] :
    workspace ? [buttonOnly ? 'button' : menuOnly ? 'menu' : 'switch', 'settled'] : sweepOnly ? ['sweep'] :
    ['static', 'living', 'sweep', 'press', 'scroll', 'idle', 'economy'];
  for (const name of scenarios) {
    if (name === 'idle') {
      await pause(24500);
      assert.equal(await run(`getComputedStyle(document.body,'::before').animationPlayState`), 'paused');
    } else if (!workspace) {
      await run(`scrollList(0);optics.paintAppearance({...preset,background:'living',
        quality:'${name === 'economy' ? 'light' : 'full'}',motion:${['living', 'sweep', 'press', 'scroll'].includes(name)}})`);
    }
    await pause(900);
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
    await pause(400);
    // On cold startup the intersection observer can mount the plates one
    // frame before their resize observer has populated the filter maps.
    if (name !== 'economy') {
      for (let attempt = 0; attempt < 12; attempt++) {
        if (await run(`!!document.querySelector('.download-item[data-lens-tone]') &&
          !document.querySelector('.download-item:not([data-lens-tone]) > .glass-refraction')`)) break;
        await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
        await pause(100);
      }
    }
    const state = await run(`({
      filtersBefore:document.querySelectorAll('.download-item[data-lens-tone]').length,
      animation:getComputedStyle(document.body,'::before').animationName,
      size:[innerWidth,innerHeight], visibility:document.visibilityState,
      quality:document.documentElement.dataset.glassQuality,
      probe:getComputedStyle(document.querySelector('.download-item .glass-panel-probe')).display
    })`);
    assert.equal(state.filtersBefore > 0, name !== 'economy', JSON.stringify(state));
    if (name === 'settled') assert.equal(state.filtersBefore, rows[0].filtersBefore, 'restore all visible plates');
    assert.equal(state.visibility, 'visible');
    assert.equal(state.animation, workspace || name === 'static' || name === 'economy' ? 'none' : 'ap-background-drift');
    await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame'] });
    app.getAppMetrics();
    const start = Date.now();
    if (name === 'drag') {
      // A held drag should leave the row's optical plate at rest.
      state.moves=await run(`
        var dragRow=document.querySelectorAll('.download-item .trow-main')[1];
        var rect=dragRow.getBoundingClientRect();
        var contactAt=(type,u)=>dragRow.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,
          pointerId:3,pointerType:'mouse',button:0,buttons:type==='pointerup'?0:1,
          clientX:rect.left+rect.width*u,clientY:rect.top+rect.height/2}));
        contactAt('pointerdown',.12);
        new Promise(resolve=>{
          let moves=0;
          const begin=performance.now();
          const timer=setInterval(()=>{
            const elapsed=performance.now()-begin;
            contactAt('pointermove',.5-.38*Math.cos(Math.min(elapsed,4000)*Math.PI/800));
            moves++;
            if(elapsed>=4000){clearInterval(timer);resolve(moves)}
          },8);
        });`);
    } else if (name === 'menu') {
      for (let i=0;i<6;i++) {
        await run(`dom.flushSync(()=>document.querySelector('.downloads-page .page-actions [aria-haspopup="menu"]').click())`);
        await pause(400);
        assert.ok(await run(`!!document.querySelector('[data-glass-portal][data-lens-tone]:not([inert])')`));
        await run(`dom.flushSync(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))`);
        await pause(300);
        assert.equal(await run(`!!document.querySelector('[data-glass-portal]')`),false);
      }
    } else if (name === 'switch') {
      // Include the real list update in the cost. The static wallpaper isolates
      // the indicator and the list from any continuous background animation.
      for (const index of [1,2,3,4,3,2,1,0,1,2,3,4,3,2,1,0]) {
        // Space clicks by 240 ms including the render. Waiting another 240 ms
        // after a slow commit can miss the 350 ms rapid-filter window.
        const clickStart = performance.now();
        assert.equal(await run(`(() => {
          const item=document.querySelectorAll('.sidebar-nav .nav-subitem')[${index}];
          dom.flushSync(()=>item.click());
          return item.classList.contains('active');
        })()`),true);
        await pause(Math.max(0, 240 - (performance.now() - clickStart)));
      }
      assert.equal(await run(`!!document.querySelector('.downloads-scroll[data-filtering] .download-item')`), true,
        'sample active filtering with a non-empty result set');
      state.filtersDuring = await run(`document.querySelectorAll('.download-item[data-lens-tone]').length`);
      assert.equal(state.filtersDuring, 0, 'transient results should not mount optical plates');
    } else if (name === 'sweep') {
      await run('sweepLens()');
      await pause(4000);
    } else if (name === 'scroll') {
      await run('startScroll()');
      await pause(1500);
      state.filtersDuring = await run(`document.querySelectorAll('.download-item[data-lens-tone]').length`);
      assert.equal(state.filtersDuring, 0);
      await pause(2500);
    } else if (name === 'press' || name === 'button') {
      // Only dispatch down/up so the sample excludes opening dialogs or rows.
      const selector = buttonOnly ? '.page-actions .btn' : '.download-item .trow-main';
      for (let i = 0; i < (buttonOnly ? 8 : 4); i++) {
        assert.equal(await run(`(() => {
          const item=document.querySelectorAll('${selector}')[${buttonOnly ? i%3 : i}];
          const r=item.getBoundingClientRect();
          const fire=type=>item.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,
            pointerId:1,button:0,clientX:r.left+r.width*.7,clientY:r.top+r.height/2}));
          fire('pointerdown');setTimeout(()=>fire('pointerup'),${buttonOnly ? 110 : 160});
          return item.hasAttribute('data-lens-button')===${buttonOnly} &&
            !document.querySelector('[result="contactMap"]');
        })()`), true);
        await pause(buttonOnly ? 550 : 1000);
        assert.equal(await run(`document.querySelectorAll('[result="contactMap"],[data-lens-button]').length`), 0);
      }
    } else await pause(4000);
    const metrics = app.getAppMetrics();
    const elapsed = Date.now() - start;
    await contentTracing.stopRecording(traceFile);
    const { traceEvents } = JSON.parse(fs.readFileSync(traceFile, 'utf8'));
    if (name === 'sweep') {
      const positions = () => run(`[...document.querySelectorAll('.download-item[data-lens-pointer] .glass-reflections > span')].map(el => el.style.transform)`);
      await pause(550);
      const settled = await positions();
      assert.equal(settled.length, 2);
      await pause(200);
      assert.deepEqual(await positions(), settled, 'reflections must settle after the pointer stops');
      await run(`document.dispatchEvent(new PointerEvent('pointerleave'));void 0`);
      assert.equal((await positions()).length, 0);
    }
    fs.unlinkSync(traceFile);
    const count = key => traceEvents.filter(e => e.name === key && e.ph !== 'M').length;
    const row = { name, ...state, elapsed, draws: count('DrawFrame'), paints: count('Paint'),
      cpuPercent: round(metrics.reduce((sum, m) => sum + m.cpu.percentCPUUsage, 0)),
      privateMiB: round(metrics.reduce((sum, m) => sum + (m.memory.privateBytes || 0), 0) / 1024),
      scrollTop: await run('layout().scrollTop') };
    if (name === 'held') {
      assert.ok(row.draws < 5, 'stationary pressure must stop driving frames');
      assert.equal(await run(`document.querySelectorAll('[result="contactMap"]').length`),0);
      await run(`contactAt('pointerup',.88)`);
    }
    if (contactOnly && name === 'settled') assert.equal(await run(`!!document.querySelector('.glass-contact')`),false);
    if (name === 'scroll') {
      assert.ok(row.scrollTop > 3000 && row.draws > 10, 'scroll must produce compositor frames');
      await pause(500);
      row.filtersAfter = await run(`document.querySelectorAll('.download-item[data-lens-tone] feOffset').length / 2`);
      assert.ok(row.filtersAfter > 0, 'full refraction must return after scrolling');
    }
    console.log(JSON.stringify(row));
    rows.push(row);
    if (name === 'settled') assert.ok(row.draws < 5, 'switching must not leave the compositor running');
    if (name === 'idle') {
      assert.ok(row.draws < 5, 'idle wallpaper must stop driving the compositor');
      await run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift'}));void 0`);
      assert.equal(await run(`getComputedStyle(document.body,'::before').animationPlayState`), 'running');
    }
  }
  await run('stopMotion()');
  const report = workspace || sweepOnly ? 'lens-'+scenarios[0] : 'lens-performance';
  fs.writeFileSync(path.join(out, report+'.json'), JSON.stringify({
    electron: process.versions.electron, gpu: app.getGPUFeatureStatus(), logicalCpus: require('node:os').cpus().length, rows,
  }, null, 2));
};
