const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { collect } = require('./swarm.cjs');
const { MAX_MESSAGE, createPublicClient } = require('./public-network.cjs');
const { readWriteToken } = require('./public-service.cjs');

const usage = `Havvn public network pilot
  check <registry-origin>
  publish <registry-origin> <source-file> <share.hvsh>
  status <registry-origin> <share.hvsh>
  download <registry-origin> <share.hvsh> <destination-file>

Use an HTTPS origin. HTTP is accepted for 127.0.0.1 only.
Publishing uses HAVVN_PUBLIC_WRITE_TOKEN_FILE or HAVVN_PUBLIC_WRITE_TOKEN.
The output file must not already exist. Results are printed as JSON.`;

function output(result, ok = true) {
  console.log(JSON.stringify(result));
  if (!ok) process.exitCode = 1;
}

async function parseManifest(client, filename) {
  const file = await fs.open(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_MESSAGE) throw new Error('Choose a share manifest up to 1 MiB');
    const data = await collect(file.createReadStream({ autoClose: false }), MAX_MESSAGE);
    return client.parse(JSON.parse(data.toString('utf8')));
  } finally { await file.close(); }
}

async function publishShare(client, source, filename) {
  const target = path.resolve(filename);
  const parent = path.dirname(target);
  await fs.lstat(target).then(() => { throw new Error('Output already exists'); }, error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const token = await readWriteToken();
  const staging = await fs.mkdtemp(path.join(parent, '.havvn-pilot-'));
  if (path.dirname(path.resolve(staging)) !== parent) throw new Error('Unexpected staging directory');
  try {
    const share = await client.publish(source, staging, token);
    await fs.link(path.join(staging, 'publication.hvsh'), target);
    return { id: share.id, file: target, sha256: share.manifest.fileHash, bytes: share.manifest.size };
  } finally { await fs.rm(staging, { recursive: true, force: true }); }
}

async function main([command, registry, ...args]) {
  if (!command || command === '--help') { console.log(usage); return; }
  const parameters = new Map([['check', 0], ['publish', 2], ['status', 1], ['download', 2]]);
  if (!registry || parameters.get(command) !== args.length) throw new Error(usage);
  const client = createPublicClient(registry);
  if (command === 'check') {
    const result = await client.checkStorage();
    return output(result, result.ready);
  }
  if (command === 'publish') return output(await publishShare(client, args[0], args[1]));
  const set = await parseManifest(client, args[0]);
  if (command === 'download') return output(await client.download(set, args[1]));
  const status = await client.status(set);
  return output(status, status.status === 'protected' || status.status === 'available');
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.cause?.code ? error.message + ' (' + error.cause.code + ')' : error.message);
  process.exitCode = 1;
});
