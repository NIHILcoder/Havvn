module.exports = async function checkWorkspaceGlass({ win, run, pause, capture, check }) {
  await run(() => {
    const noSubscription = () => () => {};
    const member = { memberId: 'owner', name: 'Мира', avatarSeed: 'rings:owner', isSelf: true, online: true, role: 'owner', have: ['file-1'] };
    const room = {
      roomId: 'trip', name: 'Записи поездки', connected: true, peerCount: 0, canManage: false, code: 'test-room',
      ownerId: member.memberId, members: [member], files: Array.from({ length: 7 }, (_, index) => ({
        fileId: `file-${index + 1}`, infoHash: String(index).padStart(40, '1'),
        name: `Материалы поездки — фотографии и видео с маршрута ${index + 1}.zip`,
        size: 2_500_000, addedBy: member.memberId, addedByName: member.name, addedAt: 1,
      })),
      folders: [], history: [], chat: [], transfers: {}, autoFetch: false, upKbps: 0, downKbps: 0,
      voice: { inVoice: false, participants: [] }, lan: { available: false, active: false, isHost: false, participants: [] },
    };
    const summary = { roomId: room.roomId, name: room.name, memberCount: 1, onlineCount: 1, fileCount: room.files.length };
    const hideIpc = target => new Proxy(target, {
      get: (object, key) => key in object ? object[key] : String(key).startsWith('on') ? noSubscription : async () => ({}),
    });
    let pendingList;
    window.holdRooms = () => { pendingList = Promise.withResolvers(); };
    window.showRooms = () => { pendingList?.resolve(); pendingList = undefined; };
    window.api = hideIpc({ ...window.api, rooms: hideIpc({
      list: async () => { await pendingList?.promise; return [summary]; },
      get: async () => room,
      getProfile: async () => member,
      engineStatus: async () => ({ state: 'ready' }),
      chatDraft: async () => ({ text: '' }),
      saveChatDraft: async () => ({ ok: true }),
      voice: hideIpc({}), lan: hideIpc({}), screen: hideIpc({}),
      servers: hideIpc({ state: async () => ({ available: true, instances: [], modules: [] }) }),
      fileSync: hideIpc({ state: async () => ({ roots: [] }) }),
    }), win: hideIpc({ isMaximized: async () => false }) });
    for (const name of ['Avatar', 'Toggle', 'Tabs', 'Select', 'Modal', 'PlayerControls', 'ProfileCard']) {
      Object.assign(components, load(path.join(fixtureRoot, 'renderer/components/' + name + '.tsx')));
    }
    window.roomChunk = Promise.withResolvers();
    const RoomsPage = React.lazy(() => window.roomChunk.promise);
    mountLensWorkspace(null, RoomsPage);
    window.finishRoomChunk = () => window.roomChunk.resolve(load(path.join(fixtureRoot, 'renderer/pages/RoomsPage.tsx')));
    window.measureWorkspaceFrames = () => new Promise(resolve => {
      const frames = [];
      const next = () => {
        frames.push(workspaceFrame());
        if (frames.length < 20) requestAnimationFrame(next);
        else resolve(frames);
      };
      requestAnimationFrame(next);
    });
    window.workspaceFrame = () => {
      const main = document.querySelector('.main-content');
      const header = main?.querySelector('.page-header, .rooms-header');
      if (!header) return { backdrop: main ? getComputedStyle(main).backgroundColor : null, page: null };
      const style = getComputedStyle(header), plate = getComputedStyle(header.querySelector('.glass-refraction'));
      return {
        page: header.matches('.rooms-header') ? 'rooms' : 'downloads',
        backdrop: getComputedStyle(main).backgroundColor,
        opacity: getComputedStyle(header.querySelector('h1')).opacity,
        ink: getComputedStyle(header.querySelector('h1')).color,
        emptyFace: !header.hasAttribute('data-lens-tone') && style.backgroundImage === 'none' && style.backgroundColor === 'rgba(0, 0, 0, 0)',
        optical: header.hasAttribute('data-lens-tone'),
        density: plate.getPropertyValue('--ap-tone-density').trim(),
        glint: plate.getPropertyValue('--ap-panel-glint').trim(),
        rim: plate.boxShadow,
        control: getComputedStyle(header.querySelector('.btn-secondary')).backgroundColor,
      };
    };
  });
  const waitFor = async (label, predicate) => {
    for (let index = 0; index < 70; index++) {
      win.webContents.invalidate();
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      if (await run(predicate)) return;
      await pause(35);
    }
    check(label, false, await run('workspaceFrame()'));
  };

  const readFrames = async expression => {
    let frames, error;
    const pending = run(expression).then(result => { frames = result; }, cause => { error = cause; });
    while (!frames && !error) {
      win.webContents.invalidate();
      await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      await pause(16);
    }
    await pending;
    if (error) throw error;
    return frames;
  };

  for (const [width, height, theme, background] of [[1200, 780, 'dark', 'living'], [640, 800, 'light', 'aero']]) {
    win.setSize(width, height);
    await run(`paintTheme('${theme}'); paintLens({ background: '${background}' });`);
    await waitFor('Downloads header is ready', 'workspaceFrame().page === "downloads" && workspaceFrame().optical');
    const downloads = await run('workspaceFrame()');
    await capture(`workspace-downloads-${theme}-${width}`);
    await run('holdRooms(); window.enteringRooms = measureWorkspaceFrames(); pickPillar(1);');
    if (theme === 'dark') {
      await pause(80);
      check('Downloads stay visible during the first Rooms import', (await run('workspaceFrame()')).page === 'downloads');
      await run('finishRoomChunk();void 0');
    }
    await waitFor('Rooms header is present even with pending room IPC', 'workspaceFrame().page === "rooms" && !!document.querySelector(".rooms-page > .page-loading")');
    const entering = await readFrames('enteringRooms');
    const isStable = frame => frame.page && frame.opacity === '1' && frame.ink === downloads.ink &&
      !frame.emptyFace && frame.backdrop === downloads.backdrop;
    const unstableEntry = entering.find(frame => !isStable(frame));
    check('Downloads to Rooms keeps the same surface behind every frame', !unstableEntry, unstableEntry);
    await capture(`workspace-rooms-loading-${theme}-${width}`);
    await run('showRooms();void 0');
    await waitFor('Room details and glass finish loading', 'workspaceFrame().optical && !!document.querySelector(".room-detail-head")');
    const rooms = await run('workspaceFrame()');
    for (const key of ['backdrop', 'density', 'glint', 'rim', 'control', 'ink']) {
      check(`Matching ${key} for ${theme} at ${width}px`, rooms[key] === downloads[key], { rooms, downloads });
    }
    check('Dock slots and chat paint the same base', await run(() => {
      const faces = [...document.querySelectorAll('.dock-panel:not([hidden], .dock-panel-chat), .room-chat')]
        .filter(node => node.getClientRects().length);
      return faces.length > 1 && new Set(faces.map(node => getComputedStyle(node).background)).size === 1;
    }));
    await capture(`workspace-rooms-${theme}-${width}`);

    const frames = await readFrames('pickPillar(0); measureWorkspaceFrames()');
    const unstableReturn = frames.find(frame => !isStable(frame));
    check('Room to Downloads keeps a readable face every frame', !unstableReturn && frames.some(frame => frame.page === 'downloads'),
      unstableReturn ?? frames.at(-1));
  }
  if (process.argv.includes('--wide-panels')) {
    const { app, contentTracing } = require('electron');
    const fs = require('node:fs');
    const path = require('node:path');
    const os = require('node:os');
    const out = path.join(__dirname, '../../dist/download-layout');
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'havvn-wide-trace-'));
    const traceFile = path.join(temporary, 'workspace.json');
    const probe = process.argv.includes('--probe');
    win.showInactive();
    win.setSize(1200, 800);
    const panels = [];
    for (const mode of ['dark', 'light']) {
      await run(`paintTheme('${mode}');paintLens({background:'living',motion:true});void 0`);
      await waitFor('Wide downloads are ready', `workspaceFrame().page==='downloads' && workspaceFrame().optical`);
      await run(`window.wideDrift=document.getAnimations().find(item=>item.animationName==='ap-background-drift');
        wideDrift.pause();wideDrift.currentTime=9000;void 0`);
      await capture(`wide-${mode}-downloads`);
      await run('pickPillar(1);void 0');
      await waitFor('Wide room panels are ready', `workspaceFrame().page==='rooms' && workspaceFrame().optical && !!document.querySelector('.room-detail-head')`);
      await capture(`wide-${mode}-rooms`);
      panels.push(await run(() => {
        const plate = getComputedStyle(document.querySelector('.rooms-header > .glass-refraction'));
        const dock = getComputedStyle(document.querySelector('.dock-panel-files'));
        return { mode: document.documentElement.dataset.theme, toolbar: plate.backgroundImage,
          density: plate.getPropertyValue('--ap-tone-density').trim(), dock: dock.backgroundImage, dockFilter: dock.backdropFilter };
      }));
      if (mode === 'dark') await run('pickPillar(0);void 0');
    }
    const samples = [];
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 8, y: 8 });
    await pause(1400);
    try {
      for (const motion of [false, true, true, false, false, true]) {
        await run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift'}));
          wideDrift.currentTime=9000;wideDrift.${motion ? 'play' : 'pause'}();void 0`);
        await pause(500);
        await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame'] });
        const at = Date.now();
        const start = await run('wideDrift.currentTime');
        app.getAppMetrics();
        await pause(3000);
        const cpu = app.getAppMetrics().reduce((sum, metric) => sum + metric.cpu.percentCPUUsage, 0);
        const end = await run('wideDrift.currentTime');
        const elapsed = Date.now() - at;
        await contentTracing.stopRecording(traceFile);
        const { traceEvents } = JSON.parse(fs.readFileSync(traceFile, 'utf8'));
        const count = key => traceEvents.filter(event => event.name === key && event.ph !== 'M').length;
        const sample = { motion, elapsed, cpu: +cpu.toFixed(2), draws: count('DrawFrame'), paints: count('Paint'), driftMs: Math.round(end - start) };
        check('Wallpaper timing matches the requested sample', motion ? sample.driftMs > 2200 : sample.driftMs === 0, sample);
        samples.push(sample);
      }
    } finally {
      if (fs.existsSync(traceFile)) fs.unlinkSync(traceFile);
      fs.rmdirSync(temporary);
    }
    fs.writeFileSync(path.join(out, `${probe ? 'before-' : ''}wide-panels-performance.json`), JSON.stringify({ panels, samples }, null, 2));
    console.log('Wide room panel performance:', JSON.stringify(samples));
    check('Dock slots keep the lightweight paint path', panels.every(panel => panel.dockFilter === 'none'), panels);
    await run(`wideDrift.play();pickPillar(0);void 0`);
  }
  if (process.argv.includes('--interface-audit')) {
    const { themes, applyAuditTheme } = require('./interface-audit-theme.cjs');
    win.showInactive();
    for (const theme of themes) {
      await applyAuditTheme(run, theme);
      if (theme.profile) await waitFor('Profile video is visible', `document.documentElement.hasAttribute('data-app-video-ready')`);
      for (const width of [1200, 540, 400]) {
        win.setSize(width, 800);
        await waitFor('Downloads ready for review', 'workspaceFrame().page === "downloads" && workspaceFrame().optical');
        if (width <= 540) check(`Sidebar leaves space for ${theme.name} at ${width}px`, await run(() => {
          const sidebar = document.querySelector('.sidebar');
          const main = document.querySelector('.main-content');
          return sidebar.offsetWidth <= 64 && main.clientWidth >= innerWidth - 65 &&
            [...sidebar.querySelectorAll('button')].every(button => !!button.getAttribute('aria-label') &&
              button.getBoundingClientRect().right <= sidebar.getBoundingClientRect().right);
        }));
        await capture(`audit-${theme.name}-${width}-downloads`);
        if (width === 400) {
          const actions = await run(() => [...document.querySelectorAll('.downloads-page .page-header .page-actions button')]
            .map(button => button.getBoundingClientRect().toJSON()));
          check(`Download actions line up under ${theme.name}`, actions.length === 3 &&
            actions.every(box => Math.abs((box.top + box.bottom) - (actions[0].top + actions[0].bottom)) < 2), actions);
        }
        const frames = await readFrames('pickPillar(1); measureWorkspaceFrames()');
        check('Workspace stays painted on entry under ' + theme.name,
          frames.every(frame => frame.page && frame.opacity === '1' && !frame.emptyFace),frames.find(frame=>!frame.page || frame.opacity!=='1' || frame.emptyFace));
        await waitFor('Room details ready for review', 'workspaceFrame().page === "rooms" && !!document.querySelector(".room-detail-head")');
        await capture(`audit-${theme.name}-${width}-rooms`);
        if (width === 400) {
          const labels = await run(() => [...document.querySelectorAll('.dock-tab-label')]
            .map(label => ({ name: label.textContent, content: label.scrollWidth, visible: label.clientWidth })));
          check(`Room tabs stay readable under ${theme.name}`, labels.length >= 5 &&
            labels.every(label => label.content <= label.visible + 1), labels);
        }
        await run('pickPillar(0);void 0');
      }
    }
    win.setSize(960, 730);
    const palettes = await run(`fs.readdirSync(path.join(fixtureRoot,'themes')).filter(name=>name.endsWith('.havvn-theme.json'))`);
    for (const palette of palettes) {
      const name = palette.replace('.havvn-theme.json', '');
      for (const mode of ['dark', 'light']) {
        await applyAuditTheme(run, { name, mode, palette });
        await waitFor(`${name} ${mode} palette ready for review`, 'workspaceFrame().page === "downloads" && !workspaceFrame().emptyFace');
        await capture(`audit-palette-${name}-${mode}`);
      }
    }
    for (const [profile, mode] of [['havvn-prism', 'dark'], ['nihil-aero-biosphere', 'light']]) {
      await applyAuditTheme(run, { name: profile, profile, mode });
      await waitFor(`${profile} profile ready`, 'workspaceFrame().page === "downloads" && !workspaceFrame().emptyFace');
      await capture(`audit-profile-${profile}`);
    }
    await applyAuditTheme(run, themes[0]);
  }
  const photoPaths = process.argv.filter(argument => argument.startsWith('--contrast-photo=')).map(argument => argument.slice('--contrast-photo='.length));
  if (process.argv.includes('--bright-glass') || photoPaths.length) win.showInactive();
  const measureInk = require('./lens-ink-contrast.cjs');
  const pixels = async clip => {
    win.webContents.invalidate();
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
    await pause(120);
    return (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).crop(clip);
  };
  if (process.argv.includes('--bright-glass')) {
    const { themes, applyAuditTheme } = require('./interface-audit-theme.cjs');
    const baseline = process.argv.includes('--probe');
    win.setSize(960, 730);
    await applyAuditTheme(run, { mode: 'light', profile: 'nihil-aero-biosphere' });
    await waitFor('Biosphere Downloads are visible', `!!document.querySelector('.download-item .trow-sub > span')`);
    if (!baseline) check('Sidebar ink updates without a colour transition', await run(() =>
      [...document.querySelectorAll('.sidebar :is(.nav-subitem, .pillar-btn, .sidebar-util-btn)')]
        .every(button => !/\b(color|all)\b/.test(getComputedStyle(button).transitionProperty.replaceAll('background-color', '').replaceAll('border-color', '')))));
    await pause(500);
    await capture('biosphere-downloads');
    const sample = {};
    for (const [name, selector] of Object.entries({
      downloadName: '.download-item .trow-title', downloadSize: '.download-item .trow-sub > span:first-child',
      sidebarLabel: '.sidebar-filters .downloading .sidebar-item-label', sidebarIcon: '.sidebar-utils button svg',
    })) sample[name] = await measureInk({ run, capture: pixels, selector });
    await run('pickPillar(1);void 0');
    await waitFor('Biosphere shared files are visible', `!!document.querySelector('.room-file .room-file-sub > span')`);
    await pause(500);
    await capture('biosphere-rooms');
    if (!baseline) {
      const rim = await run(() => ({
        material: document.documentElement.dataset.material,
        panels: [...document.querySelectorAll('.dock-panel:is(.dock-panel-voice, .dock-panel-files):not([hidden])')].map(panel => ({
          before: getComputedStyle(panel, '::before').content,
          after: getComputedStyle(panel, '::after').content,
          border: parseFloat(getComputedStyle(panel).borderTopWidth),
        })),
      }));
      check('Liquid room panels have a single continuous rim', rim.material === 'liquid' && rim.panels.length === 2 &&
        rim.panels.every(panel => panel.before === 'none' && panel.after === 'none' && panel.border > 0), rim);
    }
    for (const [name, selector] of Object.entries({
      fileName: '.room-file .room-file-label', fileSize: '.room-file .room-file-sub > span:first-child',
      filesTab: '.dock-tab[data-dock-tab="files"] .dock-tab-label',
    })) sample[name] = await measureInk({ run, capture: pixels, selector });
    console.log('Biosphere contrast:', JSON.stringify(sample));
    if (!baseline) for (const [name, { ratio }] of Object.entries(sample)) {
      check(`Biosphere ${name} is readable`, ratio >= (name.endsWith('Icon') ? 3 : 4.5), sample[name]);
    }
    for (const width of [400, 460]) {
      win.setSize(width, 810);
      await waitFor('Narrow room files have settled', `innerWidth===${width} && !!document.querySelector('.room-file .room-file-label')`);
      await capture(`biosphere-rooms-${width}`);
      const room = await run(() => {
        const title = document.querySelector('.room-detail-title h2').getBoundingClientRect();
        const roomActions = document.querySelector('.room-detail-actions').getBoundingClientRect();
        const file = document.querySelector('.room-file-label');
        const rect = file.getBoundingClientRect();
        const status = file.closest('.room-file').querySelector('.room-file-status').getBoundingClientRect();
        return { width: rect.width, wraps: getComputedStyle(file).webkitLineClamp === '2',
          height: rect.height, position: status.top >= rect.bottom,
          roomName: title.width, roomActionsBelow: roomActions.top >= title.bottom };
      });
      if (!baseline) check(`Room names have room at ${width}px`, room.width >= 170 && room.wraps &&
        room.height >= 28 && room.position && room.roomName >= 180 && room.roomActionsBelow, room);
      await run('pickPillar(0);void 0');
      await waitFor('Narrow downloads have settled', `workspaceFrame().page === 'downloads' && !!document.querySelector('.download-item .trow-title')`);
      await capture(`biosphere-downloads-${width}`);
      const downloads = await run(() => [...document.querySelectorAll('.download-item-with-tail')].slice(0, 5).map(row => {
        const title = row.querySelector('.trow-title');
        const rect = title.getBoundingClientRect();
        const actions = row.querySelector('.trow-actions').getBoundingClientRect();
        return { width: rect.width, wraps: getComputedStyle(title).webkitLineClamp === '2',
          actionsBelow: actions.top >= rect.bottom, actionsFit: actions.right <= row.getBoundingClientRect().right };
      }));
      if (!baseline) check(`Download names have room at ${width}px`, downloads.length >= 4 &&
        downloads.every(row => row.width >= 175 && row.wraps && row.actionsBelow && row.actionsFit), downloads);
      await run('pickPillar(1);void 0');
    }
    await run('pickPillar(0);void 0');
    await applyAuditTheme(run, themes[0]);
    await run('window.stopAuditVideo?.(); window.stopAuditVideo=null;void 0');
    await run(`paintTheme('light');paintLens({background:'none'});void 0`);
    await waitFor('Downloads are visible without wallpaper', `workspaceFrame().page==='downloads' && workspaceFrame().optical`);
    check('Removing the wallpaper removes the readability wash and the prism', await run(() => {
      const root = document.documentElement;
      return root.dataset.appBackground === 'none' &&
        !getComputedStyle(root).getPropertyValue('--ap-reading-shade').trim() &&
        [...document.querySelectorAll('.glass-prism')].every(element => getComputedStyle(element).display === 'none');
    }));
    await capture('workspace-no-wallpaper');
  }
  if (photoPaths.length) {
    const path = require('node:path');
    for (const [index, photo] of photoPaths.entries()) {
      await run(`(async () => {
        const file=${JSON.stringify(path.resolve(photo))};
        const subtype=path.extname(file).toLowerCase()==='.png' ? 'png' : 'jpeg';
        window.contrastPhoto='data:image/'+subtype+';base64,'+fs.readFileSync(file).toString('base64');
        const image=new Image();image.src=contrastPhoto;await image.decode();
      })()`);
      for (const [theme, width] of [['dark',1200], ['light',640]]) {
        win.setSize(width, 780);
        await run(`paintTheme('${theme}'); paintLens({ background:'image',wallpaper:contrastPhoto,backgroundDim:0 });`);
        await waitFor('Photo behind Downloads', 'workspaceFrame().page === "downloads" && workspaceFrame().optical');
        await capture(`workspace-photo-${index+1}-downloads-${theme}`);
        const downloads = await measureInk({ run, capture:pixels, selector:'.downloads-page h1' });
        const downloadAction = await measureInk({ run, capture:pixels, selector:'.downloads-page .page-header .btn-secondary .btn-label' });
        const downloadSize = await measureInk({ run, capture:pixels, selector:'.download-item .trow-sub > span:first-child' });
        await run('pickPillar(1);void 0');
        await waitFor('Photo behind Rooms', 'workspaceFrame().page === "rooms" && workspaceFrame().optical && !!document.querySelector(".room-detail-head")');
        const rooms = await measureInk({ run, capture:pixels, selector:'.rooms-header h1' });
        const roomTab = await measureInk({ run, capture:pixels, selector:'.dock-tab[aria-selected="true"] .dock-tab-label' });
        const roomFileSize = await measureInk({ run, capture:pixels, selector:'.room-file .room-file-sub > span:first-child' });
        await capture(`workspace-photo-${index+1}-rooms-${theme}`);
        const sample = { photo:path.basename(photo),theme,width,downloads,downloadAction,downloadSize,rooms,roomTab,roomFileSize };
        console.log('Photo contrast:',JSON.stringify(sample));
        check('Labels stay readable on a photo without wallpaper dimming',
          [downloads,downloadAction,downloadSize,rooms,roomTab,roomFileSize].every(value=>value.ratio>=4.5),sample);
        await run('pickPillar(0);void 0');
      }
    }
    const fs = require('node:fs');
    const clip = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'havvn-contrast-')), 'bright.mp4');
    require('node:child_process').execFileSync(require('ffmpeg-static'), ['-hide_banner','-loglevel','error','-f','lavfi',
      '-i','gradients=s=960x540:r=24:d=3:c0=0xfaffff:c1=0xf8e8d0:c2=0xbbd8e8:n=3:type=linear:speed=0.16:seed=89,format=yuv420p',
      '-an','-c:v','libx264','-preset','ultrafast','-movflags','+faststart',clip],{windowsHide:true,timeout:15000});
    try {
      await run(`(async () => {
        window.contrastVideo=load(path.join(fixtureRoot,'renderer/utils/appearance-video.ts'));
        await contrastVideo.saveBackgroundVideo(new Blob([fs.readFileSync(${JSON.stringify(clip)})],{type:'video/mp4'}));
        window.stopContrastVideo=contrastVideo.installAppearanceVideo(document);
        paintTheme('dark');paintLens({background:'video',backgroundDim:0,motion:true});
      })()`);
    } finally { fs.unlinkSync(clip); }
    await waitFor('Bright wallpaper video is playing', `document.documentElement.hasAttribute('data-app-video-ready') &&
      document.querySelector('.ap-background-video')?.currentTime>.25 && workspaceFrame().page === 'downloads' && workspaceFrame().optical`);
    // Both captures must see the same decoded frame to isolate the ink.
    await run(`document.querySelector('.ap-background-video').pause();void 0`);
    const videoTitle=await measureInk({run,capture:pixels,selector:'.downloads-page h1'});
    const videoSize=await measureInk({run,capture:pixels,selector:'.download-item .trow-sub > span:first-child'});
    await capture('workspace-bright-video-downloads');
    const videoSample={videoTitle,videoSize};
    console.log('Wallpaper video contrast:',JSON.stringify(videoSample));
    check('Bright custom video keeps download labels readable', videoTitle.ratio>=4.5 && videoSize.ratio>=4.5,videoSample);
    await run(`paintTheme('light');paintLens({background:'video',backgroundDim:0,motion:true});void 0`);
    await waitFor('Light video reading surface is active', `document.documentElement.dataset.theme==='light' &&
      !!getComputedStyle(document.documentElement).getPropertyValue('--ap-reading-shade').trim() && workspaceFrame().optical`);
    await run(`document.querySelector('.ap-background-video').pause();void 0`);
    const lightTitle = await measureInk({ run, capture: pixels, selector: '.downloads-page h1' });
    const lightSize = await measureInk({ run, capture: pixels, selector: '.download-item .trow-sub > span:first-child' });
    check('Bright custom video keeps light download labels readable', lightTitle.ratio >= 4.5 && lightSize.ratio >= 4.5,
      { lightTitle, lightSize });
    console.log('Light wallpaper video contrast:', JSON.stringify({ lightTitle, lightSize }));
    await capture('workspace-bright-video-light-downloads');
    await run(`stopContrastVideo();contrastVideo.removeBackgroundVideo()`);
  }
  await run(`paintLens({ background: 'aero', quality: 'light', motion: false }); holdRooms(); pickPillar(1); showRooms();`);
  await waitFor('Lightweight Rooms header is visible', 'workspaceFrame().page === "rooms"');
  const economy = await run('workspaceFrame()');
  check('Lightweight uses the shared face without an optical filter', !economy.optical && !economy.emptyFace && economy.opacity === '1', economy);
};
