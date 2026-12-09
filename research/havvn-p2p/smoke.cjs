const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { BLOCK_SIZE, sha256 } = require('./manifest.cjs');

const CLI = path.join(__dirname, 'cli.cjs');
const env = { ...process.env, HAVVN_SWARM_TOKEN: randomBytes(32).toString('hex') };
const running = new Set();

function launch(args) {
  const child = spawn(process.execPath, [CLI, ...args], { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  running.add(child);
  child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  const done = new Promise((resolve, reject) => {
    child.once('error', error => { running.delete(child); reject(error); });
    child.once('close', (code, signal) => { running.delete(child); resolve({ code, signal, stdout, stderr }); });
  });
  return { child, done };
}

async function command(...args) {
  const process = launch(args);
  const deadline = setTimeout(() => process.child.kill(), 30000);
  try { return await process.done; }
  finally { clearTimeout(deadline); }
}

async function run(...args) {
  const result = await command(...args);
  assert.equal(result.code, 0, `${args[0]} failed: ${result.stderr || result.signal || result.stdout}`);
  return JSON.parse(result.stdout);
}

async function start(manifest, author, directory, quota, ...maintenance) {
  const process = launch(['serve', manifest, author, directory, String(quota), ...maintenance]);
  const lines = createInterface({ input: process.child.stdout });
  const messages = [];
  const ready = new Promise((resolve, reject) => {
    lines.on('line', line => {
      try {
        const message = JSON.parse(line);
        if (messages.length === 0) resolve(message);
        messages.push(message);
      } catch (error) { reject(error); }
    });
  });
  const deadline = setTimeout(() => process.child.kill(), 10000);
  try {
    return await Promise.race([ready.then(value => ({ ...process, ...value, messages })), process.done.then(result => {
      throw new Error(`Storage server did not start: ${result.stderr || result.signal}`);
    })]);
  } finally { clearTimeout(deadline); }
}

async function stop(process) {
  process.child.kill();
  await process.done;
}

async function waitForRepair(node, after = 0) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && node.child.exitCode === null && node.child.signalCode === null) {
    const report = node.messages.slice(after).find(message =>
      message.event === 'replication' && message.writes > 0 && message.status === 'protected');
    if (report) return report;
    await delay(50);
  }
  assert.fail(`Automatic repair did not complete: ${JSON.stringify(node.messages.slice(after))}`);
}

async function exerciseAutomatic(work, manifest, published, authorStore, original, blocks) {
  const author = await start(manifest, published.author, authorStore, 0);
  const startStore = (index, ...maintenance) => start(manifest, published.author,
    path.join(work, `automatic-${index}`), original.length, ...maintenance);
  const [first, second] = await Promise.all([startStore(1), startStore(2)]);
  const owner = await startStore(3, author.peer, [first.peer, second.peer].join(','), '2', '250');
  const storage = [first.peer, second.peer, owner.peer].join(',');
  const seeded = await waitForRepair(owner);
  assert.equal(seeded.writes, blocks.length * 2);
  assert.ok(seeded.peers.every(node => node.blocks < blocks.length));

  await stop(author);
  const after = owner.messages.length;
  await stop(first);
  const restored = await waitForRepair(owner, after);
  assert.equal(restored.writes, seeded.peers.find(node => node.peer === first.peer).blocks);
  assert.equal(restored.missing, 0);
  assert.equal(restored.underReplicated, 0);
  assert.deepEqual(restored.peers.map(node => node.peer).sort(), [second.peer, owner.peer].sort());
  assert.ok(restored.peers.every(node => node.blocks === blocks.length));

  await stop(owner);
  const remaining = await run('status', manifest, published.author, author.peer, storage, '2');
  assert.equal(remaining.status, 'available');
  assert.equal(remaining.missing, 0);
  assert.equal(remaining.underReplicated, blocks.length);
  assert.deepEqual(remaining.peers, [{ peer: second.peer, blocks: blocks.length }]);
  const destination = path.join(work, 'received-after-automatic-repair.bin');
  const received = await run('download', manifest, published.author, second.peer, destination);
  assert.equal(received.fileHash, published.fileHash);
  assert.deepEqual(await fs.readFile(destination), original);
  await stop(second);

  return {
    initialBlocksByStorageNode: seeded.peers.map(node => node.blocks),
    blocksRepairedAfterFirstStorageStopped: restored.writes,
    statusAfterRepair: restored.status,
    statusAfterSecondStorageStopped: remaining.status,
    blocksServedByLastStorage: received.used[second.peer],
    receivedSha256: received.fileHash,
  };
}

