const assert = require('node:assert/strict');
const { generateKeyPairSync, randomBytes, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createSpiralAuthority } = require('./spiral-authority.cjs');
const { deriveMemberId } = require('../dist/electron/electron/sharing/room-crypto.js');
const { rollSpiralAvatars, verifySpiralProfileSeed } = require('../dist/electron/electron/services/spiral-roll.js');
const { SPIRAL_ROLL_PATH, SPIRAL_ROLL_INTERVAL_MS, spiralRequestMessage } = require('../dist/electron/shared/spiral-roll.js');

function identity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  return { pub, priv: privateKey.export({ type: 'pkcs8', format: 'pem' }), memberId: deriveMemberId(pub) };
}

async function openAuthority(privateKey, dbPath, now) {
  const { publicKey, server } = createSpiralAuthority({ privateKey, dbPath, now });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = { url: `http://127.0.0.1:${server.address().port}`, publicKey };
  return { config, close: () => new Promise(resolve => server.close(resolve)) };
}

test('issues profile-bound rolls through the application client and persists the shared cooldown', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'havvn-spiral-'));
  const key = identity();
  const owner = identity();
  const other = identity();
  const dbPath = path.join(root, 'rolls.sqlite');
  let time = Date.now();
  let issuer = await openAuthority(key.priv, dbPath, () => time);
  try {
    const calls = await Promise.all(Array.from({ length: 5 }, () => rollSpiralAvatars(owner, owner.memberId, issuer.config)));
    const issued = calls.find(batch => batch.status === 'ok');
    assert.ok(issued);
    assert.equal(calls.filter(batch => batch.status === 'ok').length, 1);
    assert.equal(new Set(issued.seeds).size, 2);
    for (const batch of calls) assert.deepEqual(batch.seeds, issued.seeds);
    const windowsPin = { ...issuer.config, publicKey: key.pub.replace(/\n/g, '\r\n') };
    assert.equal((await rollSpiralAvatars(owner, owner.memberId, windowsPin)).status, 'cooldown');

    for (const seed of issued.seeds) {
      assert.ok(seed.length <= 256, 'fits in the existing chat history seed field');
      assert.equal(verifySpiralProfileSeed(seed, owner.memberId, key.pub), true);
      assert.equal(verifySpiralProfileSeed(seed, other.memberId, key.pub), false);
      assert.equal(verifySpiralProfileSeed(seed, owner.memberId, other.pub), false);
      assert.equal(verifySpiralProfileSeed(seed.replace(/:[a-f0-9]/, match => match === ':0' ? ':1' : ':0'), owner.memberId, key.pub), false);
    }

    await issuer.close();
    issuer = await openAuthority(key.priv, dbPath, () => time);
    assert.deepEqual(await rollSpiralAvatars(owner, owner.memberId, issuer.config), {
      status: 'cooldown', seeds: issued.seeds, retryAfterMs: SPIRAL_ROLL_INTERVAL_MS,
    });
    const reformatted = owner.pub + '\n';
    const alias = await rollSpiralAvatars({ ...owner, pub: reformatted }, deriveMemberId(reformatted), issuer.config);
    assert.deepEqual(alias, { status: 'cooldown', seeds: [], retryAfterMs: SPIRAL_ROLL_INTERVAL_MS });

    const at = time + SPIRAL_ROLL_INTERVAL_MS;
    const nonce = randomBytes(16).toString('hex');
    const message = Buffer.from(spiralRequestMessage(key.pub, owner.pub, at, nonce));
    const submit = signingKey => fetch(new URL(SPIRAL_ROLL_PATH, issuer.config.url), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pub: owner.pub, at, nonce, signature: sign(null, message, signingKey).toString('base64url') }),
    });
    time = at;
    const invalid = await submit(other.priv);
    assert.equal(invalid.status, 401);
    await invalid.json();
    const fresh = await (await submit(owner.priv)).json();
    assert.equal(fresh.status, 'ok');
    assert.notDeepEqual(fresh.seeds, issued.seeds);
    time += SPIRAL_ROLL_INTERVAL_MS;
    const replay = await (await submit(owner.priv)).json();
    assert.equal(replay.status, 'cooldown');
    assert.deepEqual(replay.seeds, fresh.seeds);
  } finally {
    await issuer.close();
    fs.rmSync(root, { force: true, recursive: true });
  }
});
