// node scripts/smoke-watch-history.cjs --player-lens
// Exercise the real history player and local MP4 in an isolated profile.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

module.exports = async function checkPlayer({ app, win, run, wait, root }) {
  const out = path.join(root, 'dist/player-lens');
  fs.mkdirSync(out, { recursive: true });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const capture = async name => {
    await pause(360);
    fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  win.setContentSize(1120, 900);
  win.webContents.setAudioMuted(true);
  win.showInactive();
  await run(`
    var optics=load(path.join(root,'renderer/utils/appearance.ts'));
    var preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var theme=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    for (const [k,v] of Object.entries(theme.dark)) document.documentElement.style.setProperty(k,v);
    var paint=options=>optics.paintAppearance({...preset,background:'aero',motion:true,...options});
    paint();
    var stopMotion=optics.installAppearanceMotion(document);
    var find=s=>document.querySelector(s);
    var key=k=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,code:k,bubbles:true,cancelable:true}));
    var wake=()=>current().dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:150,clientY:180}));
    button('history.resume').click();void 0`);
  await wait(`current()?.readyState>=3 && current().currentTime>=6 && !!find('.pc[data-lens-tone]')`);
  await run(`current().pause();current().volume=.65;var bar=find('.pc-bar'),panel=find('.pc');
    var hover=p=>{const r=bar.getBoundingClientRect();bar.dispatchEvent(new PointerEvent('pointermove',
      {bubbles:true,pointerType:'mouse',clientX:r.left+p*r.width,clientY:r.top+3}));};
    hover(.74);void 0`);
  await wait(`find('.pc-hint').textContent==='0:11' && find('.pc-vol').value==='0.65'`);
  assert.ok(await run(`current().currentTime<10 && panel.getBoundingClientRect().bottom<current().getBoundingClientRect().bottom`));
  await capture('player');
  await run(`bar.dispatchEvent(new PointerEvent('pointerout',{bubbles:true}));button('player.audioTracks').click()`);
  await wait(`!!find('.player-sub-panel[data-lens-tone]') && find('.player-sub-panel').textContent.includes('RUS')`);
  await capture('audio');
  await run(`key('End');key('Escape');void 0`);
  await wait(`!find('.player-sub-panel') && document.activeElement===button('player.audioTracks') && !!current()`);
  await run(`find('.pc-rate').click()`);
  await wait(`!!find('.pc-menu[data-lens-tone]') && document.activeElement.matches('.pc-menu-item.active')`);
  await capture('speed');
  await run(`key('ArrowDown');document.activeElement.click()`);
  await wait(`current().playbackRate===1.25 && !find('.pc-menu')`);
  await run(`current().playbackRate=1;current().currentTime=1;document.activeElement.blur();void 0`);
  await wait(`!current().seeking && current().readyState>=3`);
  const measure = async (label, action) => {
    app.getAppMetrics();
    const start = Date.now();
    const frames = await run(`(async()=>{
      const v=current(), before=v.getVideoPlaybackQuality();
      ${action}
      await new Promise(resolve=>setTimeout(resolve,2000));
      const after=v.getVideoPlaybackQuality();
      return {total:after.totalVideoFrames-before.totalVideoFrames,dropped:after.droppedVideoFrames-before.droppedVideoFrames};
    })()`);
    const cpu = app.getAppMetrics().reduce((sum,m)=>sum+m.cpu.percentCPUUsage,0);
    console.log(JSON.stringify({ label, elapsed: Date.now()-start, frames, cpuPercent: Number(cpu.toFixed(2)) }));
    assert.ok(frames.total > 0);
  };
  await run(`current().play().then(()=>true)`);
  for (let pass = 0; pass < 3; pass++) {
    await run(`current().currentTime=1;wake();void 0`);
    await wait(`!current().seeking && current().readyState>=3 && panel.hasAttribute('data-lens-tone')`);
    await measure('visible', 'wake();');
    await wait(`panel.hasAttribute('data-idle') && !panel.hasAttribute('data-lens-tone')`);
    await measure('hidden', '');
  }
  await capture('hidden');
  await run(`wake();void 0`);
  await wait(`panel.hasAttribute('data-lens-tone') && !panel.hasAttribute('data-idle')`);
  await win.webContents.executeJavaScript(`button('player.fullscreen').click()`, true);
  await wait(`document.fullscreenElement===find('.player-stage') && !!button('player.exitFullscreen') &&
    getComputedStyle(find('.media-buffer-status')).display==='none'`);
  await pause(200);
  const inspect = require('./button-menu-motion.cjs');
  const fullscreenSpeed = await inspect(run, '.pc-rate', '.pc-menu', 'document', '.pc-bar');
  const fullscreenPopover = await run("document.fullscreenElement.contains(find('.pc-menu')) && find('.pc-menu').matches(':popover-open')");
  assert.ok(fullscreenSpeed.frames[1].optical && fullscreenSpeed.above && fullscreenPopover,
    JSON.stringify({ fullscreenPopover, fullscreenSpeed }));
  await run(`key('Escape');void 0`);
  await wait(`!find('.pc-menu')`);
  await run(`button('player.exitFullscreen').click()`);
  await wait(`!document.fullscreenElement && !!button('player.fullscreen')`);
  const volume = await run(`(()=>{
    current().pause();
    const r=find('.pc-vol').getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};
  })()`);
  win.webContents.sendInputEvent({type:'mouseMove', ...volume});
  await wait(`getComputedStyle(find('.pc-level')).display==='block' && find('.pc-level').textContent==='65%'`);
  await capture('volume');
  win.webContents.sendInputEvent({type:'mouseMove', x:30, y:30});
  await run(`current().volume=0;void 0`);
  await wait(`!!button('player.unmute')`);
  await run(`button('player.unmute').click()`);
  await wait(`current().volume>0 && !current().muted`);
  await run(`current().currentTime=14.7;void 0`);
  await wait(`current().currentTime>14.6 && !current().seeking`);
  await run(`current().dispatchEvent(new Event('ended'))`);
  await wait(`!!find('[data-next-countdown]')`);
  await capture('next');
  assert.ok(await run(`find('[data-next-countdown]').getBoundingClientRect().bottom <=
    panel.getBoundingClientRect().top`), 'The next episode prompt must clear the floating controls');
  await run(`button('player.nextCancel').click();current().currentTime=6;void 0`);
  await wait(`!find('[data-next-countdown]') && !current().seeking`);
  await run(`current().pause();current().appendChild(document.createElement('track'));void 0`);
  win.setContentSize(460, 690);
  await capture('narrow');
  assert.ok(await run(`panel.getBoundingClientRect().top>=current().getBoundingClientRect().bottom &&
    panel.scrollWidth<=panel.clientWidth+1 && panel.scrollHeight<=panel.clientHeight+1`), 'Narrow controls fit below captions');
  await run('wake();void 0');
  const narrowSpeed = await inspect(run, '.pc-rate', '.pc-menu', 'document', '.pc-bar');
  assert.ok(narrowSpeed.above && narrowSpeed.frames[1].optical);
  await capture('speed-opening-narrow');
  assert.ok(await run(`find('.pc-menu').getBoundingClientRect().top >= find('.player-stage').getBoundingClientRect().top &&
    find('.pc-menu').getBoundingClientRect().bottom <= find('.pc-bar').getBoundingClientRect().top`),
    'Narrow speed menu stays inside the video stage and clears the seek bar');
  const narrowFrame = phase => run(`(() => {
    const motion=find('.pc-menu').getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
    motion.currentTime=motion.effect.getTiming().duration*${phase};
  })()`);
  for (const [phase, label] of [[.14, 'start'], [.44, 'expanded']]) {
    await narrowFrame(phase);
    await capture('speed-opening-narrow-' + label);
  }
  if (process.argv.includes('--player-lens-motion-gif')) {
    await inspect.recordButtonMenu({ run, selector: '.pc-menu', folder: path.join(out, 'speed-flow-frames'),
      file: path.join(out, 'speed-flow.gif'), capture: async () => {
        await pause(50);
        return win.webContents.capturePage();
      } });
  }
  await run(`find('.pc-menu').getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame)).finish();void 0`);
  await wait(`getComputedStyle(find('.pc-menu > .glass-menu-ink')).opacity==='1'`);
  await capture('speed-opening-narrow-settled');
  await run(`key('End');void 0`);
  assert.ok(await run(`(() => {
    const options = find('.pc-menu > .glass-menu-ink');
    const last = options.querySelector('button:last-child');
    return document.activeElement === last && last.getBoundingClientRect().bottom <= options.getBoundingClientRect().bottom + 1;
  })()`), 'Keyboard can reach the last speed option in the shortened menu');
  await run("key('Escape');void 0");
  await wait("!find('.pc-menu')");
  await inspect(run, 'button[aria-label="' + await run("button('player.audioTracks').getAttribute('aria-label')") + '"]', '.player-sub-panel');
  await capture('tracks-opening-narrow');
  await run("key('Escape');void 0");
  await wait("!find('.player-sub-panel')");
  await run("button('player.detach').click();void 0");
  await wait("window.testPopout && !testPopout.closed && current()?.readyState>=3");
  const detachedSize = await run('({width:testPopout.innerWidth,height:testPopout.innerHeight})');
  assert.ok(detachedSize.width >= 420 && detachedSize.height >= 550, JSON.stringify(detachedSize));
  await run(`for(const attr of document.documentElement.attributes)testPopout.document.documentElement.setAttribute(attr.name,attr.value);void 0`);
  await run('current().pause();wake();void 0');
  await wait("button('player.audioTracks',testPopout.document)?.offsetWidth>0");
  const detachedTracks = 'button[aria-label="' + await run("button('player.audioTracks',testPopout.document).getAttribute('aria-label')") + '"]';
  await inspect(run, detachedTracks, '.player-sub-panel', 'testPopout.document');
  assert.ok(await run("!find('.player-sub-panel') && testPopout.document.querySelector('.player-sub-panel').ownerDocument === testPopout.document"));
  await run(`testPopout.document.activeElement.dispatchEvent(new testPopout.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
  await wait("!testPopout.document.querySelector('.player-sub-panel')");
  await run("button('player.attach',testPopout.document).click();void 0");
  await wait("testPopout.closed && !!find('.pc-rate')");
  await run(`paint({background:'none'});void 0`);
  await wait(`!!find('.pc feDisplacementMap') && !find('.pc feOffset')`);
  await run(`paint({quality:'light'});void 0`);
  await wait(`!panel.hasAttribute('data-lens-tone')`);
  if (process.argv.includes('--interface-audit')) {
    const { themes, applyAuditTheme } = require('./interface-audit-theme.cjs');
    for (const palette of themes) {
      await applyAuditTheme(run, palette);
      if (palette.profile) await wait("document.documentElement.hasAttribute('data-app-video-ready')");
      for (const width of [1120, 460]) {
        win.setContentSize(width,690);
        await run('current().pause();wake();void 0');
        await capture(`audit-${palette.name}-${width}-player`);
        await run(`find('.pc-rate').click();void 0`);
        await wait("!!find('.pc-menu[data-lens-tone]')");
        await capture(`audit-${palette.name}-${width}-speed`);
        await run("key('Escape');void 0");
        await wait("!find('.pc-menu')");
      }
    }
  }
  if (process.argv.includes('--rim-review')) {
    const { BrowserWindow } = require('electron');
    const { applyAuditTheme } = require('./interface-audit-theme.cjs');
    await applyAuditTheme(run, { mode: 'light', profile: 'nihil-aero-biosphere' });
    win.setContentSize(460, 690);
    await run('current().pause();wake();void 0');
    const rim = await run(`getComputedStyle(find('.pc')).borderTopColor`);
    await capture('biosphere-inline');
    const previousWindows = new Set(BrowserWindow.getAllWindows());
    await run(`button('player.detach').click();void 0`);
    await wait(`window.testPopout && !testPopout.closed && current()?.readyState>=3 &&
      testPopout.document.documentElement.dataset.material==='liquid' &&
      testPopout.document.documentElement.dataset.theme==='light'`);
    assert.equal(await run(`testPopout.getComputedStyle(testPopout.document.querySelector('.pc')).borderTopColor`), rim,
      'Detaching keeps the Biosphere transport rim');
    const detached = BrowserWindow.getAllWindows().find(window => !previousWindows.has(window));
    assert.ok(detached, 'Biosphere player opened a separate window');
    detached.showInactive();
    await pause(360);
    const snapshot = await detached.webContents.capturePage();
    assert.ok(!snapshot.isEmpty(), 'The detached Biosphere player has pixels');
    fs.writeFileSync(path.join(out, 'biosphere-detached.png'), snapshot.toPNG());
    await run(`button('player.attach',testPopout.document).click();void 0`);
    await wait(`testPopout.closed && !!find('.pc')`);
    console.log('Biosphere rim stays the same in the attached and detached player:', rim);
  }
  await run('stopMotion();reactRoot.unmount()');
  console.log('PASS player lens, seek preview, audio, speed, idle, captions and light mode', out);
};
