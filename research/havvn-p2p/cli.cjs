const { setTimeout: delay } = require('node:timers/promises');
const { HEX_HASH, loadManifest, publish } = require('./manifest.cjs');
const { serve, inventory, replicationGroup, replicaStatus, replicate, download } = require('./swarm.cjs');

const usage = `Havvn P2P loopback prototype
  publish <file> <descriptor.hvsh> <block-directory>
  serve <descriptor.hvsh> <author-fingerprint> <block-directory> <write-quota-bytes>
        [<source-urls> <other-storage-urls> <copies> <interval-ms>]
  status <descriptor.hvsh> <author-fingerprint> <peer-urls>
  status <descriptor.hvsh> <author-fingerprint> <source-urls> <storage-urls> <copies>
  replicate <descriptor.hvsh> <author-fingerprint> <source-urls> <storage-urls> <copies>
  download <descriptor.hvsh> <author-fingerprint> <peer-urls> <output-file>

List peer URLs separated by commas. Use an empty source list for storage-only
replication. Network commands take a shared random
32-byte hex token from HAVVN_SWARM_TOKEN and accept only 127.0.0.1 endpoints.`;

function output(value) { process.stdout.write(JSON.stringify(value) + '\n'); }
const peers = list => list.split(',').filter(Boolean);

async function serveNode(set, token, [directory, quota, sources, storage, copies, interval]) {
  const automatic = sources !== undefined;
  const intervalMs = Number(interval);
  if (automatic && (!Number.isSafeInteger(intervalMs) || intervalMs < 250 || intervalMs > 3600000)) {
    throw new Error('Replication interval must be between 250 and 3600000 milliseconds');
  }
  const server = await serve(set, directory, token, Number(quota));
  const peer = `http://127.0.0.1:${server.address().port}`;
  if (!automatic) return output({ peer, pid: process.pid });

  try {
    const group = replicationGroup(peers(sources), [peer, ...peers(storage)], Number(copies));
    output({ peer, pid: process.pid });
    let previous;
    while (true) {
      const { writes, ...status } = await replicate(set, token, group);
      const current = JSON.stringify(status);
      if (writes || current !== previous) output({ event: 'replication', writes, ...status });
      previous = current;
      await delay(intervalMs);
    }
  } finally {
    server.close();
  }
}

async function main(command, args) {
  if (!command || command === '--help') { process.stdout.write(usage + '\n'); return; }
  const arity = new Map([['publish', [3]], ['serve', [4, 8]], ['status', [3, 5]], ['replicate', [5]], ['download', [4]]]);
  if (!arity.get(command)?.includes(args.length)) throw new Error(usage);
  if (command === 'publish') return output(await publish(...args));

  const token = process.env.HAVVN_SWARM_TOKEN;
  if (!token || !HEX_HASH.test(token)) throw new Error('HAVVN_SWARM_TOKEN must be 32 bytes encoded as lowercase hex');
  const [file, author, first, second, third] = args;
  const set = await loadManifest(file, author);
  switch (command) {
    case 'serve': return serveNode(set, token, args.slice(2));
    case 'status': {
      if (second !== undefined) {
        const group = replicationGroup(peers(first), peers(second), Number(third));
        return output(await replicaStatus(set, token, group));
      }
      const records = await inventory(set, token, peers(first));
      output(records.map(record => ({ ...record, hashes: [...record.hashes] })));
      break;
    }
    case 'replicate': {
      const group = replicationGroup(peers(first), peers(second), Number(third));
      const result = await replicate(set, token, group);
      output(result);
      if (result.underReplicated) process.exitCode = 1;
      break;
    }
    case 'download': output(await download(set, token, peers(first), second)); break;
  }
}

main(process.argv[2], process.argv.slice(3)).catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
