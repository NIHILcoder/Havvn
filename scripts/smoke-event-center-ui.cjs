// Real App/EventCenter with isolated deterministic service adapters and Chromium layout.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
if (!process.versions.electron) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "havvn-event-center-"));
  const env = { ...process.env, HAVVN_EVENT_CENTER_SCRATCH: scratch };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require("node:child_process").spawn(
    require("electron"),
    [__filename, ...process.argv.slice(2)],
    { env, windowsHide: true, stdio: "inherit" },
  );
  child.on("error", (error) => {
    console.error(error);
    process.exitCode = 1;
  });
  child.on("exit", (code) => {
    process.exitCode = code ?? 1;
    const target = path.resolve(scratch);
    if (
      path.dirname(target) !== path.resolve(os.tmpdir()) ||
      !path.basename(target).startsWith("havvn-event-center-")
    )
      throw Error("Unexpected UI profile");
    fs.rmSync(target, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  });
} else {
  const { app, BrowserWindow } = require("electron"),
    root = path.resolve(__dirname, ".."),
    scratch = path.resolve(process.env.HAVVN_EVENT_CENTER_SCRATCH || "");
  if (
    path.dirname(scratch) !== path.resolve(os.tmpdir()) ||
    !path.basename(scratch).startsWith("havvn-event-center-")
  )
    throw Error("Missing UI profile");
  app.setPath("userData", path.join(scratch, "profile"));
  const benchmark = process.argv.includes("--lens-performance");
  if (!benchmark) app.disableHardwareAcceleration();
  const output = path.join(root, "dist/event-center-ui");
  fs.mkdirSync(output, { recursive: true });
  const deadline = setTimeout(() => app.exit(1), 90000);
  app
    .whenReady()
    .then(async () => {
      const settings =
        require("../dist/electron/electron/db/store.js").readSettingsImportState();
      const css =
        require("./smoke-ui-fonts.cjs")(root) +
        [
          "renderer/styles/variables.css",
          "renderer/styles/base.css",
          "renderer/styles/components.css",
          "renderer/styles/layout.css",
          "renderer/styles/appearance.css",
          "renderer/pages/DownloadsPage.css",
          "renderer/components/Modal.css",
          "renderer/components/CommandPalette.css",
          "renderer/components/EventCenter.css",
          "renderer/components/Select.css",
          "renderer/pages/DownloadViewsBar.css",
        ]
          .map((file) =>
            fs
              .readFileSync(path.join(root, file), "utf8")
              .replace(/^@import[^;]+;/gm, ""),
          )
          .join("\n");
      const html = path.join(scratch, "ui.html");
      fs.writeFileSync(
        html,
        '<html lang="ru" data-theme="dark"><meta charset="utf-8"><style>' +
          css +
          '*{animation:none!important;transition:none!important}#root{height:100vh}</style><div id="root"></div></html>',
      );
      const win = new BrowserWindow({
        show: false,
        width: 1100,
        height: 850,
        webPreferences: {
          nodeIntegration: true,
          contextIsolation: false,
          backgroundThrottling: false,
        },
      });
      const errors = [];
      win.webContents.on("console-message", (message) => {
        if (message.level === "error") {
          errors.push(message.message);
          console.error(message.message);
        }
      });
      await win.loadFile(html);
      const run = (code) => win.webContents.executeJavaScript(code),
        pause = () => new Promise((resolve) => setTimeout(resolve, 90));
      const check = async (label, code) => {
        let result = false;
        for (let i = 0; i < 40; i++) {
          result = await run(code);
          if (result) break;
          // Hidden windows need a frame to advance Web Animations and
          // IntersectionObserver, even with JS timer throttling disabled.
          if (!benchmark) await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
          await pause();
        }
        assert.ok(result, label);
        console.log("PASS " + label);
      };
      const key = (keyCode, modifiers = []) => {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      };
      const capture = async (name) => {
        const options = { stayHidden: true, stayAwake: true };
        await win.webContents.capturePage(undefined, options);
        await pause();
        const image = await win.webContents.capturePage(undefined, options);
        fs.writeFileSync(path.join(output, name + ".png"), image.toPNG());
      };
      await run(
        "var fixtureRoot=" +
          JSON.stringify(root) +
          ",settingsFixture=" +
          JSON.stringify(settings) +
          ",testEventCenter=true;\n" +
          fs.readFileSync(
            path.join(__dirname, "fixtures/command-palette-ui.cjs"),
            "utf8",
          ),
      );
      await pause();
      await pause();
      const openEvents = async () => {
        await run("commandsButton().click()");
        await check("Palette input is ready", '!!document.querySelector(".command-palette-input")');
        await run('setQuery(t("events.title"))');
        await check("Events command is selected", 'document.querySelector("[aria-selected=true][data-command-id]")?.dataset.commandId==="open-events"');
        key("Enter");
        await check(
          "Event center opens from the command registry",
          '!!document.querySelector(".event-center")',
        );
      };
      await openEvents();
      await check(
        "First page and summary are bounded",
        'document.querySelectorAll("[data-event-id]").length===40&&document.querySelector(".event-center-head").textContent.includes("3")',
      );
      await run(
        '[...document.querySelectorAll(".event-center button")].find(button=>button.textContent===t("events.more")).click()',
      );
      await check(
        "Cursor pagination loads the remaining records",
        'document.querySelectorAll("[data-event-id]").length===58',
      );
      if (benchmark) win.showInactive();
      await run(`
        var optics=load(path.join(fixtureRoot,"renderer/utils/appearance.ts"));
        var preset=load(path.join(fixtureRoot,"shared/appearance.ts")).APPEARANCE_PRESETS.lens;
        var paint=options=>optics.paintAppearance({...preset,background:'aero',motion:true,...options});
        var stopMotion=optics.installAppearanceMotion(document);
        var eventScroller=document.querySelector('.event-center-scroll');
        var aligned=selector=>{
          const track=document.querySelector(selector);
          const selected=track.querySelector('[aria-selected=true],[aria-pressed=true]');
          const plate=track.querySelector('.lens-selection');
          const r=selected.getBoundingClientRect(),p=plate.getBoundingClientRect();
          return ['top','left','width','height'].every(k=>Math.abs(p[k]-r[k])<1);
        };
        paint();void 0`);
      await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await check("58 events share two stationary optical surfaces", `
        document.querySelectorAll('.event-center-panel[data-lens-tone] > .glass-refraction feDisplacementMap').length===2 &&
        !eventScroller.querySelector('filter') && aligned('.event-center-filters')`);
      await capture("events");
      const measure = async (name, action) => {
        if (!benchmark) return;
        await pause();
        app.getAppMetrics();
        const start = Date.now();
        await run(action);
        const cpu = app.getAppMetrics().reduce((sum,m)=>sum+m.cpu.percentCPUUsage,0);
        console.log(name, {elapsed:Date.now()-start,cpuPercent: Number(cpu.toFixed(2))});
      };
      await measure("58 events / scroll", `new Promise(resolve=>{
        const distance=eventScroller.scrollHeight-eventScroller.clientHeight;
        let tick=0;
        const timer=setInterval(()=>{
          eventScroller.scrollTop=distance*(.5-.5*Math.cos(++tick*Math.PI/90));
          if(tick===180){clearInterval(timer);resolve(true)}
        },16);
      })`);
      await run("eventScroller.scrollTop=eventScroller.scrollHeight");
      await pause();
      await check("The optical layer stays fixed as history scrolls", `
        eventScroller.scrollTop>500 && !eventScroller.querySelector('filter') &&
        document.querySelector('.event-center-history > .glass-refraction').getBoundingClientRect().top<=eventScroller.getBoundingClientRect().top`);
      await run("eventScroller.scrollTop=0;commandsButton().focus()");
      key("k", ["control"]);
      await check("Palette lens tracks the active option", `
        document.querySelectorAll('.command-palette[data-lens-tone] [role=option]').length===60 &&
        aligned('.command-palette-results') && document.activeElement.matches('.command-palette-input')`);
      key("Down");
      await check("Keyboard moves one shared indicator", `
        document.querySelector('.command-palette-results .lens-selection[data-travelling]') &&
        !document.querySelector('.command-palette-results filter')`);
      await check("Selection settles below the result", "aligned('.command-palette-results')");
      await capture("palette");
      await check("The resting palette releases the moving filter", `
        !document.querySelector('.command-palette-results .glass-refraction') &&
        !document.querySelector('.command-palette-results [data-travelling]')`);
      await measure("Palette / idle", "new Promise(resolve=>setTimeout(()=>resolve(true),2000))");
      await run(`
        var resultList = document.querySelector('.command-palette-results');
        var partialRow = document.querySelector('#command-result-2');
        resultList.scrollTop = partialRow.offsetTop + 12;
        var beforeHover = resultList.scrollTop;
        partialRow.dispatchEvent(new MouseEvent('mousemove',{bubbles:true}));
      `);
      await check("Hovering a clipped row keeps the scroll position", `
        partialRow.getAttribute('aria-selected')==='true' && aligned('.command-palette-results') &&
        beforeHover > 0 && resultList.scrollTop === beforeHover`);
      key("Home", ["control"]);
      await check("Keyboard navigation reveals the first row again", `
        resultList.scrollTop===0 && aligned('.command-palette-results')`);
      const edge = await run(`(() => {
        const plate = resultList.querySelector('.lens-selection');
        const top = () => plate.getBoundingClientRect().top;
        let maxShift = 0, stationary = 0;
        for (const key of [...Array(12).fill('ArrowDown'), ...Array(12).fill('ArrowUp')]) {
          const before = top(), scroll = resultList.scrollTop;
          dom.flushSync(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles:true})));
          const motion = plate.getAnimations().find(a => a.id === 'lens-selection');
          if (motion) { motion.pause(); motion.currentTime = 0; }
          if (resultList.scrollTop !== scroll) {
            maxShift = Math.max(maxShift, Math.abs(top() - before));
            if (!motion) stationary++;
          }
          motion?.finish();
        }
        return { maxShift, stationary };
      })()`);
      assert.ok(edge.maxShift <= 1, 'No first-frame jump when the list scrolls: ' + edge.maxShift);
      assert.ok(edge.stationary > 0, 'Scrolling a full row avoids animating stationary glass');
      await measure("60 commands / keyboard", `new Promise(resolve=>{
        let tick=0;
        const timer=setInterval(()=>{
          document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
          if(++tick===30){clearInterval(timer);resolve(true)}
        },100);
      })`);
      key("End", ["control"]);
      await check("Selection follows Ctrl+End inside a scrolled listbox", `
        document.querySelector('.command-palette-results').scrollTop>0 && aligned('.command-palette-results') &&
        document.activeElement.getAttribute('aria-activedescendant')==='command-result-59'`);
      await run(`
        document.documentElement.dataset.reduceMotion='true';
        document.querySelector('#command-result-58').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}));
      `);
      await check("Pointer selection respects reduced motion and keyboard focus", `
        document.activeElement.getAttribute('aria-activedescendant')==='command-result-58' &&
        aligned('.command-palette-results') && !document.querySelector('.command-palette-results [data-travelling]')`);
      await run("delete document.documentElement.dataset.reduceMotion;paint({background:'none'})");
      await check("Disabling wallpaper removes the rim in both views", `
        !document.querySelector('.event-center feOffset,.command-palette feOffset')`);
      await run("setQuery('___no_commands___')");
      await check("Empty query results leave no floating selection", `
        !!document.querySelector('.command-palette-empty') && !document.querySelector('.command-palette-results .lens-selection').offsetWidth`);
      await run("setQuery('');paint({quality:'light'})");
      await check("Light quality drops the history and dialog filters", `
        !document.querySelector('.event-center [data-lens-tone],.command-palette[data-lens-tone]') &&
        !document.querySelector('.command-palette-results .lens-selection').offsetWidth`);
      key("Escape");
      await check("Escape returns focus to the launcher","document.activeElement===commandsButton()");
      if (process.argv.includes("--palette-lens")) {
        assert.deepEqual(errors, []);
        await run("stopMotion();tree.unmount()");
        win.destroy();
        clearTimeout(deadline);
        console.log("PASS command-palette Lens checks");
        app.quit();
        return;
      }
      await run("paint()");
      await run(
        '[...document.querySelectorAll(".event-center button")].find(button=>button.textContent===t("events.readAll")).click()',
      );
      await check(
        "Read-all preserves active problems",
        "eventStore.summary().unread===0&&eventStore.summary().active===3",
      );
      await run(
        '[...document.querySelectorAll(".event-center-filters button")].find(button=>button.textContent===t("events.filter.problems")).click()',
      );
      await check(
        "Problem view shows active rows only",
        'document.querySelectorAll("[data-event-id]").length===3',
      );
      await check("Filter selection settles on the problems button", "aligned('.event-center-filters')");
      await run(
        'eventButton(eventRow("download-error"),"events.action.retry").click()',
      );
      await check(
        "A stale retry button is revalidated",
        '!!document.querySelector(".event-center [role=alert]")&&retryCalls===0',
      );
      await run(
        'fixtureRows.find(row=>row.id==="fixture-79").status="error";eventButton(eventRow("download-error"),"events.action.retry").click()',
      );
      await pause();
      await run(
        'eventButton(eventRow("download-error"),"events.action.retry").click()',
      );
      await check(
        "Duplicate retry stays blocked",
        'retryCalls===1&&eventButton(eventRow("download-error"),"events.action.retry").disabled',
      );
      await run("finishRetry()");
      await pause();
      await check(
        "Successful retry alone does not mark the problem solved",
        "eventStore.summary().active===3",
      );
      await run(
        'eventStore.resolve("download-error",{kind:"download",id:"fixture-79"})',
      );
      await check(
        "Source recovery removes the active problem",
        'document.querySelectorAll("[data-event-id]").length===2&&eventStore.summary().active===2',
      );
      await run(
        'roomsLive=[];eventButton(eventRow("room-disconnected"),"events.action.open").click()',
      );
      await check(
        "Removed room produces a recoverable message",
        '!eventRow("room-disconnected") && document.querySelector(".event-center [role=alert]")?.textContent.includes(t("events.actionError.missing"))',
      );
      await run(
        'eventStore.record("download-error",{kind:"download",id:"fixture-79"},{reason:"permission"})',
      );
      await pause();
      await pause();
      await run(
        'eventButton(eventRow("download-error"),"events.action.open").click()',
      );
      await check(
        "Object navigation reaches the exact virtual download",
        'document.activeElement?.dataset.downloadId==="fixture-79"',
      );
      await check(
        "Leaving the page removes its subscription",
        "eventListeners.size===1",
      );
      await openEvents();
      await run(
        'dict=JSON.parse(fs.readFileSync(path.join(fixtureRoot,"renderer/i18n/en.json"),"utf8"));document.documentElement.lang="en";fixtureSetLanguage("en");eventStore.record("settings-exported",{kind:"system"})',
      );
      await pause();
      await pause();
      await check(
        "Event codes localize in English",
        'document.querySelector(".event-center h1")?.textContent==="Events"',
      );
      win.setSize(520, 750);
      await pause();
      await check(
        "Narrow history fits without horizontal overflow",
        'document.querySelector(".event-center").scrollWidth<=innerWidth&&document.querySelector(".event-center").getBoundingClientRect().right<=innerWidth',
      );
      win.webContents.invalidate();
      await win.webContents.capturePage(undefined, {
        stayHidden: true,
        stayAwake: true,
      });
      await run(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      fs.writeFileSync(
        path.join(output, "narrow.png"),
        (
          await win.webContents.capturePage(undefined, {
            stayHidden: true,
            stayAwake: true,
          })
        ).toPNG(),
      );
      assert.deepEqual(errors, []);
      await run("stopMotion();tree.unmount()");
      win.destroy();
      clearTimeout(deadline);
      console.log(JSON.stringify({ passed: true, output }));
      app.quit();
    })
    .catch((error) => {
      console.error(error);
      clearTimeout(deadline);
      app.exit(1);
    });
}
