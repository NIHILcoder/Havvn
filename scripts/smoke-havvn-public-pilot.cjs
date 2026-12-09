/* eslint-disable @typescript-eslint/no-require-imports -- process-level HTTPS acceptance test. */
const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const { createServer } = require('node:net');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const repo = path.resolve(__dirname, '..');
const kit = path.resolve(process.argv[2] ?? path.join(repo, 'research/havvn-p2p'));
const localOrigin = port => 'https://127.0.0.1:' + port;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function ports(count) {
  const handles = Array.from({ length: count }, () => createServer());
  try {
    await Promise.all(handles.map(server => new Promise((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve))));
    return handles.map(server => server.address().port);
  } finally { await Promise.all(handles.map(server => new Promise(resolve => server.close(resolve)))); }
}

async function until(test, label) {
  const end = Date.now() + 45000;
  do {
    if (await test()) return;
    await delay(800);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

function openssl() {
  const bundled = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git/mingw64/bin/openssl.exe');
  return process.platform === 'win32' && existsSync(bundled) ? bundled : 'openssl';
}

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('HAVVN_PUBLIC_') || key.startsWith('SSL_CERT_') ||
        ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'NODE_OPTIONS', 'NODE_USE_SYSTEM_CA',
          'NODE_USE_ENV_PROXY', 'ELECTRON_RUN_AS_NODE'].includes(key)) delete env[key];
  }
  return env;
}

async function writeConfig(filename, fields) {
  const lines = Object.entries(fields).map(([name, value]) => name + '=' + JSON.stringify(
    process.platform === 'win32' ? String(value).replaceAll('\\', '/') : String(value),
  ));
  await fs.writeFile(filename, lines.join('\n') + '\n');
}

function startService(mode, config, env) {
  const child = spawn(process.execPath, ['--env-file=' + config, path.join(kit, 'public-service.cjs'), mode], {
    env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const reader = readline.createInterface({ input: child.stdout });
  let errors = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4096); });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  const ready = new Promise((resolve, reject) => {
    reader.on('line', line => {
      try {
        const value = JSON.parse(line);
        if (value.mode === mode && value.transport === 'https') resolve(value);
      } catch { /* only the service's JSON listen event signals readiness */ }
    });
    done.then(code => reject(new Error(mode + ' exited before readiness (' + code + '): ' + errors)), reject);
  });
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await done;
    reader.close();
  }
  return { ready, stop };
}

async function call(args, env, allowFailure = false) {
  try {
    const { stdout } = await exec(process.execPath, [path.join(kit, 'public-pilot.cjs'), ...args], {
      env, windowsHide: true, timeout: 35000,
    });
    return { code: 0, json: JSON.parse(stdout) };
  } catch (error) {
    if (!allowFailure || error.code !== 1) throw error;
    return { code: error.code, stderr: error.stderr, json: error.stdout ? JSON.parse(error.stdout) : null };
  }
}

