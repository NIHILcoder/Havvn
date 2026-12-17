// node scripts/smoke-lan-ui.cjs --lens. Only fixture addresses and invitations.
const assert = require('node:assert/strict');

module.exports = async ({win, run, capture, pause}) => {
  win.setContentSize(826, 850);
  await run(`
    var one=s=>document.querySelector(s), h=React.createElement;
    var theme=JSON.parse(fs.readFileSync(path.join(root,'themes/nihil-aero-midnight.havvn-theme.json'),'utf8'));
    var optics=load(path.join(root,'renderer/utils/appearance.ts')),preset=load(path.join(root,'shared/appearance.ts')).APPEARANCE_PRESETS.lens;
    function paint(mode) {
      document.documentElement.dataset.theme=mode;
      for(const [k,v] of Object.entries(theme[mode]))document.documentElement.style.setProperty(k,v);
      optics.paintAppearance({...preset,background:'living',motion:true});
    }
    paint('dark');
    var stopMotion=optics.installAppearanceMotion(document);
    one('.fixture-body').classList.add('dock-panel','dock-panel-lan');
    one('.fixture-body').style.maxHeight='810px';
    var host=document.createElement('div');document.body.append(host);
    var overlay=ReactDOM.createRoot(host);
    var Profile=load(path.join(root,'renderer/components/ProfileCard.tsx')).ProfileCard;
    var member={...people[1],name:'Мария',role:'owner',have:['a','b'],status:'Собираемся в 20:00',protocolVersion:1};
    function close(){overlay.render(null)}
    function profile(){flush(()=>overlay.render(h(Profile,{member,totalFiles:5,anchor:one('.room-lan-person'),onClose:close,onMuteToggle:()=>{}})))}
    var source=fs.readFileSync(path.join(root,'renderer/pages/RoomsPage.tsx'),'utf8');
    var start=source.indexOf('<Modal',source.indexOf("{dialog === 'invite' && room"));
    if(start<0)throw Error('Missing invite modal');
    var jsx=source.slice(start,source.indexOf('</Modal>',start)+8);
    var room={roomId:'demo',name:'Киновечер',topic:'Смотрим вместе в субботу',members:people,files:[{size:1024000000}],code:'DEMO-1234',invite:'fixture-full',voice:{participants:people}};
    var helpers={React,t,room,guestUrl:'https://example.invalid/test',Button,copy:value=>copies.push({value}),setDialog:close,
      formatBytes:load(path.join(root,'renderer/utils/format-helpers.ts')).formatBytes};
    for(var n of ['Identicon','Modal','Icon'])helpers[n]=load(path.join(root,'renderer/components/'+n+'.tsx'))[n];
    var Invite=new Function(...Object.keys(helpers),ts.transpileModule(
      'return function Invite(){const [revealedRoom,setRevealedRoom]=React.useState(null);return ('+jsx+')}',
      {compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(helpers));
    one('.room-lan-person').tabIndex=0;
    profile();void 0;
  `);
  await pause(500);
  await capture('lan-profile');
  await run("one('.profile-card-close').click()");
  await pause();
  assert.equal(await run("!one('.profile-card') && document.activeElement===one('.room-lan-person')"),true);
  await run('flush(()=>overlay.render(h(Invite)));void 0');
  await pause(350);
  assert.equal(await run("one('.rooms-invite-body').textContent.includes(room.code)"),false);
  await capture('invite');
  await run("one('.rooms-invite-code').click();one('.rooms-invite-reveal').click()");
  await pause();
  assert.equal(await run("copies.at(-1).value===room.code && one('.rooms-invite-code').textContent===room.code"),true);
  await run("one('.rooms-invite-reveal').click();paint('light');void 0");
  win.setContentSize(410,700);
  await pause(300);
  assert.equal(await run("!one('.rooms-invite-body').textContent.includes(room.code) && one('.rooms-invite-body').scrollWidth<=one('.rooms-invite-body').clientWidth"),true);
  await capture('invite-light');
  await run('stopMotion();overlay.unmount()');
};
