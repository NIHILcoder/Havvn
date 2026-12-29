// Real room voice panel and dock with isolated settings and audio actions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function checkVoicePanel({ win, run, pause, out }) {
  await run(`
    var optics=load(path.join(root,'renderer/utils/appearance.ts'));
    var lens=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var theme=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    for (const [key,value] of Object.entries(theme.dark)) document.documentElement.style.setProperty(key,value);
    optics.paintAppearance({...lens,background:'living',motion:false});
    room.name='Вечерний кинозал';
    room.members=[
      {...room.members[0],name:'Саша'},
      {memberId:'olga',name:'Ольга Соколова',avatarSeed:'olga',online:true,have:[]},
      {memberId:'alex',name:'Александра с длинным именем профиля',avatarSeed:'alex',online:true,have:[]},
    ];
    var callers=[
      {memberId:'self',speaking:false,muted:false},
      {memberId:'olga',speaking:true,sharing:true,quality:'good',connection:'connected'},
      {memberId:'alex',speaking:false,muted:true,quality:'fair',connection:'reconnecting'},
    ];
    room.voice={inVoice:true,muted:false,deafened:false,transmitting:false,participants:callers};
    var voiceLayout=model.movePanel(model.resetDockLayout(),'voice','right').layout;
    seed(voiceLayout);dom.flushSync(()=>tab('voice').click());
    var voiceRows=(doc=document)=>[...doc.querySelectorAll('.room-voice-peer')];
    var mixer=(doc=document)=>doc.querySelector('.room-voice-pop');
    var range=(doc=document)=>mixer(doc)?.querySelector('input[type=range]');
    var setRange=(value,doc=document)=>{
      const realm=doc.defaultView,input=range(doc);
      Object.getOwnPropertyDescriptor(realm.HTMLInputElement.prototype,'value').set.call(input,String(value));
      dom.flushSync(()=>input.dispatchEvent(new realm.Event('input',{bubbles:true})));
    };
    var closeMixer=(doc=document)=>doc.activeElement.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    var voicePrefs=load(path.join(root,'renderer/utils/voicePrefs.ts'));
    voiceRows()[0].click();
  `); await pause(180);
  assert.equal(await run(`(() => {
    const trigger=voiceRows()[0], box=mixer().getBoundingClientRect(), row=trigger.getBoundingClientRect();
    return !!trigger.closest('.room-voice-person.speaking') && trigger.getAttribute('aria-controls')===mixer().id
      && document.activeElement===range() && box.right<=row.left-7 && mixer().parentNode===document.body
      && getComputedStyle(document.querySelector('.room-voice-ring')).animationName==='none';
  })()`), true, 'volume is anchored to the speaking peer and opens with the slider focused');

  await run('volumeCalls.length=0;for(let value=63;value>=42;value--)setRange(value);');
  assert.equal(await run("range().getAttribute('aria-valuetext')"), '42%');
  await run("range().dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))"); await pause(90);
  const writes = await run('volumeCalls.slice()');
  assert.ok(writes.length <= 2 && writes.length > 0, 'a burst of slider changes should coalesce');
  assert.deepEqual(writes.at(-1), ['fixture', 'olga', 0.42]);
  assert.deepEqual(await run("voicePrefs.loadPeerVoicePrefs().olga"), { volume: 42, muted: false });

  const crop = await run(`(() => {
    const dock=panel('voice').getBoundingClientRect(), box=mixer().getBoundingClientRect();
    const x=Math.max(0,Math.floor(Math.min(dock.left,box.left)-10)), y=Math.max(0,Math.floor(Math.min(dock.top,box.top)-10));
    const right=Math.min(innerWidth,Math.ceil(Math.max(dock.right,box.right)+10));
    const bottom=Math.ceil(Math.max(document.querySelector('.room-voice-people').getBoundingClientRect().bottom,box.bottom)+12);
    return {x,y,width:right-x,height:Math.min(innerHeight,bottom)-y};
  })()`);
  win.webContents.invalidate(); await pause(180);
  fs.writeFileSync(path.join(out, 'voice-peer-mixer.png'), (await win.webContents.capturePage(crop)).toPNG());

  await run("mixer().querySelector('.room-voice-pop-mute').click()"); await pause(50);
  assert.deepEqual(await run('volumeCalls.at(-1)'), ['fixture', 'olga', 0]);
  assert.equal(await run("range().value==='0'&&voiceRows()[0].textContent.includes(t('rooms.voice.peerMuted'))"), true);
  await run("mixer().querySelector('.room-voice-pop-mute').click()"); await pause(50);
  assert.deepEqual(await run('volumeCalls.at(-1)'), ['fixture', 'olga', 0.42]);
  await run('setRange(51);range().focus();closeMixer()'); await pause(50);
  assert.equal(await run('!mixer()&&document.activeElement===voiceRows()[0]'), true);
  assert.deepEqual(await run('volumeCalls.at(-1)'), ['fixture', 'olga', 0.51]);

  await run('voiceRows()[0].click()'); await pause(60);
  await run("room={...room,voice:{...room.voice,participants:[callers[0],callers[2]]}};refreshRoom();"); await pause(100);
  assert.equal(await run('!mixer() && voiceRows().length===1'), true, 'a departing participant closes the mixer');
  await run("room={...room,voice:{...room.voice,participants:callers}};refreshRoom();");
  await run("document.querySelector('.room-voice-share-badge').click()"); await pause(100);
  assert.equal(await run("!!document.querySelector('[data-fixture-share=olga]')&&!mixer()"), true, 'screen action watches the selected peer');

  await run("window.child=window.open('about:blank','voice-mixer-test');void 0"); await pause(140);
  await run(`
    child.document.head.innerHTML=document.head.innerHTML;
    for(const attr of document.documentElement.attributes)child.document.documentElement.setAttribute(attr.name,attr.value);
    popups[model.dockWindowFrameName('w1')]=child;
    seed(model.detachPanel(voiceLayout,'voice').layout);
  `); await pause(180);
  await run('voiceRows(child.document)[0].click()'); await pause(120);
  assert.equal(await run(`(() => {
    const doc=child.document, box=mixer(doc).getBoundingClientRect(), rows=voiceRows(doc);
    return !mixer() && doc.activeElement===range(doc) && range(doc).value==='51'
      && box.left>=7 && box.right<=child.innerWidth-7 && box.bottom<=child.innerHeight-7
      && rows.every(row=>row.scrollWidth<=row.clientWidth+1);
  })()`), true, 'menu fits and restores the preference in a narrow detached window');
  await run('closeMixer(child.document)'); await pause(60);
  assert.equal(await run('!mixer(child.document)&&child.document.activeElement===voiceRows(child.document)[0]'), true);
  console.log(`Voice roster, anchored mixer, local mute, flush, screen action and detached focus passed. ${writes.length} gain update(s) for 22 slider changes. Preview: ${out}`);
};
