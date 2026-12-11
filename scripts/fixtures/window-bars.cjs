// node scripts/smoke-download-layout.cjs --window-bars
module.exports = async function windowBars({ win, run, pause, capture, check }) {
  await run(`
    var windowEvents = [], maximizeChanged;
    window.api.win = {
      isMaximized: async () => false,
      onMaximizeChange: listener => { maximizeChanged = listener; return () => {}; },
      minimize: () => windowEvents.push('minimize'),
      toggleMaximize: () => windowEvents.push('toggle'),
      close: () => windowEvents.push('close'),
    };
    components.SpeedGraph = load(path.join(fixtureRoot, 'renderer/components/SpeedGraph.tsx')).SpeedGraph;
    var bars = {
      TitleBar: load(path.join(fixtureRoot, 'renderer/layout/TitleBar.tsx')).TitleBar,
      StatusBar: load(path.join(fixtureRoot, 'renderer/layout/StatusBar.tsx')).StatusBar,
      actions: { onOpenCommands: () => windowEvents.push('commands'), onOpenEvents: () => windowEvents.push('events'), activeProblems: 1 },
      stats: { availability: 'ready', activeDownloads: 14, connectedPeers: 128,
        totalDownSpeed: 32505856, totalUpSpeed: 4849664, roomCount: 1,
        roomPresence: { roomId:'trip', name:'Записи поездки', othersOnline:3, watching:false } }
    };
    var updateBar = changes => dom.flushSync(() => bars.update(prev => ({ ...prev, ...changes })));
    mountLensWorkspace(bars);
    paintLens({ background:'living' });
    pushStats();
  `);
  const settle = async () => {
    for (let i=0; i<3; i++) {
      win.webContents.invalidate();
      await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await pause(140);
    }
  };
  await settle();
  await run(`var drift = document.getAnimations().find(a => a.animationName === 'ap-background-drift');
    if (drift) { drift.pause(); drift.currentTime=12000; }`);
  await settle();
  await capture('bars-dark');
  check('Only the footer has an optical plate', await run(() => {
    const titlebar = document.querySelector('.titlebar');
    const plate = document.querySelector('.status-bar[data-lens-tone] > .glass-refraction');
    return getComputedStyle(titlebar).backdropFilter === 'none' &&
      getComputedStyle(titlebar, '::after').content === 'none' && !titlebar.querySelector('.glass-refraction') &&
      plate && getComputedStyle(plate).backdropFilter.includes('url(');
  }));
  await run("document.documentElement.style.setProperty('--color-bg-secondary', '#1c0e16')");
  check('The window and the living download header follow a warm custom theme', await run(() => {
    const bars = [...document.querySelectorAll(
      '.downloads-page > .page-header > [data-panel-glass], .download-views-toolbar > [data-panel-glass]')];
    return getComputedStyle(document.querySelector('.titlebar')).backgroundColor === 'rgb(28, 14, 22)' &&
      bars.length === 2 && bars.every(plate =>
        getComputedStyle(plate).getPropertyValue('--ap-fixed-glass-color').trim() === '#1c0e16');
  }));
  await run("paintLens({ background:'none' })");
  await settle();
  check('Adaptive download glass uses the warm dark palette', await run(() => {
    const shades = [...document.querySelectorAll(
      '.downloads-page > .page-header feFlood[result="darkGlass"], .download-views-toolbar feFlood[result="darkGlass"]')];
    return shades.length === 2 && shades.every(shade => getComputedStyle(shade).floodColor === 'rgb(28, 14, 22)');
  }));
  await run("paintTheme('dark'); paintLens({ background:'living' })");
  await settle();
  await run("pickPillar(1);document.documentElement.dataset.checkPageEntry='';pickPillar(0)");
  for (let i=0; i<8; i++) {
    win.webContents.invalidate();
    await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
    if (await run(`document.querySelectorAll('.downloads-page :is(.page-header,.download-views-toolbar)[data-lens-tone] > .glass-refraction').length === 2`)) break;
    await pause(90);
  }
  const entry = await run(() => {
    const page = document.querySelector('.downloads-page');
    const header = page.querySelector('.page-header[data-lens-tone]');
    const plates = ['.page-header', '.download-views-toolbar'].map(selector => {
      const plate = page.querySelector(selector + '[data-lens-tone] > .glass-refraction');
      return plate ? [getComputedStyle(plate).backdropFilter, getComputedStyle(plate).animationName] : [];
    });
    const pageStyle = getComputedStyle(page);
    return { animation:pageStyle.animationName, opacity:pageStyle.opacity, plates,
      heading:header ? getComputedStyle(header.querySelector('h1')).animationName : null };
  });
  check('Page entry leaves both optical plates on the wallpaper',
    entry.animation === 'none' && entry.opacity === '1' && entry.heading === 'ap-section-title' &&
    entry.plates.every(([filter, animation]) => filter?.includes('url(') && animation === 'none'), entry);
  check('Download layout is identical before and after the optical maps are ready', await run(() => {
    const header = document.querySelector('.downloads-page > .page-header');
    const toolbar = document.querySelector('.download-views-toolbar');
    const surfaces = [header, toolbar];
    const tones = surfaces.map(surface => surface.getAttribute('data-lens-tone'));
    if (tones.includes(null)) return false;
    const elements = [...surfaces, document.querySelector('.page-header .page-title'),
      document.querySelector('.download-views-toolbar .modern-search-box')];
    const bounds = () => elements.map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    });
    const ready = bounds();
    try {
      surfaces.forEach(surface => surface.removeAttribute('data-lens-tone'));
      return JSON.stringify(bounds()) === JSON.stringify(ready);
    } finally {
      surfaces.forEach((surface, index) => surface.setAttribute('data-lens-tone', tones[index]));
    }
  }));
  await run("delete document.documentElement.dataset.checkPageEntry");
  if (process.platform !== 'darwin') {
    const regions = await run(() => {
      const region = selector => getComputedStyle(document.querySelector(selector)).getPropertyValue('-webkit-app-region');
      return [region('.titlebar'),region('.titlebar-actions'),region('.titlebar-controls')];
    });
    check('Window controls stay outside the drag region', regions.join() === 'drag,no-drag,no-drag', regions);
    check('System buttons keep their hit boxes and restore state', await run(() => {
      const buttons = [...document.querySelectorAll('.tb-ctrl')];
      const height = document.querySelector('.titlebar').offsetHeight;
      buttons.forEach(button => button.click());
      dom.flushSync(() => maximizeChanged(true));
      const restored = buttons[1].getAttribute('aria-label') === t('window.restore');
      dom.flushSync(() => maximizeChanged(false));
      return restored && windowEvents.join() === 'minimize,toggle,close' &&
        buttons.every(button => button.offsetWidth === 46 && button.offsetHeight === height);
    }));
    win.webContents.sendInputEvent({type:'mouseMove', x:win.getContentSize()[0]-16, y:16});
    await settle();
    await capture('bars-close');
    win.webContents.sendInputEvent({type:'mouseMove', x:400, y:16});
  }
  const pressTarget = await run(() => {
    const box = document.querySelector('.titlebar-commands').getBoundingClientRect();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  });
  win.webContents.sendInputEvent({ type:'mouseMove', ...pressTarget });
  win.webContents.sendInputEvent({ type:'mouseDown', button:'left', clickCount:1, ...pressTarget });
  await pause(80);
  const pressScale = await run(() => {
    const icon = document.querySelector('.titlebar-commands > svg');
    return new DOMMatrixReadOnly(getComputedStyle(icon).transform).a;
  });
  win.webContents.sendInputEvent({ type:'mouseUp', button:'left', clickCount:1, ...pressTarget });
  check('Window buttons still respond visually to a press', Math.abs(pressScale - .9) < .01, pressScale);
  await run("paintTheme('light'); document.querySelector('.status-graph-btn').click()");
  await settle();
  for (const rate of [12, 24, 19, 38, 29]) {
    await run(`updateBar({totalDownSpeed: ${rate}*1048576, totalUpSpeed: ${rate%8+3}*786432})`);
    await pause(1050);
  }
  await capture('bars-light');
  check('Notification colours and icons follow the light theme directly', await run(() => {
    const dot = document.querySelector('.titlebar-event-dot');
    return getComputedStyle(dot.parentElement).mixBlendMode === 'normal' &&
      getComputedStyle(dot.parentElement.querySelector('svg')).mixBlendMode === 'normal';
  }));
  await run(() => {
    const units = load(path.join(fixtureRoot, 'renderer/utils/format-helpers.ts'));
    units.setSpeedUnits('bits');
    updateBar({totalDownSpeed: 123450000, totalUpSpeed: 111110000});
    const canvas = document.querySelector('.speed-graph-canvas');
    const rect = canvas.getBoundingClientRect();
    dom.flushSync(() => canvas.dispatchEvent(new MouseEvent('mousemove', {
      bubbles:true, clientX:rect.right-12, clientY:rect.top+30
    })));
  });
  await settle();
  const rates = await run(() => ({
    footer: [...document.querySelectorAll('.status-rates .status-item span')].map(node => node.textContent),
    graph: [...document.querySelectorAll('.speed-stat .speed-value')].map(node => node.textContent),
    expanded: document.querySelector('.status-graph-btn').getAttribute('aria-expanded'),
    tip: document.querySelector('.speed-graph-tooltip')?.textContent,
    right: document.querySelector('.speed-graph-tooltip')?.getBoundingClientRect().right,
    edge: document.querySelector('.speed-graph-canvas-container').getBoundingClientRect().right,
  }));
  check('Rate labels, graph and tooltip share the preferred units', rates.expanded === 'true' &&
    rates.footer.join() === '987.60 Mbit/s,888.88 Mbit/s' && rates.footer.join() === rates.graph.join() &&
    rates.tip?.includes('Mbit/s') && rates.right <= rates.edge+1, rates);
  const hover = await run(async () => {
    const canvas = document.querySelector('.speed-graph-canvas');
    const ctx = canvas.getContext('2d');
    const clear = ctx.clearRect;
    const rect = canvas.getBoundingClientRect();
    const cursor = document.querySelector('.speed-graph-cursor');
    const initial = cursor.style.left;
    let redraws = 0;
    ctx.clearRect = (...args) => { redraws++; clear.apply(ctx, args); };
    try {
      for (let dx = 100; dx < 300; dx += 20) {
        dom.flushSync(() => canvas.dispatchEvent(new MouseEvent('mousemove', {
          bubbles:true, clientX:rect.left+dx, clientY:rect.top+30
        })));
      }
      // React batches continuous input. Observe the commit before reading
      // the cursor or restoring the canvas method.
      for (let i=0; i<10 && cursor.style.left === initial; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      return { initial, final: cursor.style.left, redraws };
    } finally { ctx.clearRect = clear; }
  });
  check('Moving the tooltip does not repaint the graph between samples',
    hover.final !== hover.initial && hover.redraws === 0, hover);
  await run(`document.querySelector('.status-graph-btn').click();paintTheme('dark');
    updateBar({voiceCall:{name:'Комната с очень длинным названием для совместного просмотра',muted:true,deafened:false}})`);
  win.setSize(640,760);
  await settle();
  await capture('bars-narrow');
  const fits = () => run(() => {
    const bar = document.querySelector('.status-bar');
    const rect = bar.getBoundingClientRect();
    return bar.scrollWidth <= bar.clientWidth+1 && [...bar.querySelectorAll('button,.status-rates span')].every(node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.left >= rect.left && box.right <= rect.right+1 && box.bottom <= rect.bottom+1 &&
        (!node.matches('.status-rates span') || node.scrollWidth <= node.clientWidth+1);
    });
  });
  check('Narrow voice controls and both rates fit', await fits() && await run(`
    document.querySelectorAll('.status-voice-btn').length === 3 && !document.querySelector('.speed-graph') &&
    document.querySelector('.status-graph-btn').getAttribute('aria-expanded') === 'false'`));
  await run("updateBar({availability:'unavailable',voiceCall:null});paintLens({quality:'light'})");
  await settle();
  check('Light mode retains service and join controls without optical plates', await fits() && await run(`
    !!document.querySelector('.status-service-unavailable') && !!document.querySelector('.presence-join') &&
    !document.querySelector('.status-bar[data-lens-tone],.titlebar[data-lens-tone]')`));
};
