// Exercise the real DownloadsPage and TanStack virtualizer with Chromium layout.
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename, ...process.argv.slice(2)], {
    env, windowsHide: true, stdio: 'inherit',
  });
  child.on('error', error => { console.error(error); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow } = require('electron');
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
  const root = path.resolve(__dirname, '..'), probe = process.argv.includes('--probe');
  const benchmark = process.argv.includes('--lens-performance');
  const workspaceGlass = process.argv.includes('--workspace-glass');
  const inspectButtonMenu = require('./fixtures/button-menu-motion.cjs');
  const { readMenuGlassFrame } = inspectButtonMenu;
  const out = path.join(root, 'dist/download-layout'); fs.mkdirSync(out, { recursive: true });
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'havvn-download-layout-'));
  app.setPath('userData', path.join(temp, 'profile'));
  const deadline = setTimeout(() => { console.error('Download layout deadline:', temp); app.exit(1); }, 90000);
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, frame: false, width: 1280, height: 860, webPreferences: {
      nodeIntegration: true, contextIsolation: false, backgroundThrottling: false,
    } });
    const errors = [], checks = [];
    win.webContents.on('console-message', details => {
      if (details.level === 'error') { errors.push(details.message); console.error('Renderer:', details.message); }
    });
    const css = require('./smoke-ui-fonts.cjs')(root) + [
      'renderer/styles/variables.css', 'renderer/pages/DownloadsPage.css', 'renderer/components/HealthBadge.css',
      'renderer/styles/base.css', 'renderer/styles/layout.css', 'renderer/styles/components.css', 'renderer/styles/appearance.css',
      'renderer/pages/DownloadViewsBar.css', 'renderer/components/Select.css', 'renderer/components/Modal.css',
      'renderer/layout/SidebarFavorites.css', 'renderer/components/Tabs.css',
      'renderer/components/Toast.css', 'renderer/components/DownloadUndoNotice.css', 'renderer/styles/focus.css',
      'renderer/components/SpeedGraph.css', 'renderer/components/FirstStepsGuide.css', 'renderer/components/ContextMenu.css',
      ...(workspaceGlass ? [
        'renderer/pages/RoomsPage.css', 'renderer/pages/rooms/RoomWatch.css', 'renderer/pages/rooms/RoomLobby.css',
        'renderer/pages/rooms/RoomLanPanel.css', 'renderer/pages/rooms/dock/DockZone.css',
        'renderer/pages/rooms/dock/DockTabStrip.css', 'renderer/pages/rooms/RoomWorkspaceGlass.css',
        'renderer/pages/rooms/RoomContentTabs.css', 'renderer/components/Toggle.css',
        'renderer/pages/rooms/RoomServerPanel.css',
      ] : []),
    ].map(file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^@import[^;]+;/gm, '')).join('\n');
    const html = path.join(temp, 'layout.html');
    fs.writeFileSync(html, `<html data-theme="dark" data-material="glass"><meta charset="utf-8"><style>${css}
      #root{height:100dvh}${benchmark || workspaceGlass ? '' : 'html:not([data-check-page-entry]) *:not(.lens-selection){animation:none!important;transition:none!important}'}</style><div id="root"></div></html>`);
    await win.loadFile(html);
    const run = async code => {
      const source = typeof code === 'function' ? '(' + code.toString() + ')()' : code;
      try { return await win.webContents.executeJavaScript(source); }
      catch (error) { console.error('UI step:', source.slice(0, 240)); throw error; }
    };
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    await run('var fixtureRoot=' + JSON.stringify(root) + ';\n' + fs.readFileSync(path.join(__dirname, 'fixtures/download-layout-ui.cjs'), 'utf8') + '\nvoid 0;');
    const check = (label, result, details) => {
      checks.push({ label, ok: !!result, ...(result ? {} : { details }) });
      if (!result && !probe) assert.fail(label + ': ' + JSON.stringify(details));
    };
    const geometry = async label => {
      win.webContents.invalidate();
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      await pause(250);
      // After a scroll the virtualizer replaces estimated heights in batches.
      // Let ResizeObserver finish measuring the overscan rows as well.
      let state;
      for (let attempt=0;attempt<8;attempt++) {
        state = await run('layout()');
        if (state.rows.length && state.rows.every((row,i) => !i || Math.abs(row.top-state.rows[i-1].bottom)<=1)) {
          check(label, true);
          return state;
        }
        await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
        await pause(70);
      }
      check(label, false, state);
      return state;
    };
    const compact = async label => {
      const state = await geometry(label + ' geometry');
      check(label + ' collapsed', state.compact && state.rows.every(row => !row.detailed), state);
    };
    const detailed = async label => {
      const state = await geometry(label + ' geometry');
      check(label + ' expanded', !state.compact && state.rows.every(row => row.detailed), state);
    };
    const capture = async name => {
      win.webContents.invalidate();
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }); await pause(100);
      fs.writeFileSync(path.join(out, (probe ? 'before-' : '') + name + '.png'),
        (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
    };
    for (let attempts = 0; attempts < 50 && !(await run('layout().rows.length')); attempts++) await pause(100);
    const chromeControlColors = () => run(() => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      function luminance() {
        const [red, green, blue] = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).map(value => {
          const srgb = value / 255;
          return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
        });
        return red * .2126 + green * .7152 + blue * .0722;
      }
      const controls = [
        ['.downloads-page .page-actions .btn-secondary'],
        ['.download-filters-trigger'],
        ['.download-sort-trigger'],
        ['.download-views-select .custom-select-trigger'],
        ['.download-view-actions-trigger'],
        ['.modern-search-box', '.modern-search-input'],
        ['.modern-search-box', '.modern-search-input', '::placeholder'],
      ];
      return controls.map(([selector, label, pseudo]) => {
        const button = document.querySelector(selector);
        const paint = getComputedStyle(button);
        const ink = getComputedStyle(label ? button.querySelector(label) : button, pseudo).color;
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = paint.backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        const alpha = ctx.getImageData(0, 0, 1, 1).data[3];
        const contrast = ['#000', '#fff'].map(backdrop => {
          ctx.fillStyle = backdrop;
          ctx.fillRect(0, 0, 1, 1);
          ctx.fillStyle = paint.backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          const face = luminance();
          ctx.fillStyle = ink;
          ctx.fillRect(0, 0, 1, 1);
          const text = luminance();
          return (Math.max(face, text) + .05) / (Math.min(face, text) + .05);
        });
        return { selector, pseudo, blend: paint.mixBlendMode, alpha, contrast };
      });
    });
    const preservesReadableChrome = colors => colors.every(({ blend, alpha, contrast }) =>
      blend === 'normal' && alpha > 0 && alpha < 255 && contrast.every(ratio => ratio >= 4.5));
    await compact('Initial compact list');
    if (process.argv.includes('--row-menu')) {
      await run('mountLensWorkspace();paintLens()');
      for (const [width, height, above] of [[1120,760,false], [520,660,true]]) {
        win.setSize(width, height);
        await capture('row-menu-anchor-'+width);
        const anchor = await run(`(() => {
          const viewport = document.querySelector('.downloads-scroll').getBoundingClientRect();
          const rows = [...document.querySelectorAll('.download-item-compact')].filter(row => {
            const rect=row.getBoundingClientRect(); return rect.top >= viewport.top && rect.bottom < viewport.bottom;
          });
          const row = rows.at(${above ? -1 : 0});
          const button = row.querySelector('.trow-actions > button[aria-haspopup="menu"]');
          button.focus({preventScroll:true});
          dom.flushSync(() => button.click());
          window.rowMenuTrigger=button;
          const rect=button.getBoundingClientRect();
          return rect.toJSON();
        })()`);
        const entry = await run(`(() => {
          const menu=document.querySelector('.context-menu[data-menu-trigger]');
          const motion=menu.getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k));
          motion.pause(); motion.currentTime=0;
          const source=(${readMenuGlassFrame.toString()})(menu);
          motion.currentTime=63;
          const left=parseFloat(menu.style.left), top=parseFloat(menu.style.top);
          return {left,right:left+menu.offsetWidth,top,bottom:top+menu.offsetHeight,
            source, morph:menu.dataset.glassReveal, active:rowMenuTrigger.getAttribute('aria-expanded')};
        })()`);
        check('Row menu expands from its button, with a gap at '+width+' px',
          entry.active === 'true' && entry.morph==='button' &&
          ['left','right','top','bottom'].every(edge=>Math.abs(entry.source[edge]-anchor[edge])<2) &&
          entry.left>=7 && entry.right<=width-7 && entry.top>=7 && entry.bottom<=height-7 &&
          Math.abs((above ? anchor.top-entry.bottom : entry.top-anchor.bottom)-12)<1.5,entry);
        await capture('row-menu-opening-'+width);
        await run(`document.querySelector('.context-menu[data-menu-trigger]').getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k)).finish();true`);
        await capture('row-menu-open-'+width);
        if (above) {
          check('The long menu scrolls within the chosen side', await run(`(() => {
            const list=document.querySelector('.context-menu .glass-menu-ink');
            list.scrollTop=list.scrollHeight; return list.scrollTop>0 && list.getBoundingClientRect().bottom<=innerHeight-7;
          })()`));
        }
        await run(`document.querySelector('.context-menu').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));true`);
        await pause(305);
        await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
        const closed = await run(`({present:!!document.querySelector('.context-menu'),
          focus:document.activeElement===rowMenuTrigger, expanded:rowMenuTrigger.getAttribute('aria-expanded'),
          focusedElement:document.activeElement?.outerHTML.slice(0,160)})`);
        check('Escape closes the menu and restores focus', !closed.present && closed.focus && closed.expanded==='false', closed);
      }
      await inspectButtonMenu(run, '.downloads-page .page-actions .dropdown-wrapper > button', '[data-button-menu="dropdown"]');
      await capture('downloads-toolbar-menu-opening-520');
      if (process.argv.includes('--row-menu-motion-gif')) {
        await inspectButtonMenu.recordButtonMenu({ run, selector: '[data-button-menu="dropdown"]',
          folder: path.join(out, 'downloads-menu-flow-frames'), file: path.join(out, 'downloads-menu-flow.gif'),
          capture: async () => {
            await pause(50);
            return win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
          } });
        await run(`(() => {
          const menu=document.querySelector('[data-button-menu="dropdown"]');
          const motion=menu.getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k));
          motion.currentTime=motion.effect.getTiming().duration*.23;
        })()`);
      }
      const reversal = await run(`(() => {
        const trigger=document.querySelector('.downloads-page .page-actions .dropdown-wrapper > button');
        const menu=document.querySelector('[data-button-menu="dropdown"]');
        const thickness=()=>Number(getComputedStyle(menu).getPropertyValue('--ap-menu-thickness'));
        const anim=()=>menu.getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k));
        const beforeClose=thickness();
        dom.flushSync(()=>trigger.click());
        const closing=anim();closing.pause();closing.currentTime=0;
        const closeStarts=thickness();
        closing.currentTime=closing.effect.getTiming().duration*.25;
        const beforeReopen=thickness();
        dom.flushSync(()=>trigger.click());
        const opening=anim();opening.pause();opening.currentTime=0;
        const reopenStarts=thickness();
        dom.flushSync(()=>trigger.click());
        return {beforeClose,closeStarts,beforeReopen,reopenStarts};
      })()`);
      check('Rapid close and reopen preserve the current shape', Math.abs(reversal.beforeClose-reversal.closeStarts)<.01 &&
        Math.abs(reversal.beforeReopen-reversal.reopenStarts)<.01,reversal);
      await pause(260);
      assert.deepEqual(errors, []);
      console.log('Downloads row and toolbar menus: ' + checks.length + ' checks passed');
      clearTimeout(deadline); win.destroy(); app.exit(0);
      return;
    }
    if (workspaceGlass) {
      await require('./fixtures/workspace-glass.cjs')({ win, run, pause, capture, check });
      assert.deepEqual(errors, []);
      console.log('Downloads and rooms glass: ' + checks.length + ' checks passed');
      clearTimeout(deadline); win.destroy(); app.exit(0);
      return;
    }
    if (process.argv.includes('--toolbar-contrast')) {
      await run('mountLensWorkspace();paintLens()');
      for (const [width, height] of [[1120,760], [520,860]]) {
        win.setSize(width, height);
        for (const theme of ['dark','light']) {
          await run(`paintTheme('${theme}')`);
          await capture('toolbar-contrast-' + theme + '-' + width);
          const colors = await chromeControlColors();
          check('Readable translucent controls in ' + theme + ' at ' + width + ' px',
            preservesReadableChrome(colors), colors);
          check('Header actions paint above the optical plate', await run(() => {
            const header = document.querySelector('.downloads-page > .page-header[data-lens-tone]');
            const plate = header?.querySelector(':scope > .glass-refraction');
            const actions = header?.querySelector(':scope > .page-actions');
            return !!plate && !!actions && getComputedStyle(plate).backdropFilter.includes('url(') &&
              Number(getComputedStyle(actions).zIndex) > Number(getComputedStyle(plate).zIndex);
          }));
        }
      }
      assert.deepEqual(errors, []);
      console.log('Downloads toolbar contrast: ' + checks.length + ' checks passed');
      clearTimeout(deadline); win.destroy(); app.exit(0);
      return;
    }
    if (process.argv.includes('--window-bars')) {
      await require('./fixtures/window-bars.cjs')({ win, run, pause, capture, check });
      assert.deepEqual(errors, []);
      console.log('Window bars:', checks.length, 'checks');
      clearTimeout(deadline);
      win.destroy();
      app.exit(0);
      return;
    }
    if (benchmark) {
      await require('./fixtures/lens-performance.cjs')({ win, run, pause, out, temp });
      assert.deepEqual(errors, []);
      clearTimeout(deadline);
      app.quit();
      return;
    }
    check('Wide toolbar aligns search, filters and sort on one row', await run(() => {
      const toolbar = document.querySelector('.download-views-toolbar');
      const controls = ['.modern-search-box', '.download-filters-trigger', '.download-sort-trigger'].map(selector => toolbar?.querySelector(selector));
      if (!controls.every(Boolean)) return false;
      const center = element => { const r = element.getBoundingClientRect(); return r.top + r.height / 2; };
      return controls.every(control => Math.abs(center(control) - center(controls[0])) <= 2);
    }));
    check('View selector is aligned with its contextual actions button', await run(() => {
      const picker = document.querySelector('.download-view-picker');
      const select = picker?.querySelector('.download-views-select .custom-select-trigger');
      const button = picker?.querySelector('.download-view-actions-trigger');
      if (!select || !button) return false;
      const a = select.getBoundingClientRect(), b = button.getBoundingClientRect();
      return Math.abs(a.height - b.height) <= 1 && Math.abs(a.top - b.top) <= 1;
    }));
    await run('expand(0);expand(1);expand(2)');
    const manual = await geometry('Three manually expanded rows');
    check('Only the chosen rows expand manually', manual.rows.every(row => row.detailed === (row.index < 3)), manual);
    await capture('manually-expanded');
    await run('mode("detailed")'); await detailed('Manual expansion to detailed'); await capture('detailed-wide');
    await run('mode("compact")'); await compact('Return to compact'); await capture('compact-wide');
    if (!probe) {
      await run(`
        var cardAppearance=load(path.join(fixtureRoot,'renderer/utils/appearance.ts'));
        var cardPresets=load(path.join(fixtureRoot,'shared/appearance.ts')).APPEARANCE_PRESETS;
        var cardLens={...cardPresets.lens,background:'living'};
        cardAppearance.paintAppearance(cardLens);
        var visiblePlates=()=>{
          const viewport=document.querySelector('.downloads-scroll').getBoundingClientRect();
          const cards=[...document.querySelectorAll('.download-item')];
          const visible=cards.filter(card=>{
            const rect=card.getBoundingClientRect();
            return rect.bottom>viewport.top+2 && rect.top<viewport.bottom-2;
          });
          return {
            rendered:cards.length,visible:visible.length,
            filters:cards.filter(card=>card.hasAttribute('data-lens-tone')).length,
            ready:visible.every(card=>card.querySelector('.glass-refraction feOffset'))
          };
        };`);
      const checkCardOptics = async label => {
        let state;
        for (let attempt=0;attempt<30;attempt++) {
          state=await run('visiblePlates()');
          if (state.visible && state.ready && state.filters <= state.visible+2) break;
          await pause(100);
        }
        check(label,state.visible && state.ready && state.filters<=state.visible+2 && state.filters<state.rendered,state);
        console.log(label, state);
      };
      await compact('Lens compact');
      await checkCardOptics('Lens filters follow visible compact rows');
      check('Transient download rows stop requesting optical plates', await run(() => {
        const list = document.querySelector('.downloads-scroll');
        const row = list.querySelector('.download-item[data-lens-tone]');
        const layers = [...row.querySelectorAll(':scope > :is(.glass-panel-probe, .glass-panel-rim)')];
        if (layers.length !== 2) return false;
        const visible = layer => getComputedStyle(layer).display !== 'none';
        return ['data-filtering', 'data-scrolling'].every(attribute => {
          list.setAttribute(attribute, '');
          const hidden = !layers.some(visible);
          list.removeAttribute(attribute);
          return hidden && layers.every(visible);
        });
      }));
      const rim = await run(() => {
        const row = document.querySelector('.download-item[data-lens-tone]');
        const box = row.querySelector('.download-checkbox');
        const plate = row.querySelector('.glass-refraction');
        const glint = () => Number(getComputedStyle(plate, '::before').opacity);
        const idle = glint();
        box.focus({ preventScroll: true });
        const focused = glint();
        box.blur();
        dom.flushSync(() => box.click());
        const selected = glint();
        dom.flushSync(() => box.click());
        return { idle, focused, selected, restored: glint() };
      });
      check('Idle rows keep a softer rim than keyboard focus and selection',
        rim.idle > 0 && rim.idle < rim.focused && rim.idle < rim.selected && rim.restored === rim.idle, rim);
      // Inspect the actual cached PNG at CSS coordinates, including when a
      // wide card is sampled at a lower resolution than its rendered width.
      await run(`var sampleBevel=async()=>{
        const plate=document.querySelector('.download-item[data-lens-tone] [data-panel-glass]');
        const image=new Image();
        image.src=plate.querySelector('feImage[result=bevel]').getAttribute('href');
        await image.decode();
        const canvas=document.createElement('canvas');
        canvas.width=image.width;
        canvas.height=image.height;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(image,0,0);
        const w=plate.offsetWidth,h=plate.offsetHeight;
        const at=(x,y)=>Array.from(ctx.getImageData(Math.floor(x*image.width/w),Math.floor(y*image.height/h),1,1).data);
        const samples=Array.from({length:22},(_,y)=>y+50*(at(w/2,y+.5)[1]/255-.5));
        return {centre:at(w/2,h/2),top:at(w/2,1.5),bottom:at(w/2,h-1.5),shoulder:at(w/2,10),samples,
          corner:[at(5.5,9.5),at(9.5,5.5)],opposite:at(w-5.5,9.5),
          radius:parseFloat(getComputedStyle(plate).borderTopLeftRadius)};
      };void 0`);
      const bevel=await run('sampleBevel()');
      check('Lens leaves the centre neutral and bends both edges inward',
        bevel.centre.join() === '128,128,0,255' && bevel.top[1]>128 && bevel.shoulder[1]>150 &&
        Math.abs(bevel.top[1]+bevel.bottom[1]-255)<=1,bevel);
      check('Panel refraction meets the rim and never folds back at full intensity',
        bevel.samples[0]<.35 && bevel.samples[1]<2 && bevel.shoulder[1]>bevel.top[1] &&
        bevel.samples.every((position,i)=>!i || position>=bevel.samples[i-1]),bevel.samples);
      await run('cardAppearance.paintAppearance({...cardLens,radii:{...cardLens.radii,cards:4}})');
      await geometry('Small corner radius');
      const tight=await run('sampleBevel()');
      const [left,upper]=tight.corner;
      check('Tight corners turn smoothly across the diagonal',tight.radius===4 &&
        left[0]>left[1] && upper[1]>upper[0] && Math.abs(left[0]-upper[0])<15 && Math.abs(left[1]-upper[1])<15,tight);
      await run(`var splitPlate=document.querySelector('.download-item[data-lens-tone] [data-panel-glass]');
        splitPlate.style.borderTopRightRadius='32px';
        document.documentElement.style.setProperty('--test-radius','1')`);
      await geometry('Only the right corner changes');
      const asymmetric=await run('sampleBevel()');
      check('Map cache respects the other corners with an unchanged top left radius',
        asymmetric.corner[0].join()===left.join() && asymmetric.opposite.join()!==tight.opposite.join(),asymmetric);
      await run(`splitPlate.style.removeProperty('border-top-right-radius');
        document.documentElement.style.removeProperty('--test-radius')`);
      await run('cardAppearance.paintAppearance(cardLens)');
      await geometry('Restored card radius');
      const livingChrome = () => run(`['.downloads-page > .page-header', '.download-views-toolbar'].every(selector =>
        document.querySelector(selector + ' > [data-panel-glass] .glass-panel-rim'))`);
      check('Built-in wallpaper uses lightweight header refraction', await livingChrome());
      await run(`cardAppearance.paintAppearance({...cardLens, background:'image',wallpaper:document.createElement('canvas').toDataURL()})`);
      await geometry('Custom wallpaper');
      check('Custom wallpaper restores sampled chrome tones', await run(`['.downloads-page > .page-header', '.download-views-toolbar'].every(selector =>
        document.querySelector(selector + ' feTile'))`));
      await run('cardAppearance.paintAppearance(cardLens)');
      await geometry('Return to living wallpaper');
      await checkCardOptics('Card optics survive wallpaper switches');
      check('Returning to living wallpaper releases tone samplers', await livingChrome());
      await run(`var drift = document.getAnimations().find(a => a.animationName === 'ap-background-drift');
        if (drift) { drift.pause(); drift.currentTime=12000; }`);
      const measureRim = async () => {
        const regions = await run(`(() => {
          window.rimOffsets=[...document.querySelectorAll('.download-item .glass-refraction feOffset')].map(node=>[node,node.getAttribute('dx')]);
          const viewport=document.querySelector('.downloads-scroll').getBoundingClientRect();
          return [...document.querySelectorAll('.download-item .glass-panel-rim')].flatMap(element=>{
            const rect=element.getBoundingClientRect();
            if (rect.top-16<viewport.top || rect.bottom>viewport.bottom || rect.width<90) return [];
            const box={x:Math.ceil(rect.left)+35,y:Math.ceil(rect.top),width:Math.floor(rect.width)-70,height:4};
            return [{rim:box,face:{...box,y:box.y-16}}];
          });
        })()`);
        assert.ok(regions.length > 0);
        const sample = async enabled => {
          await run(`rimOffsets.forEach(([element,shift])=>element.setAttribute('dx',${enabled} ? shift : '0'))`);
          await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
          await pause(150);
          return win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
        };
        const plain = await sample(false), split = await sample(true);
        const stats = { edgePixels:0, strongEdgePixels:0, strongFacePixels:0, maxEdgeChange:0 };
        for (const {rim, face} of regions) {
          for (const [region, isRim] of [[rim,true], [face,false]]) {
            const before=plain.crop(region).toBitmap(), after=split.crop(region).toBitmap();
            assert.equal(before.length, after.length);
            for (let index=0;index<before.length;index+=4) {
              const delta=Math.abs((after[index+2]-after[index])-(before[index+2]-before[index]));
              if (isRim) {
                if (delta>=2) stats.edgePixels++;
                if (delta>=7) stats.strongEdgePixels++;
                stats.maxEdgeChange=Math.max(delta,stats.maxEdgeChange);
              } else if (delta>=7) stats.strongFacePixels++;
            }
          }
        }
        return stats;
      };
      const livingRim = await measureRim();
      check('Soft living wallpaper has a subtle spectral rim', livingRim.edgePixels > 50 && livingRim.strongFacePixels < 10, livingRim);
      await run(`(() => {
        const stripes=document.createElement('canvas');stripes.width=1280;stripes.height=860;
        const context=stripes.getContext('2d');
        context.fillStyle='#fff';context.fillRect(0,0,stripes.width,stripes.height);
        context.fillStyle='#050505';
        for (let x=0;x<stripes.width;x+=80) context.fillRect(x,0,40,stripes.height);
        cardAppearance.paintAppearance({...cardLens,background:'image',backgroundDim:0,wallpaper:stripes.toDataURL()});
      })()`);
      await geometry('Sharp wallpaper');
      const sharpRim=await measureRim();
      check('A sharp wallpaper edge produces locally stronger dispersion', sharpRim.strongEdgePixels>50 &&
        sharpRim.maxEdgeChange>livingRim.maxEdgeChange && sharpRim.strongFacePixels<10,{livingRim,sharpRim});
      console.log('Download rim spectrum:', JSON.stringify({livingRim,sharpRim}));
      await run(`cardAppearance.paintAppearance({...cardLens,background:'none'})`);
      for (let attempt=0;attempt<20 && await run("!!document.querySelector('.download-item .glass-panel-rim')");attempt++) await pause(40);
      check('Turning the wallpaper off removes the spectral rim', await run("!document.querySelector('.download-item .glass-panel-rim')"));
      await run('cardAppearance.paintAppearance(cardLens)');
      await geometry('Restore living wallpaper after the rim checks');
      check('Opposite reflection trails the key light and stops at rest', await run(`(() => {
        const lights=load(path.join(fixtureRoot,'renderer/utils/lensReflections.ts')).createLensReflections(document);
        const plate=document.querySelector('.download-item [data-panel-glass]');
        const rect=plate.getBoundingClientRect();
        const step=(u,time)=>lights.update(plate,rect.left+rect.width*u,rect.top+4,time);
        const positions=()=>[...plate.querySelectorAll('.glass-reflections > span')]
          .map(el=>new DOMMatrix(el.style.transform).m41 / rect.width);
        try {
          step(.18,100);
          if (!step(.82,124)) return false;
          const [key,bounce]=positions();
          for (let time=148;time<800;time+=24) if (!step(.82,time)) {
            const [x,mirror]=positions();
            return key>.6 && key<.82 && bounce>.5 && bounce<.82 &&
              Math.abs(x-.82)<.001 && Math.abs(mirror-.18)<.001;
          }
          return false;
        } finally { lights.clear(); }
      })()`));
      await run(`
        var stopLensMotion=cardAppearance.installAppearanceMotion(document);
        var contactControl=document.querySelector('.download-item .trow-main');
        var contactRect=contactControl.getBoundingClientRect();
        var fireContact=(type,id=1)=>contactControl.dispatchEvent(new PointerEvent(type,{
          bubbles:true, isPrimary:true, pointerId:id, button:0, pointerType:'mouse',
          clientX:contactRect.right-40, clientY:contactRect.top+contactRect.height/2
        }));
        fireContact('pointermove');`);
      await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await pause(120);
      check('Pointer lights stay below the controls and detach on scroll',await run(`
        var lights=contactControl.closest('.download-item').querySelector('[data-panel-glass] > .glass-reflections');
        var inertLights=lights && lights.childElementCount===2 && getComputedStyle(lights).pointerEvents==='none';
        document.dispatchEvent(new Event('scroll'));
        inertLights && !lights.isConnected`));
      check('Pressing and dragging leaves the row optics unchanged', await run(`
        var rowPlate=contactControl.closest('.download-item').querySelector('.glass-refraction');
        var rowMap=rowPlate.querySelector('feDisplacementMap');
        var originalInput=rowMap.getAttribute('in2');
        fireContact('pointerdown');
        contactControl.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,isPrimary:true,
          pointerId:1,buttons:1,clientX:contactRect.left+50,clientY:contactRect.top+25}));
        var unchanged=rowMap.getAttribute('in2')===originalInput &&
          !rowPlate.querySelector('.glass-contact,[result=contactMap],.glass-reflections');
        fireContact('pointerup');
        unchanged && contactRect.width===contactControl.getBoundingClientRect().width`));
      const elastic=await run(async () => {
        const button=document.querySelector('.downloads-page .page-header .btn-secondary');
        const rect=button.getBoundingClientRect();
        const geometry=()=>[button,button.querySelector('svg'),button.querySelector('.btn-label')]
          .map(el=>el.getBoundingClientRect().toJSON());
        const before=JSON.stringify(geometry());
        const fire=(type,u)=>button.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,
          button:0,buttons:type==='pointermove'?1:0,pointerId:6,pointerType:'mouse',clientX:rect.left+rect.width*u,clientY:rect.top+rect.height/2}));
        const animation=()=>button.getAnimations({subtree:true}).find(a=>a.id==='lens-button');
        const matrix=()=>new DOMMatrix(getComputedStyle(button,'::before').transform);
        fire('pointerdown',.85);
        const smooth=!animation().effect.getTiming().easing.includes('steps');
        animation().finish();
        const right=matrix();
        const fixed=before===JSON.stringify(geometry()) && getComputedStyle(button,'::before').pointerEvents==='none';
        fire('pointermove',.15);
        await new Promise(resolve=>requestAnimationFrame(resolve));
        animation().finish();
        const followed=matrix().b<0 && matrix().e<0 && before===JSON.stringify(geometry());
        fire('pointerup',.15);
        const anchored=matrix().b<0;
        animation().currentTime=115;
        const bounce=matrix();
        fire('pointerdown',.85);
        const resumed=matrix();
        fire('pointercancel',.85);
        fire('pointerdown',.15);
        animation().finish();
        const left=matrix();
        fire('pointercancel',.15);
        const clean=!button.hasAttribute('data-lens-button') && !animation() && !button.style.getPropertyValue('--ap-button-face');
        button.disabled=true;
        fire('pointerdown',.5);
        const disabled=!animation();
        button.disabled=false;
        return {fixed,clean,disabled,anchored,followed,smooth,down:right.d,up:bounce.d,resumed:resumed.d,left:left.b,right:right.b};
      });
      check('Button compresses toward the press without moving the label, icon or target',
        elastic.fixed && elastic.anchored && elastic.down<.95 && elastic.left<0 && elastic.right>0,elastic);
      check('Held glass follows the pointer without discrete steps', elastic.smooth && elastic.followed,elastic);
      check('Repeat press resumes the rebound and cancellation restores the button',
        elastic.up>1 && Math.abs(elastic.up-elastic.resumed)<.001 && elastic.clean && elastic.disabled,elastic);
      check('Keyboard contact centres on the button and preserves weighted refraction', await run(`(() => {
        const button=document.querySelector('.downloads-page .page-header .btn-primary');
        const header=button.closest('.page-header');
        const map=header.querySelector('feDisplacementMap');
        const original=map.getAttribute('in2');
        button.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));
        const unchanged=map.getAttribute('in2')===original && !header.querySelector('.glass-contact');
        button.getAnimations({subtree:true}).find(a=>a.id==='lens-button').finish();
        const pose=new DOMMatrix(getComputedStyle(button,'::before').transform);
        const straight=button.hasAttribute('data-lens-button') && pose.b===0 && pose.e===0 && pose.f===0 && pose.d<1;
        button.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}));
        document.dispatchEvent(new Event('scroll'));
        return unchanged && straight && !button.hasAttribute('data-lens-button') && map.getAttribute('in2')===original;
      })()`));
      check('Reduced motion suppresses button feedback and reflections', await run(`
        document.documentElement.dataset.reduceMotion='true';fireContact('pointerdown');fireContact('pointermove');
        document.querySelector('.downloads-page .page-header .btn-primary').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
        !document.querySelector('[data-lens-button],[data-lens-pointer],.glass-reflections')`));
      await run(`delete document.documentElement.dataset.reduceMotion;
        stopLensMotion()`);
      await run('drift?.play()');
      await capture('lens-compact');
      await run('scrollList(2200)'); await compact('Lens scrolled');
      await checkCardOptics('Lens releases offscreen rows after scrolling');
      await run('scrollList(0)'); await compact('Lens returned');
      await run('expand(0)'); await geometry('Lens with an expanded row');
      await checkCardOptics('Expanded and compact cards share the same optics');
      await capture('lens-expanded');
      await run('cardAppearance.paintAppearance({...cardLens,quality:"light"})');
      await geometry('Lens low quality');
      check('Light mode releases card filters',await run('visiblePlates().filters===0'));
      await run('cardAppearance.paintAppearance(cardPresets.minimal);mode("compact")');
      await compact('Return from Lens');
      check('No redundant refresh button', await run(() => ![...document.querySelectorAll('.page-actions [title]')]
        .some(button => button.title === t('downloads.refresh'))));
      await run('expand(0);toggleModeKey()'); await detailed('Keyboard to detailed');
      await run('toggleModeKey()'); await compact('Keyboard to compact');
      await run('expand(0);mode("compact")'); await compact('Clicking compact collapses manual rows');
      await run('pushStats()'); await geometry('Live stats update');
      check('Live progress appears automatically', await run(() => document.querySelector('.downloads-vrow[data-index="0"]').textContent.includes('73.0%')));
      await run('mode("detailed");scrollList(12000)'); await detailed('Detailed list scrolled');
      check('List remains virtualized', await run('layout().rows.length < fixtureRows.length && layout().rows[0].index > 0'));
      await run('mode("compact")'); await compact('Compact after scrolling');
      await run('scrollList(0)'); await compact('Return to previously measured rows');
      win.setSize(680, 860); await geometry('Resize to narrow list');
      await run('expand(0);expand(1);mode("detailed")'); await detailed('Narrow detailed after manual expansion');
      await capture('detailed-narrow');
      await run('longError()'); await geometry('Error text changes row height');
      await run('removeFirst()'); await geometry('Removing a measured row');
      await run('mode("compact")'); await compact('Narrow compact'); await capture('compact-narrow');
      check('Narrow toolbar keeps all actions in view above the compact list', await run(() => {
        const toolbar = document.querySelector('.download-views-toolbar');
        const row = document.querySelector('.downloads-vrow')?.getBoundingClientRect();
        return !!row && ['.modern-search-box', '.download-filters-trigger', '.download-sort-trigger', '.download-view-actions-trigger'].every(selector => {
          const rect = toolbar?.querySelector(selector)?.getBoundingClientRect();
          return !!rect && rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= row.top + 1;
        });
      }));
      await run('document.querySelector(".download-sort-trigger").click()');
      await pause(100);
      check('Narrow sort menu stays in the viewport', await run(() => {
        const rect = document.querySelector('[role=menuitemradio]')?.closest('[role=menu]')?.getBoundingClientRect();
        return !!rect && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
      }));
      await capture('compact-narrow-sort');
      await run('document.querySelector(".download-sort-trigger").click()');
      for (let cycle = 0; cycle < 3; cycle++) {
        await run('expand(0);mode("detailed")'); await detailed('Repeated detailed ' + cycle);
        await run('mode("compact")'); await compact('Repeated compact ' + cycle);
      }
      // The header does not need manual refresh: a push updates live stats,
      // and the shared store also reconciles the complete list every 5 seconds.
      const pullsBefore = await run('pulls');
      for (let attempt = 0; attempt < 55 && await run('pulls') <= pullsBefore; attempt++) await pause(100);
      check('Automatic list reconciliation stays active', await run('pulls') > pullsBefore);
      win.setSize(1280, 860);
      await run('mode("detailed");scrollList(0);pushOperation({stage:"metadata"})');
      await geometry('Metadata wait changes measured row height');
      check('Metadata has an explanation and an indeterminate accessible progress bar', await run(() => {
        const row = document.querySelector('.downloads-vrow');
        return row.textContent.includes(t('operation.wait.metadata-peers')) && !row.querySelector('[role=progressbar]').hasAttribute('aria-valuenow');
      }));
      await capture('operations-metadata');
      await run('pushOperation({stage:"checking",fraction:.23},"completed")');
      await geometry('Measured Native check');
      check('Check progress replaces old file completion', await run(() => {
        const row = document.querySelector('.downloads-vrow');
        return row.textContent.includes('23.0%') && row.querySelector('[role=progressbar]').getAttribute('aria-valuenow') === '23';
      }));
      await run('pushOperation({stage:"checking"},"completed")');
      await geometry('Unmeasured Classic check');
      check('An unmeasured check does not display the file percentage', await run(() => !document.querySelector('.downloads-vrow [role=progressbar]').hasAttribute('aria-valuenow')));
      await capture('operations-checking');
      win.setSize(520, 860); await geometry('Narrow operation explanation');
      check('Operation details fit a narrow row', await run(() => {
        const row = document.querySelector('.downloads-vrow'); return row.scrollWidth <= row.clientWidth + 1;
      }));
      await capture('operations-narrow');

      const workspaceReady = async () => {
        for (let attempt = 0; attempt < 20; attempt++) {
          await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
          await pause(80);
          if (await run(`!!document.querySelector('.downloads-page > .page-header[data-lens-tone]') && !!document.querySelector('.downloads-vrow')`)) return;
        }
        throw new Error('The Lens workspace did not settle');
      };
      win.setSize(1120, 760);
      await run(`mountLensWorkspace();
        var stopWorkspaceMotion=cardAppearance.installAppearanceMotion(document);
        var filterFlow;
        document.addEventListener('transitionrun',e=>{
          if (e.propertyName!=='translate' || !e.target.matches('.sidebar-filters > .lens-selection')) return;
          const motion=e.target.getAnimations().find(a=>a.id==='lens-selection');
          if (!motion) return;
          motion.currentTime=56;
          filterFlow={scale:getComputedStyle(e.target).scale,ink:getComputedStyle(e.target.parentElement.querySelector('button')).scale};
        });
        var sampleFlow=selector=>{
          const track=document.querySelector(selector);
          const plate=track.querySelector(':scope > .lens-selection');
          const motion=plate.getAnimations().find(a=>a.id==='lens-selection');
          if (!motion) return null;
          motion.pause();motion.currentTime=76;
          const matrix=new DOMMatrixReadOnly(getComputedStyle(plate).transform);
          return {x:matrix.a,y:matrix.d,ink:getComputedStyle(track.querySelector('button')).transform};
        };
        var aligned=selector=>{
          const track=document.querySelector(selector);
          const button=track.querySelector(':scope > button:is(.active,.on)').getBoundingClientRect();
          const plate=track.querySelector(':scope > .lens-selection').getBoundingClientRect();
          return ['left','width','top','height'].every(k=>Math.abs(plate[k]-button[k])<1);
        };void 0`);
      await workspaceReady();
      const toolsAligned = () => run(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const header = bounds('.downloads-page > .page-header');
        const tools = bounds('.download-views-toolbar');
        return Math.abs(header.left - tools.left) < 1 && Math.abs(header.right - tools.right) < 1 &&
          header.bottom < tools.top && tools.bottom < bounds('.downloads-scroll').top;
      });
      check('Downloads title and controls share their side margins', await toolsAligned());
      await capture('lens-download-tools-dark');
      await run(`
        var noticesHost=document.body.appendChild(document.createElement('div'));
        var notices=createRoot(noticesHost);
        var Toasts=load(path.join(fixtureRoot,'renderer/components/Toast.tsx')).ToastContainer;
        var Undo=load(path.join(fixtureRoot,'renderer/components/DownloadUndoNotice.tsx')).DownloadUndoNotice;
        var HostToaster=load(path.join(fixtureRoot,'renderer/utils/hostToast.tsx')).HostToaster;
        var hot=require(path.join(fixtureRoot,'node_modules/react-hot-toast')).toast;
        var undoItems=[{token:'demo',status:'available',name:titles[1],expiresAt:Date.now()+30000}];
        window.api.getDownloadUndo=async()=>({revision:1,items:undoItems});
        window.api.onDownloadUndoChanged=()=>()=>{};
        var dismissed=false;
        dom.flushSync(()=>notices.render(React.createElement(React.Fragment,null,
          React.createElement(Undo),
          React.createElement(Toasts,{toasts:[{id:'sample',message:'Загрузка завершена · Архив проекта.zip',variant:'success',duration:0}],
            onClose:()=>{dismissed=true}}))));
        var steerNotice=u=>{
          const el=document.querySelector('.toast'),r=el.getBoundingClientRect();
          el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:r.left+r.width*u,clientY:r.bottom-2}));
        };void 0`);
      const waitNotice = async condition => {
        for(let i=0;i<20;i++) {
          await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
          await pause(65);
          if (await run(condition)) return true;
        }
        return false;
      };
      check('Undo and notification have separate optical plates',await waitNotice(`
        document.querySelectorAll('.glass-notice[data-lens-tone] feOffset').length===4`));
      check('Notifications stay above undo and preserve the action targets',await run(`(()=>{
        const undo=document.querySelector('.download-undo-notice'),toast=document.querySelector('.toast');
        return toast.getBoundingClientRect().bottom<=undo.getBoundingClientRect().top &&
          [toast.querySelector('.toast-close'),undo.querySelector('button')].every(button=>{
            const r=button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
          });
      })()`));
      await run('steerNotice(.32)');
      check('Spectral highlight follows the lower edge',await waitNotice(`
        Number(document.querySelector('.toast .glass-prism > span')?.style.opacity)>.8`));
      await capture('lens-notices');
      await run(`var glint=document.querySelector('.toast .glass-prism > span');
        var glintStart=glint.getBoundingClientRect().left;steerNotice(.74)`);
      check('Moving the pointer shifts the same glint',await waitNotice(`
        glint.isConnected && glint.getBoundingClientRect().left>glintStart+100`));
      await run("paintLens({background:'none'})");
      check('Disabling wallpaper also removes the moving rim',await waitNotice(`
        !glint.getClientRects().length && !noticesHost.querySelector('feOffset')`));
      await run("paintLens({quality:'light'});document.querySelector('.toast-close').click()");
      check('Light notices release filters and close normally',await waitNotice(`
        dismissed && !noticesHost.querySelector('feDisplacementMap')`));
      await run(`paintLens();dom.flushSync(()=>notices.render(React.createElement(React.Fragment,null,
        React.createElement(Undo),React.createElement(HostToaster))));
        var noticeId=hot.success('Ссылка скопирована',{duration:Infinity});void 0`);
      check('Window toaster uses panel optics without covering undo',await waitNotice(`(()=>{
        const toast=noticesHost.querySelector('[data-rht-toaster] .glass-notice[data-lens-tone]');
        const undo=noticesHost.querySelector('.download-undo-notice');
        return toast?.querySelector('feOffset') && undo && toast.getBoundingClientRect().bottom<=undo.getBoundingClientRect().top;
      })()`));
      await run('hot.remove(noticeId);notices.unmount();noticesHost.remove()');
      await workspaceReady();
      check('Sidebar, Downloads header and list tools render optical plates', await run(() => {
        return ['.sidebar', '.downloads-page > .page-header', '.download-views-toolbar'].every(selector => {
          const panel = document.querySelector(selector);
          return panel?.hasAttribute('data-lens-tone') && getComputedStyle(panel.querySelector('.glass-refraction')).backdropFilter.includes('url(');
        });
      }));
      check('Downloads primary action keeps its accent', await run(() => {
        const primary = document.querySelector('.downloads-page .page-actions .btn-primary');
        return getComputedStyle(primary).mixBlendMode === 'normal' &&
          getComputedStyle(primary).backgroundImage.startsWith('linear-gradient');
      }));
      const darkControlColors = await chromeControlColors();
      check('Dark Download controls keep readable ink over both black and white pixels',
        preservesReadableChrome(darkControlColors), darkControlColors);
      const settleSelection = async selector => {
        await run(`document.querySelector('${selector} > .lens-selection').getAnimations().forEach(a=>a.play())`);
        for (let attempt=0;attempt<14;attempt++) {
          await win.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true});
          await pause(55);
          if (await run(`!document.querySelector('${selector} > .lens-selection:is([data-travelling],[data-lens-tone])') &&
            !document.querySelector('${selector} > .lens-selection').getAnimations().length`)) return;
        }
        assert.fail('Selection did not settle on '+selector);
      };
      check('The initial pillar is aligned', await run("aligned('.pillar-switch')"));
      const pillarFlow=await run("pickPillar(1);sampleFlow('.pillar-switch')");
      check('Only the tab glass stretches horizontally', pillarFlow?.ink==='none' && pillarFlow.x>1.1 && pillarFlow.y<1,pillarFlow);
      await settleSelection('.pillar-switch');
      check('The sidebar indicator follows the active pillar', await run(`aligned('.pillar-switch') &&
        !!document.querySelector('.pillar-btn:nth-child(2)[aria-selected=true]') && !!document.querySelector('.room-nav-item')`));
      await run('pickPillar(0);paintTheme("light")');
      await workspaceReady();
      await settleSelection('.pillar-switch');
      check('Switching back restores the lens to Downloads after the theme change', await run("aligned('.pillar-switch')"));
      await capture('lens-download-tools-light');
      const lightControlColors = await chromeControlColors();
      check('Light Download controls keep readable ink over both black and white pixels',
        preservesReadableChrome(lightControlColors), lightControlColors);
      await run(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
        const input = document.querySelector('.modern-search-input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Архив проекта');
        dom.flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })));
      });
      await pause(180);
      check('Ctrl+F focuses the glass search and the query still filters downloads', await run(() => {
        const input = document.querySelector('.modern-search-input');
        const sample = document.body.appendChild(document.createElement('span'));
        sample.style.backgroundColor = 'var(--ap-field-face)';
        const expected = getComputedStyle(sample).backgroundColor;
        sample.remove();
        const box = getComputedStyle(input.parentElement), inner = getComputedStyle(input);
        return document.activeElement === input && box.outlineStyle === 'solid' &&
          box.backgroundColor === expected && inner.backgroundColor === 'rgba(0, 0, 0, 0)' &&
          inner.outlineStyle === 'none' && inner.boxShadow === 'none' &&
          layout().rows.length > 0 && layout().rows.every(row => row.name.includes('Архив проекта'));
      }));
      await run(`
        dom.flushSync(() => document.querySelector('.modern-search-clear').click());
        dom.flushSync(() => document.querySelector('.sidebar .nav-subitem.downloading').click());void 0`);
      await settleSelection('.sidebar-filters');
      const filterFlow=await run('filterFlow');
      check('Only the filter glass stretches vertically',filterFlow?.ink==='none' && Number(filterFlow.scale.split(' ')[1])>1.1,filterFlow);
      await capture('lens-download-tools-filtered');
      check('Filter lens settles over the active row', await run(`aligned('.sidebar-filters') &&
        !!document.querySelector('.sidebar-filters .downloading[aria-pressed=true]')`));
      check('A sidebar filter marks the tools and shows its removable chip', await run(() => {
        return document.querySelector('.download-filters-trigger').dataset.activeFilters === 'true' &&
          !!document.querySelector('.download-filter-chip[data-filter-key="status"]') && !!document.querySelector('.download-views .results-count');
      }));
      await run(() => dom.flushSync(() => document.querySelector('.download-filter-chip[data-filter-key="status"]').click()));
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }); await pause(100);
      check('Clearing a chip restores focus and clears the active mark', await run(() => {
        const trigger = document.querySelector('.download-filters-trigger');
        return document.activeElement === trigger && !trigger.hasAttribute('data-active-filters') && !document.querySelector('.download-filter-chip[data-filter-key="status"]');
      }));
      await run(`document.documentElement.dataset.reduceMotion='true';
        dom.flushSync(()=>document.querySelector('.sidebar-filters .completed').click());void 0`);
      await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      check('Reduced motion switches filters without sliding or stretching', await run(`
        aligned('.sidebar-filters') && !!document.querySelector('.sidebar-filters .completed.active') &&
        !document.querySelector('.sidebar-filters .lens-selection').getAnimations().length`));
      await run(`dom.flushSync(()=>document.querySelector('.sidebar-filters button').click());
        delete document.documentElement.dataset.reduceMotion`);
      check('Selecting downloads highlights each checkbox without scaling the row', await run(`(()=>{
        const boxes=[...document.querySelectorAll('.download-checkbox')].slice(0,2);
        for(const box of boxes) dom.flushSync(()=>box.click());
        const rows=[...document.querySelectorAll('.download-item.selected')];
        const ok=rows.length===2 && rows.every(row=>getComputedStyle(row).scale==='none' &&
          getComputedStyle(row.querySelector('.download-checkbox')).scale==='1.1');
        dom.flushSync(()=>document.querySelector('.bulk-actions-info button').click());
        return ok && !document.querySelector('.download-item.selected');
      })()`));
      win.setSize(640, 760); await pause(200);
      check('Narrow downloads keep aligned panels and one row of header actions', await toolsAligned() && await run(() => {
        const buttons = [...document.querySelectorAll('.downloads-page > .page-header .page-actions .btn')];
        const top = buttons[0].getBoundingClientRect().top;
        return buttons.every(button => Math.abs(button.getBoundingClientRect().top - top) < 1);
      }));
      check('Downloads header wraps without clipping actions or the list', await run(() => {
        const header = document.querySelector('.downloads-page > .page-header').getBoundingClientRect();
        const list = document.querySelector('.downloads-scroll')?.getBoundingClientRect();
        return list?.height > 0 && list.top > header.bottom && [...document.querySelectorAll('.downloads-page .page-actions .btn')].every(button => {
          const rect = button.getBoundingClientRect();
          return rect.left >= header.left && rect.right <= header.right+1 && rect.top >= header.top && rect.bottom <= header.bottom;
        });
      }));
      check('Glass list controls wrap as a group in the narrow snapshot', await run(() => {
        const toolbar = document.querySelector('.download-views-toolbar');
        const bounds = toolbar.getBoundingClientRect();
        const list = document.querySelector('.downloads-scroll').getBoundingClientRect();
        return bounds.bottom <= list.top && ['.modern-search-box', '.download-filters-trigger', '.download-sort-trigger', '.custom-select-trigger', '.download-view-actions-trigger'].every(selector => {
          const rect = toolbar.querySelector(selector).getBoundingClientRect();
          return rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right+1 && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        });
      }));
      check('The narrow standard sort shares its row with the saved-view picker', await run(() => {
        const sort = document.querySelector('.download-sort-trigger').getBoundingClientRect();
        const view = document.querySelector('.download-views-select .custom-select-trigger');
        const label = view.querySelector('.custom-select-value > span');
        return Math.abs(sort.top - view.getBoundingClientRect().top) < 2 && label.scrollWidth <= label.clientWidth + 1;
      }));
      await capture('lens-download-tools-narrow');
      check('Picker expands from the trigger',await run(`(() => {
        const button=document.querySelector('.download-views-select .custom-select-trigger');
        dom.flushSync(()=>button.click());
        const menu=document.querySelector('.download-views-select .custom-select-dropdown');
        const motion=menu.getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k));
        motion.currentTime=0;
        const rect=button.getBoundingClientRect();
        const plate=(${readMenuGlassFrame.toString()})(menu);
        return menu.dataset.glassReveal==='button' && Math.abs(plate.top-rect.top)<2 &&
          Math.abs((plate.left+plate.right-rect.left-rect.right)/2)<2;
      })()`));
      await pause(270);
      check('The saved-view picker escapes the narrow glass strip', await run(() => {
        const menu = document.querySelector('.download-views-select .custom-select-dropdown:popover-open');
        const rect = menu?.getBoundingClientRect();
        return rect?.width > 0 && rect.left >= 0 && rect.right <= innerWidth+1 && rect.top >= 0 && rect.bottom <= innerHeight+1;
      }));
      await run(`dom.flushSync(()=>document.querySelector('.download-views-select .custom-select-trigger').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))`);
      await run(`dom.flushSync(()=>document.querySelector('.downloads-page .page-actions [aria-haspopup="menu"]').click())`);
      await pause(270);
      check('More opens a portaled menu from the wrapped header', await run(() => {
        const menu=document.querySelector('[data-glass-portal][role="menu"]');
        const rect=menu?.getBoundingClientRect();
        return menu?.parentElement===document.body && rect.left>=0 && rect.right<=innerWidth+1;
      }));
      await run(`dom.flushSync(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))`);
      for (let attempt=0;attempt<12 && await run("!!document.querySelector('[data-glass-portal]')");attempt++) {
        await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
        await pause(50);
      }
      check('Closing clears the menu portal',await run("!document.querySelector('[data-glass-portal]')"));
      const up=await run(`(() => {
        const host=document.body.appendChild(document.createElement('div'));
        host.style.cssText='position:fixed;bottom:8px;left:25px;width:200px';
        const root=createRoot(host);
        const {Select}=load(path.join(fixtureRoot,'renderer/components/Select.tsx'));
        dom.flushSync(()=>root.render(React.createElement(Select,{value:'a',onChange:()=>{},
          options:[{value:'a',label:'One'},{value:'b',label:'Two'}]})));
        const button=host.querySelector('button');
        dom.flushSync(()=>button.click());
        const menu=host.querySelector('.glass-lens-menu');
        const reveal=menu.getAnimations().find(a=>a.effect.getKeyframes().some(k=>'--ap-menu-thickness' in k));
        reveal.currentTime=0;
        const first=(${readMenuGlassFrame.toString()})(menu), arrow=button.getBoundingClientRect();
        reveal.currentTime=47;
        const middle=(${readMenuGlassFrame.toString()})(menu);
        const opensUp=menu.classList.contains('drop-up');
        root.unmount();host.remove();
        return {fromTrigger:Math.abs(first.top-arrow.top)<2, rises:opensUp && middle.top<first.top,
          removed:!menu.isConnected && reveal.playState==='idle'};
      })()`);
      check('An upward picker expands from its button and unmounts cleanly',up.fromTrigger && up.rises && up.removed,up);
      await run(`
        var tabsHost=document.body.appendChild(document.createElement('div'));
        tabsHost.style.cssText='position:fixed;left:8px;top:8px;width:460px';
        var tabsRoot=createRoot(tabsHost);
        var Tabs=load(path.join(fixtureRoot,'renderer/components/Tabs.tsx')).Tabs;
        var showTab=activeTab=>dom.flushSync(()=>tabsRoot.render(React.createElement(Tabs,{
          tabs:[{id:'a',label:'Files'},{id:'b',label:'Shared playback'}],activeTab,onTabChange:showTab
        })));
        showTab('a');showTab('b');sampleFlow('.tabs-list')`);
      for (let attempt=0;attempt<12;attempt++) {
        await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
        await pause(65);
        if (await run(`!!tabsHost.querySelector('.lens-selection[data-lens-tone]')`)) break;
      }
      check('Tab glass refracts while travelling',await run(`!!tabsHost.querySelector('.lens-selection[data-lens-tone] feDisplacementMap')`));
      check('Rapid reversal preserves position and width',await run(`(()=>{
        const plate=tabsHost.querySelector('.lens-selection');
        const before=plate.getBoundingClientRect();
        showTab('a');
        const after=plate.getBoundingClientRect();
        return Math.abs(before.left-after.left)<1 && Math.abs(before.width-after.width)<1;
      })()`));
      await settleSelection('.tabs-list');
      check('Tab glass fits the selected button after RTL reflow',await run(`
        tabsHost.dir='rtl';tabsHost.style.width='140px';aligned('.tabs-list')`));
      await run(`stopWorkspaceMotion();paintLens({quality:'light'})`);
      check('Light quality skips the travelling selection', await run(`
        showTab('b');!tabsHost.querySelector('.lens-selection').offsetWidth && !sampleFlow('.tabs-list')`));
      await run('tabsRoot.unmount();tabsHost.remove()');
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }); await pause(180);
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      check('Light quality uses the fallback without an optical plate', await run(() => {
        return ['.sidebar', '.downloads-page > .page-header', '.download-views-toolbar'].every(selector => {
          const panel = document.querySelector(selector);
          return panel && !panel.hasAttribute('data-lens-tone') && getComputedStyle(panel.querySelector('.glass-refraction')).display === 'none';
        });
      }));
    }
    check('No renderer errors', errors.length === 0, errors);
    const report = { ok: checks.every(check => check.ok), probe, checks, errors };
    fs.writeFileSync(path.join(out, probe ? 'before-report.json' : 'report.json'), JSON.stringify(report, null, 2));
    console.log('Download layout ' + (probe ? 'probe' : 'regression') + ': ' + JSON.stringify({ ok: report.ok, checks: checks.length, failures: checks.filter(check => !check.ok).map(check => check.label), out }));
    clearTimeout(deadline); win.destroy(); app.exit(report.ok || probe ? 0 : 1);
  }).catch(error => { console.error(error); console.error('Fixture output:', out); clearTimeout(deadline); app.exit(1); });
}
