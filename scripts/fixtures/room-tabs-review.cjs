// node scripts/smoke-room-people-toggle.cjs --room-tabs
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function reviewRoomTabs({ win, run, pause, root }) {
  const output = path.join(root, 'dist/room-tabs');
  fs.mkdirSync(output, { recursive: true });

  const capture = async (name, clip) => {
    let shot;
    for (let attempt = 0, frames = 0; attempt < 12 && frames < 2; attempt++) {
      win.webContents.invalidate();
      await pause(160);
      try {
        shot = await win.webContents.capturePage(clip);
        if (!shot.isEmpty()) frames++;
      } catch (error) {
        if (error.message !== 'UnknownVizError') throw error;
      }
    }
    assert.ok(shot && !shot.isEmpty(), name);
    fs.writeFileSync(path.join(output, name + '.png'), shot.toPNG());
  };
  await run(`
    var paint=load(path.join(root,'renderer/utils/appearance.ts')).paintAppearance;
    var preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var colors=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    var drag=load(path.join(root,'renderer/pages/rooms/dock/dockDrag.ts'));
    function theme(name){document.documentElement.dataset.theme=name;
      for (const [k,v] of Object.entries(colors[name])) document.documentElement.style.setProperty(k,v);}
    theme('dark');
    paint({...preset,background:'living',motion:true});
    function tabMotion(target) {
      const strip=target.closest('.dock-tabstrip');
      const lens=strip.querySelector(':scope > .lens-selection');
      const animation=lens?.getAnimations().find(item=>item.id==='lens-selection');
      if(!animation)return null;
      animation.pause();
      const duration=animation.effect.getTiming().duration;
      const center=el=>{const box=el.getBoundingClientRect();return (box.left+box.right)/2;};
      animation.currentTime=0; const first=center(lens);
      animation.currentTime=duration/2; const middle=center(lens);
      return {first,middle,destination:center(target),travelling:lens.hasAttribute('data-travelling')};
    }
    function finishTabLens(target) {
      const lens=target.closest('.dock-tabstrip').querySelector(':scope > .lens-selection');
      lens.getAnimations().find(item=>item.id==='lens-selection')?.finish();
      const plate=lens.getBoundingClientRect(), button=target.getBoundingClientRect();
      return Math.abs(plate.left-button.left)<1 && Math.abs(plate.top-button.top)<1 && Math.abs(plate.width-button.width)<1;
    }
    function checkMenuClose(target, mode) {
      if (!target) return {missing:'trigger'};
      const doc=target.ownerDocument, view=doc.defaultView;
      const key=(element,key,shiftKey=false)=>element.dispatchEvent(new view.KeyboardEvent('keydown',
        {key,shiftKey,bubbles:true,cancelable:true}));
      const open=()=>dom.flushSync(()=>{
        if (mode==='solo') target.click();
        else if (mode==='outside') {
          const box=target.getBoundingClientRect();
          target.dispatchEvent(new view.MouseEvent('contextmenu',
            {bubbles:true,cancelable:true,clientX:box.left+10,clientY:box.top+10}));
        } else key(target,'F10',true);
      });
      const dismiss=()=>dom.flushSync(()=>{
        if (mode==='outside') doc.body.dispatchEvent(new view.MouseEvent('mousedown',{bubbles:true}));
        else key(doc.activeElement,'Escape');
      });
      open();
      const menu=doc.querySelector('.dock-tab-menu');
      const animation=()=>menu?.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
      const thickness=()=>Number(view.getComputedStyle(menu).getPropertyValue('--ap-menu-thickness'));
      const opening=animation();
      if (!opening) return {missing:'open'};
      opening.finish();
      dismiss();
      const closing=animation();
      if (!closing) return {missing:'close'};
      closing.pause();
      closing.currentTime=closing.effect.getTiming().duration*.5;
      const mid=thickness();
      const result={closing:menu.inert && menu.getAttribute('aria-hidden')==='true' && mid>.28 && mid<1,
        focus:doc.activeElement===target && !target.hasAttribute('data-menu-open')};
      open();
      const reopening=animation();
      if (!reopening) return {missing:'reopen'};
      reopening.pause();
      reopening.currentTime=0;
      result.reversed=doc.querySelector('.dock-tab-menu')===menu && !menu.inert && Math.abs(thickness()-mid)<.01;
      reopening.finish();
      dismiss();
      animation()?.finish();
      return result;
    }
    function tabPaint(target) {
      const lens=target.closest('.dock-tabstrip, .tabs-list').querySelector(':scope > .lens-selection');
      const {defaultView:view}=lens.ownerDocument;
      const css=view.getComputedStyle(lens);
      return {opacity:css.opacity, background:css.background, shadow:css.boxShadow,
        refracting:!!lens.querySelector('.glass-refraction') || view.getComputedStyle(lens.querySelector('.glass-panel-probe')).display!=='none'};
    }
    room.name='Вечерний кинозал';
    room.members.push(
      {memberId:'nika',name:'Ника',avatarSeed:'nika',online:true,role:'member',have:[]},
      {memberId:'ilya',name:'Илья',avatarSeed:'ilya',online:false,role:'member',have:[]});
    seed(model.resetDockLayout());
    window.voiceBefore=tab('voice').getBoundingClientRect().toJSON();
    dom.flushSync(()=>tab('people').click());
    window.firstTabMotion=tabMotion(tab('people'));
    function tabGeometry() {
      return [...document.querySelectorAll('.dock-tabstrip')].map(strip=>{
        const bounds=strip.getBoundingClientRect();
        return [...strip.querySelectorAll('.dock-tab')].map(tab=>{
          const box=tab.getBoundingClientRect(), label=tab.querySelector('.dock-tab-label');
          const icon=tab.querySelector('.dock-tab-icon'), badge=tab.querySelector('.dock-tab-badge');
          const labelBox=label.getBoundingClientRect();
          const badgeBox=badge?.getBoundingClientRect();
          const start=icon?.getBoundingClientRect().left ?? labelBox.left;
          const end=badgeBox && getComputedStyle(badge).position!=='absolute' ? badgeBox.right : labelBox.right;
          return {id:tab.dataset.dockTab,top:box.top,height:box.height,left:box.left,right:box.right,
            stripCenter:(bounds.left+bounds.right)/2,
            fits:box.left>=bounds.left-1&&box.right<=bounds.right+1&&label.scrollWidth<=label.clientWidth+1,
            centred:Math.abs((start+end-box.left-box.right)/2)<1,
            badgeVisible:!badgeBox||(badgeBox.width>0&&badgeBox.right<=box.right&&badgeBox.left>=box.left)};
        });
      });
    }
    void 0;
  `);
  const measure = async () => {
    await pause(240);
    const strips = await run('tabGeometry()');
    assert.ok(strips.length >= 2 && strips.flat().every(tab => tab.height >= 38 && tab.fits && tab.centred && tab.badgeVisible),
      JSON.stringify(strips));
    for (const strip of strips) {
      for (const row of Object.values(Object.groupBy(strip, tab => tab.top))) {
        const left = Math.min(...row.map(tab => tab.left));
        const right = Math.max(...row.map(tab => tab.right));
        assert.ok(Math.abs((left + right) / 2 - row[0].stripCenter) < 1, 'Each tab row is centered in its column');
      }
    }
    return strips;
  };
  const checkAligned = async () => {
    const strips = await measure();
    assert.ok(strips.every(strip => new Set(strip.map(tab => tab.top)).size === 1), 'Default tabs fit in one row');
    const panels = await run(`[...document.querySelectorAll('.room-detail-grid .dock-panel[role=tabpanel]:not([hidden])')]
      .map(panel=>({id:panel.dataset.dockPanel,top:panel.getBoundingClientRect().top}))`);
    assert.equal(panels.length, strips.length);
    const tops = panels.map(panel => panel.top);
    assert.ok(Math.max(...tops) - Math.min(...tops) < 1, JSON.stringify({panels,strips}));
  };
  const firstMotion = await run('firstTabMotion');
  const voiceStart = await run('(voiceBefore.left+voiceBefore.right)/2');
  assert.ok(firstMotion?.travelling && Math.abs(firstMotion.first - voiceStart) < 1.5 &&
    firstMotion.middle > firstMotion.first && firstMotion.middle < firstMotion.destination + 1, JSON.stringify(firstMotion));
  await capture('room-tabs-flow', { x: 16, y: 16, width: 1168, height: 330 });
  const movingPaint = await run("tabPaint(tab('people'))");
  assert.ok(await run("finishTabLens(tab('people'))"), 'the plate settles on the selected tab');
  await checkAligned();
  const restingPaint = await run("tabPaint(tab('people'))");
  assert.ok(!movingPaint.refracting && !restingPaint.refracting, JSON.stringify({ movingPaint, restingPaint }));
  assert.deepEqual(movingPaint, restingPaint, 'Room tab paint stays the same during and after the slide');
  await capture('room-tabs-wide', { x: 16, y: 16, width: 1168, height: 330 });
  await run("document.querySelector('.room-detail-grid').style.setProperty('--col-left','180px','important')");
  await checkAligned();
  await run("dom.flushSync(()=>tab('lan').click())");
  await checkAligned();
  const reorder = await run(`(() => {
    dom.flushSync(()=>tab('voice').click());finishTabLens(tab('voice'));
    const previous=tab('voice').getBoundingClientRect();
    const strip=tab('voice').closest('.dock-tabstrip');
    const target=tab('people'), box=target.getBoundingClientRect();
    const dt=new DataTransfer();
    dt.setData(drag.DOCK_DND_TYPE,drag.encodeDockDrag({panel:'voice',zone:'left',win:'main'}));
    const at={dataTransfer:dt,bubbles:true,cancelable:true,clientX:box.right-1,clientY:box.top+box.height/2};
    strip.dispatchEvent(new DragEvent('dragover',at));
    const marker=target.dataset.dockInsert;
    dom.flushSync(()=>strip.dispatchEvent(new DragEvent('drop',at)));
    const motion=tabMotion(tab('voice'));
    window.reorderMotion=motion;
    return {marker,last:current().zones.left.panels.at(-1),cleared:!document.querySelector('[data-dock-insert]'),
      follows:!!motion && Math.abs(motion.first-(previous.left+previous.right)/2)<1.5};
  })()`);
  assert.deepEqual(reorder, { marker: 'after', last: 'voice', cleared: true, follows: true });
  assert.ok(await run("finishTabLens(tab('voice'))"), 'reordering the active tab moves its plate to the new slot');
  await run(`dom.flushSync(()=>tab('lan').focus());
    dom.flushSync(()=>tab('lan').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})))`);
  assert.equal(await run(`tab('voice').getAttribute('aria-selected')==='true' && document.activeElement===tab('voice')`), true);

  await run(`seed(model.movePanel(model.resetDockLayout(),'chat','left').layout)`);
  const custom = await measure();
  assert.ok(new Set(custom.find(strip => strip.some(tab => tab.id === 'voice')).map(tab => tab.top)).size > 1,
    'Extra tabs can wrap without clipping their labels');
  const chatFace = await run(`(() => {
    const face=id=>{
      const css=getComputedStyle(panel(id));
      return {color:css.backgroundColor,image:css.backgroundImage,shadow:css.boxShadow,radius:css.borderRadius,
        bounds:panel(id).getBoundingClientRect().toJSON()};
    };
    dom.flushSync(()=>tab('people').click());
    const people=face('people');
    dom.flushSync(()=>tab('chat').click());
    return {people,chat:face('chat'),inner:getComputedStyle(panel('chat').querySelector('.room-chat')).backgroundColor};
  })()`);
  assert.deepEqual(chatFace.chat, chatFace.people, 'Moving chat next to People does not switch the dock face');
  assert.equal(chatFace.inner, 'rgba(0, 0, 0, 0)', 'Tabbed chat does not add another fill over its dock face');

  win.setContentSize(432, 740);
  await run(`document.querySelector('.room-detail-grid').style.removeProperty('--col-left');theme('light');
    seed(model.resetDockLayout());dom.flushSync(()=>tab('people').click())`);
  await measure();
  await capture('room-tabs-narrow');
  assert.deepEqual(await run("checkMenuClose(tab('voice'),'keyboard')"), { closing: true, focus: true, reversed: true });
  await pause(80);
  assert.ok(await run("!document.querySelector('.dock-tab-menu')"), 'Keyboard dismissal removes the folded menu');
  await run(`tab('chat').scrollIntoView({block:'nearest'});void 0`);
  assert.deepEqual(await run(`checkMenuClose(document.querySelector('.dock-solo-handle[data-dock-tab="chat"]'),'solo')`),
    { closing: true, focus: true, reversed: true });
  await pause(80);
  assert.ok(await run("!document.querySelector('.dock-tab-menu')"), 'Solo panel dismissal removes the folded menu');
  assert.ok(await run(`(() => {
    document.documentElement.setAttribute('data-reduce-motion','');
    const target=tab('voice');
    const key=(element,key,shiftKey=false)=>element.dispatchEvent(new KeyboardEvent('keydown',
      {key,shiftKey,bubbles:true,cancelable:true}));
    dom.flushSync(()=>key(target,'F10',true));
    const opened=!!document.querySelector('.dock-tab-menu');
    dom.flushSync(()=>key(document.activeElement,'Escape'));
    document.documentElement.removeAttribute('data-reduce-motion');
    return opened && !document.querySelector('.dock-tab-menu') && document.activeElement===target;
  })()`), 'Reduced motion dismisses immediately and restores keyboard focus');
  await run('window.tabChild=window.open("about:blank","room-tab-motion");void 0');
  await pause(120);
  const detached=await run(`(() => {
    tabChild.document.head.innerHTML=document.head.innerHTML;
    for(const attr of document.documentElement.attributes)tabChild.document.documentElement.setAttribute(attr.name,attr.value);
    const drop=model.tearOffZone(model.resetDockLayout(),'left');
    popups[model.dockWindowFrameName(drop.zone)]=tabChild;
    seed(drop.layout);
    const target=tab('lan',tabChild.document);
    dom.flushSync(()=>target.click());
    const motion=tabMotion(target);
    const own=target.ownerDocument===tabChild.document;
    return {own,motion,aligned:finishTabLens(target)};
  })()`);
  assert.ok(detached.own && detached.motion?.travelling && detached.aligned, JSON.stringify(detached));
  assert.deepEqual(await run("checkMenuClose(tab('lan',tabChild.document),'outside')"), { closing: true, focus: true, reversed: true });
  await pause(80);
  assert.ok(await run("!tabChild.document.querySelector('.dock-tab-menu')"), 'Detached pointer dismissal removes the folded menu');
  await run('seed(model.resetDockLayout());tabChild.close();void 0');

  await run(`
    var demoStage=document.body.appendChild(document.createElement('div'));
    demoStage.className='room-col-stage';demoStage.style.width='220px';
    var demoStageRoot=createRoot(demoStage);
    var StageTabs=load(path.join(root,'renderer/components/Tabs.tsx')).Tabs;
    var demoStageTabs=[{id:'files',label:t('rooms.sharedFiles')},{id:'watch',label:'Очень длинное название видео для совместного просмотра.mkv'}];
    function selectDemoStageTab(activeTab) {
      dom.flushSync(()=>demoStageRoot.render(React.createElement(StageTabs,{activeTab,onTabChange:selectDemoStageTab,tabs:demoStageTabs})));
    }
    selectDemoStageTab('watch');
    void 0;
  `);
  assert.ok(await run(`(() => {
    const list=demoStage.querySelector('.tabs-list');
    const buttons=[...list.querySelectorAll('.tab-button')];
    return getComputedStyle(list).justifyContent==='center' &&
      list.scrollWidth<=list.clientWidth+1 && buttons.every(button=>button.offsetHeight>=38) &&
      buttons[0].offsetTop===buttons[1].offsetTop && buttons[1].title.endsWith('.mkv');
  })()`), 'the player tab keeps a long filename available on the same row');
  await run(`selectDemoStageTab('files');
    var stageTween=demoStage.querySelector('.lens-selection').getAnimations().find(item=>item.id==='lens-selection');
    stageTween.pause();stageTween.currentTime=100;void 0`);
  await pause(180);
  assert.ok(await run(`stageTween.playState==='paused' && !tabPaint(demoStage.querySelector('.tab-button.active')).refracting`),
    'The player and files selector moves without switching its glass fill');
  await run(`
    function ScreenStageFixture() {
      const [background,setBackground]=React.useState(false);
      return React.createElement(mod.__Stage,{
        room,stageView:{kind:'screen',memberId:'nika'},homeLabel:t('rooms.sharedFiles'),homeIcon:null,background,
        onBackground:()=>setBackground(true),onForeground:()=>setBackground(false),
        zone:React.createElement('div',{className:'dock-zone',hidden:!background,'data-stage-files':''})
      });
    }
    demoStage.className='';
    dom.flushSync(()=>demoStageRoot.render(React.createElement(ScreenStageFixture)));
    void 0;
  `);
  assert.ok(await run(`(() => {
    const viewer=demoStage.querySelector('[data-fixture-share]');
    const body=viewer.closest('.room-stage-live');
    const files=demoStage.querySelector('[data-stage-files]');
    const tabs=[...demoStage.querySelectorAll('.tab-button')];
    const top=body.getBoundingClientRect().top;
    for(let index=0;index<3;index++){
      dom.flushSync(()=>tabs[0].click());
      if(!body.hidden||files.hidden||files.getBoundingClientRect().top!==top)return false;
      dom.flushSync(()=>tabs[1].click());
      if(body.hidden||!files.hidden||body.getBoundingClientRect().top!==top||
        demoStage.querySelector('[data-fixture-share]')!==viewer)return false;
    }
    return true;
  })()`), 'switching between files and screen sharing keeps the stage level and the viewer mounted');
  await run('dom.flushSync(()=>demoStageRoot.unmount());demoStage.remove()');
  console.log('Room dock tabs: layout, reorder, keyboard focus and reversible menu dismissal passed:', output);
};
