// node scripts/smoke-watch-history.cjs --lens-performance
// Reuse the isolated history window. Only the file inventory is synthetic.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function checkLibrary({ app, win, run, wait, root }) {
  const out = path.join(root, 'dist/library-lens');
  fs.mkdirSync(out, { recursive: true });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const capture = async name => {
    await pause(350);
    fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  win.setContentSize(1180, 850);
  win.showInactive();
  await run(`
    reactRoot.unmount();
    var optics=load(path.join(root,'renderer/utils/appearance.ts'));
    var preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var paint=options=>optics.paintAppearance({...preset,background:'aero',motion:true,...options});
    var stopMotion=optics.installAppearanceMotion(document);
    var theme=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    var setPalette=mode=>{
      document.documentElement.dataset.theme=mode;
      for (const [k,v] of Object.entries(theme[mode])) document.documentElement.style.setProperty(k,v);
    };
    setPalette('dark');paint();
    var titles=['Город после дождя','Ночной экспресс','Лунный свет','Невесомость','Полярная ночь','Острова'];
    var clips=Array.from({length:120},(_,i)=>{
      const name=(titles[i]||'Путевые заметки '+String(i).padStart(3,'0'))+(i%9===8?'.flac':'.mkv');
      return {name,path:name,length:80000,downloaded:80000,progress:1,availability:'local',index:i};
    });
    var records=clips.map((file,i)=>({
      identity:'demo',downloadId:'collection',fileIndex:i,path:file.path,title:'Коллекция',length:file.length,
      firstSeen:1,lastSeen:1000-i,inferred:{kind:file.name.endsWith('flac')?'audio':'movie',title:file.name.split('.')[0]}
    }));
    var entries=records.slice(0,20).map((item,i)=>({
      ...item,position:i%4===3?5400:780+(i*997)%3800,duration:5400,lastOpened:Date.now()-i*86400000,
      updatedAt:Date.now()-i*86400000,completed:i%4===3
    }));
    localStorage.setItem(historyKey,JSON.stringify({version:1,migrated:true,entries}));
    localStorage.setItem('havvn.mediaLibrary.v1',JSON.stringify({version:1,items:records}));
    window.api.getDownloads=async()=>[{id:'collection',infoHash:'demo',name:'Коллекция',status:'completed',savePath:'D:/Fixture'}];
    window.api.historyPlayback.libraryFiles=async()=>({files:clips,truncated:false});
    var count=sel=>document.querySelectorAll(sel).length;
    var lenses=()=>count('.media-play[data-lens-tone] feDisplacementMap');
    mount();void 0`);
  await wait(`count('.watch-history-card')===15 && lenses()>0`);
  await capture('continue');
  await run(`
    var viewport=document.querySelector('.watch-history-page');
    var tab=document.querySelector('[data-library-view=continue]');
    tab.focus();tab.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));void 0`);
  await wait(`count('.watch-history-card')===120 && document.activeElement.matches('[data-library-view=all]') &&
    !count('.watch-history-tabs [data-travelling]') && lenses()>0`);
  await capture('library');
  const before = await run('lenses()');
  assert.ok(before > 0 && before <= 12, 'Offscreen covers must not keep optical filters');
  assert.ok(await run(`getComputedStyle(document.querySelector('.media-cover')).backgroundImage.includes('data:image/svg') &&
    count('.media-play feOffset')===2*lenses() && !count('video,audio') && calls.length===0`));
  await run(`document.querySelector('.media-more').focus();document.querySelector('.media-more').click()`);
  await wait(`!!document.querySelector('[role=menu][data-lens-tone]') && document.activeElement.matches('[role=menuitem]')`);
  await capture('actions');
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await wait(`!count('[role=menu]') && document.activeElement.matches('.media-more')`);
  const measure = async (label, action) => {
    app.getAppMetrics();
    const start = Date.now();
    const filters = await run(action);
    const cpu = app.getAppMetrics().reduce((sum,m)=>sum+m.cpu.percentCPUUsage,0);
    console.log(JSON.stringify({ label, elapsed: Date.now()-start, filters, cpuPercent: Number(cpu.toFixed(2)) }));
    return filters;
  };
  const during = await measure('scroll', `new Promise(resolve=>{
    const start=performance.now();
    let active=0;
    const move=()=>{
      const elapsed=performance.now()-start;
      viewport.scrollTop=elapsed*1.6;
      if(elapsed>400) active=Math.max(active,lenses());
      if(elapsed<3000) requestAnimationFrame(move); else resolve(active);
    };
    requestAnimationFrame(move);
  })`);
  assert.equal(during, 0, 'No playback lenses while scrolling');
  await wait(`viewport.scrollTop>4000 && lenses()>0 && !viewport.hasAttribute('data-scrolling')`);
  await pause(400);
  const after = await measure('idle', `new Promise(resolve=>setTimeout(()=>resolve(lenses()),2000))`);
  assert.ok(after>0 && after<=12);
  await run(`viewport.scrollTop=0;paint({background:'none'});void 0`);
  await wait(`lenses()>0 && !count('.watch-history-page feOffset')`);
  win.setContentSize(380, 780);
  await run(`setPalette('light');paint();void 0`);
  await capture('narrow');
  assert.ok(await run(`viewport.scrollWidth<=viewport.clientWidth+1 && count('.media-play:not(:disabled)')===120`));
  await run(`paint({quality:'light'});void 0`);
  await wait(`!count('.watch-history-page feDisplacementMap')`);
  assert.equal(await run('calls.length'), 0);
  if (process.argv.includes('--interface-audit')) {
    const { themes, applyAuditTheme } = require('./interface-audit-theme.cjs');
    for (const palette of themes) {
      await applyAuditTheme(run, palette);
      if (palette.profile) await wait("document.documentElement.hasAttribute('data-app-video-ready')");
      for (const width of [1120, 400]) {
        win.setContentSize(width,780);
        await capture(`audit-${palette.name}-${width}-library`);
        assert.ok(await run(`viewport.scrollWidth<=viewport.clientWidth+1`));
      }
    }
  }
  await run('stopMotion();reactRoot.unmount()');
  console.log('PASS library lens, actions, keyboard, 120 items, idle, narrow and light modes', out);
};
