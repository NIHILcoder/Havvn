// Three real RoomManager/preload processes; synthetic profiles/files, loopback rendezvous.
// A <-> C signaling is deliberately dropped to exercise gossip through B.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

if (process.versions.electron) {
  const { app, safeStorage } = require('electron');
  const output = process.env.HAVVN_PEER_OUTPUT;
  assert.ok(output && process.env.TH_INSTANCE && process.env.HAVVN_ROOM_TRACKERS);
  app.setPath('userData', path.join(output, 'profile'));
  require(path.join(root, 'dist/electron/electron/app-instance.js'));
  app.disableHardwareAcceleration(); app.commandLine.appendSwitch('in-process-gpu');
  app.on('window-all-closed', () => {});
  let manager;
  async function bus(method, body) {
    const result = await fetch(process.env.HAVVN_PEER_BUS + '/' + method, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: process.env.HAVVN_PEER_TOKEN },
      body: JSON.stringify({ role: process.env.HAVVN_PEER_ROLE, ...body }),
    });
    if (!result.ok) throw new Error('Fixture controller unavailable');
    return result.json();
  }
  app.whenReady().then(async () => {
    assert.equal(safeStorage.isEncryptionAvailable(), true, 'OS protected storage is required');
    // Local fixture transport only. Production STUN/privacy policy is not changed.
    const wrapper = path.join(output, 'preload-local.cjs');
    const sharing = path.join(root, 'dist/electron/electron/sharing');
    const measure = process.env.HAVVN_PEER_MEASURE === '1';
    const useDefender = process.env.HAVVN_PEER_REAL_SCANNER === '1';
    fs.writeFileSync(wrapper, `const sharing=${JSON.stringify(sharing)}; require(sharing+'/ice-servers.js').STUN_SERVERS.length=0;
      if (!${useDefender}) require(sharing+'/room-file-safety.js').scanRoomIncomingFile=async()=> 'clean';
      if (${measure}) {
        globalThis.roomFixtureTimes = {};
        for (const [name, mod] of [['encryptFile','room-e2e'],['decryptFile','room-e2e'],['verifyRoomFile','room-file-storage']]) {
          const exports=require(sharing+'/'+mod+'.js'), fn=exports[name];
          exports[name]=async (...args)=>{ const start=performance.now(); try { return await fn(...args); } finally {
            const row=globalThis.roomFixtureTimes[name]??={count:0,ms:0}; row.count++; row.ms+=performance.now()-start;
          }};
        }
      }
      require(sharing+'/room-engine.js');`);
    const Module = require('node:module'), original = Module._load, electron = require('electron');
    class LocalWindow extends electron.BrowserWindow {
      constructor(options) {
        const engine = path.basename(options.webPreferences?.preload || '') === 'room-engine.js';
        if (engine) options.webPreferences.preload = wrapper;
        super(options);
        if (engine) this.webContents.setWebRTCIPHandlingPolicy('default_public_and_private_interfaces');
      }
    }
    Module._load = function (name, ...args) {
      if (name === 'electron') return new Proxy(electron, { get: (target, key) => key === 'BrowserWindow' ? LocalWindow : target[key] });
      return original.call(this, name, ...args);
    };
    const { RoomManager } = require(path.join(root, 'dist/electron/electron/sharing/room-manager.js'));
    Module._load = original;
    const db = require(path.join(root, 'dist/electron/electron/db/store.js'));
    const { DEFAULT_ROOM_RESOURCES } = require(path.join(root, 'dist/electron/shared/room-resources.js'));
    await db.updateSettings({ defaultDownloadDir: path.join(app.getPath('userData'), 'downloads'), shareUseTurn: false,
      ...(measure ? { roomResources: { ...DEFAULT_ROOM_RESOURCES, maxUpKbps: 0 } } : {}) });
    manager = new RoomManager();
    manager.setProfile({ name: 'Acceptance ' + process.env.HAVVN_PEER_ROLE });
    await bus('ready', { profile: app.getPath('userData'), memberId: manager.getProfile().memberId });
    let stopping = false;
    const commands = {
      create: p => manager.createRoom(p.name, p.e2e, false),
      join: p => manager.joinRoom(p.invite, false),
      state: p => manager.getRoom(p.roomId),
      leave: p => manager.leaveRoom(p.roomId, false),
      add: async p => {
        if (!measure) return manager.addFiles(p.roomId, p.paths, p.options);
        const start = performance.now(); let firstPublishedMs;
        const off = manager.onRoomUpdate((state, previous) => {
          if (state.roomId === p.roomId && state.files.length > (previous?.files.length ?? 0)) firstPublishedMs ??= performance.now() - start;
        });
        try {
          const result = await manager.addFiles(p.roomId, p.paths, p.options);
          return { ...result, elapsedMs: performance.now() - start, firstPublishedMs };
        } finally { off(); }
      },
      fetch: p => manager.fetchFile(p.roomId, p.fileId),
      approveFiles: p => manager.approveRoomFiles(p.roomId, p.fileIds),
      release: p => manager.releaseFile(p.roomId, p.fileId),
      watchTransferBytes: p => manager.win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: `(() => {
        const client = globalThis.__clients.get(${JSON.stringify(p.roomId)});
        const add = client.add;
        globalThis.roomFixtureReceived = {};
        client.add = function (...args) {
          const torrent = add.apply(this, args);
          torrent.on('download', () => { globalThis.roomFixtureReceived[torrent.infoHash] = torrent.received; });
          return torrent;
        };
      })()` }]),
      limits: p => manager.setLimits(p.roomId, p.upKbps, p.downKbps),
      autoFetch: p => manager.setAutoFetch(p.roomId, true),
      measure: async p => {
        if (!measure || !manager.win) return {};
        const [metrics] = await manager.win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: `(() => {
          const client=globalThis.__clients.get(${JSON.stringify(p.roomId)});
          const torrent=client?.torrents.find(t=>t.infoHash===${JSON.stringify(p.fileId ?? '')});
          return [{received:torrent?.received??0,times:globalThis.roomFixtureTimes,wire:globalThis.roomFixtureReceived}];
        })()` }]);
        return metrics;
      },
      chat: p => manager.sendChat(p.roomId, p.text),
      kick: p => manager.kick(p.roomId, p.memberId),
      retry: p => manager.retryConnection(p.roomId),
      diagnose: p => manager.diagnoseRoom(p.roomId),
      suspend: () => manager.suspendNetworking('vpn'),
      resume: () => manager.resumeNetworking('vpn'),
      verified: async p => {
        const file = await manager.call('verifiedFile', p);
        const localPath = typeof file === 'string' ? file : file?.localPath || file?.path;
        assert.ok(localPath, 'Engine must return verified local path');
        return { path: localPath, sha256: crypto.createHash('sha256').update(fs.readFileSync(localPath)).digest('hex') };
      },
      stop: () => { stopping = true; manager.destroy(); return true; },
    };
    while (!stopping) {
      const command = await bus('poll', {});
      if (!command.id) { await pause(50); continue; }
      try {
        if (!commands[command.command]) throw new Error('Unknown fixture command');
        const value = await commands[command.command](command.payload);
        await bus('result', { id: command.id, value });
      } catch (error) { await bus('result', { id: command.id, error: String(error.message || error) }); }
    }
    app.exit(0);
  }).catch(error => { console.error(error); manager?.destroy(); app.exit(1); });
} else {
  (async () => {
    const transferOnly = process.argv.includes('--file-transfer');
    const updateOnly = process.argv.includes('--file-update');
    const useDefender = process.argv.includes('--defender');
    const largeMiB = Number(process.argv.find(arg => arg.startsWith('--mib='))?.slice(6) ?? 128);
    if (!Number.isInteger(largeMiB) || largeMiB < 16 || largeMiB > 1024) throw Error('Transfer size must be 16–1024 MiB');
    const output = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'havvn-room-peers-'));
    if (transferOnly || updateOnly) console.log('Isolated transfer fixture:', output);
    const token = crypto.randomBytes(32).toString('hex'), queues = new Map(), pending = new Map(), ready = new Map(), children = new Map();
    let serial = 0, blockedSignals = 0;
    const rooms = {}, identities = {}, evidence = { localRendezvousOnly: true, productionTransportPolicyUnchanged: true, simulatedMalwareScan: !useDefender };
    const { Server } = await import('bittorrent-tracker');
    const tracker = new Server({ http: false, udp: false, ws: true, interval: 150000 });
    tracker.on('error', error => console.error('Fixture tracker:', error.message));
    const peerRoles = new Map();
    let batchRetryHash, droppedBatchOffer = false;
    tracker.ws.on('connection', (socket, request) => {
      const role = request.url.slice(1);
      socket.prependListener('message', data => { try { const value = JSON.parse(String(data)); if (value.peer_id) peerRoles.set(value.peer_id, role); } catch {} });
      const send = socket.send.bind(socket);
      socket.send = (data, ...args) => {
        try {
          const value = JSON.parse(String(data)), source = peerRoles.get(value.peer_id);
          if (batchRetryHash && value.info_hash === batchRetryHash) {
            if (!droppedBatchOffer && value.offer && source === 'B' && role === 'A') {
              droppedBatchOffer = true;
              console.log('Dropped the first WebRTC offer for the batch retry scenario');
              const callback = args.find(arg => typeof arg === 'function'); callback?.(); return;
            }
            // Put the periodic announce beyond the receiver's metadata deadline.
            if (role === 'B' && value.interval) return send(JSON.stringify({ ...value, interval: 120 }), ...args);
          }
          if (!updateOnly && (value.offer || value.answer) && ((source === 'A' && role === 'C') || (source === 'C' && role === 'A'))) {
            blockedSignals++; const callback = args.find(arg => typeof arg === 'function'); callback?.(); return;
          }
        } catch {}
        return send(data, ...args);
      };
    });
    await new Promise(resolve => tracker.listen(0, '127.0.0.1', resolve));
    // Reserve a rejecting endpoint instead of assuming an unused port remains free.
    const rejected = http.createServer((_req, res) => { res.writeHead(503); res.end(); });
    rejected.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'));
    await new Promise(resolve => rejected.listen(0, '127.0.0.1', resolve));
    const bus = http.createServer(async (req, res) => {
      if (req.headers.authorization !== token || req.method !== 'POST') { res.writeHead(403); res.end(); return; }
      try {
        let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 8 * 1024 * 1024) throw new Error('Fixture request too large'); }
        const value = JSON.parse(body), role = value.role;
        assert.ok(['A', 'B', 'C'].includes(role));
        let reply = {};
        if (req.url === '/ready') ready.set(role, value);
        else if (req.url === '/poll') reply = queues.get(role)?.shift() || {};
        else if (req.url === '/result') {
          const job = pending.get(value.id);
          if (job?.role === role) { pending.delete(value.id); clearTimeout(job.timer); value.error ? job.reject(new Error(role + ': ' + value.error)) : job.resolve(value.value); }
        } else throw new Error('Unknown controller route');
        res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(reply));
      } catch (error) { res.writeHead(400); res.end(JSON.stringify({ error: String(error.message) })); }
    });
    await new Promise(resolve => bus.listen(0, '127.0.0.1', resolve));
    async function wait(test, label, timeout = 40000) {
      const until = Date.now() + timeout;
      while (!await test()) { if (Date.now() > until) throw new Error('Timed out: ' + label); await pause(200); }
    }
    function command(role, command, payload = {}) {
      const id = ++serial;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('Command timeout: ' + role + '/' + command)); }, 40000);
        pending.set(id, { role, timer, resolve, reject }); queues.get(role).push({ id, command, payload });
      });
    }
    async function start(role, generation = 0) {
      ready.delete(role); queues.set(role, []);
      const env = { ...process.env, TH_INSTANCE: 'acceptance-' + role + generation,
        HAVVN_PEER_OUTPUT: output, HAVVN_PEER_ROLE: role, HAVVN_PEER_TOKEN: token,
        HAVVN_PEER_MEASURE: transferOnly || updateOnly ? '1' : '0',
        HAVVN_PEER_REAL_SCANNER: useDefender ? '1' : '0',
        HAVVN_PEER_BUS: 'http://127.0.0.1:' + bus.address().port,
        HAVVN_ROOM_TRACKERS: `ws://127.0.0.1:${tracker.http.address().port}/${role},ws://127.0.0.1:${rejected.address().port}/${role}` };
      delete env.ELECTRON_RUN_AS_NODE;
      const log = fs.openSync(path.join(output, role + generation + '.log'), 'a');
      const child = require('node:child_process').spawn(require('electron'), [__filename], { env, windowsHide: true, stdio: ['ignore', log, log] });
      fs.closeSync(log); children.set(role, child);
      let failure; child.on('error', error => failure = error); child.on('exit', code => { if (code) failure = new Error(role + ' exited ' + code + '; inspect isolated log'); });
      await wait(() => { if (failure) throw failure; return ready.has(role); }, role + ' ready');
      identities[role] = ready.get(role).memberId;
    }
    async function stop(role) {
      const child = children.get(role); if (!child || child.exitCode !== null) return;
      const exited = new Promise(resolve => child.once('exit', resolve));
      await command(role, 'stop'); await Promise.race([exited, pause(5000).then(() => { if (child.exitCode === null) child.kill(); })]);
    }
    const state = role => command(role, 'state', { roomId: rooms[role] });
    async function join(role, invite) { const value = await command(role, 'join', { invite }); rooms[role] = value.roomId; return value; }
    async function share(role, name, content) {
      const file = path.join(output, role + '-source', name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content);
      const value = await command(role, 'add', { roomId: rooms[role], paths: [file] });
      const entry = value.state.files.find(f => f.addedBy === identities[role] && f.name === name);
      assert.ok(entry); return { entry, file, sha256: crypto.createHash('sha256').update(content).digest('hex') };
    }
    async function fetchVerified(role, fixture) {
      await wait(async () => (await state(role)).files.some(f => f.fileId === fixture.entry.fileId), role + ' manifest');
      await command(role, 'fetch', { roomId: rooms[role], fileId: fixture.entry.fileId });
      await wait(async () => (await state(role)).transfers[fixture.entry.fileId]?.haveLocally === true, role + ' verified download');
      const result = await command(role, 'verified', { roomId: rooms[role], fileId: fixture.entry.fileId });
      assert.equal(result.sha256, fixture.sha256); return result;
    }
    async function measureTransfer() {
      for (const role of ['A', 'B']) await start(role);
      const encrypted = await command('A', 'create', { name: 'Transfer fixture', e2e: true });
      rooms.A = encrypted.roomId; await join('B', encrypted.invite);
      await wait(async () => (await state('A')).peerCount > 0, 'transfer peers connected');
      const source = path.join(output, 'transfer-source'); fs.mkdirSync(source);
      const big = path.join(source, 'large.bin'), chunk = Buffer.alloc(1024 * 1024), hash = crypto.createHash('sha256');
      const fd = fs.openSync(big, 'wx');
      try { for (let i = 0; i < largeMiB; i++) { crypto.randomFillSync(chunk); fs.writeFileSync(fd, chunk); hash.update(chunk); } }
      finally { fs.closeSync(fd); }
      const sha256 = hash.digest('hex');
      const added = await command('A', 'add', { roomId: rooms.A, paths: [big] });
      const { fileId } = added.state.files.find(file => file.name === path.basename(big));
      const sender = await command('A', 'measure', { roomId: rooms.A, fileId });
      console.log('Published', largeMiB, 'MiB in', Math.round(added.elapsedMs), 'ms');
      await wait(async () => (await state('B')).files.some(file => file.fileId === fileId), 'large file visible');
      await command('B', 'limits', { roomId: rooms.B, upKbps: 0, downKbps: largeMiB * 64 });
      const begin = performance.now();
      await command('B', 'fetch', { roomId: rooms.B, fileId });
      let progress;
      await wait(async () => { progress = (await state('B')).transfers[fileId]?.progress ?? 0; return progress >= 0.3; }, '30% downloaded');
      assert.ok(progress < 0.8, `Fixture finished too quickly to test resume (${progress})`);
      const beforeRestart = await command('B', 'measure', { roomId: rooms.B, fileId });
      console.log('Restarting recipient at', Math.round(progress * 100), '%');
      const interruptionMs = performance.now() - begin;
      const restart = performance.now();
      await stop('B'); await start('B');
      let resumedProgress;
      await wait(async () => { resumedProgress = (await state('B')).transfers[fileId]?.progress ?? 0; return resumedProgress >= 0.55; },
        'manual receive resumed with auto-fetch off', 90_000);
      const restartToResumeMs = performance.now() - restart;
      assert.ok(resumedProgress < 0.88, `Fixture finished too quickly to pause networking (${resumedProgress})`);
      const afterRestart = await command('B', 'measure', { roomId: rooms.B, fileId });
      const networkPause = performance.now();
      await command('B', 'suspend');
      await pause(800);
      await command('B', 'resume');
      console.log('Simulated network interruption at', Math.round(resumedProgress * 100), '%');
      await wait(async () => (await state('B')).transfers[fileId]?.haveLocally === true, 'network pause recovered', 90_000);
      const received = await command('B', 'measure', { roomId: rooms.B, fileId });
      const recoveryMs = performance.now() - networkPause;
      const bytesAfterRestart = afterRestart.received + received.received;
      console.log('Receiver completed with', bytesAfterRestart, 'network bytes after restart');
      assert.equal((await command('B', 'verified', { roomId: rooms.B, fileId })).sha256, sha256);
      assert.ok(received.received > 0 && bytesAfterRestart < largeMiB * 1024 * 1024 * 0.9, 'Receiver should request only missing pieces after restart');
      await command('B', 'limits', { roomId: rooms.B, upKbps: 0, downKbps: 0 });
      const files = Array.from({ length: 117 }, (_, index) => {
        const filename = path.join(source, `batch-${String(index).padStart(3, '0')}.bin`);
        fs.writeFileSync(filename, crypto.randomBytes(256 * 1024)); return filename;
      });
      const batchPublishStart = performance.now();
      const [batch, firstVisibleMs] = await Promise.all([
        command('A', 'add', { roomId: rooms.A, paths: files }),
        wait(async () => (await state('B')).files.some(file => file.name.startsWith('batch-')), 'first file visible at receiver')
          .then(() => performance.now() - batchPublishStart),
      ]);
      console.log('Published 117 files in', Math.round(batch.elapsedMs), 'ms');
      assert.deepEqual([batch.added, batch.failed], [117, 0]);
      const batchFiles = batch.state.files.filter(file => file.name.startsWith('batch-'));
      const retryFile = batchFiles.find(file => file.name === 'batch-083.bin');
      assert.ok(retryFile, 'Expected a file for the dropped-offer scenario');
      batchRetryHash = Buffer.from(retryFile.infoHash, 'hex').toString('latin1');
      const batchReceiveStart = performance.now();
      await wait(async () => (await state('B')).files.filter(file => file.name.startsWith('batch-')).length === 117, 'batch manifest arrived');
      await command('B', 'autoFetch', { roomId: rooms.B });
      const beforeApproval = await state('B');
      assert.ok(batchFiles.every(file => beforeApproval.transfers[file.fileId]?.phase === 'awaiting-approval'));
      await command('B', 'approveFiles', { roomId: rooms.B, fileIds: batchFiles.map(file => file.fileId) });
      await wait(async () => {
        const current = await state('B');
        for (const file of batchFiles) {
          const transfer = current.transfers[file.fileId];
          assert.notEqual(transfer?.status, 'error', `${file.name}: ${transfer?.error?.message}`);
        }
        return batchFiles.every(file => current.transfers[file.fileId]?.haveLocally === true);
      }, '117 files verified at receiver', 180_000);
      assert.ok(droppedBatchOffer, 'Fixture must drop the first WebRTC offer for one batch file');
      return { ...evidence, interruptedLargeFile: { bytes: largeMiB * 1024 * 1024, publishMs: added.elapsedMs, interruptionMs,
        restartToResumeMs, recoveryMs, progress, resumedProgress, beforeRestartWireBytes: beforeRestart.received,
        afterRestartWireBytes: bytesAfterRestart,
        senderStages: sender.times, receiverStages: received.times },
        batch: { count: 117, bytesPerFile: 256 * 1024, firstPublishedMs: batch.firstPublishedMs, firstVisibleMs,
          allPublishedMs: batch.elapsedMs, receivedAndVerifiedMs: performance.now() - batchReceiveStart, recoveredDroppedOffer: droppedBatchOffer } };
    }
    async function checkFileUpdates() {
      for (const role of ['A', 'B']) await start(role);
      const cases = [];
      for (const e2e of [false, true]) {
        const label = e2e ? 'encrypted' : 'plain';
        const room = await command('A', 'create', { name: `File updates (${label})`, e2e });
        rooms.A = room.roomId; await join('B', room.invite);
        await wait(async () => (await state('A')).peerCount > 0, `${label} update peers connected`);
        const old = crypto.randomBytes(8 * 1024 * 1024), updated = Buffer.from(old);
        crypto.randomFillSync(updated, 2 * 1024 * 1024, 128 * 1024);
        const base = await share('A', `${label}-game.bin`, old);
        const original = await fetchVerified('B', base);
        await command('B', 'watchTransferBytes', { roomId: rooms.B });
        await assert.rejects(command('B', 'add', { roomId: rooms.B, paths: [base.file], options: { updateOf: base.entry.fileId } }), /original publisher/);
        await command('A', 'release', { roomId: rooms.A, fileId: base.entry.fileId });
        fs.writeFileSync(base.file, updated);
        await command('B', 'autoFetch', { roomId: rooms.B });
        const publication = await command('A', 'add', { roomId: rooms.A, paths: [base.file], options: { updateOf: base.entry.fileId } });
        assert.deepEqual([publication.added, publication.failed], [1, 0]);
        const next = publication.state.files.find(file => file.update?.baseFileId === base.entry.fileId);
        assert.ok(next, `${label} update link was published`);
        if (e2e) {
          assert.ok(next.update.patch, 'Encrypted publication must carry a patch even after the original is edited in place');
          const publisherRoom = rooms.A;
          await stop('A'); await start('A'); rooms.A = publisherRoom;
          await wait(async () => (await state('A')).peerCount > 0, 'encrypted patch publisher reconnected');
        }
        await wait(async () => (await state('B')).files.some(file => file.fileId === next.fileId && file.update?.baseFileId === base.entry.fileId), `${label} update arrived`);
        const pending = (await state('B')).transfers[next.fileId];
        assert.equal(pending.phase, 'awaiting-approval');
        assert.deepEqual((await command('B', 'measure', { roomId: rooms.B, fileId: next.fileId })).wire, {});
        await command('B', 'fetch', { roomId: rooms.B, fileId: next.fileId });
        await wait(async () => {
          const transfer = (await state('B')).transfers[next.fileId];
          assert.notEqual(transfer?.status, 'error', transfer?.error?.message);
          assert.ok(!['scan-blocked', 'scan-unavailable'].includes(transfer?.phase), `Local safety scan: ${transfer?.phase}`);
          return transfer?.haveLocally === true;
        }, `${label} update verified`, 90_000);
        const actual = await command('B', 'verified', { roomId: rooms.B, fileId: next.fileId });
        const sha256 = crypto.createHash('sha256').update(updated).digest('hex');
        assert.equal(actual.sha256, sha256);
        assert.notEqual(actual.path, original.path);
        assert.equal(crypto.createHash('sha256').update(fs.readFileSync(original.path)).digest('hex'), base.sha256);
        const received = await command('B', 'measure', { roomId: rooms.B, fileId: next.fileId });
        const transferBytes = Object.values(received.wire).reduce((total, bytes) => total + bytes, 0);
        assert.ok(transferBytes > 0 && transferBytes < updated.length / 4, `${label} update used ${transferBytes} network bytes`);
        assert.ok((await state('B')).transfers[next.fileId].updateBytes.reused > updated.length / 2);
        if (e2e) {
          await start('C'); await join('C', room.invite);
          await wait(async () => (await state('C')).files.some(file => file.fileId === next.fileId), 'update visible without a local base');
          await stop('A');
          await command('C', 'fetch', { roomId: rooms.C, fileId: next.fileId });
          await wait(async () => (await state('C')).transfers[next.fileId]?.haveLocally === true, 'full download fallback', 60_000);
          assert.equal((await command('C', 'verified', { roomId: rooms.C, fileId: next.fileId })).sha256, sha256);
          assert.equal((await state('C')).transfers[next.fileId].updateBytes, undefined);
        }
        cases.push({ mode: label, fullBytes: updated.length, transferredBytes: transferBytes, publisherRestart: e2e, sha256Verified: true });
        console.log(`${label} update verified with ${transferBytes} network bytes of ${updated.length}`);
      }
      return { ...evidence, cases };
    }
    const deadline = setTimeout(() => { console.error('Peer acceptance deadline:', output); for (const child of children.values()) child.kill(); process.exitCode = 1; }, 600000);
    try {
      if (updateOnly) {
        const result = await checkFileUpdates();
        fs.writeFileSync(path.join(output, 'file-update.json'), JSON.stringify(result, null, 2));
        console.log(JSON.stringify(result)); console.log('Isolated evidence:', output); return;
      }
      if (transferOnly) {
        const transferEvidence = await measureTransfer();
        fs.writeFileSync(path.join(output, 'file-transfer.json'), JSON.stringify(transferEvidence, null, 2));
        console.log(JSON.stringify(transferEvidence)); console.log('Isolated evidence:', output); return;
      }
      for (const role of ['A', 'B', 'C']) await start(role);
      assert.equal(new Set([...ready.values()].map(v => v.profile)).size, 3);
      assert.equal(new Set(Object.values(identities)).size, 3); evidence.independentThInstanceProfiles = true;
      const plain = await command('A', 'create', { name: 'Synthetic plain', e2e: false }); rooms.A = plain.roomId;
      await join('B', plain.invite);
      await wait(async () => (await state('A')).peerCount > 0, 'A-B connected');
      await command('A', 'chat', { roomId: rooms.A, text: 'Before late join' });
      await join('C', plain.invite);
      await wait(async () => (await state('C')).chat.some(m => m.text === 'Before late join'), 'C signed backfill');
      await command('A', 'chat', { roomId: rooms.A, text: 'Across bridge' });
      await wait(async () => { const s = await state('C'); return s.chat.some(m => m.text === 'Across bridge') && s.members.some(m => m.memberId === identities.A && m.relayed); }, 'A-B-C relayed chat');
      assert.ok(blockedSignals > 0); evidence.actualThreeProcessRelayAndLateJoin = true;
      const a = await share('A', 'same.txt', 'Original A synthetic bytes\n');
      const c = await share('C', 'same.txt', 'Original C different synthetic bytes\n');
      const receivedA = await fetchVerified('B', a), receivedC = await fetchVerified('B', c);
      assert.notEqual(receivedA.path, receivedC.path); assert.equal(fs.readFileSync(a.file, 'utf8'), 'Original A synthetic bytes\n');
      assert.equal(fs.readFileSync(c.file, 'utf8'), 'Original C different synthetic bytes\n');
      evidence.sameNameFilesVerifiedWithoutOverwrite = true;
      const report = await command('B', 'retry', { roomId: rooms.B });
      assert.equal(JSON.stringify(report).includes(plain.invite), false); evidence.retryDiagnosticsExcludeInvite = true;
      assert.equal(report.connection.trackers.configured, 2);
      assert.ok(report.connection.observations['tracker-unavailable'] > 0);
      assert.ok(report.connection.channels.identified > 0); evidence.failedTrackerDoesNotPreventReadyPeers = true;
      await command('B', 'suspend');
      await assert.rejects(command('B', 'chat', { roomId: rooms.B, text: 'Must not send' }), /suspend|paused|VPN|network/i);
      await command('B', 'resume');
      await wait(async () => (await state('B')).peerCount > 0, 'B resume'); evidence.localSuspendResumeGatesCommands = true;
      for (const role of ['A','B','C']) await command(role, 'leave', {roomId: rooms[role]});
      const encrypted = await command('A', 'create', { name: 'Synthetic encrypted', e2e: true }); rooms.A = encrypted.roomId;
      await join('B', encrypted.invite); await join('C', encrypted.invite);
      await wait(async () => (await state('A')).members.some(m => m.memberId === identities.C && m.online), 'encrypted relay topology');
      const secretFile = await share('A', 'encrypted.txt', 'Synthetic old epoch payload\n');
      await fetchVerified('B', secretFile); evidence.actualEncryptedTransfer = true;
      let invite = encrypted.invite;
      for (let rotation = 1; rotation <= 10; rotation++) {
        await command('A', 'kick', { roomId: rooms.A, memberId: identities.C });
        await wait(async () => { const s = await state('B'); if (s.invite !== invite) { invite = s.invite; return true; } return false; }, 'rotation propagation ' + rotation);
        await stop('C'); await start('C', rotation); await join('C', invite);
        await wait(async () => (await state('A')).members.some(m => m.memberId === identities.C && m.online), 'rotated peer joined ' + rotation);
        console.log('Verified real key rotation', rotation);
      }
      evidence.actualKeyRotations = 10;
      const persistedRoom = rooms.B; await stop('B'); await start('B'); rooms.B = persistedRoom;
      await wait(async () => (await state('B')).peerCount > 0, 'protected-profile restore');
      await stop('A'); await stop('C'); await start('C', 11); await join('C', invite);
      await fetchVerified('C', secretFile); evidence.ownerOfflineLateJoinOldEpochDecryptAfterRestart = true;
      evidence.blockedDirectSignals = blockedSignals;
      fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
      console.log('Room peer acceptance passed:', JSON.stringify(evidence)); console.log('Isolated evidence:', output);
    } finally {
      clearTimeout(deadline);
      for (const role of children.keys()) { try { await stop(role); } catch { children.get(role)?.kill(); } }
      for (const job of pending.values()) { clearTimeout(job.timer); job.reject(new Error('Fixture closed')); } pending.clear();
      await new Promise(resolve => tracker.close(resolve));
      await new Promise(resolve => rejected.close(resolve)); await new Promise(resolve => bus.close(resolve));
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
