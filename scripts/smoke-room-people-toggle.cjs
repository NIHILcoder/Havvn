// Real RoomDetail header, dock chrome/model and mount registry; isolated fixture IPC.
// Unrelated networking/media panels are replaced with inert mounted bodies.
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', e => { console.error(e); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow } = require('electron'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
  const root = path.resolve(__dirname, '..'), out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'havvn-people-toggle-'));
  const tabsReview = process.argv.includes('--room-tabs');
  const voiceReview = process.argv.includes('--voice-ui');
  app.setPath('userData', path.join(out, 'profile')); app.disableHardwareAcceleration(); app.commandLine.appendSwitch('in-process-gpu');
  app.on('window-all-closed', () => {});
  const deadline = setTimeout(() => { console.error('People toggle deadline:', out); app.exit(1); }, 60000);
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false, width: voiceReview ? 240 : 420, height: 600, webPreferences: { backgroundThrottling: false } } }));
    const errors = []; win.webContents.on('console-message', d => { if (d.level === 'error') { errors.push(d.message); console.error('Renderer:', d.message); } });
    const css = require('./smoke-ui-fonts.cjs')(root) + ['renderer/styles/variables.css', 'renderer/styles/base.css', 'renderer/styles/components.css', 'renderer/pages/RoomsPage.css', 'renderer/pages/rooms/dock/DockZone.css', 'renderer/pages/rooms/dock/DockTabStrip.css', 'renderer/pages/rooms/dock/DockTabMenu.css', 'renderer/pages/rooms/RoomWorkspaceGlass.css', 'renderer/pages/rooms/RoomWatch.css', 'renderer/components/Modal.css', 'renderer/components/Select.css', 'renderer/components/NumberInput.css', 'renderer/components/ProfileCard.css', 'renderer/styles/appearance-scenes.css', 'renderer/styles/appearance.css',
      ...(tabsReview || voiceReview ? ['renderer/pages/rooms/RoomLobby.css', 'renderer/components/Tabs.css'] : []),
      ...(tabsReview ? ['renderer/pages/rooms/dock/DockSoloHandle.css'] : [])]
      .map(p => fs.readFileSync(path.join(root, p), 'utf8').replace(/^@import[^;]+;/gm, '')).join('\n');
    const html = path.join(out, 'people.html');
    fs.writeFileSync(html, `<html data-theme="dark"><style>${css}\n#root{container:room / inline-size;height:100dvh;padding:20px}*{transition:none!important;animation:none!important}</style><div id=root></div></html>`);
    await win.loadFile(html);
    const run = async code => { try { return await win.webContents.executeJavaScript(code); } catch (e) { console.error('UI step:', code.slice(0, 240)); throw e; } }, pause = ms => new Promise(r => setTimeout(r, ms));
    await run(`
      var root=${JSON.stringify(root)},fs=require('node:fs'),path=require('node:path'),ts=require(path.join(root,'node_modules/typescript')),React=require(path.join(root,'node_modules/react')),dom=require(path.join(root,'node_modules/react-dom')),createRoot=require(path.join(root,'node_modules/react-dom/client')).createRoot;
      var dict=JSON.parse(fs.readFileSync(path.join(root,'renderer/i18n/ru.json'),'utf8')),t=k=>dict[k]||k,cache={},notes=[],mounts={},unmounts={},announcements=[],popups={};
      var allowed=true, confirms=[], memberActions=[];
      var toast=Object.assign(v=>notes.push(v),{error:v=>notes.push(v),success:v=>notes.push(v)});
      function fixturePanel(id){return function Panel({soloHandle}){React.useEffect(()=>{mounts[id]=(mounts[id]||0)+1;return()=>{unmounts[id]=(unmounts[id]||0)+1;};},[]);
        if (${tabsReview} && id==='chat') return React.createElement('div',{className:'room-section room-chat-section'},
          soloHandle,
          React.createElement('div',{'data-fixture-body':id,className:'room-chat'},t('rooms.chatEmpty')));
        if (${tabsReview} && id==='files') return React.createElement('div',{'data-fixture-body':id,className:'room-files-empty room-files-empty-compact'},
          t('rooms.sync.noFiles'));
        return React.createElement('div',{'data-fixture-body':id},id);};}
      function WindowHost({frameName,children,onRealm}){var child=popups[frameName];React.useLayoutEffect(()=>{onRealm(child);return()=>onRealm(null);},[frameName]);return dom.createPortal(children,child.document.body);}
      function load(p){if(cache[p])return cache[p].exports;var m={exports:{}};cache[p]=m;var source=fs.readFileSync(p,'utf8');
        if(p===path.join(root,'renderer/pages/RoomsPage.tsx')){
          var ast=ts.createSourceFile(p,source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
          var wanted=new Set(['RoomDetail','RoomStage','RoomMembersList','DOCK_ZONE_NAME','DOCK_ZONE_TABS','DOCK_REFUSAL_TEXT','sessionDock','dockPanelBadge','dockPanelTab']);
          if(${voiceReview}) for(const name of ['RoomVoicePanel','VOICE_MESH_LIMIT','chimeCtx','playChime','isTypingTarget']) wanted.add(name);
          source=ast.statements.filter(n=>ts.isImportDeclaration(n)||ts.isFunctionDeclaration(n)&&wanted.has(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>wanted.has(d.name.getText(ast)))).map(n=>n.getText(ast)).join('\\n');
          if(!${voiceReview}) source+='\\nconst RoomVoicePanel=fixturePanel("voice");';
          source+='\\nconst RoomFilesPanel=fixturePanel("files");module.exports.__Detail=RoomDetail;module.exports.__Stage=RoomStage;module.exports.__setDock=l=>sessionDock=l;module.exports.__getDock=()=>sessionDock;';
        }
        var js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
        new Function('require','module','exports',js)(s=>{if(s.endsWith('.css'))return{};if(s.includes('i18nContext'))return{useTranslation:()=>({t,language:'ru'})};if(s.includes('hostToast'))return{useHostToast:()=>toast,bindToastRealm:()=>toast,ToastRealmProvider:({children})=>children};if(s.includes('liveAnnouncer'))return{LiveAnnouncer:()=>null,useAnnounce:()=>value=>announcements.push(value),announcerHub:{announce:(realm,value)=>announcements.push(value)}};
          if(s.endsWith('/RoomChat'))return{RoomChat:fixturePanel('chat')};if(s.endsWith('/RoomLanPanel'))return{RoomLanPanel:fixturePanel('lan')};if(s.endsWith('/RoomServerPanel'))return{RoomServerPanel:fixturePanel('server')};if(s.endsWith('/RoomWorkspaceMenu'))return{RoomWorkspaceMenu:()=>null};if(s.endsWith('/DockWindowHost'))return{DockWindowHost:WindowHost};
          if(s.endsWith('/components')){
            var all={useConfirm:()=>({confirm:async options=>{confirms.push(options);return allowed;}}),
              ScreenView:({memberId})=>React.createElement('div',{'data-fixture-share':memberId}),
              ScreenSourcePicker:()=>React.createElement('div',{'data-fixture-picker':true})};
            for(var n of ['Button','Icon','Avatar','Toggle','ProfileCard','Tabs','Modal','NumberInput','Select'])Object.assign(all,load(path.join(root,'renderer/components/'+n+'.tsx')));
            return all;
          }
          if(s.startsWith('.')){var q=path.resolve(path.dirname(p),s);if(s.endsWith('.json'))return require(q);for(var ext of ['.tsx','.ts'])if(fs.existsSync(q+ext))return load(q+ext);throw Error(q);}if(s==='react-hot-toast')return toast;return require(s.startsWith('node:')?s:path.join(root,'node_modules',s));},m,m.exports);return m.exports;}
      var mod=load(path.join(root,'renderer/pages/RoomsPage.tsx')),model=load(path.join(root,'renderer/pages/rooms/dock/dockModel.ts')),tree=null;
      var room={roomId:'fixture',name:'Комната',connected:true,peerCount:0,canManage:false,files:[],members:[{memberId:'self',name:'Дима',avatarSeed:'self',isSelf:true,online:true,role:'owner',have:[]}],voice:{inVoice:false,participants:[]},lan:{available:false,active:false,isHost:false,participants:[]},upKbps:0,downKbps:0};
      var volumeCalls=[], voiceActions=[];
      window.api={onRoomSync:()=>()=>{},onVoiceWarning:()=>()=>{},win:{onPopoutClosed:()=>()=>{},onPopoutDenied:()=>()=>{}},rooms:{
        setMuted:async(...args)=>{memberActions.push(['mute',...args]);return {applied:true};},
        kick:async(...args)=>memberActions.push(['kick',...args]),
        transferOwner:async(...args)=>memberActions.push(['transfer',...args]),
        voice:{volume:async(...args)=>volumeCalls.push(args),inputMode:async()=>{},settings:async()=>{},globalPtt:async()=>({available:false}),mute:async(...args)=>voiceActions.push(['mic',...args]),deafen:async(...args)=>voiceActions.push(['output',...args]),leave:async(...args)=>voiceActions.push(['leave',...args])},
        screen:{shareStop:async(...args)=>voiceActions.push(['stop-share',...args])},
      }};
      window.refreshRoom=()=>dom.flushSync(()=>tree.render(React.createElement(mod.__Detail,{room,busy:false,onSetLimits:(...args)=>{window.savedLimits=args},...Object.fromEntries(['onDiagnostics','onAddFiles','onDropFiles','onCreateFolder','onUpdateFolder','onDeleteFolder','onAssignFile','onOpenFolder','onInvite','onLeave','onCopyCode','onShared','onToggleAutoFetch'].map(key=>[key,()=>{}]))})));
      window.seed=layout=>{if(tree)dom.flushSync(()=>tree.unmount());mod.__setDock(layout);tree=createRoot(document.querySelector('#root'));refreshRoom();};
      window.current=()=>mod.__getDock();window.clickChip=()=>dom.flushSync(()=>document.querySelector('.room-people-chip').click());window.panel=(id,doc=document)=>doc.querySelector('[data-dock-panel="'+id+'"]');window.tab=(id,doc=document)=>doc.querySelector('[data-dock-tab="'+id+'"]');
      window.menu=id=>dom.flushSync(()=>tab(id).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:200,clientY:160})));
      window.item=text=>[...document.querySelectorAll('[role=menuitem]')].find(node=>node.textContent.trim()===text);
      window.grid=()=>document.querySelector('.room-detail-grid');
      window.zone=id=>document.querySelector('[data-dock-zone="'+id+'"]');
      window.widthOf=el=>Math.round(el.getBoundingClientRect().width);
      window.compact=id=>zone(id).hasAttribute('data-dock-compact');
      window.compactTab=id=>document.querySelector('[data-dock-compact-tab="'+id+'"]');
      window.split=id=>document.querySelector('.room-splitter-'+(id==='left'?'rail':'chat'));
      window.splitKey=(id,key)=>dom.flushSync(()=>split(id).dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key})));
      window.resizeRoom=width=>{
        const inner=grid().parentElement, style=getComputedStyle(inner);
        const chrome=['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,key)=>sum+parseFloat(style[key]),0);
        inner.style.width=width==null?'':width+chrome+'px';
      };
      window.splitPoint=id=>{const box=split(id).getBoundingClientRect();return {x:Math.round(box.left+box.width/2),y:Math.round(box.top+50)};};
      seed(model.resetDockLayout());void 0;
    `);
    if (tabsReview) {
      await require('./fixtures/room-tabs-review.cjs')({ win, run, pause, root });
      assert.deepEqual(errors, []);
      await run('dom.flushSync(()=>tree.unmount());void 0');
      clearTimeout(deadline); win.destroy(); app.exit(0);
      return;
    }
    if (voiceReview) {
      await require('./fixtures/room-voice-review.cjs')({ app, win, run, pause, out });
      assert.deepEqual(errors, []);
      await run('dom.flushSync(()=>tree.unmount());child.close();void 0');
      clearTimeout(deadline); win.destroy(); app.exit(0);
      return;
    }
    const checks = [];
    await run(`dom.flushSync(()=>document.querySelector('.room-settings-wrap > button').click())`);
    await pause(80);
    assert.equal(await run('!!document.querySelector("[role=dialog] .room-settings-body")'), true);
    await run(`var limit=document.querySelector('.room-settings-limits input');limit.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(limit,'384');
      dom.flushSync(()=>limit.dispatchEvent(new Event('input',{bubbles:true})))`);
    await run(`limit.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await pause(50);
    assert.deepEqual(await run('window.savedLimits'), [384,0]);
    assert.equal(await run('!!document.querySelector(".room-settings-body")'),false);
    checks.push('Escape saves the focused limit before closing settings');
    await run(`seed(model.movePanel(model.resetDockLayout(),'voice','centre').layout);dom.flushSync(()=>document.querySelector('.room-voice-shortcut').click())`);
    assert.equal(await run('tab("voice").getAttribute("aria-selected")'), 'true');
    assert.equal(await run('room.voice.inVoice'), false, 'opening the voice tab must not join the call');
    for (const zone of ['left', 'centre', 'right']) {
      await run(`seed(model.movePanel(model.resetDockLayout(),'people',${JSON.stringify(zone)}).layout)`); await pause(50);
      const before = await run('current().zones'); const voiceMounts = await run('mounts.voice'), voiceUnmounts = await run('unmounts.voice||0');
      assert.equal(await run('document.querySelector(".room-people-chip").getAttribute("aria-expanded")'), 'true');
      await run('clickChip()'); await pause(50);
      assert.equal(await run('model.isPanelHidden(current(),"people")&&!tab("people")&&!panel("people")'), true);
      assert.equal(await run('!compact("left")'), true);
      for (const other of ['left', 'centre', 'right'].filter(id => id !== zone)) assert.deepEqual(await run(`current().zones[${JSON.stringify(other)}]`), before[other]);
      assert.equal(await run('mounts.voice'), voiceMounts); assert.equal(await run('unmounts.voice||0'), voiceUnmounts);
      assert.equal(await run('document.querySelector(".room-people-chip").getAttribute("aria-expanded")'), 'false');
      await run('clickChip()'); await pause(50);
      assert.equal(await run('model.zoneOfPanel(current(),"people")'), zone); assert.equal(await run(`current().zones[${JSON.stringify(zone)}].active`), 'people');
      assert.equal(await run('document.querySelector(".room-people-chip").getAttribute("aria-expanded")'), 'true');
      checks.push('hide/restore People in ' + zone + ' while preserving other zones and Voice mount');
    }
    await run('seed(model.resetDockLayout());menu("people");dom.flushSync(()=>item(t("rooms.dock.hidePanel")).click())'); await pause(50);
    assert.equal(await run('document.querySelector(".room-people-chip").getAttribute("aria-expanded")'), 'false');
    await run('clickChip();menu("people");dom.flushSync(()=>item(t("rooms.dock.hidePanel")).click());document.querySelector(".room-splitter-rail").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))'); await pause(50);
    assert.equal(await run('compact("left")'), true);
    await run('clickChip()'); await pause(50);
    assert.equal(await run('!compact("left")&&!!panel("people")&&!panel("people").hidden'), true);
    checks.push('chip reflects menu hiding and expands the left column when restoring there');

    await run('localStorage.setItem("roomLayout",JSON.stringify({railW:320,chatW:420}));seed(model.resetDockLayout());resizeRoom(990);void 0');
    await pause(100);
    assert.deepEqual(await run('[widthOf(grid()),widthOf(zone("left")),widthOf(zone("right")),widthOf(document.querySelector(".room-col-stage"))]'), [990, 194, 420, 360]);
    win.webContents.debugger.attach('1.3');
    const pointer = (type, point, pressed) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type, ...point, button: 'left', buttons: pressed ? 1 : 0, clickCount: 1,
    });
    const left = await run('splitPoint("left")');
    assert.equal(await run('var point=splitPoint("left");document.elementFromPoint(point.x,point.y)?.className'), 'room-splitter room-splitter-rail');
    await pointer('mousePressed', left, true);
    await pointer('mouseMoved', { ...left, x: left.x - 8 }, true);
    await pause(60);
    assert.equal(await run('widthOf(zone("left"))'), 186);
    await pointer('mouseMoved', { ...left, x: left.x - 60 }, true);
    await pause(60);
    assert.equal(await run('widthOf(zone("left"))'), 52);
    await pointer('mouseReleased', { ...left, x: left.x - 60 }, false);
    await pause(60);
    assert.equal(await run('compact("left") && JSON.parse(localStorage.roomLayout).railW===320'), true);
    await run('dom.flushSync(()=>compactTab("people").click())');
    assert.equal(await run('widthOf(zone("left")) === 320 && !panel("people").hidden'), true);
    checks.push('pointer starts at the rendered boundary, folds past the minimum, and restores the preferred width');

    await run('resizeRoom(1090);void 0'); await pause(60);
    const chatMounts = await run('mounts.chat');
    await run('splitKey("right","Home")');
    assert.deepEqual(await run('[widthOf(zone("right")),panel("chat").hidden,compactTab("chat").textContent.trim(),compactTab("chat").getAttribute("aria-label").endsWith(" 2")]'), [52, true, '2', true]);
    await run('dom.flushSync(()=>compactTab("chat").click())');
    assert.equal(await run('widthOf(zone("right")) === 420 && !panel("chat").hidden'), true);
    assert.equal(await run('mounts.chat'), chatMounts);
    await run('resizeRoom(1160);void 0'); await pause(60);
    await run('splitKey("right","ArrowRight")');
    assert.equal(await run('widthOf(zone("right"))'), 404);
    await run('dom.flushSync(()=>split("right").dispatchEvent(new MouseEvent("dblclick",{bubbles:true})))');
    assert.equal(await run('compact("right")'), true);
    await run('splitKey("right","Enter")');
    assert.equal(await run('widthOf(zone("right"))'), 404);
    const right = await run('splitPoint("right")');
    await pointer('mousePressed', right, true);
    await pointer('mouseMoved', { ...right, x: right.x + 20 }, true);
    await pointer('mouseReleased', { ...right, x: right.x + 20 }, false);
    assert.equal(await run('widthOf(zone("right"))'), 384);
    const cancel = await run('splitPoint("right")');
    await pointer('mousePressed', cancel, true);
    await pointer('mouseMoved', { ...cancel, x: cancel.x + 20 }, true);
    await pause(60);
    assert.equal(await run('widthOf(zone("right"))'), 364);
    await run('dom.flushSync(()=>split("right").dispatchEvent(new PointerEvent("pointercancel",{bubbles:true,pointerId:1})))');
    await pointer('mouseReleased', { ...cancel, x: cancel.x + 20 }, false);
    assert.equal(await run('widthOf(zone("right")) === 384 && JSON.parse(localStorage.roomLayout).chatW === 384'), true);
    checks.push('right column supports pointer, keyboard, double-click, and the unread badge without remounting Chat');

    await run('resizeRoom(780);void 0'); await pause(60);
    assert.equal(await run('compact("left") && !compact("right")'), true);
    await run('dom.flushSync(()=>compactTab("people").click())');
    assert.equal(await run('!compact("left") && compact("right")'), true);
    await run('resizeRoom(680);void 0'); await pause(60);
    assert.equal(await run('!compact("left") && !compact("right") && getComputedStyle(split("left")).display==="none" && zone("left").getBoundingClientRect().bottom<=zone("right").getBoundingClientRect().top'), true);
    await run('resizeRoom(1160);void 0'); await pause(60);
    assert.deepEqual(await run('[widthOf(zone("left")),widthOf(zone("right")),JSON.parse(localStorage.roomLayout).chatW]'), [320, 384, 384]);
    checks.push('narrow rooms temporarily fold or stack and restore prior widths when widened');

    const widths = '[widthOf(zone("left")),widthOf(document.querySelector(".room-col-stage")),widthOf(zone("right"))]';
    const dragSplitter = async (side, dx, duringDrag) => {
      const start = await run(`splitPoint(${JSON.stringify(side)})`);
      const end = { ...start, x: start.x + dx };
      await pointer('mousePressed', start, true);
      await pointer('mouseMoved', end, true);
      if (duringDrag) {
        await pause(60);
        assert.deepEqual(await run(widths), duringDrag);
      }
      await pointer('mouseReleased', end, false);
    };
    const reopenWideRoom = async () => {
      await run('seed(model.resetDockLayout());resizeRoom(1160);void 0');
      await pause(60);
    };
    await dragSplitter('left', 190);
    assert.deepEqual(await run(widths), [510, 360, 274]);
    assert.equal(await run('split("left").getAttribute("aria-valuemax")'), '524');
    await reopenWideRoom();
    assert.deepEqual(await run(widths), [510, 360, 274]);
    await dragSplitter('right', -245);
    assert.deepEqual(await run(widths), [265, 360, 519]);
    assert.equal(await run('split("right").getAttribute("aria-valuemax")'), '604');
    await dragSplitter('right', 80, [265, 440, 439]);
    assert.deepEqual(await run(widths), [265, 440, 439]);
    await reopenWideRoom();
    assert.deepEqual(await run(widths), [265, 440, 439]);
    await run('localStorage.setItem("roomLayout",JSON.stringify({railW:510,chatW:519,preferredSide:"right"}))');
    await reopenWideRoom();
    assert.deepEqual(await run(widths), [265, 360, 519]);
    await dragSplitter('right', 80, [265, 440, 439]);
    assert.deepEqual(await run(widths), [265, 440, 439]);
    win.webContents.debugger.detach();
    checks.push('both sides resize past their old fixed caps, keep the centre usable, and reopen at the chosen width');
    checks.push('the next right drag releases space into the centre without pulling the left side along');

    await run(`
      splitKey("right","Home");
      var drag=load(path.join(root,'renderer/pages/rooms/dock/dockDrag.ts')),data=new DataTransfer();
      data.setData(drag.DOCK_DND_TYPE,drag.encodeDockDrag({panel:'voice',zone:'left',win:'main'}));
      dom.flushSync(()=>compactTab('chat').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data})));
    `);
    assert.equal(await run('compact("right") && model.zoneOfPanel(current(),"voice")==="right" && !!zone("right").querySelector("[data-dock-compact-tab=voice]")'), true);
    assert.equal(await run('document.activeElement===compactTab("voice")'), true);
    await run('dom.flushSync(()=>compactTab("voice").click())');
    assert.equal(await run('!compact("right") && !panel("voice").hidden'), true);
    checks.push('a docked tab can move into a compact side, receive focus, and open there');

    await run('var pair=model.resetDockLayout();for(var id of ["files","server"])pair=model.movePanel(pair,id,"left").layout;seed(pair);resizeRoom(1160);void 0'); await pause(60);
    await run('splitKey("left","Home");splitKey("right","Home")');
    assert.equal(await run('compact("right") && !compact("left") && widthOf(zone("left"))===1092'), true);
    await run('splitKey("right","Enter")');
    assert.equal(await run('compact("left") && !compact("right") && widthOf(zone("right"))===1092'), true);
    checks.push('two sides without a centre panel always keep one side expanded');

    await run('var solo=model.resetDockLayout();for(var id of ["voice","lan"])solo=model.movePanel(solo,id,"centre").layout;seed(solo);clickChip()'); await pause(50);
    assert.equal(await run('document.querySelector(".room-detail-grid").classList.contains("left-empty")'), true);
    await run('clickChip()'); await pause(50); assert.equal(await run('!document.querySelector(".room-detail-grid").classList.contains("left-empty")'), true);
    checks.push('empty People column collapses and restores through the dock model');

    await run('window.child=window.open("about:blank","people-toggle");void 0'); await pause(150);
    await run('child.document.head.innerHTML=document.head.innerHTML;popups[model.dockWindowFrameName("w1")]=child;var detached=model.movePanel(model.resetDockLayout(),"people","right").layout;seed(model.detachPanel(detached,"people").layout);void 0'); await pause(100);
    const leftBefore = await run('current().zones.left');
    assert.equal(await run('!!tab("people",child.document)&&!tab("people")'), true);
    await run('clickChip()'); await pause(100); assert.equal(await run('!tab("people",child.document)&&model.isPanelHidden(current(),"people")'), true);assert.deepEqual(await run('current().zones.left'),leftBefore);
    await run('clickChip()'); await pause(100); assert.equal(await run('model.zoneOfPanel(current(),"people")'), 'right');
    checks.push('hide People in a separate window and restore to its home column');

    await run(`
      room.name='Вечерний кинозал';room.canManage=true;
      room.files=Array.from({length:5},(_,i)=>({fileId:'file-'+i}));
      room.members=[
        {...room.members[0],name:'Саша',protocolVersion:3,have:['file-0','file-1','file-2','file-3','file-4']},
        {memberId:'member',name:'Ольга Соколова',avatarSeed:'olga',online:true,status:'Субтитры уже включены',protocolVersion:3,have:['file-0','file-1','file-2']},
        {memberId:'guest',name:'Никита',avatarSeed:'nikita',online:true,guest:true,relayed:true,have:['file-1']},
        {memberId:'offline',name:'Александра с длинным именем профиля',avatarSeed:'alex',online:false,muted:true,have:[]},
      ];
      var roster=model.movePanel(model.resetDockLayout(),'people','right').layout;
      seed(roster);tab('people').click();
      var rows=(doc=document)=>[...doc.querySelectorAll('.room-members .room-member-open')];
      var card=(doc=document)=>doc.querySelector('.profile-card');
      var actions=()=>[...card().querySelectorAll('.profile-card-act')];
      var action=key=>actions().find(button=>button.textContent.trim()===t(key));
      var escapeProfile=(doc=document)=>doc.activeElement.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      var optics=load(path.join(root,'renderer/utils/appearance.ts'));
      var preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
      var demo=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
      for (const [key,value] of Object.entries(demo.dark)) document.documentElement.style.setProperty(key,value);
      optics.paintAppearance({...preset,background:'living',motion:false});
      rows()[1].click();
    `); await pause(180);
    assert.equal(await run("rows().length===4&&rows()[1].getAttribute('aria-expanded')==='true'&&document.activeElement===card().querySelector('.profile-card-close')&&card().getBoundingClientRect().right<=rows()[1].getBoundingClientRect().left-7"), true);
    assert.deepEqual(await run("actions().map(button=>button.textContent.trim())"), await run("['rooms.mute','rooms.transferOwner','rooms.kick'].map(t)"));
    assert.equal(await run("rows().every(row=>row.clientHeight>=46&&row.scrollWidth<=row.clientWidth)&&rows()[3].querySelector('.room-member-name').scrollWidth>rows()[3].querySelector('.room-member-name').clientWidth"), true);
    const crop = await run(`(() => {
      const roster=panel('people').getBoundingClientRect(), popover=card().getBoundingClientRect(), last=rows().at(-1).getBoundingClientRect();
      const x=Math.floor(Math.min(roster.left,popover.left)-12),y=Math.floor(Math.min(roster.top,popover.top)-12);
      return {x,y,width:Math.min(innerWidth,Math.ceil(Math.max(roster.right,popover.right)+12))-x,height:Math.ceil(Math.max(last.bottom,popover.bottom)+12)-y};
    })()`);
    win.webContents.invalidate(); await pause(200);
    fs.writeFileSync(path.join(out,'room-member-actions.png'), (await win.webContents.capturePage(crop)).toPNG());
    await run('escapeProfile()'); await pause(60);
    assert.equal(await run("!card()&&document.activeElement===rows()[1]&&rows()[1].getAttribute('aria-expanded')==='false'"), true);
    await run('rows()[1].click()'); await pause(60);
    await run("allowed=false;action('rooms.kick').click()"); await pause(60);
    assert.equal(await run("confirms.at(-1).danger===true&&memberActions.length===0"), true);
    await run("allowed=true;rows()[1].click()"); await pause(60);
    await run("action('rooms.mute').click()"); await pause(60);
    assert.deepEqual(await run('memberActions'), [['mute','fixture','member',true]]);
    await run('rows()[1].click()'); await pause(60);
    await run("action('rooms.transferOwner').click()"); await pause(60);
    assert.deepEqual(await run('memberActions.at(-1)'), ['transfer','fixture','member']);
    await run('rows()[1].click()'); await pause(60);
    await run("action('rooms.kick').click()"); await pause(60);
    assert.deepEqual(await run('memberActions.at(-1)'), ['kick','fixture','member']);
    await run('rows()[2].click()'); await pause(60);
    assert.equal(await run("actions().length===2&&!action('rooms.transferOwner')"), true);
    await run('rows()[0].click()'); await pause(60);
    assert.equal(await run('actions().length===0'), true);
    await run("room.canManage=false;seed(roster);tab('people').click();rows()[1].click()"); await pause(60);
    assert.equal(await run("actions().length===1&&!!action('rooms.mute')"), true);
    await run("seed(model.detachPanel(roster,'people').layout)"); await pause(120);
    await run('rows(child.document)[1].click()'); await pause(120);
    assert.equal(await run("!card()&&child.document.activeElement===card(child.document).querySelector('.profile-card-close')"), true);
    await run('escapeProfile(child.document)'); await pause(60);
    assert.equal(await run('!card(child.document)&&child.document.activeElement===rows(child.document)[1]'), true);
    checks.push('large member rows, menu placement, action permissions and confirmations, detached Escape and focus');

    await run('var last=model.resetDockLayout();for(var id of model.DOCK_PANEL_IDS.filter(id=>id!=="people"))last=model.hidePanel(last,id).layout;seed(last);clickChip()'); await pause(50);
    assert.equal(await run('!model.isPanelHidden(current(),"people")&&!!tab("people")&&document.querySelector(".room-people-chip").getAttribute("aria-expanded")==="true"'), true);
    assert.equal(await run('notes.includes(t("rooms.dock.refuse.lastGroup"))'), true);
    checks.push('last docked panel remains visible and the refusal is explained');
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ ok: true, checks, errors }, null, 2));
    console.log('People toggle regression:', JSON.stringify({ ok: true, checks, output: out }));
    await run('dom.flushSync(()=>tree.unmount());child.close();void 0');clearTimeout(deadline);win.destroy();app.exit(0);
  }).catch(e => { console.error(e); console.error('Fixture output:', out); clearTimeout(deadline); app.exit(1); });
}
