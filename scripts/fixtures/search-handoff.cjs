// node scripts/smoke-navigation.cjs --search-handoff
module.exports = async function searchHandoff({ run, check, capture, win }) {
  await run(`
    var searchAdds=[], subscribedSearch, nextSearch=0, finishAdd, currentSearch;
    var demoCategory={id:'cinema',name:'Кино',icon:'film',color:'#2ec5d3',
      downloadDefaults:{savePath:'D:/Cinema',paused:true}};
    var fixtureCategories=[demoCategory];
    window.api.search={
      getProviders:async()=>[{id:'test',name:'Медиатека',enabled:true,type:'torznab',url:'https://demo.example.test/api'}],
      getDownloadHistory:async()=>[],
      start:async()=>({searchId:currentSearch='demo-'+(++nextSearch),providers:['Медиатека'],providerIds:['test']}),
      cancel:async()=>{},
      onProgress:listener=>{subscribedSearch=listener;return ()=>{if(subscribedSearch===listener)subscribedSearch=undefined;}},
      resolveSource:async refs=>({sourceType:'magnet',sourceUri:'magnet:?xt=fixture-'+refs[0]})
    };
    window.api.addDownload=request=>{
      searchAdds.push(structuredClone(request));
      const id='added-search-'+searchAdds.length;
      return new Promise(resolve=>{finishAdd=()=>{
        const row={...fixtureRows[0],id,name:request.name,sourceUri:request.sourceUri,category:request.categoryId??null,
          savePath:request.savePath??(request.categoryId==='cinema'?demoCategory.downloadDefaults.savePath:'D:/Downloads'),
          status:request.categoryId==='cinema'?'paused':'queued',progress:0,totalSize:0,
          downloadedBytes:0,createdAt:new Date(2020,0,1),updatedAt:new Date()};
        fixtureRows=[...fixtureRows,row];resolve(row);
      };});
    };
    window.api.retryDownload=async id=>{
      calls.push(['retryDownload',id]);
      fixtureRows=fixtureRows.map(row=>row.id===id?{...row,status:'queued'}:row);
      return true;
    };
    const appearance=load(path.join(fixtureRoot,'renderer/utils/appearance.ts'));
    var palette=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    for (const [k,v] of Object.entries(palette.dark)) document.documentElement.style.setProperty(k,v);
    appearance.paintAppearance({...load(path.join(fixtureRoot,'shared/appearance.ts')).APPEARANCE_PRESETS.lens,background:'living',motion:false});
    function searchValue(selector,value){
      const input=document.querySelector(selector);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    function publishSearch(title){
      subscribedSearch({searchId:currentSearch,results:[{title,provider:'Медиатека',size:1024**3,
        seeds:50,leechers:2,sourceRefs:[currentSearch]}],stat:{providerId:'test',name:'Медиатека',state:'ok',count:1,ms:20},done:true});
    }
    function fullyInView(id){
      const scroller=document.querySelector('.downloads-scroll'), row=scroller?.querySelector('[data-download-id="'+id+'"]');
      if(!row) return false;
      const list=scroller.getBoundingClientRect(), item=row.getBoundingClientRect();
      return item.top>=list.top-1 && item.bottom<=list.top+scroller.clientHeight+1;
    }
    var hidingView=views.save('Только архив',{conditions:{status:'all',name:'Archive',path:''},
      sort:{by:'added',direction:'desc'},mode:'compact'},false);
    void 0;
  `);
  await check('A saved view is active before searching', "views.getSnapshot().catalog.activeId===hidingView");
  await run("document.querySelector('.sidebar-footer [title=\"'+t('nav.search')+'\"]').click()");
  await check('The app opens the real search page', "!!document.querySelector('.search-page input.search-input')");
  await run("searchValue('.search-input','Северное сияние')");
  await check('Search can submit', "!!document.querySelector('.search-form button[type=submit]:enabled')");
  await run("document.querySelector('.search-form button[type=submit]').click()");
  await check('Source is awaiting results', "!!document.querySelector('.provider-stat.pending')");
  await run("publishSearch('Северное сияние (2025)')");
  await check('A result can be added', "!!document.querySelector('.results-row .btn-primary:enabled')");
  await run("document.querySelector('[aria-controls=search-download-options]').click()");
  await check('Search exposes category defaults', "!!document.querySelector('.results-add-options [role=combobox]')");
  await run("document.querySelector('.results-add-options [role=combobox]').click()");
  await check('Category is available in search', "[...document.querySelectorAll('[role=option]')].some(option=>option.textContent.trim()==='Кино')");
  await run("option('Кино')");
  await run("const addButton=document.querySelector('.results-row .btn-primary');addButton.click();addButton.click()");
  await check('Double-click starts one add with the chosen category', "searchAdds.length===1 && searchAdds[0].categoryId==='cinema'");
  await run("finishAdd()");
  await check('Search shows the accepted task and its paused state', "document.querySelector('.search-download-notice .search-download-notice-status')?.textContent===t('status.paused')");
  await capture('search-added.png');
  await run("document.querySelector('.search-download-notice .btn-secondary').click()");
  await check('Show in downloads clears the saved view, scrolls and focuses the exact row', `views.getSnapshot().catalog.activeId===null &&
    document.activeElement?.dataset.downloadId==='added-search-1' &&
    document.querySelector('[data-download-id="added-search-1"]').hasAttribute('data-revealed') &&
    document.querySelector('.downloads-scroll').scrollTop > 1200 &&
    fullyInView('added-search-1') &&
    !document.querySelector('.bulk-actions-count')`);
  await capture('download-revealed.png');
  await check('Highlight expires while the task stays focused', `document.activeElement?.dataset.downloadId==='added-search-1' &&
    !document.querySelector('[data-download-id="added-search-1"]').hasAttribute('data-revealed')`);

  await run(`
    fixtureRows=fixtureRows.map(row=>row.id==='added-search-1'?{...row,status:'error',lastError:'Unable to start torrent'}:row);
    void model.refresh();
  `);
  await check('Failed transfer remains the same task', '!!document.querySelector(\'[data-download-id="added-search-1"] .download-st-error\')');
  await run(`document.querySelector('[data-download-id="added-search-1"] .trow-actions [title="'+t('downloads.retry')+'"]').click()`);
  await check('Retry targets the existing task with its category and folder intact', `calls.some(call=>call[0]==='retryDownload'&&call[1]==='added-search-1') &&
    model.store.getState().byId.get('added-search-1')?.category==='cinema' &&
    model.store.getState().byId.get('added-search-1')?.savePath==='D:/Cinema' && searchAdds.length===1 &&
    !!document.querySelector('[data-download-id="added-search-1"] .download-st-queued')`);

  win.setSize(520, 840);
  await run("button('downloads.searchTorrents').click()");
  await check('Quick search opens over the downloads list', "!!document.querySelector('.tsm-input')");
  await run("searchValue('.tsm-input','Полярный архив')");
  await check('Quick search can submit', "!!document.querySelector('.tsm-form button[type=submit]:enabled')");
  await run("document.querySelector('.tsm-form button[type=submit]').click()");
  await check('Quick search starts a separate request', 'nextSearch===2');
  await run("publishSearch('Полярный архив')");
  await check('Quick search shows its result', "!!document.querySelector('.tsm-row .btn-primary:enabled')");
  await run("document.querySelector('.tsm-row .btn-primary').click()");
  await check('Quick search adds once', 'searchAdds.length===2');
  await run("finishAdd()");
  await check('Quick search shows the same confirmation', "document.querySelector('.search-download-notice .search-download-notice-status')?.textContent===t('status.queued')");
  await run("document.querySelector('.search-download-notice .btn-secondary').click()");
  await check('Quick search closes and reveals the complete new row at a narrow width', "document.activeElement?.dataset.downloadId==='added-search-2' && !document.querySelector('.tsm-form') && !!document.querySelector('[data-download-id=\"added-search-2\"][data-revealed]') && fullyInView('added-search-2')");
  await capture('download-revealed-narrow.png');
  await run(`
    fixtureRows=fixtureRows.map(row=>row.id==='added-search-2'?{...row,status:'downloading'}:row);
    void model.refresh();
  `);
  await check('A new magnet displays metadata acquisition', `document.querySelector('[data-download-id="added-search-2"] .trow-sub')?.textContent.includes(t('operation.stage.metadata'))`);
  await run(`
    fixtureRows=fixtureRows.map(row=>row.id==='added-search-2'?{...row,totalSize:1024**3,progress:.1}:row);
    void model.refresh();
  `);
  await check('Once metadata is available, the same row displays transfer', `document.querySelector('[data-download-id="added-search-2"] .trow-status')?.textContent.includes(t('status.downloading'))`);
};
