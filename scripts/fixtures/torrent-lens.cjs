// node scripts/smoke-large-file-ui.cjs --lens, after building the large-file fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ win, run, until, pause, out }) => {
  const shot = async name => {
    await pause(450);
    await until(name + ': refraction fits the resized dialog', () =>
      [...document.querySelectorAll('.um-card > .glass-refraction')].every(plate =>
        Number(plate.querySelector('feImage').getAttribute('height')) === plate.offsetHeight));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(out, name + '.png'), image.toPNG());
    assert.equal(await run(() => [...document.querySelectorAll('.um-body,.vfl,.um-foot')].every(node =>
      node.scrollWidth <= node.clientWidth + 1)), true, name + ': no horizontal overflow');
  };
  const input = (selector, value) => run(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const mount = async (kind,count=8) => {
    await win.loadFile(path.join(out,'index.html'),{search:'?lens'});
    await run(`fixture.mount('${kind}',${count})`);
    await until('Lens dialog ready', () => !!document.querySelector('.um-card[data-lens-tone]'));
  };
  win.setContentSize(1120,900);
  win.showInactive();
  await mount('add');
  const link='magnet:?xt=urn:btih:'+'a'.repeat(40)+'&dn=Polar%20Light%20%2F%20Soundtrack';
  await input('.add-downloads textarea', [link,link,'https://example.test/Expedition.torrent'].join('\n'));
  await until('Duplicates disabled',()=>document.querySelectorAll('.add-downloads-row input:disabled').length===1);
  await shot('add-torrents');
  await run(()=>{document.documentElement.dataset.theme='light';});
  win.setContentSize(400,680);
  await until('Narrow queue',()=>innerWidth===400);
  await shot('add-torrents-light');
  win.setContentSize(1120,900);
  await until('Normal width',()=>innerWidth===1120);
  await run(()=>{document.documentElement.dataset.theme='dark';});
  await run(()=>document.querySelector('.add-downloads-summary input').click());
  await until('No selection',()=>document.querySelector('.um-foot .btn-primary').disabled);
  await run(()=>document.querySelector('.add-downloads-row input').click());
  await until('Mixed selection',()=>document.querySelector('.add-downloads-summary input').indeterminate);
  await run(()=>document.querySelector('.add-downloads-summary input').click());
  await run(()=>document.querySelector('.um-foot .btn-primary').click());
  await until('Only valid unique items submitted',()=>fixture.sources.length===3);
  await mount('selector');
  await until('File list',()=>!!document.querySelector('.file-item'));
  await run(()=>document.querySelectorAll('.file-item')[1].click());
  await until('Size updated',()=>parseFloat(document.querySelector('.tfs-size-track span').style.width)<100);
  await shot('torrent-files');
  await run(()=>document.querySelector('.tfs-folder-button').click());
  await until('Folder list',()=>!!document.querySelector('.tfs-folder-option'));
  await shot('torrent-folders');
  await run(()=>[...document.querySelectorAll('.tfs-folder-option')].find(el=>el.title==='Субтитры').click());
  await until('Folder scope',()=>document.querySelectorAll('.file-item').length===2);
  await run(()=>document.querySelector('.quick-actions button').click());
  await run(()=>document.querySelector('.um-foot .btn-primary').click());
  await until('Selection outside folder intact',()=>fixture.confirmed.length===5 && fixture.confirmed.includes(7) && !fixture.confirmed.includes(9));
  await mount('controls');
  await until('Transfer readout',()=>document.querySelector('.tcm-transfer [role=progressbar]')?.ariaValueNow==='66');
  await shot('torrent-properties');
  await run(()=>document.querySelector('#tcm-tab-files').click());
  await until('Priorities',()=>!!document.querySelector('.tcm-file-row'));
  await shot('torrent-priorities');
  await input('.tcm-file-search input','субтитры');
  await until('Case-insensitive path match',()=>document.querySelectorAll('.tcm-file-row').length===2);
  await run(()=>document.querySelector('.tcm-priority-btn:last-child').click());
  await until('Filtered index retained',()=>fixture.priorities[0]===11);
  win.setContentSize(480,740);
  await until('Narrow window',()=>innerWidth===480);
  await shot('torrent-priorities-small');
  await mount('selector',10000);
  await until('Large list',()=>!!document.querySelector('.file-list.vfl--windowed [data-file-row]'));
  await run(()=>{document.querySelector('.file-list').scrollTop=1e7;});
  await until('Reached final item',()=>!!document.querySelector('[data-file-row="9999"]'));
  const rows=await run(()=>document.querySelectorAll('[data-file-row]').length);
  assert.ok(rows>0 && rows<60);
  assert.equal(await run(()=>document.querySelectorAll('[data-file-row] .glass-refraction').length),0);
  await shot('torrent-files-small');
  await until('Final item above the footer',()=>document.querySelector('[data-file-row="9999"]').getBoundingClientRect().bottom
    <= document.querySelector('.um-foot').getBoundingClientRect().top + 1);
  await run(()=>fixture.glass('full','none'));
  await until('Rim off',()=>!document.querySelector('.um-card > .glass-refraction feOffset'));
  await run(()=>fixture.glass('light','living'));
  await until('Light mode',()=>!document.querySelector('.um-card[data-lens-tone]'));
  console.log('PASS queue, folder selection, transfer summary, priority indices, light mode, 10000 files ('+rows+' mounted)');
};