async function main() {
  const artifacts = path.resolve(__dirname, '../../artifacts');
  await fs.mkdir(artifacts, { recursive: true });
  const work = await fs.mkdtemp(path.join(artifacts, 'havvn-p2p-'));
  const input = path.join(work, 'original.bin');
  const manifest = path.join(work, 'publication.hvsh');
  const original = randomBytes(BLOCK_SIZE * 18 + 111);
  await fs.writeFile(input, original);
  const authorStore = path.join(work, 'author');
  const published = await run('publish', input, manifest, authorStore);
  const legacyManifest = path.join(work, 'publication.havvn');
  await fs.copyFile(manifest, legacyManifest);
  const { blocks } = JSON.parse(await fs.readFile(manifest, 'utf8'));
  assert.equal(published.fileHash, sha256(original));
  assert.equal(new Set(blocks).size, blocks.length);
  const author = await start(manifest, published.author, authorStore, 0);
  const storePaths = Array.from({ length: 3 }, (_, index) => path.join(work, `storage-${index + 1}`));
  const stores = await Promise.all(storePaths.map(dir => start(manifest, published.author, dir, BLOCK_SIZE * 14)));
  assert.equal(new Set([author, ...stores].map(node => node.pid)).size, 4);
  const storagePeers = stores.map(node => node.peer).join(',');

  const seedOnly = await run('status', manifest, published.author, author.peer, storagePeers, '2');
  assert.equal(seedOnly.status, 'available');
  assert.equal(seedOnly.missing, 0);
  assert.equal(seedOnly.underReplicated, blocks.length);
  const plan = await run('replicate', manifest, published.author, author.peer, storagePeers, '2');
  assert.equal(plan.writes, blocks.length * 2);
  assert.equal(plan.underReplicated, 0);
  assert.equal(plan.status, 'protected');
  const repeated = await run('replicate', manifest, published.author, author.peer, storagePeers, '2');
  assert.equal(repeated.writes, 0);
  const initial = await run('status', manifest, published.author, storagePeers);
  assert.ok(blocks.every(hash => initial.filter(node => node.hashes.includes(hash)).length === 2));
  assert.ok(initial.every(node => node.hashes.length < blocks.length));

  const poisonedHash = initial[0].hashes[0];
  const poisonedPath = path.join(storePaths[0], poisonedHash);
  const corrupted = await fs.readFile(poisonedPath);
  corrupted[0] ^= 0xff;
  const headers = { authorization: `Bearer ${env.HAVVN_SWARM_TOKEN}`, 'x-havvn-publication': published.id };
  const rejected = await fetch(stores[0].peer + `/v1/blocks/${poisonedHash}`, { method: 'PUT', headers, body: corrupted });
  assert.equal(rejected.status, 422);
  const unauthenticated = await fetch(stores[0].peer + '/v1/availability');
  assert.equal(unauthenticated.status, 403);

  await stop(author);
  await fs.writeFile(poisonedPath, corrupted);
  const damaged = await run('status', manifest, published.author, storagePeers);
  assert.equal(damaged.filter(node => node.hashes.includes(poisonedHash)).length, 1);
  const repaired = await run('replicate', manifest, published.author, '', storagePeers, '2');
  assert.equal(repaired.writes, 1);
  assert.equal(repaired.underReplicated, 0);

  await stop(stores[0]);
  const reachable = await run('status', manifest, published.author, [author, ...stores].map(node => node.peer).join(','));
  assert.deepEqual(reachable.map(node => node.peer), stores.slice(1).map(node => node.peer));
  assert.ok(blocks.every(hash => reachable.some(node => node.hashes.includes(hash))));
  assert.ok(reachable.every(node => node.hashes.length < blocks.length));

  const received = path.join(work, 'received.bin');
  const args = ['download', manifest, published.author, reachable.map(node => node.peer).join(','), received];
  const recipient = launch(args);
  const deadline = setTimeout(() => recipient.child.kill(), 30000);
  const result = await recipient.done.finally(() => clearTimeout(deadline));
  assert.equal(result.code, 0, result.stderr);
  const transfer = JSON.parse(result.stdout);
  assert.equal(new Set([author, ...stores, { pid: recipient.child.pid }].map(node => node.pid)).size, 5);
  assert.equal(transfer.fileHash, published.fileHash);
  assert.deepEqual(await fs.readFile(received), original);
  assert.equal(Object.keys(transfer.used).length, 2);

  let corruptedReplies = 0;
  const faultyPeer = createServer((request, res) => {
    if (request.url === '/v1/availability') return res.end(JSON.stringify({ hashes: [poisonedHash], remaining: 0 }));
    corruptedReplies++;
    res.end(corrupted);
  });
  await new Promise((resolve, reject) => faultyPeer.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const peers = [`http://127.0.0.1:${faultyPeer.address().port}`, ...reachable.map(node => node.peer)].join(',');
    const recovered = path.join(work, 'received-after-corrupt-reply.bin');
    await run('download', legacyManifest, published.author, peers, recovered);
    assert.equal(corruptedReplies, 1);
    assert.deepEqual(await fs.readFile(recovered), original);
  } finally {
    faultyPeer.closeAllConnections();
    await new Promise(resolve => faultyPeer.close(resolve));
  }

  const missing = path.join(work, 'must-not-exist.bin');
  const uncovered = await run('status', manifest, published.author, '', reachable[0].peer, '1');
  assert.equal(uncovered.status, 'unavailable');
  assert.equal(uncovered.missing, blocks.length - reachable[0].hashes.length);
  const incomplete = await command('download', manifest, published.author, reachable[0].peer, missing);
  assert.equal(incomplete.code, 1);
  assert.match(incomplete.stderr, /No verified source for block/);
  await assert.rejects(fs.stat(missing), { code: 'ENOENT' });
  assert.ok(!(await fs.readdir(work)).some(name => name.endsWith('.tmp')));

  const tampered = path.join(work, 'tampered.hvsh');
  const descriptor = JSON.parse(await fs.readFile(manifest, 'utf8'));
  descriptor.name = 'tampered.bin';
  await fs.writeFile(tampered, JSON.stringify(descriptor));
  const invalid = await command('download', tampered, published.author, reachable[0].peer, missing);
  assert.equal(invalid.code, 1);
  assert.match(invalid.stderr, /Invalid manifest signature/);

  await Promise.all(stores.slice(1).map(stop));
  const automaticRepair = await exerciseAutomatic(work, manifest, published, authorStore, original, blocks);
  const report = {
    bytes: original.length, blocks: blocks.length, replicaTarget: 2,
    initialBlocksByStorageNode: initial.map(node => node.hashes.length),
    authorStopped: true, storageNodeStopped: true, repairedBlocksWithoutAuthor: repaired.writes,
    blocksDownloadedFromSurvivors: Object.values(transfer.used),
    expectedSha256: published.fileHash, receivedSha256: transfer.fileHash,
    noPartialOutput: true, corruptedPutRejected: true, recoveredFromCorruptedReply: true, tamperedManifestRejected: true,
    legacyManifestRead: true,
    automaticRepair,
  };
  await fs.writeFile(path.join(work, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(work);
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { for (const child of running) child.kill(); });
