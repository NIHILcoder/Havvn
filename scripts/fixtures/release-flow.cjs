// node scripts/smoke-release-groups.cjs --release-flow
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function releaseFlow({ win, run, wait, root }) {
  const output = path.join(root, 'dist/release-flow');
  fs.mkdirSync(output, { recursive: true });

  async function check(condition) {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await run(condition)) return;
      await wait();
    }
    assert.fail(`${condition}\n${await run('document.body.innerText.slice(0, 1300)')}`);
  }
  async function capture(name) {
    let shot;
    for (let attempt = 0, frames = 0; attempt < 12 && frames < 2; attempt++) {
      win.webContents.invalidate();
      await wait(); await wait();
      try {
        shot = await win.webContents.capturePage();
        if (!shot.isEmpty()) frames++;
      } catch (error) {
        if (error.message !== 'UnknownVizError') throw error;
      }
    }
    assert.ok(shot && !shot.isEmpty(), name);
    fs.writeFileSync(path.join(output, name + '.png'), shot.toPNG());
  }

  await run(`
    document.getElementById('root').classList.add('main-content');
    const appearance = load(path.join(root,'renderer/utils/appearance.ts'));
    var demoPalette = JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    function chooseTheme(mode) {
      document.documentElement.dataset.theme = mode;
      for (const [k,v] of Object.entries(demoPalette[mode])) document.documentElement.style.setProperty(k,v);
    }
    chooseTheme('dark');
    appearance.paintAppearance({...load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens,background:'living',motion:false});
    var variants = [
      {...makeRow('Северное сияние (2025) 2160p HEVC WEB-DL HDR DUB','a1',128),size:18.6*1024**3,leechers:12,
        provider:'Медиатека',media:{audioLanguages:['ru','en'],subtitleLanguages:['ru','en'],hasSubtitles:true}},
      {...makeRow('Северное сияние (2025) 1080p H.264 BluRay DUB','b2',93),size:8.4*1024**3,leechers:8,
        provider:'Видеоархив',media:{audioLanguages:['ru','en'],subtitleLanguages:['ru'],hasSubtitles:true}},
      {...makeRow('Северное сияние (2025) 720p H.264 WEBRip DUB','c3',42),size:3.1*1024**3,leechers:4,provider:'Коллекция'}
    ];
    window.api.search.releaseDetails=async(refs,_request,selected)=>{
      const ref=selected || refs[0], row=variants.find(item=>item.sourceRefs.includes(ref));
      const source={ref,providerId:ref,name:row.provider,supported:true};
      return { title:row.title, supported:true, source, sources:[source], screenshots:[],
        blocks:[{kind:'heading',text:'О фильме'},{kind:'paragraph',text:'Команда полярной станции готовится к последней смене, когда над побережьем появляется первое северное сияние. Тестовое описание для интерфейса Havvn.'},
          {kind:'heading',text:'Состав раздачи'},{kind:'paragraph',text:'Основной фильм, субтитры и текстовый файл с информацией о выпуске.'}] };
    };
    window.api.search.cancelPreview=async()=>{};
    window.api.getCategories=async()=>[{id:'cinema',name:'Кино',icon:'film',color:'#16cad4',downloadDefaults:{savePath:'D:/Cinema',paused:true}}];
    window.api.getSettings=async()=>({defaultDownloadDir:'D:/Downloads'});
    window.api.selectDirectory=async()=> 'D:/Screenings';
    window.api.search.resolveSource=async refs=>{
      resolved.push(refs);
      return {sourceType:'magnet',sourceUri:'magnet:?xt=sample-'+refs[0]+'-'+resolved.length};
    };
    var inspected=[], attempts=[];
    window.api.getTorrentInfo=async ({magnetUri})=>{
      inspected.push(magnetUri);
      return {name:'Северное сияние (2025)',totalSize:variants[0].size,files:[
        {index:0,path:'Severnoe-siyanie.mkv',size:variants[0].size},
        {index:4,path:'Extras/Readme.txt',size:3700}
      ]};
    };
    const add=window.api.addDownload;
    window.api.addDownload=async request=>{
      attempts.push(request);
      if(attempts.length===1) throw Error(t('settings.saveFailed'));
      return add(request);
    };
    function escapeModal() { document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); }
    setQuery('Северное сияние');
  `);
  await check("document.querySelector('.search-form button[type=submit]:enabled') !== null");
  await run("document.querySelector('.search-form button[type=submit]').click()");
  await check("!!document.querySelector('.provider-stat.pending')");
  await run("progress({searchId:'sample',results:variants,done:true})");
  await check("!!document.querySelector('.release-compare-button')");
  await run("document.querySelector('.release-compare-button').click()");
  await check("document.querySelectorAll('.comparison-card').length===3");
  await check("document.querySelectorAll('[data-field=\"search.media.resolution\"][data-different]').length===3");
  await check("!document.querySelector('[data-field=\"search.media.voice\"][data-different]')");
  await capture('comparison');
  await run("document.querySelector('.comparison-summary button[aria-pressed]').click()");
  await check("!document.querySelector('[data-field=\"search.media.voice\"]') && !!document.querySelector('[data-field=\"table.size\"]')");

  await run("document.querySelector('.comparison-actions .btn-secondary').click()");
  await check("document.querySelector('.release-details-title')?.textContent.includes('2160p') && !!document.querySelector('.release-details-description')");
  await check("getComputedStyle(document.querySelector('.release-comparison').parentElement).display==='none'");
  await capture('details');
  win.setContentSize(420,820);
  await run("chooseTheme('light')");
  await capture('details-narrow');
  await check("document.querySelector('.release-details-modal').scrollWidth<=document.querySelector('.release-details-modal').clientWidth");

  await run("document.querySelector('.release-details-modal .um-foot .btn-secondary').click()");
  await check("!!document.querySelector('.release-file-picker-backdrop .tfs-body') && inspected.length===1");
  await check("getComputedStyle(document.querySelector('.release-details-backdrop')).display==='none'");
  await run("escapeModal()");
  await check("!document.querySelector('.release-file-picker-backdrop') && document.querySelector('.release-details-modal').contains(document.activeElement)");
  await run("document.querySelector('.release-details-modal .um-foot .btn-secondary').click()");
  await check("!!document.querySelector('.release-file-picker-backdrop .tfs-body') && inspected.length===2");
  await run("document.querySelector('.tfs-category-options [role=combobox]').click()");
  await check("[...document.querySelectorAll('[role=option]')].some(option=>option.textContent.trim()==='Кино')");
  await run("[...document.querySelectorAll('[role=option]')].find(option=>option.textContent.trim()==='Кино').click()");
  await check("document.querySelector('[data-default-field=savePath][data-default-source=category]')?.textContent.includes('D:/Cinema')");
  await run("document.querySelector('.tfs-category-options [aria-label=\"'+translate('filePicker.startMode')+'\"]').click()");
  await check("[...document.querySelectorAll('[role=option]')].some(option=>option.textContent.trim()===translate('category.defaults.paused'))");
  await run("[...document.querySelectorAll('[role=option]')].find(option=>option.textContent.trim()===translate('category.defaults.paused')).click()");
  await run("document.querySelector('.tfs-destination-path').parentElement.querySelector('.btn').click()");
  await check("document.querySelector('[data-default-field=savePath][data-default-source=explicit]')?.textContent.includes('D:/Screenings')");
  await run("document.querySelectorAll('.file-item')[1].click()");
  await check("document.querySelectorAll('.file-item.selected').length===1");
  await capture('files-narrow');
  await run("const confirmFiles=document.querySelector('.release-file-picker-backdrop .um-foot .btn-primary');confirmFiles.click();confirmFiles.click()");
  await check("attempts.length===1 && !!document.querySelector('.tfs-body [role=alert]') && document.querySelectorAll('.file-item.selected').length===1");
  await run("document.querySelector('.release-file-picker-backdrop .um-foot .btn-primary').click()");
  await check("added.length===1 && !document.querySelector('.release-file-picker-backdrop')");
  const result = await run("({request:added[0],failedRequest:attempts[0],source:inspected[1],resolutions:resolved.length})");
  assert.equal(result.resolutions, 2, 'only resolve when opening the picker');
  assert.equal(result.request.sourceUri, result.source, 'the selected indices apply to the inspected torrent');
  assert.deepEqual(result.request.selectedFiles, [0]);
  assert.equal(result.request.savePath, 'D:/Screenings');
  assert.equal(result.request.categoryId, 'cinema');
  assert.equal(result.request.paused, true);
  assert.deepEqual(result.request, result.failedRequest, 'retry keeps category, folder, start mode and selected files');
  await check("document.querySelector('.release-details-modal .um-foot .btn-primary').disabled");
  await run("escapeModal()");
  await check("!document.querySelector('.release-details-modal') && document.querySelector('.comparison-summary button').getAttribute('aria-pressed')==='true'");
  console.log('Release comparison, details, keyboard return, category, destination and pinned file selection passed:', output);
};
