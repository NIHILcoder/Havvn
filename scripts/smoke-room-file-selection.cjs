// Production files panel and row declarations, real Electron events, fixture IPC.
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', e => { console.error(e); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow } = require('electron'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
  const root = path.resolve(__dirname, '..'), out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'havvn-file-selection-'));
  app.setPath('userData', path.join(out, 'profile')); app.disableHardwareAcceleration(); app.commandLine.appendSwitch('in-process-gpu');
  app.on('window-all-closed', () => {});
  const deadline = setTimeout(() => { console.error('Files selection deadline:', out); app.exit(1); }, 60000);
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, width: 680, height: 840, webPreferences: { nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false, width: 400, height: 700, useContentSize: true, webPreferences: { offscreen: false, backgroundThrottling: false } } }));
    const errors = []; win.webContents.on('console-message', d => { if (d.level === 'error') { errors.push(d.message); console.error('Renderer:', d.message); } });
    const css = require('./smoke-ui-fonts.cjs')(root) + ['renderer/styles/variables.css', 'renderer/styles/base.css', 'renderer/styles/components.css', 'renderer/components/Select.css', 'renderer/components/Toggle.css', 'renderer/components/ContextMenu.css', 'renderer/components/Modal.css', 'renderer/components/RoomShareModals.css', 'renderer/pages/RoomsPage.css', 'renderer/pages/rooms/RoomFileBudgetInfo.css', 'renderer/pages/rooms/RoomPublications.css', 'renderer/pages/rooms/dock/DockZone.css', 'renderer/pages/rooms/RoomWorkspaceGlass.css']
      .concat('renderer/styles/appearance.css', 'renderer/styles/focus.css')
      .map(p => fs.readFileSync(path.join(root, p), 'utf8').replace(/^@import[^;]+;/gm, '')).join('\n');
    const html = path.join(out, 'files.html');
    fs.writeFileSync(html, `<html data-theme="dark"><style>${css}\n#root{container:dock / inline-size;display:flex;height:100dvh;padding:12px}*{transition:none!important;animation:none!important}</style><div id="root"></div></html>`);
    await win.loadFile(html);
    const run = async code => { try { return await win.webContents.executeJavaScript(code); } catch (e) { console.error('UI step:', code.slice(0, 300)); throw e; } }, pause = ms => new Promise(r => setTimeout(r, ms));
    await run(`
      var root=${JSON.stringify(root)},css=${JSON.stringify(css)},fs=require('node:fs'),path=require('node:path'),ts=require(path.join(root,'node_modules/typescript')),React=require(path.join(root,'node_modules/react')),dom=require(path.join(root,'node_modules/react-dom')),createRoot=require(path.join(root,'node_modules/react-dom/client')).createRoot;
      var dict=JSON.parse(fs.readFileSync(path.join(root,'renderer/i18n/ru.json'),'utf8')),t=k=>dict[k]||k,cache={},notes=[],calls=[],confirmMessages=[],confirmResult=true,hold=false,release=null,failIds=[],failMove=false,failRemove=false,portalDoc=null;
      var toast=Object.assign(v=>notes.push(v),{error:v=>notes.push(v),success:v=>notes.push(v)});
      var deferConfirm=false,resolveConfirm=null;
      function load(p){if(cache[p])return cache[p].exports;var m={exports:{}};cache[p]=m;var source=fs.readFileSync(p,'utf8');
        if(p===path.join(root,'renderer/pages/RoomsPage.tsx')){var ast=ts.createSourceFile(p,source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX),wanted=new Set(['RoomFilesPanel','RoomFileRow','RoomFolderEditor','highlightName','isPlayable','fileTypeOf','FILE_REACT_EMOJIS','FOLDER_COLORS','FILE_DND_TYPE','FolderIcon']);source=ast.statements.filter(n=>ts.isImportDeclaration(n)||ts.isFunctionDeclaration(n)&&n.name?.text==='membersWithFile'||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>wanted.has(d.name.getText(ast)))).map(n=>n.getText(ast)).join('\\n');}
        var js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
        new Function('require','module','exports',js)(s=>{if(s.endsWith('.css'))return{};if(s.includes('i18nContext'))return{useTranslation:()=>({t,language:'ru'})};if(s.includes('hostToast'))return{useHostToast:()=>toast};
          if(s==='../components'){var all={useConfirm:()=>({confirm:async options=>{confirmMessages.push(options);return deferConfirm?new Promise(r=>resolveConfirm=r):confirmResult;}})};for(var n of ['Button','Icon','Avatar','Identicon','Toggle','Select','DropdownMenu','Modal','RoomShareModals'])Object.assign(all,load(path.join(root,'renderer/components/'+n+'.tsx')));return all;}
          if(s.startsWith('.')){var q=path.resolve(path.dirname(p),s);if(s.endsWith('.json'))return require(q);for(var ext of ['.tsx','.ts'])if(fs.existsSync(q+ext))return load(q+ext);throw Error(q);}return require(s.startsWith('node:')?s:path.join(root,'node_modules',s));},m,m.exports);return m.exports;}
      var Panel=load(path.join(root,'renderer/pages/RoomsPage.tsx')).RoomFilesPanel;
      var makeRoom=(roomId='room-A',count=12)=>({roomId,name:'Комната',autoFetch:false,canManage:false,resources:{policy:{},voicePriorityActive:true,fileDownBps:-1,fileUpBps:262144},files:Array.from({length:count},(_,i)=>({fileId:String(i+1),name:String(i+1).padStart(2,'0')+'.zip',size:104857600,addedBy:i===0?'self':'peer',addedByName:'Анна',addedAt:i+1})),folders:[],transfers:{},members:[{memberId:'self',name:'Владелец',avatarSeed:'self',isSelf:true,have:[]},{memberId:'peer',name:'Анна',avatarSeed:'peer',have:[]}],voice:{inVoice:false}});
      var room=makeRoom(),mounted=createRoot(document.querySelector('#root'));
      window.mount=()=>dom.flushSync(()=>mounted.render(React.createElement('div',{className:'dock-panel'},React.createElement('div',{className:'dock-mount'},React.createElement(Panel,{room,onShared:state=>{room=state;mount();},onAddFiles:()=>calls.push({action:'addFiles'}),onDropFiles:()=>{},onCreateFolder:()=>{},onUpdateFolder:()=>{},onDeleteFolder:()=>{},onAssignFile:()=>{},onWatch:()=>calls.push({action:'watch'}),onWatchJoin:()=>{},watchCounts:{},onInvite:()=>{},onToggleAutoFetch:()=>{},busy:false})))));
      window.api={rooms:{fetchFile:async(roomId,id)=>{calls.push({action:'fetch',roomId,id});if(hold)await new Promise(r=>release=r);if(failIds.includes(id))throw Error('Transfer failed '+id);if(room.roomId===roomId){room={...room,transfers:{...room.transfers,[id]:{phase:'downloading',status:'downloading',progress:.2,downSpeed:1024,peers:2,haveLocally:false}}};mount();}return room;},pauseReceive:async(roomId,id)=>{calls.push({action:'pause',roomId,id});room={...room,transfers:{...room.transfers,[id]:{phase:'paused',status:'queued',progress:.2,downSpeed:0,peers:0,haveLocally:false}}};mount();return room;},assignFiles:async(roomId,ids,folderId)=>{calls.push({action:'move',roomId,ids,folderId});if(failMove)throw Error('Move failed');return {...room,files:room.files.map(f=>ids.includes(f.fileId)?{...f,folderId}:f)};},removeFiles:async(roomId,ids)=>{calls.push({action:'remove',roomId,ids});if(failRemove)throw Error('Remove failed');room={...room,files:room.files.filter(f=>!ids.includes(f.fileId))};mount();return {ok:true};},openFile:async()=>calls.push({action:'open'}),reactFile:async()=>calls.push({action:'react'})}};
      window.doc=()=>portalDoc||document;window.row=id=>doc().querySelector('[data-file-id="'+id+'"]');window.checked=()=>[...doc().querySelectorAll('.room-file-pick[aria-checked="true"]')].map(n=>n.closest('[data-file-id]').dataset.fileId);
      window.pick=id=>dom.flushSync(()=>{var marker=row(id).querySelector('.room-file-pick');if(!marker.offsetWidth||doc().defaultView.getComputedStyle(marker).visibility==='hidden')row(id).click();else marker.click();});window.clickRow=(id,modifiers={})=>dom.flushSync(()=>row(id).dispatchEvent(new MouseEvent('click',{bubbles:true,...modifiers})));
      window.key=(key,modifiers={},node)=>dom.flushSync(()=>(node||doc().querySelector('.room-files-scroll')).dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...modifiers})));
      window.clear=()=>{var b=doc().querySelector('[aria-label="'+t('rooms.clearSelection')+'"]');if(b)dom.flushSync(()=>b.click());};
      window.inputValue=value=>{var input=doc().querySelector('.room-file-search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);dom.flushSync(()=>input.dispatchEvent(new Event('input',{bubbles:true})));};
      window.more=label=>{dom.flushSync(()=>doc().querySelector('[aria-label="'+t('rooms.selection.actions')+'"]').click());var item=[...doc().querySelectorAll('[role=menuitem]')].find(b=>b.textContent.trim()===label);if(!item)throw Error('Missing menu item '+label);dom.flushSync(()=>item.click());};
      mount();void 0;
    `);
    const wait = async expression => { const end = Date.now() + 5000; while (!(await run(expression))) { if (Date.now() > end) throw Error('UI wait: ' + expression); await pause(50); } };
    const capture = async (name, rect) => { win.webContents.invalidate(); await pause(250); fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage(rect)).toPNG()); };
    await wait('!!document.querySelector(".room-file-sources-trigger")');
    assert.equal(await run(`(() => {
      Object.assign(document.documentElement.dataset, {material:'lens', glassScopes:'panels', radiusOverrides:'buttons'});
      document.documentElement.style.setProperty('--ap-radius-buttons','20px');
      const [add, sources] = document.querySelectorAll('.room-file-add-group button');
      const a = getComputedStyle(add), b = getComputedStyle(sources);
      const left = add.getBoundingClientRect(), right = sources.getBoundingClientRect();
      return a.borderTopRightRadius === '0px' && b.borderTopLeftRadius === '0px' &&
        parseFloat(a.borderTopLeftRadius) > 0 && a.borderTopLeftRadius === b.borderTopRightRadius &&
        Math.abs(left.right - right.left) < 1 && Math.abs(left.height - right.height) < 1;
    })()`), true, 'File actions meet flush with rounded outer corners');
    await capture('file-actions');
    const collapsed = await run(`(() => {
      const settings = document.documentElement.dataset;
      Object.assign(settings, {glassScopes:'panels menus', glassQuality:'full', glassMotion:'on'});
      const trigger = document.querySelector('.room-file-sources-trigger');
      dom.flushSync(() => trigger.click());
      const menu = document.querySelector('[data-glass-portal]');
      const reveal = menu.getAnimations().find(a => a.effect.getKeyframes().some(k => '--ap-menu-thickness' in k));
      reveal.pause();
      reveal.currentTime = 0;
      const clip = getComputedStyle(menu).clipPath;
      settings.glassMotion = 'off';
      dom.flushSync(() => trigger.click());
      return clip;
    })()`);
    assert.match(collapsed, /round 0px ([\d.]+)px \1px 0px\)/, 'The menu starts with the split button’s two outer corners');
    await run(`for (const key of ['material','glassScopes','radiusOverrides','glassQuality','glassMotion']) delete document.documentElement.dataset[key];
      document.documentElement.style.removeProperty('--ap-radius-buttons');`);
    const chooseFileSource = async label => {
      await run('document.querySelector(".room-file-sources-trigger").click()');
      const option = `[...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
      await wait(`!!${option}`);
      await run(`${option}.click()`);
    };
    const checkBudget = async () => {
      assert.equal(await run('!doc().querySelector(".room-file-resources")'), true);
      const selectedBefore = await run('checked()');
      await run('doc().querySelector(".room-file-budget button").scrollIntoView({block:"nearest",inline:"nearest"})');
      await pause(100);
      await run('window.listTop=doc().querySelector(".room-files-scroll").getBoundingClientRect().top;dom.flushSync(()=>doc().querySelector(".room-file-budget button").click())');
      await wait('!!doc().querySelector(".room-file-budget-popover:popover-open")');
      assert.equal(await run('doc().querySelector(".room-files-scroll").getBoundingClientRect().top===listTop'), true);
      assert.equal(await run('doc().querySelector(".room-file-budget-popover").textContent.includes("256.00 KB/s")'), true);
      assert.equal(await run('doc().querySelector(".room-file-budget-popover").textContent.includes(t("rooms.unlimited"))'), true);
      assert.equal(await run('doc().querySelector(".room-file-budget-popover").textContent.includes(t("rooms.voicePriorityActive"))'), true);
      assert.equal(await run('(()=>{var r=doc().querySelector(".room-file-budget-popover").getBoundingClientRect(),w=doc().defaultView;return r.left>=8&&r.right<=w.innerWidth-8&&r.top>=8&&r.bottom<=w.innerHeight-8})()'), true);
      await run('doc().querySelector(".room-file-budget button").dispatchEvent(new MouseEvent("mouseout",{bubbles:true,relatedTarget:doc().body}))');await pause(200);assert.equal(await run('!!doc().querySelector(".room-file-budget-popover:popover-open")'),true);
      await run('key("Escape")');assert.equal(await run('!doc().querySelector(".room-file-budget-popover")'), true);assert.deepEqual(await run('checked()'),selectedBefore);
      await run('dom.flushSync(()=>doc().querySelector(".room-file-budget button").click());dom.flushSync(()=>doc().body.dispatchEvent(new MouseEvent("mousedown",{bubbles:true})))');assert.equal(await run('!doc().querySelector(".room-file-budget-popover")'),true);
      await run('dom.flushSync(()=>doc().querySelector(".room-file-budget button").dispatchEvent(new MouseEvent("mouseover",{bubbles:true,relatedTarget:doc().body})))');await wait('!!doc().querySelector(".room-file-budget-popover:popover-open")');
      await run('window.pop=doc().querySelector(".room-file-budget-popover");doc().querySelector(".room-file-budget button").dispatchEvent(new MouseEvent("mouseout",{bubbles:true,relatedTarget:pop}));pop.dispatchEvent(new MouseEvent("mouseover",{bubbles:true,relatedTarget:doc().querySelector(".room-file-budget button")}))');await pause(200);assert.equal(await run('!!doc().querySelector(".room-file-budget-popover:popover-open")'),true);
      await run('pop.dispatchEvent(new MouseEvent("mouseout",{bubbles:true,relatedTarget:doc().body}))');await wait('!doc().querySelector(".room-file-budget-popover")');
      await run('dom.flushSync(()=>doc().querySelector(".room-file-budget button").click());dom.flushSync(()=>doc().querySelector(".room-files-scroll").dispatchEvent(new Event("scroll",{bubbles:true})))');assert.equal(await run('!doc().querySelector(".room-file-budget-popover")'),true);
    };
    await wait('!!row("1")');
    const leadingGeometry = `(() => {
      const file=row('1'), pick=file.querySelector('.room-file-pick'), owner=file.querySelector('.room-file-owner');
      const avatar=owner.getBoundingClientRect(), checkbox=pick.getBoundingClientRect();
      return {offset:avatar.left-file.getBoundingClientRect().left,
        label:file.querySelector('.room-file-label').getBoundingClientRect().left,
        sameSlot:avatar.left===checkbox.left&&avatar.width===checkbox.width,
        avatarVisible:getComputedStyle(owner).visibility==='visible',
        checkboxVisible:getComputedStyle(pick).visibility==='visible',
        tick:getComputedStyle(pick.firstElementChild,'::after').borderRightWidth==='2px'};
    })()`;
    const listGeometry = `(() => {
      const list=doc().querySelector('.room-files-scroll'),footer=doc().querySelector('.room-files-actions');
      const first=list.querySelector('[data-file-id]');
      const bounds=list.getBoundingClientRect(),dock=footer.getBoundingClientRect();
      return {top:bounds.top,height:bounds.height,scroll:list.scrollTop,firstTop:first?.getBoundingClientRect().top,
        footerTop:dock.top,footerHeight:dock.height,footerOverflow:footer.scrollWidth-footer.clientWidth};
    })()`;
    win.setContentSize(400, 840);
    await pause(120);
    const idle = await run(leadingGeometry);
    const idleList = await run(listGeometry);
    assert.ok(idle.offset >= 10 && idle.offset <= 16 && idle.sameSlot);
    assert.ok(idle.avatarVisible && !idle.checkboxVisible, 'The idle avatar sits against the row padding');
    await run('row("1").focus({preventScroll:true})');
    const focused = await run(leadingGeometry);
    assert.ok(focused.checkboxVisible && !focused.avatarVisible && focused.label === idle.label);
    await run('pick("1")');
    const selected = await run(leadingGeometry);
    assert.ok(selected.tick && selected.label === idle.label, 'Selection adds a checkmark without moving the label');
    assert.deepEqual(await run(listGeometry), idleList, 'Selection keeps the footer, list viewport and first row in place');
    assert.equal(await run('!!doc().querySelector(".room-files-actions .room-file-bulkbar")&&!doc().querySelector(".room-file-add-group")'), true);
    await run('key("Escape");row("1").blur()');
    assert.deepEqual(await run(leadingGeometry), idle);
    assert.deepEqual(await run(listGeometry), idleList);
    win.setContentSize(680, 840);
    await pause(120);
    assert.equal(await run('[...document.querySelectorAll(".room-file-pick")].every(marker=>getComputedStyle(marker).visibility==="hidden")'),true);
    await run('key(" ",{},row("1"))');assert.deepEqual(await run('checked()'),['1']);await run('clear();pick("1");clickRow("3",{ctrlKey:true})'); assert.deepEqual(await run('checked().sort()'), ['1', '3']);
    await run('clickRow("5")'); assert.deepEqual(await run('checked()'), ['5']); await run('clear();pick("1");clickRow("3",{ctrlKey:true})');
    await run('room={...room,transfers:{"1":{phase:"ready",haveLocally:true}}};mount();clickRow("1",{detail:1});clickRow("1",{detail:2});row("1").dispatchEvent(new MouseEvent("dblclick",{bubbles:true,detail:2}))'); assert.equal(await run('calls.filter(c=>c.action==="open").length'), 1); assert.deepEqual(await run('checked()'), ['1']); await run('room={...room,transfers:{}};mount();clickRow("3",{ctrlKey:true})');
    await run('clickRow("3",{ctrlKey:true})'); assert.deepEqual(await run('checked()'), ['1']);
    await run('clear();pick("2");clickRow("5",{shiftKey:true})'); assert.deepEqual(await run('checked().sort()'), ['2', '3', '4', '5']);
    await run('row("6").querySelector(".room-file-pick").dispatchEvent(new MouseEvent("click",{bubbles:true,shiftKey:true}))'); assert.deepEqual(await run('checked().sort()'), ['2', '3', '4', '5', '6']);
    await run('key("Escape")'); assert.deepEqual(await run('checked()'), []);assert.equal(await run('[...document.querySelectorAll(".room-file-pick")].every(marker=>getComputedStyle(marker).visibility==="hidden")'),true);
    await run('key("a",{ctrlKey:true})'); assert.equal((await run('checked()')).length, 12);
    await run('pick("1")'); assert.equal((await run('checked()')).length, 11, 'checkbox must toggle once');
    await run('inputValue("02");key("a",{ctrlKey:true},document.querySelector(".room-file-search input"))'); assert.equal(await run('document.querySelector(".room-file-bulk-count").textContent.includes("11")'), true);
    await run('key("a",{ctrlKey:true})'); assert.deepEqual(await run('checked()'), ['2']);
    await run('inputValue("");clear();room={...room,folders:[{id:"section",name:"Сборка",icon:"folder",color:"#4edbff"},{id:"child",parentId:"section",name:"Моды",icon:"folder",color:"#4edbff"}],files:room.files.map(f=>({...f,folderId:Number(f.fileId)<=3?"child":"section"}))};mount()'); await pause(100);
    await run(`dom.flushSync(()=>document.querySelector('.room-subfolder .room-folder-toggle').click())`);
    assert.equal(await run('!!row("1")'),false);
    await run(`dom.flushSync(()=>[...document.querySelectorAll('.room-file-chip')].find(el=>el.textContent===t('rooms.filter.mine')).click())`);
    await wait('!!row("1")');
    assert.equal(await run('document.querySelector(".room-filter-count").textContent'), '1 / 12');
    await run('key("a",{ctrlKey:true})');
    assert.deepEqual(await run('checked()'), ['1']);
    await run('dom.flushSync(()=>document.querySelector(".room-filter-clear").click())');
    assert.equal(await run('!!row("1")'),false, 'reset restores collapsed subfolder');
    await run('clear();dom.flushSync(()=>document.querySelector(".room-subfolder .room-folder-toggle").click())');
    await run('window.order=[...document.querySelectorAll("[data-file-id]")].map(n=>n.dataset.fileId);pick(order[1]);clickRow(order[4],{shiftKey:true})'); assert.deepEqual(await run('checked()'), await run('order.slice(1,5)'));
    await run('window.dragData=new DataTransfer();row(order[1]).dispatchEvent(new DragEvent("dragstart",{bubbles:true,dataTransfer:dragData}))');assert.deepEqual((await run('dragData.getData("text/havvn-fileid")')).split('\n'),await run('checked()'));
    await run('document.querySelector(".room-subfolder .room-folder-toggle").click();key("a",{ctrlKey:true})');assert.equal((await run('checked()')).length,9);await run('document.querySelector(".room-subfolder .room-folder-toggle").click();clear();pick(order[1]);clickRow(order[4],{shiftKey:true})');
    await run('failMove=true;more(t("rooms.moveToFolder")+": "+t("rooms.folder.uncategorized"))'); await wait('!document.querySelector(".room-file-bulkbar").getAttribute("aria-busy")||document.querySelector(".room-file-bulkbar").getAttribute("aria-busy")==="false"'); assert.equal((await run('checked()')).length, 4);
    await run('failMove=false;more(t("rooms.moveToFolder")+": "+t("rooms.folder.uncategorized"))'); await wait('!document.querySelector(".room-file-bulkbar")');
    await run('pick("1");pick("4");confirmResult=false;more(t("rooms.deleteSelected"))'); await pause(100); assert.equal(await run('calls.filter(c=>c.action==="remove").length'), 0);
    await run('confirmResult=true;failRemove=true;more(t("rooms.deleteSelected"))'); await pause(100); assert.equal((await run('checked()')).length, 2); assert.equal(await run('confirmMessages.at(-1).message.includes("1")'), true);
    await run('failRemove=false;more(t("rooms.deleteSelected"))'); await wait('!document.querySelector(".room-file-bulkbar")');
    await run('clear();room=makeRoom("room-B",9);room.files[5].enc={};room.transfers={"1":{phase:"ready",haveLocally:true},"3":{phase:"paused"},"4":{phase:"downloading"},"5":{phase:"queued",queuePosition:1},"6":{phase:"error",cipherReady:true},"7":{phase:"verifying"},"8":{phase:"decrypting"},"9":{phase:"error"}};mount()'); await pause(100);
    await run('calls=[];failIds=["3"];hold=true;key("a",{ctrlKey:true});var fetch=document.querySelector(".room-file-bulk-fetch");fetch.dispatchEvent(new MouseEvent("click",{bubbles:true}));fetch.dispatchEvent(new MouseEvent("click",{bubbles:true}))');
    assert.equal(await run('calls.length'), 1); assert.equal(await run('[...document.querySelectorAll(".room-file-pick")].every(n=>n.disabled)'), true);
    await run('hold=false;release()'); await wait('document.querySelector(".room-file-bulkbar").getAttribute("aria-busy")==="false"'); assert.deepEqual(await run('calls.filter(c=>c.action==="fetch").map(c=>c.id)'), ['2', '3', '9']); assert.equal(await run('notes.some(n=>n.includes("Transfer failed 3"))'), true);
    await run('document.querySelector(".room-file-bulk-actions button:nth-child(2)").click()'); await wait('document.querySelector(".room-file-bulkbar").getAttribute("aria-busy")==="false"'); assert.deepEqual(await run('calls.filter(c=>c.action==="pause").map(c=>c.id)'), ['2', '4', '5', '9']);
    await checkBudget();await run('dom.flushSync(()=>document.querySelector(".room-file-budget button").click());room={...room,resources:{...room.resources,fileDownBps:1048576,voicePriorityActive:false}};mount()');assert.equal(await run('document.querySelector(".room-file-budget-popover").textContent.includes("1.00 MB/s")&&!document.querySelector(".room-file-budget-priority")'),true);await run('key("Escape");room={...room,resources:{...room.resources,fileDownBps:-1,voicePriorityActive:true}};mount()');await capture('selected-files-680');
    win.setSize(320,840); await pause(100); assert.equal(await run('document.documentElement.scrollWidth<=innerWidth'), true); await checkBudget();await capture('selected-files-320');
    win.setSize(680,840); await run('clear();failIds=[];hold=true;calls=[];pick("2");pick("3");document.querySelector(".room-file-bulk-fetch").click()'); await wait('calls.length===1');
    await run('room=makeRoom("room-C");mount()'); await pause(100); await run('pick("1");hold=false;release()'); await pause(100); assert.equal(await run('calls.length'), 1); assert.deepEqual(await run('checked()'), ['1']);
    await run('clear();room=makeRoom("room-C",80);mount()'); await pause(100); await run('key("a",{ctrlKey:true})'); assert.equal(await run('document.querySelector(".room-file-bulk-count").textContent.includes("80")'), true);
    await run('document.querySelector(".room-files-scroll").scrollTop=100000'); await wait('!!row("1")'); assert.equal(await run('row("1").querySelector(".room-file-pick").getAttribute("aria-checked")==="true"'), true);
    win.setContentSize(348, 420); await pause(150);
    assert.equal(await run('getComputedStyle(document.querySelector(".room-files-scroll")).overflowY==="visible"'), true, 'the narrow file list shares its panel scrollport');
    await run('document.querySelector(".room-files-panel").scrollTop=100000'); await wait('!!row("1")');
    assert.equal(await run('row("1").getBoundingClientRect().bottom<=document.querySelector(".room-files-panel").getBoundingClientRect().bottom'), true, 'the last virtual row is visible near the bottom of the shared scrollport');
    win.setSize(680,840); await pause(150);
    const endOfList = await run(listGeometry);
    await run('clear()');
    assert.deepEqual(await run(listGeometry), endOfList, 'Clearing selection preserves the scroll position at the bottom');
    await run(`
      var sourceCallsBefore = calls.filter(call => call.action === 'addFiles').length;
      var addFilesButton = [...document.querySelectorAll('.room-files-actions button')].find(button => button.textContent.trim() === t('rooms.addFiles'));
      addFilesButton.click();
      window.api.getDownloads = async () => [];
      void 0;
    `);
    assert.equal(await run('calls.filter(call => call.action === "addFiles").length === sourceCallsBefore + 1'), true);
    await chooseFileSource('С компьютера');
    assert.equal(await run('calls.filter(call => call.action === "addFiles").length === sourceCallsBefore + 2'), true);
    await chooseFileSource('Из загрузок');
    await wait('document.querySelector("[role=dialog]")?.getAttribute("aria-label") === t("rooms.fromTransfers.title")');
    await run('document.querySelector("[role=dialog] .um-x").click()');
    await wait('!document.querySelector("[role=dialog]")');
    await run('clear();room=makeRoom("room-C",8);mount();window.child=window.open("about:blank","files-selection");void 0'); await pause(200);
    await run(`
      child.document.head.innerHTML = document.head.innerHTML;
      child.document.body.innerHTML = '<div id="root"></div>';
      portalDoc = child.document;
      window.api.rooms.publications = {
        list: async () => [{ id: 'public-share', name: 'Файл раздачи.zip', size: 1024, sha256: 'a'.repeat(64), status: 'protected' }],
      };
      var HostWindowRealm = load(path.join(root, 'renderer/utils/hostWindow.tsx')).HostWindowRealm;
      var detachedPanel = React.createElement(Panel, { room, onShared:()=>{}, onAddFiles:()=>{}, onDropFiles:()=>{},
        onCreateFolder:()=>{}, onUpdateFolder:()=>{}, onDeleteFolder:()=>{}, onAssignFile:()=>{}, onWatch:()=>{}, onWatchJoin:()=>{},
        watchCounts:{}, onInvite:()=>{}, onToggleAutoFetch:()=>{}, busy:false });
      dom.flushSync(() => mounted.render(dom.createPortal(React.createElement(HostWindowRealm, { window: child }, detachedPanel), child.document.querySelector('#root'))));
      void 0;
    `); await pause(150);
    await wait('!!doc().querySelector(".room-publications-trigger")');
    await run(`Object.assign(child.document.documentElement.dataset, {material:'lens',glassScopes:'panels menus',glassQuality:'full',glassMotion:'on'});void 0`);
    const inspect = require('./fixtures/button-menu-motion.cjs');
    const sourceMenu = await inspect(run, '.room-file-sources-trigger', '[data-button-menu="dropdown"]', 'child.document');
    assert.equal(sourceMenu.above, true, 'the detached file menu clears its button and opens upward');
    await run(`child.document.querySelector('.room-file-sources-trigger').click();void 0`);
    await wait('!child.document.querySelector("[data-button-menu=dropdown]")');
    await inspect(run, '.room-view-wrap > button', '.room-view-pop', 'child.document');
    await run(`child.document.querySelector('.room-view-wrap > button').click();void 0`);
    await wait('!child.document.querySelector(".room-view-pop")');
    await run(`for(const key of ['material','glassScopes','glassQuality','glassMotion'])delete child.document.documentElement.dataset[key];void 0`);
    const detachedList = await run(listGeometry);
    assert.equal(await run('doc().defaultView.innerWidth'), 400);
    await run('window.detachedOrder=[...doc().querySelectorAll("[data-file-id]")].map(node=>node.dataset.fileId);pick(detachedOrder[0]);clickRow(detachedOrder[3],{shiftKey:true})');
    assert.deepEqual(await run('checked()'), await run('detachedOrder.slice(0,4)'));
    assert.deepEqual(await run(listGeometry), detachedList);
    await run('dom.flushSync(()=>doc().querySelector(".room-file-bulk-actions [aria-haspopup=menu]").click())');
    await wait('!!doc().querySelector(".room-file-bulk-menu[role=menu]")');
    assert.equal(await run(`(() => {
      const menu=doc().querySelector('.room-file-bulk-menu');
      const button=doc().querySelector('.room-file-bulk-actions [aria-haspopup=menu]');
      const bounds=menu.getBoundingClientRect();
      return bounds.bottom<=button.getBoundingClientRect().top && bounds.left>=0 && bounds.right<=doc().defaultView.innerWidth;
    })()`),true);
    await run('key("Escape",{},doc().querySelector(".room-file-bulk-menu button"))');
    assert.equal((await run('checked()')).length, 4);
    await run('key("a",{ctrlKey:true})'); assert.equal((await run('checked()')).length, 8); await checkBudget();
    await run('var clearButton=doc().querySelector(".room-file-bulkbar > .room-file-bulk-actions > button:last-child");clearButton.focus();key("Escape",{},clearButton)');
    assert.equal(await run('checked().length===0&&doc().activeElement===doc().querySelector(".room-files-scroll")'), true);
    assert.deepEqual(await run(listGeometry), detachedList);
    await run(`
      var detachedTrigger = doc().querySelector('.room-publications-trigger');
      detachedTrigger.focus();
      dom.flushSync(() => detachedTrigger.click());
    `);
    await wait('!!doc().querySelector(".room-publications [data-state=protected]")');
    assert.equal(await run('doc().querySelector(".room-publications").parentElement.parentElement === doc().body && !document.querySelector(".room-publications")'), true);
    await run('key("a",{ctrlKey:true},doc().querySelector(".room-publications"))');
    assert.deepEqual(await run('checked()'), []);
    await run('key("Escape",{},doc().querySelector(".room-publications"))');
    await wait('!doc().querySelector(".room-publications") && doc().activeElement === detachedTrigger');
    await run('child.close();portalDoc=null;delete window.api.rooms.publications;clear();room=makeRoom("preview",8);room.members[1].avatarSeed="rings:peer";room.files=room.files.map((file,i)=>({...file,name:["Сборка Minecraft.zip","Карта сервера.zip","Ресурспак.zip","Настройки сервера.zip","Пакет модов.zip","Инструкция.txt","Шейдеры.zip","Сохранение мира.zip"][i]}));room.transfers={"2":{phase:"downloading",progress:.35,status:"downloading",downSpeed:4194304,peers:2,haveLocally:false}};mount();var theme=JSON.parse(fs.readFileSync(path.join(root,"themes/nihil-aero-midnight.havvn-theme.json"),"utf8")).dark;for(var [name,value]of Object.entries(theme))document.documentElement.style.setProperty(name,value);dom.flushSync(()=>document.querySelector(".room-file-select .custom-select-trigger").click());var option=[...document.querySelectorAll("[role=option]")].find(option=>option.textContent.trim()===t("rooms.sort.name"));dom.flushSync(()=>option.click());');await pause(100);await capture('files-idle-aero');await run('window.order=[...document.querySelectorAll("[data-file-id]")].map(row=>row.dataset.fileId);window.nameLeft=row(order[0]).querySelector(".room-file-label").getBoundingClientRect().left;pick(order[0]);clickRow(order[2],{ctrlKey:true});clickRow(order[3],{ctrlKey:true})');await pause(100);
    assert.equal(await run('row(order[0]).querySelector(".room-file-label").getBoundingClientRect().left===nameLeft'),true);assert.equal(await run('[...document.querySelectorAll(".room-file-pick")].every(marker=>getComputedStyle(marker).visibility==="visible")'),true);await capture('selected-files-aero');
    assert.equal(await run('[...document.querySelectorAll(".room-file.selected")].every(row=>row.querySelector(".room-file-pick").getBoundingClientRect().left-row.getBoundingClientRect().left>=10)'),true);
    await checkBudget();await run('dom.flushSync(()=>document.querySelector(".room-file-budget button").click())');await capture('file-budget-aero');await capture('file-budget-detail-aero',await run('(()=>{var toolbar=document.querySelector(".room-file-toolbar").getBoundingClientRect(),pop=document.querySelector(".room-file-budget-popover").getBoundingClientRect();return {x:Math.floor(toolbar.left)-8,y:Math.floor(toolbar.top)-8,width:Math.ceil(toolbar.width)+16,height:Math.ceil(pop.bottom-toolbar.top)+16}})()'));await run('key("Escape")');win.setSize(348,840);await pause(100);await capture('selected-files-aero-348');await run('dom.flushSync(()=>document.querySelector(".room-file-budget button").click())');await capture('file-budget-aero-348');
    await run('key("Escape")'); win.setContentSize(348, 420); await pause(100);
    assert.equal(await run(`(() => {
      const panel=document.querySelector('.room-files-panel'), actions=document.querySelector('.room-files-actions');
      panel.scrollTop=panel.scrollHeight;
      return panel.scrollTop>0 && actions.getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom+1;
    })()`), true, 'file actions remain reachable in a short panel');
    await capture('files-actions-348-short'); win.setSize(348,840);
    await run('clear();room={...room,files:room.files.slice(0,1)};mount()');assert.equal(await run('!!document.querySelector(".room-file-budget button")&&!document.querySelector(".room-file-select")'),true);await checkBudget();await run('room={...room,files:[]};mount()');await checkBudget();
    assert.deepEqual(errors, []); fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ ok: true, calls: await run('calls'), notes: await run('notes'), errors }, null, 2));
    console.log('Room file selection passed:', out); clearTimeout(deadline); win.destroy(); app.exit(0);
  }).catch(error => { console.error(error); console.error('Fixture output:', out); clearTimeout(deadline); app.exit(1); });
}
