const { createPrivateKey, createPublicKey, generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { concurrently } = require('concurrently');

async function main() {
  const port = Number(process.env.HAVVN_DEV_SPIRAL_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid HAVVN_DEV_SPIRAL_PORT');

  const directory = path.resolve(__dirname, '../.cache/spiral-dev');
  const keyFile = path.join(directory, 'issuer.pem');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    try { fs.writeFileSync(keyFile, privateKey, { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const key = createPrivateKey(fs.readFileSync(keyFile));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Invalid local SPIRAL issuer key');
  const authority = {
    HAVVN_DEV_SPIRAL_URL: `http://127.0.0.1:${port}`,
    HAVVN_DEV_SPIRAL_PUBLIC_KEY: createPublicKey(key).export({ type: 'spki', format: 'pem' }),
  };
  const { result } = concurrently([
    { command: 'npm run dev:electron', name: 'electron', env: { ...authority,
      HAVVN_DEV_SPIRAL_KEY_FILE: keyFile, HAVVN_DEV_SPIRAL_DB: path.join(directory, 'rolls.sqlite'),
    } },
    { command: 'npm run dev:renderer', name: 'renderer', env: authority },
  ], { killOthersOn: ['failure', 'success'], successCondition: 'first' });
  await result;
}

main().catch(error => {
  if (error instanceof Error) console.error('[dev]', error.message);
  process.exitCode = 1;
});
