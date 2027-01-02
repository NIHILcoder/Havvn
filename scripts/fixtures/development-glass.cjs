const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

module.exports = async function reviewDevelopmentGlass(contents, root) {
  const out = path.join(root, 'dist/interface-audit/live-dev');
  fs.mkdirSync(out, { recursive: true });
  const win = BrowserWindow.fromWebContents(contents);
  assert.ok(win, 'The dev renderer owns a window');
  win.showInactive();
  const run = async script => {
    try { return await contents.executeJavaScript(script); }
    catch (error) { throw new Error(`Renderer check failed: ${script}`, { cause: error }); }
  };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const wait = async (label, condition) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await run(condition)) return;
      await pause(50);
    }
    assert.fail(label);
  };
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const byText = (selector, labels) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(
    el => ${JSON.stringify(labels)}.includes(el.textContent.trim()))`;
  const clickTarget = async (target, label) => {
    await wait(`Missing ${label}`, `!!(${target})`);
    await wait(`Covered or disabled control: ${label}`, `(() => {
      const el=${target};
      el?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
      const r=el?.getBoundingClientRect();
      return !!r?.width && !el.disabled && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })()`);
    await run(`(() => { const button=${target}; button.focus({preventScroll:true}); button.click(); })()`);
  };
  const click = selector => clickTarget(query(selector), selector);
  const clickText = (selector, labels) => clickTarget(byText(selector, labels), labels.join('/'));
  const key = (key, extra = {}) => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
    ${JSON.stringify({ key, bubbles: true, cancelable: true, ...extra })}));void 0`);
  const capture = async name => {
    await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))`);
    await pause(320);
    const png = await contents.capturePage(undefined, { stayHidden: true, stayAwake: true });
    assert.ok(!png.isEmpty(), name);
    fs.writeFileSync(path.join(out, `${name}.png`), png.toPNG());
  };
  const checkField = async (selector, composite = false) => {
    await wait(`Missing field ${selector}`, `!!${query(selector)}`);
    const appearance = await run(`(() => {
      const field = ${query(selector)};
      const input = ${composite} ? field.querySelector('input,textarea') : field;
      const swatch = document.body.appendChild(document.createElement('span'));
      swatch.style.backgroundColor = 'var(--ap-field-face)';
      const expected = getComputedStyle(swatch).backgroundColor;
      swatch.remove();
      input.focus();
      const surface = getComputedStyle(field), inner = getComputedStyle(input);
      return {
        tinted: surface.backgroundColor === expected,
        rounded: parseFloat(surface.borderTopLeftRadius) >= 12,
        numberOfRings: Number(surface.outlineStyle !== 'none') + Number(${composite} && inner.outlineStyle !== 'none'),
        focusVisible: input.matches(':focus-visible'),
        innerClear: !${composite} || inner.backgroundColor === 'rgba(0, 0, 0, 0)',
        blur: surface.backdropFilter,
      };
    })()`);
    assert.deepEqual(appearance, {
      tinted: true, rounded: true, numberOfRings: 1, focusVisible: true, innerClear: true, blur: 'none',
    }, selector);
  };
  const ru = require(path.join(root, 'renderer/i18n/ru.json'));
  const en = require(path.join(root, 'renderer/i18n/en.json'));
  const labels = name => [ru[name], en[name]];
  const accessible = (selector, name) => `${selector}:is(${labels(name).map(label => `[aria-label=${JSON.stringify(label)}]`).join(',')})`;
  const row = name => `.stg-row:is(${labels(name).map(label => `[data-setting-label=${JSON.stringify(label)}]`).join(',')})`;
  const settings = accessible('.sidebar-utils button', 'nav.settings');
  const openEditor = () => clickText('.stg-col button', labels('settings.theme.openEditor'));
  const editorTab = name => clickText('.ted-tabs button', labels(name));
  const memory = {};
  const snapshot = name => {
    memory[name] = app.getAppMetrics().map(({type, name: processName, memory}) => ({
      role: processName || type, workingSetMiB: Math.round(memory.workingSetSize / 1024),
      privateMiB: Number.isFinite(memory.privateBytes) ? Math.round(memory.privateBytes / 1024) : null,
    }));
  };
  const layoutIssues = [];
  await wait('Downloads did not finish loading', `!!document.querySelector('.downloads-page .page-header')`);
  await pause(4500);
  snapshot('startupIdle');
  await click(settings);
  await wait('Settings did not open', `!!document.querySelector('.stg-nav-item')`);
  const visitSections = async () => {
    const sections = await run(`Array.from(document.querySelectorAll('.stg-nav-item'), button => button.textContent.trim())`);
    for (const section of sections) {
      await clickText('.stg-nav-item', [section]);
      await wait(`Wrong settings section: ${section}`, `document.querySelector('.stg-head h1')?.textContent === ${JSON.stringify(section)}`);
      const overflow = await run(`(() => {
        const pane=document.querySelector('.stg-scroll'), edge=pane.getBoundingClientRect().left+pane.clientWidth;
        if (pane.scrollWidth <= pane.clientWidth+1) return null;
        return { width: innerWidth, excess: pane.scrollWidth-pane.clientWidth, elements:
          [...pane.querySelectorAll('*')].filter(el=>el.clientWidth > 0 && el.getBoundingClientRect().right > edge+1)
            .slice(0,12).map(el=>[String(el.className), Math.round(el.getBoundingClientRect().right-edge)]) };
      })()`);
      if (overflow) layoutIssues.push({ section, ...overflow });
    }
    return sections;
  };
  const sections = await visitSections();
  const speed = `${row('settings.downSpeed')} input`;
  const setSpeed = value => run(`(() => {
    const field=${query(speed)};
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.blur();
  })()`);
  await clickText('.stg-nav-item', labels('settings.connection'));
  await wait('Speed limit did not load', `!!${query(speed)}`);
  const initialSpeed = await run(`${query(speed)}.value`);
  await setSpeed('123');
  await clickText('.stg-save-actions button', labels('settings.cancel'));
  await wait('Cancel did not restore the speed limit', `${query(speed)}.value === ${JSON.stringify(initialSpeed)}`);
  await setSpeed('321');
  await wait('Settings draft did not appear', `!!document.querySelector('.stg-save')`);
  await clickText('.stg-nav-item', labels('settings.about'));
  await run(`(() => {
    const input=document.querySelector('.stg-nav-search input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,
      document.querySelector('.stg-head h1').textContent === ${JSON.stringify(ru['settings.about'])} ? 'линза' : 'lens');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await wait('Lens settings search did not return the Theme row', `!!(${byText('.stg-nav-result > span', labels('settings.theme'))})`);
  await key('Enter');
  await wait('Appearance search did not focus the Theme row', `!!document.querySelector(${JSON.stringify(row('settings.theme') + '[data-settings-search-target]')})`);
  await click('.stg-nav-clear');
  assert.equal(await run(`document.querySelectorAll(${JSON.stringify(row('settings.theme'))}).length`), 1);
  await openEditor();
  await wait('Editor did not focus the Themes tab', `document.activeElement?.id.endsWith('-appearance')`);
  for (const mode of ['dark', 'light']) {
    await clickText('.ted-display-mode button', labels(`theme.${mode}`));
    await wait(`Switch to ${mode}`, `document.documentElement.dataset.theme === '${mode}'`);
    await capture(`theme-editor-${mode}`);
  }
  await clickText('.ted-display-mode button', labels('theme.dark'));
  const background = accessible('.ted [role="combobox"]', 'appearance.background');
  await click(background);
  await clickText('.custom-select-list [role="option"]', labels('appearance.background.living'));
  await wait('Living background was not applied', `document.documentElement.dataset.appBackground === 'living'`);
  await clickText('.ted-tabs button', labels('settings.theme.tab.appearance'));
  await key('ArrowRight');
  await wait('Keyboard navigation did not select Glass', `document.activeElement?.id.endsWith('-glass') && !!document.querySelector('.ted-glass')`);
  const material = accessible('.ted-glass [role="combobox"]', 'appearance.material');
  await click(material);
  await key('Escape');
  await wait('Esc closed the editor or failed to close the select', `!!document.querySelector('.ted-glass') && (${query(material)}).getAttribute('aria-expanded') === 'false'`);
  await clickText('.ted .ap-presets button', labels('appearance.preset.lens'));
  await editorTab('settings.theme.tab.appearance');
  assert.equal(await run(`[...document.querySelectorAll('.ted-display-mode button')].every(button => button.disabled)`), true);
  await clickText('.ted-foot button', labels('settings.theme.discard'));
  assert.equal(await run(`[...document.querySelectorAll('.ted-display-mode button')].some(button => !button.disabled)`), true);
  await editorTab('appearance.glassTab');
  await clickText('.ted .ap-presets button', labels('appearance.preset.lens'));
  await key('s', { ctrlKey: true });
  await wait('Editor did not save its own draft', `!!(${byText('.ted-foot [role="status"]', labels('settings.theme.saved'))})`);
  assert.equal(await run(`!!document.querySelector('.stg-save')`), true, 'Editor Ctrl+S submitted the unrelated settings draft');
  snapshot('themeEditorOpen');
  await key('Escape');
  await wait('Editor did not close or restore focus', `!document.querySelector('.ted') && ${JSON.stringify(labels('settings.theme.openEditor'))}.includes(document.activeElement?.textContent.trim())`);
  await wait('Lens background was not applied', `document.documentElement.dataset.material === 'lens' &&
    document.documentElement.dataset.appBackground === 'living'`);
  await clickText('.stg-save-actions button', labels('settings.saveChanges'));
  await wait('Settings draft was not saved', `!document.querySelector('.stg-save')`);
  await clickText('.stg-nav-item', labels('settings.connection'));
  await wait('The settings save did not retain the speed limit', `${query(speed)}?.value === '321'`);
  await clickText('.stg-nav-item', labels('settings.interface'));
  const compact = accessible('.stg-col [role="switch"]', 'settings.iface.compact');
  const motion = accessible('.stg-col [role="switch"]', 'settings.iface.reduceMotion');
  await click(compact);
  await wait('Density did not switch', `document.documentElement.dataset.density === 'compact'`);
  await click(motion);
  await wait('Reduced motion did not switch', `document.documentElement.dataset.reduceMotion === 'true'`);
  await click(compact);
  assert.equal(await run(`(${query(motion)}).getAttribute('aria-checked')`), 'true');
  await click(motion);
  assert.equal(await run(`!!document.querySelector('.stg-save')`), false, 'Local interface controls created a global settings draft');
  contents.debugger.attach('1.3');
  await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await checkField('.stg-nav-search input');
  contents.setZoomFactor(1.5);
  await wait('Narrow viewport did not apply', 'innerWidth <= 860');
  const narrowSections = await visitSections();
  assert.deepEqual(narrowSections, sections);
  assert.deepEqual(layoutIssues, [], JSON.stringify(layoutIssues));
  const create = accessible('.sidebar-utils button', 'nav.create');
  await click(create);
  await wait('Create Torrent did not open', `!!document.querySelector('.create-torrent-page .create-panel')`);
  assert.deepEqual(await run(`['.create-torrent-page','.create-content'].map(s=>getComputedStyle(document.querySelector(s)).backgroundColor)`),
    ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], 'The create screen covers the application wallpaper');
  assert.match(await run(`getComputedStyle(document.querySelector('.create-panel')).backgroundImage`), /linear-gradient/);
  await capture('create-torrent');
  await click('.create-torrent-page .back-button');
  await click('.pillar-switch .pillar-btn:first-child');
  await click(accessible('.titlebar button', 'commands.title'));
  await checkField('.command-palette-input');
  await capture('command-search');
  await key('Escape');
  await wait('Command palette did not close', `!document.querySelector('.command-palette-input')`);
  const more = '.downloads-page .page-header .dropdown-wrapper > button';
  await click(more);
  await wait('Download toolbar menu was not visible', `!!document.querySelector('[data-button-menu="dropdown"][data-menu-positioned]')`);
  const box = await run(`(() => {
    const r=document.querySelector('[data-button-menu="dropdown"]').getBoundingClientRect();
    return { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:innerWidth, height:innerHeight };
  })()`);
  assert.ok(box.left >= 7 && box.top >= 7 && box.right <= box.width - 7 && box.bottom <= box.height - 7, JSON.stringify(box));
  await capture('downloads-edge-menu');
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
  await wait('Download toolbar menu did not close or restore focus', `!document.querySelector('[data-button-menu="dropdown"]') &&
    document.activeElement===document.querySelector(${JSON.stringify(more)})`);
  await click('.pillar-switch .pillar-btn:nth-child(2)');
  await wait('Rooms did not open', `!!document.querySelector('.rooms-header')`);
  await capture('rooms');
  await click('.pillar-switch .pillar-btn:first-child');
  await wait('Downloads did not reopen', `!!document.querySelector('.downloads-page .page-header')`);
  await capture('downloads');
  await click(accessible('.sidebar-utils button', 'rss.title'));
  await wait('RSS did not open', `!!document.querySelector('.rss-page')`);
  await capture('rss');
  contents.setZoomFactor(1);
  await wait('Original viewport did not return', 'innerWidth > 860');
  await click(accessible('.sidebar-utils button', 'nav.search'));
  await checkField('.search-query-input', true);
  await capture('torrent-search');
  await click('.pillar-switch .pillar-btn:first-child');
  await click(accessible('.nav-subitem', 'library.title'));
  await checkField('.media-library-search label', true);
  await capture('media-library-search');
  await click(create);
  await wait('Create Torrent did not reopen', `!!document.querySelector('.create-torrent-page .create-panel')`);
  const checkCreateFields = async (selector, count) => {
    await wait('Create Torrent fields did not render', `document.querySelectorAll(${JSON.stringify(selector)}).length === ${count}`);
    const fields = await run(`(() => {
      const sample = document.createElement('span');
      sample.style.backgroundColor = 'var(--ap-workspace-control-face)';
      document.querySelector('.create-torrent-page').append(sample);
      const expected = getComputedStyle(sample).backgroundColor;
      sample.remove();
      return [...document.querySelectorAll(${JSON.stringify(selector)})].map(field => {
        const style = getComputedStyle(field);
        return style.backgroundColor === expected && style.borderTopLeftRadius === '12px' && style.backdropFilter === 'none';
      });
    })()`);
    assert.deepEqual(fields, Array(count).fill(true), 'Create Torrent text fields should share the rounded workspace tint');
  };
  await checkCreateFields('.create-torrent-page :is(.field-input, .field-textarea)', 2);
  await click('.create-torrent-page .options-tabs .tab-btn:nth-child(2)');
  await checkCreateFields('.create-torrent-page .tracker-textarea', 1);
  await click('.create-torrent-page .options-tabs .tab-btn:first-child');
  await capture('create-torrent-wide');
  await click('.create-torrent-page .back-button');
  contents.debugger.detach();
  await pause(5000);
  snapshot('afterNavigationIdle');
  await pause(25000);
  snapshot('afterThirtySecondsIdle');
  console.log('Live dev UI passed', JSON.stringify({ sections, viewport: [box.width, box.height], memory }));
  return { sections, themes: ['dark', 'light'], zoom: 1.5, viewport: [box.width, box.height], output: out, memory };
};
