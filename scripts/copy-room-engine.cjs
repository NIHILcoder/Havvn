/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS build script. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const target = path.join(root, 'dist/electron/electron/sharing/room-engine.html');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(path.join(root, 'electron/sharing/room-engine.html'), target);
const network = path.join(root, 'dist/electron/electron/public-p2p');
fs.mkdirSync(network, { recursive: true });
const pilotFiles = [
  'manifest.cjs', 'swarm.cjs', 'public-network.cjs', 'public-service.cjs', 'public-pilot.cjs',
  'deploy/README.md', 'deploy/registry.env.example', 'deploy/storage.env.example', 'deploy/havvn-public@.service',
];
for (const name of pilotFiles) {
  const destination = path.join(network, name);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(root, 'research/havvn-p2p', name), destination);
}
fs.writeFileSync(path.join(network, 'pilot-files.json'), JSON.stringify(pilotFiles) + '\n');
require('./build-preload.cjs')().catch(error => { console.error(error); process.exitCode = 1; });
