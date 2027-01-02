// node scripts/smoke-release-groups.cjs --lens
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function searchLens({ win, run, wait, root, hardware }) {
  const output = path.join(root, 'dist/search-lens');
  fs.mkdirSync(output, { recursive: true });
  async function check(condition) {
    for (let n = 0; n < 30; n++) {
      if (await run(condition)) return;
      await wait();
    }
    assert.fail(`${condition}\n${await run('document.body.innerText.slice(0, 1000)')}`);
  }
  const capture = async name => {
    // Discard the previous offscreen frame after a resize or palette change.
    let shot;
    for (let attempt=0, frames=0; attempt<12 && frames<2; attempt++) {
      if (!hardware) win.webContents.invalidate();
      await wait(); await wait();
      try {
        shot = await win.webContents.capturePage();
        if (!shot.isEmpty()) frames++;
      } catch (error) {
        if (error.message !== 'UnknownVizError') throw error;
      }
    }
    assert.ok(shot && !shot.isEmpty(), name);
    fs.writeFileSync(path.join(output, name+'.png'), shot.toPNG());
  };
  await run(`
    document.getElementById('root').classList.add('main-content');
    window.api.getCategories=async()=>[];
    window.api.onCategoriesChanged=()=>()=>{};
    window.api.getSettings=async()=>({downloadPath:'D:/Downloads'});
    function enter(selector,value) {
      const input=document.querySelector(selector);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    var paint = load(path.join(root,'renderer/utils/appearance.ts'));
    var preset = load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var palette = JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    function theme(name) {
      document.documentElement.dataset.theme = name;
      for (const [k,v] of Object.entries(palette[name])) document.documentElement.style.setProperty(k,v);
    }
    theme('dark');
    paint.paintAppearance({...preset,background:'living',motion:false});
    var samples = Array.from({length:96}, (_,i) => ({
      ...makeRow('Северное сияние ('+(2025-i)+') '+['2160p WEB-DL HEVC HDR DUB','1080p BluRay AVC','720p WEBRip','1080p WEB-DL H.264'][i%4]+
        (i%5===1?' — специальная редакция с дополнительными материалами и комментариями':''),
        (i+1).toString(16).padStart(40,'0'),Math.max(0,320-i*4)),
      size: (12.8 - i%12)*1024**3, leechers:i%19+2, category:'Видео', freeleech:i%5===0,
      provider:'Медиатека',indexer:['Медиатека','Видеоархив','Коллекция'][i%3],publishDate:new Date(Date.now()-(i+1)*86400000).toISOString()
    }));
    var demoSources=[
      {id:'archive',name:'Медиатека',type:'torznab',url:'https://library.example.test/api',enabled:true},
      {id:'collection',name:'Видеоархив',type:'custom',url:'https://archive.example.test/search',enabled:true},
      {id:'catalog',name:'Локальный каталог',type:'jackett',url:'http://127.0.0.1:9117',enabled:false}
    ];
    var request=0;
    window.api.search.getProviders=async()=>structuredClone(demoSources);
    window.api.search.updateProvider=async(id, change)=>Object.assign(demoSources.find(source=>source.id===id),change);
    window.api.search.testProvider=async()=>({success:true,message:'Соединение установлено'});
    window.api.search.start=async(_term,_category,_refresh,sourceId)=>{
      const current=sourceId ? demoSources.filter(source=>source.id===sourceId) : demoSources.filter(source=>source.enabled);
      return {searchId:'sample-'+(++request),providers:current.map(source=>source.name),providerIds:current.map(source=>source.id)};
    };
    function submitSearch() { document.querySelector('.search-form button[type=submit]').click(); }
    function sourceResult(id,state,results=[],done=false) {
      progress({searchId:'sample-'+request,results,stat:{providerId:id,name:demoSources.find(source=>source.id===id).name,
        state,count:results.length,ms:420,...(state==='failed'&&{error:'Источник не ответил вовремя'})},done});
    }
    setQuery('Северное сияние');
  `);
  await wait();
  await run("submitSearch()");
  await check("document.querySelector('.search-state h3')?.textContent==='Ищем раздачи' && document.querySelectorAll('.provider-stat.pending').length===2");
  await capture('loading');
  await run("document.querySelector('.search-input-row > button[type=button]').click()");
  await check("document.querySelector('.search-state h3')?.textContent==='Отменено' && !document.querySelector('.provider-stat.failed')");
  await run("sourceResult('archive','ok',samples,true)");
  await check("!document.querySelector('.results-row')");
  await run("submitSearch()");
  await check("document.querySelectorAll('.provider-stat.pending').length===2");
  await run("sourceResult('archive','ok');sourceResult('collection','ok',[],true)");
  await check("document.querySelector('.search-state h3')?.textContent==='Ничего не найдено'");
  await capture('empty');
  await run("submitSearch()");
  await check("document.querySelectorAll('.provider-stat.pending').length===2");
  await run("sourceResult('archive','failed');sourceResult('collection','failed',[],true)");
  await check("!!document.querySelector('.search-state-warning') && !document.querySelector('.results-row')");
  await run("submitSearch()");
  await check("document.querySelectorAll('.provider-stat.pending').length===2");
  await run("sourceResult('archive','ok',samples);sourceResult('collection','failed',[],true)");
  const slots = `document.querySelectorAll('.results-row').length > 1 &&
    document.querySelectorAll('.results-row').length < 96 &&
    [...document.querySelectorAll('.results-row')].every(row => row.offsetHeight===52 && !row.querySelector('.glass-refraction'))`;
  await check(slots);
  await check("document.querySelector('.search-state-warning h3')?.textContent==='Ответили не все источники'");
  await capture('partial');
  await run("document.querySelector('.provider-stat.failed').click()");
  await check("document.querySelectorAll('.provider-stat.pending').length===1 && !!document.querySelector('.results-row')");
  await run("sourceResult('collection','ok',[],true)");
  await check("!document.querySelector('.search-state-warning') && !!document.querySelector('.results-row')");
  await run("enter('.refine-input','несуществующий вариант')");
  await check("document.querySelector('.search-state h3')?.textContent==='Под эти фильтры ничего не подходит'");
  await run("document.querySelector('.search-state .btn').click()");
  await check(slots);
  await check("document.querySelectorAll('.search-results-tools > .glass-refraction[data-panel-glass]').length===1");
  await run("document.querySelector('.row-menu-btn').click()");
  await check("!!document.querySelector('.glass-lens-menu[role=menu]') && document.querySelector('.row-menu-btn').getAttribute('aria-expanded')==='true'");
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await check("document.querySelector('.row-menu-btn').getAttribute('aria-expanded')==='false'");
  if (hardware && !process.argv.includes('--interface-audit')) {
    await require('./search-scroll-performance.cjs')({ run, wait, output });
    return;
  }
  await capture('dark');
  await run("document.querySelector('.results-scroll').scrollTop=1600");
  await check("!document.querySelector('.results-row').innerText.includes('2025')");
  await run("document.querySelector('.results-scroll').scrollTop=0; enter('.refine-input','HEVC')");
  await check("document.querySelector('.search-result-count').innerText.includes('24')");
  await run("theme('light');document.querySelector('.release-filters summary').click()");
  await capture('filters');
  await run("theme('dark');document.querySelector('.refine-clear').click();document.querySelector('.release-filters summary').click()");
  assert.equal(await run("document.activeElement === document.querySelector('.refine-input')"), true,
    'Clearing the result filter returns focus to the input');
  await check("document.querySelector('.search-result-count').innerText.includes('96')");
  win.setContentSize(400,820);
  await run(`downloadHistory=[{downloadId:'removed',infoHash:samples[0].infoHash,name:samples[0].title,
    totalSize:samples[0].size,sourceKeys:[],updatedAt:123,removedAt:123}];
    window.dispatchEvent(new Event('focus'))`);
  await check(`(() => {
    const badge=document.querySelector('.search-history-badge.removed');
    return badge?.getBoundingClientRect().width>0 &&
      badge.closest('.name-col').querySelector('.release-mobile-details').getBoundingClientRect().width>0;
  })()`);
  await check(slots);
  await check("[...document.querySelectorAll('.results-filters,.results-row,.search-sources,.page-content')].every(el=>el.scrollWidth<=el.clientWidth+1)");
  await capture('narrow');
  if (process.argv.includes('--interface-audit')) {
    const { themes, applyAuditTheme } = require('./interface-audit-theme.cjs');
    for (const palette of themes) {
      await applyAuditTheme(run, palette);
      if (palette.profile) await check("document.documentElement.hasAttribute('data-app-video-ready')");
      for (const width of [1120, 400]) {
        win.setContentSize(width,820);
        await capture(`audit-${palette.name}-${width}-search`);
        if (width === 400) await check(`(() => {
          const actions = document.querySelector('.search-header-actions');
          const boxes = [...actions.children].map(child => child.getBoundingClientRect());
          return boxes.length === 2 && Math.abs(boxes[0].top - boxes[1].top) < 1 && boxes[1].right <= innerWidth;
        })()`);
        await run(`document.querySelector('.release-filters summary').click()`);
        await capture(`audit-${palette.name}-${width}-filters`);
        await run(`document.querySelector('.release-filters summary').click()`);
      }
    }
    await applyAuditTheme(run, themes[0]);
  }
  await run("paint.paintAppearance({...preset,background:'living',motion:true})");
  const { readMenuGlassFrame } = require('./button-menu-motion.cjs');
  const reveal = await run(`(async () => {
    const flush = require(path.join(root,'node_modules/react-dom')).flushSync;
    const trigger = document.querySelector('.row-menu-btn');
    const motionFor = menu => menu.getAnimations().find(animation =>
      animation.effect.getKeyframes().some(frame => '--ap-menu-thickness' in frame));
    flush(() => trigger.click());
    const menu = document.querySelector('.glass-lens-menu[role=menu]');
    const motion = motionFor(menu);
    if (!motion || menu.dataset.glassReveal!=='button') return null;
    motion.pause(); motion.currentTime = 0;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const origin=(${readMenuGlassFrame.toString()})(menu), anchor=trigger.getBoundingClientRect();
    motion.currentTime = 52;
    const active = getComputedStyle(menu).getPropertyValue('--ap-menu-thickness');
    const left=parseFloat(menu.style.left), top=parseFloat(menu.style.top);
    flush(() => document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
    const reverse = motionFor(menu);
    const first = reverse?.effect.getKeyframes()[0]['--ap-menu-thickness'];
    return { origin, anchor:anchor.toJSON(), flags:{
      onButton: Math.max(...['left','right','top','bottom'].map(key=>Math.abs(origin[key]-anchor[key]))) < 2,
      insideWindow: left >= 0 && left + menu.offsetWidth <= innerWidth && top >= 0 && top + menu.offsetHeight <= innerHeight,
      reversible: menu.inert && Math.abs(Number(active) - Number(first)) <= .015,
    } };
  })()`);
  assert.deepEqual(reveal?.flags, { onButton:true, insideWindow:true, reversible:true }, JSON.stringify(reveal));
  await check("!document.querySelector('.glass-lens-menu[role=menu]')");
  await run("document.querySelector('.search-header-actions .tab-btn').click()");
  await check("document.querySelectorAll('.provider-card').length===3");
  await check("[...document.querySelectorAll('.providers-panel,.provider-card')].every(el=>el.scrollWidth<=el.clientWidth+1)");
  await run("document.querySelector('[data-provider-card=catalog] [role=switch]').click()");
  await check("document.querySelector('[data-provider-card=catalog] [role=switch]').getAttribute('aria-checked')==='true'");
  await run("document.querySelector('[data-provider-card=catalog] [role=switch]').click()");
  await check("document.querySelector('[data-provider-card=catalog] [role=switch]').getAttribute('aria-checked')==='false'");
  await run("document.querySelector('[data-provider-card=archive] .provider-actions .btn').click()");
  await check("document.querySelector('[data-provider-card=archive] .test-result.success')?.textContent.includes('Соединение установлено')");
  await run("document.querySelector('[data-provider-card=archive] .provider-connection summary').click()");
  await check("!!document.querySelector('[data-provider-card=archive] .provider-connection[open]')");
  await capture('providers-narrow');
  win.setContentSize(1120,900);
  await run("document.querySelector('[data-provider-card=archive] .provider-connection summary').click()");
  await capture('providers');
  win.setContentSize(1000,760);
  await run(`var Quick=load(path.join(root,'renderer/components/TorrentSearchModal.tsx')).TorrentSearchModal;
    searchRoot.render(React.createElement(Quick,{onClose:()=>{},onAdd:async()=>{}}));void 0`);
  await check("!!document.querySelector('.tsm-input')");
  await run("enter('.tsm-input','Северное сияние')");
  await check("!!document.querySelector('.tsm-form button[type=submit]:enabled')");
  await run("document.querySelector('.tsm-form button[type=submit]').click()");
  await wait();
  await run("progress({searchId:'sample-'+request,results:samples,done:true})");
  await check("document.querySelectorAll('.tsm-row').length===40");
  await capture('quick');
  await check("[...document.querySelectorAll('.tsm-row')].every(el=>el.scrollWidth<=el.clientWidth+1)");
  console.log('Search snapshots:',output);
};
