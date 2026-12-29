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
    paint({...preset,background:'living',motion:false});
    room.name='Вечерний кинозал';
    room.members.push(
      {memberId:'nika',name:'Ника',avatarSeed:'nika',online:true,role:'member',have:[]},
      {memberId:'ilya',name:'Илья',avatarSeed:'ilya',online:false,role:'member',have:[]});
    seed(model.resetDockLayout());
    dom.flushSync(()=>tab('people').click());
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
  await checkAligned();
  await capture('room-tabs-wide', { x: 16, y: 16, width: 1168, height: 330 });
  await run("document.querySelector('.room-detail-grid').style.setProperty('--col-left','180px','important')");
  await checkAligned();
  await run("dom.flushSync(()=>tab('lan').click())");
  await checkAligned();
  const reorder = await run(`(() => {
    const strip=tab('voice').closest('.dock-tabstrip');
    const target=tab('people'), box=target.getBoundingClientRect();
    const dt=new DataTransfer();
    dt.setData(drag.DOCK_DND_TYPE,drag.encodeDockDrag({panel:'voice',zone:'left',win:'main'}));
    const at={dataTransfer:dt,bubbles:true,cancelable:true,clientX:box.right-1,clientY:box.top+box.height/2};
    strip.dispatchEvent(new DragEvent('dragover',at));
    const marker=target.dataset.dockInsert;
    dom.flushSync(()=>strip.dispatchEvent(new DragEvent('drop',at)));
    return {marker,last:current().zones.left.panels.at(-1),cleared:!document.querySelector('[data-dock-insert]')};
  })()`);
  assert.deepEqual(reorder, { marker: 'after', last: 'voice', cleared: true });
  await run(`dom.flushSync(()=>tab('lan').focus());
    dom.flushSync(()=>tab('lan').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})))`);
  assert.equal(await run(`tab('voice').getAttribute('aria-selected')==='true' && document.activeElement===tab('voice')`), true);

  await run(`seed(model.movePanel(model.resetDockLayout(),'chat','left').layout)`);
  const custom = await measure();
  assert.ok(new Set(custom.find(strip => strip.some(tab => tab.id === 'voice')).map(tab => tab.top)).size > 1,
    'Extra tabs can wrap without clipping their labels');

  win.setContentSize(432, 740);
  await run(`document.querySelector('.room-detail-grid').style.removeProperty('--col-left');theme('light');
    seed(model.resetDockLayout());dom.flushSync(()=>tab('people').click())`);
  await measure();
  await capture('room-tabs-narrow');

  await run(`
    var demoStage=document.body.appendChild(document.createElement('div'));
    demoStage.className='room-col-stage';demoStage.style.width='220px';
    var demoStageRoot=createRoot(demoStage);
    var StageTabs=load(path.join(root,'renderer/components/Tabs.tsx')).Tabs;
    dom.flushSync(()=>demoStageRoot.render(React.createElement(StageTabs,{activeTab:'watch',onTabChange:()=>{},
      tabs:[{id:'files',label:t('rooms.sharedFiles')},{id:'watch',label:'Очень длинное название видео для совместного просмотра.mkv'}]})));
    void 0;
  `);
  assert.ok(await run(`(() => {
    const list=demoStage.querySelector('.tabs-list');
    const buttons=[...list.querySelectorAll('.tab-button')];
    return getComputedStyle(list).justifyContent==='center' &&
      list.scrollWidth<=list.clientWidth+1 && buttons.every(button=>button.offsetHeight>=38) &&
      buttons[0].offsetTop===buttons[1].offsetTop && buttons[1].title.endsWith('.mkv');
  })()`), 'the player tab keeps a long filename available on the same row');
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
  console.log('Room dock tabs: aligned panels, centred labels, compact counts, reorder and keyboard focus passed:', output);
};
