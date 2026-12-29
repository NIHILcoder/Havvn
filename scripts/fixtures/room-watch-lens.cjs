// node scripts/smoke-room-playback.cjs --lens
// Two real panels in a local test layout. Sync events, messages and users are synthetic.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function checkRoomWatch({ app, win, run, wait, root }) {
  const out = path.join(root, 'dist/room-watch');
  fs.mkdirSync(out, { recursive: true });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const capture = async name => {
    await pause(380);
    fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  const sample = async (label, activeFilter) => {
    const before = await run('movie.getVideoPlaybackQuality().totalVideoFrames');
    const dropped = await run('movie.getVideoPlaybackQuality().droppedVideoFrames');
    app.getAppMetrics();
    const start = Date.now();
    await pause(2000);
    const cpu = app.getAppMetrics().reduce((sum, proc) => sum + proc.cpu.percentCPUUsage, 0);
    const elapsed = Date.now() - start;
    // The SVG definition stays mounted. Check the actual layer, CSS filter and texture.
    const [frames, lost, layer, filter, texture] = await run(`[movie.getVideoPlaybackQuality().totalVideoFrames,
      movie.getVideoPlaybackQuality().droppedVideoFrames, one('.pc > .glass-refraction').offsetWidth > 0,
      getComputedStyle(one('.pc > .glass-refraction')).backdropFilter.includes('url('),
      !!one('.pc > .glass-refraction feImage[href]')]`);
    console.log(JSON.stringify({ label, elapsed, cpu: +cpu.toFixed(2), frames: frames - before, dropped: lost - dropped, layer, filter, texture }));
    assert.ok(frames > before);
    assert.deepEqual([layer, filter, texture], Array(3).fill(activeFilter));
  };
  win.setContentSize(1270, 800);
  win.showInactive();
  await run(`
    var optics=load(path.join(root,'renderer/utils/appearance.ts'));
    var preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    var theme=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    var paint=(mode='dark',options={})=>{
      document.documentElement.dataset.theme=mode;
      for(const [k,v] of Object.entries(theme[mode]))document.documentElement.style.setProperty(k,v);
      optics.paintAppearance({...preset,background:'living',motion:true,...options});
    };
    paint();
    var stopMotion=optics.installAppearanceMotion(document);
    var one=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
    var frame=one('#root'),movie=one('#root video');
    frame.style.cssText+=';flex-direction:row;padding:16px;gap:14px;box-sizing:border-box';
    var chatHost=document.createElement('aside');
    chatHost.style.cssText='display:flex;flex-direction:column;flex:0 0 345px;container:dock / inline-size';
    document.body.append(chatHost);
    var chatView=ReactDOM.createRoot(chatHost);
    var Chat=load(path.join(root,'renderer/pages/rooms/RoomChat.tsx')).RoomChat;
    Object.assign(window.api.rooms,{subtitleList:async()=>[{key:'fixture',label:'Русский'}],chatDraft:async()=>({text:''}),saveChatDraft:async()=>({ok:true}),
      markRead:async()=>({ok:true}),typing:async()=>{},searchChat:async()=>({messages:[],edits:{}})});
    var people=['Саша','Лера','Макс'].map((name,i)=>({name,memberId:['Z','A','B'][i],isSelf:!i,
      avatarSeed:'demo-'+i,online:true,watchSync:true,have:['movie'],capabilities:['watch-v2','watch-host-v1']}));
    var messages=[[1,'На какой минуте остановились?'],[2,'На пятой. Я нашёл место у маяка.'],
      [0,'Включаю общий просмотр.'],[1,'Субтитры у всех есть?'],[2,'Да, всё работает 👍'],[0,'Отлично, тогда начинаем!']];
    room={...room,roomId:'smoke',ownerId:'Z',name:'Кинозал',connection:{channels:{identified:2}},members:people,canManage:true,chatEdits:{},chatPins:[],history:[],
      chat:messages.map(([idx,text],i)=>{const at=Date.now()-60000*(7-i);
        return {...people[idx],text,at,receivedAt:at,id:'msg-'+i}}),chatLastReadAt:Date.now()};
    files[0].name='Путешествие к маяку.mp4';
    view.render(React.createElement(exports.RoomPlayer,{room,roomId:'smoke',file:files[0],self:people[0],initialTogether:true,onClose:()=>{},theater:false,onToggleTheater:()=>{}}));
    frame.append(chatHost);
    chatView.render(React.createElement(Chat,{room,onAttachRequest:()=>{}}));
    movie.pause();movie.currentTime=5;
    var beat=(i,readiness)=>remote('beat',{...people[i],position:5,rate:1,playing:false,v:3,readiness});
    void 0`);
  await wait(`!movie.seeking && all('.room-chat-msg').length===6 && !!one('.room-watch-viewer.ready')`);
  await run(`beat(1,'ready');beat(2,'buffering');void 0`);
  await wait(`one('.room-watch-viewer.buffering') && all('.room-watcher').length===3 &&
    all('.room-chat-msg').length===6 && all('.room-glass-panel[data-lens-tone]').length===2`);
  await capture('watch');
  await run(`one('.room-viewers-toggle').click()`);
  await wait(`one('.room-viewers-toggle').ariaExpanded==='false' && one('.room-watch-readiness').offsetHeight===0`);
  assert.ok(await run(`one('.room-watch-ready-gate').offsetHeight>0 && one('.room-watch-host-choice').offsetHeight>0`));
  await run(`one('.room-viewers-toggle').click();one('.room-sub-btn').click()`);
  await wait(`one('.room-sub-pop[data-lens-tone]') && document.activeElement.matches('.room-sub-item')`);
  await capture('subtitles');
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0`);
  await wait(`!one('.room-sub-pop') && document.activeElement.matches('.room-sub-btn')`);
  await run(`one('.room-watch-ready-gate button').click();void 0`);
  await wait(`one('.room-watch-ready-gate').textContent.includes(translate('rooms.watchReady.waiting'))`);
  await run(`beat(2,'ready');void 0`);
  await wait(`one('.room-watch-ready-gate').textContent.includes(translate('rooms.watchReady.countdown').replace('{n}','3'))`);
  await capture('ready');
  await wait(`!movie.paused && calls.some(c=>c.action==='play')`);
  await run(`movie.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));void 0`);
  await sample('visible', true);
  await wait(`!movie.paused && one('.pc[data-idle]') && !one('.pc[data-lens-tone]')`);
  await sample('hidden', false);
  await run(`movie.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));one('.room-react-btn:nth-child(3)').click()`);
  await wait(`one('.pc[data-lens-tone]') && calls.some(c=>c.action==='react')`);
  await capture('reaction');
  await run(`movie.pause();chatHost.style.display='none';paint('light');movie.appendChild(document.createElement('track'));void 0`);
  win.setContentSize(416, 800);
  await capture('narrow');
  assert.ok(await run(`one('.pc').getBoundingClientRect().top>=movie.getBoundingClientRect().bottom &&
    ['.pc','.room-player-top','.room-player-main'].every(s=>one(s).scrollWidth<=one(s).clientWidth+1)`));
  await run(`movie.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));movie.play()`);
  await wait(`!movie.paused && !!one('.pc[data-lens-tone]')`);
  await sample('narrow 416px', true);
  await run(`movie.pause();void 0`);
  await run(`paint('light',{background:'none'});void 0`);
  await wait(`!one('.room-player feOffset') && !!one('.room-player-social[data-lens-tone]')`);
  await run(`paint('light',{quality:'light'});void 0`);
  await wait(`!one('.room-player [data-lens-tone]')`);
  await run('stopMotion();chatView.unmount();view.unmount()');
  console.log('PASS room lens, roster, chat, menu, playback, reactions, narrow captions and light mode', out);
};