async function main() {
  const tempRoot = path.resolve(os.tmpdir());
  const scratch = await fs.mkdtemp(path.join(tempRoot, 'havvn-https-pilot-'));
  if (path.dirname(path.resolve(scratch)) !== tempRoot) throw new Error('Unexpected pilot test directory');
  const artifacts = path.join(repo, 'artifacts');
  await fs.mkdir(artifacts, { recursive: true });
  const output = await fs.mkdtemp(path.join(artifacts, 'havvn-public-pilot-'));
  console.log('Pilot evidence:', output);
  const children = [];
  const clean = cleanEnv();
  try {
    const cert = path.join(scratch, 'cert.pem');
    const key = path.join(scratch, 'key.pem');
    const token = path.join(scratch, 'write-token');
    await exec(openssl(), ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-sha256',
      '-subj', '/CN=Havvn pilot smoke', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert],
    { windowsHide: true });
    await fs.writeFile(token, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    const trusted = { ...clean, NODE_EXTRA_CA_CERTS: cert };
    const [registryPort, ...storagePorts] = await ports(4);
    const registry = localOrigin(registryPort);
    const origins = storagePorts.map(localOrigin);
    const config = async (name, port, extra) => {
      const file = path.join(scratch, name + '.env');
      await writeConfig(file, { HAVVN_PUBLIC_BIND: '127.0.0.1', HAVVN_PUBLIC_SERVICE_PORT: port,
        HAVVN_PUBLIC_DATA: path.join(scratch, name), HAVVN_PUBLIC_WRITE_TOKEN_FILE: token,
        HAVVN_PUBLIC_TLS_CERT: cert, HAVVN_PUBLIC_TLS_KEY: key, ...extra });
      return file;
    };
    const storage = await Promise.all(storagePorts.map((port, index) =>
      config('storage-' + index, port, { HAVVN_PUBLIC_QUOTA: 4 * 1024 ** 2 })));
    const catalog = await config('registry', registryPort, {
      HAVVN_PUBLIC_ORIGIN: registry, HAVVN_PUBLIC_STORAGE: origins.join(','),
    });
    const start = async (mode, file) => {
      const child = startService(mode, file, trusted);
      children.push(child);
      await Promise.race([child.ready, delay(12000, undefined, { ref: false }).then(() => { throw new Error('Service did not listen: ' + mode); })]);
      return child;
    };
    const [a, b, registryService] = await Promise.all([
      start('storage', storage[0]), start('storage', storage[1]), start('registry', catalog),
    ]);

    const rejected = await call(['check', registry], clean, true);
    assert.equal(rejected.code, 1, 'the test CA must not be trusted implicitly');
    assert.match(rejected.stderr, /SELF_SIGNED_CERT|UNABLE_TO_VERIFY|CERT_UNTRUSTED/);
    const firstCheck = (await call(['check', registry], trusted)).json;
    assert.deepEqual(firstCheck, { peers: origins, responding: origins.slice(0, 2), ready: true });

    const input = randomBytes(3 * 256 * 1024 + 97);
    const source = path.join(scratch, 'pilot.bin');
    const manifest = path.join(scratch, 'pilot.hvsh');
    await fs.writeFile(source, input);
    const published = (await call(['publish', registry, source, manifest], { ...trusted, HAVVN_PUBLIC_WRITE_TOKEN_FILE: token })).json;
    assert.equal(published.sha256, sha256(input));
    await fs.unlink(source);
    assert.equal((await call(['status', registry, manifest], trusted)).json.status, 'protected');

    await a.stop();
    const degraded = await call(['check', registry], trusted, true);
    assert.equal(degraded.code, 1);
    assert.deepEqual(degraded.json.responding, [origins[1]]);
    assert.equal((await call(['status', registry, manifest], trusted)).json.status, 'available');
    const download = async (name, origin) => {
      const target = path.join(scratch, name);
      const result = (await call(['download', registry, manifest, target], trusted)).json;
      assert.deepEqual(Object.keys(result.used), [origin]);
      assert.equal(result.fileHash, published.sha256);
      assert.deepEqual(await fs.readFile(target), input);
    };
    await download('received-after-outage.bin', origins[1]);

    const started = Date.now();
    await start('storage', storage[2]);
    await until(async () => (await call(['status', registry, manifest], trusted)).json.status === 'protected', 'restored copy');
    const repairMs = Date.now() - started;
    await b.stop();
    await registryService.stop();
    await start('registry', catalog);
    await download('received-from-c.bin', origins[2]);

    const report = { topology: 'One PC; independent Node.js processes; HTTPS loopback with an explicit test CA',
      node: process.version, kit, untrustedCertificateRejected: true, twoInitialStorageNodes: true,
      authorAndFirstStorageOffline: true, degradedStatus: 'available', automaticallyRepairedOnThirdStorage: true,
      repairMs, downloadedFromThirdStorageAfterRegistryRestart: true, bytes: input.length, sha256: published.sha256 };
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('HTTPS pilot passed:', output);
  } finally {
    await Promise.all(children.map(child => child.stop()));
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
