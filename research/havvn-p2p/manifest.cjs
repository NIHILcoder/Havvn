const { createHash, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } = require('node:crypto');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const BLOCK_SIZE = 256 * 1024;
const MAX_BLOCKS = 8192;
const HEX_HASH = /^[a-f0-9]{64}$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function manifestBytes(manifest) {
  const fields = ['Havvn P2P', manifest.version, manifest.name, manifest.size,
    manifest.blockSize, manifest.fileHash, manifest.blocks, manifest.authorKey];
  if (manifest.version === 2) fields.push(manifest.scope, manifest.network);
  return Buffer.from(JSON.stringify(fields));
}

function openManifest(manifest, trustedAuthor) {
  if (!manifest || ![1, 2].includes(manifest.version) ||
      (manifest.version === 2 && (manifest.scope !== 'public' || typeof manifest.network !== 'string' || !HEX_HASH.test(manifest.network))) ||
      typeof manifest.name !== 'string' || !manifest.name || manifest.name.length > 255 ||
      /[\\/\x00-\x1f]/.test(manifest.name) || manifest.blockSize !== BLOCK_SIZE ||
      !Number.isSafeInteger(manifest.size) || manifest.size < 0 || manifest.size > BLOCK_SIZE * MAX_BLOCKS ||
      !Array.isArray(manifest.blocks) || manifest.blocks.length !== Math.ceil(manifest.size / BLOCK_SIZE) ||
      manifest.blocks.some(hash => typeof hash !== 'string' || !HEX_HASH.test(hash)) ||
      typeof manifest.fileHash !== 'string' || !HEX_HASH.test(manifest.fileHash) ||
      typeof manifest.authorKey !== 'string' || manifest.authorKey.length !== 60 ||
      typeof manifest.signature !== 'string' || manifest.signature.length !== 88) {
    throw new Error('Invalid Havvn publication manifest');
  }
  const authorBytes = Buffer.from(manifest.authorKey, 'base64');
  const fingerprint = sha256(authorBytes);
  if (fingerprint !== trustedAuthor) throw new Error('Author fingerprint does not match the trusted fingerprint');
  const author = createPublicKey({ key: authorBytes, format: 'der', type: 'spki' });
  const message = manifestBytes(manifest);
  if (author.asymmetricKeyType !== 'ed25519' || !verify(null, message, author, Buffer.from(manifest.signature, 'base64'))) {
    throw new Error('Invalid manifest signature');
  }
  const lengths = new Map();
  for (const [index, hash] of manifest.blocks.entries()) {
    const length = Math.min(BLOCK_SIZE, manifest.size - index * BLOCK_SIZE);
    if (lengths.has(hash) && lengths.get(hash) !== length) throw new Error('Conflicting lengths for one block');
    lengths.set(hash, length);
  }
  return { manifest, id: sha256(message), fingerprint, lengths };
}

async function loadManifest(filename, trustedAuthor) {
  if (typeof trustedAuthor !== 'string' || !HEX_HASH.test(trustedAuthor)) throw new Error('A trusted author fingerprint is required');
  const reader = await fs.open(filename, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024 + 1);
    const count = await readBytes(reader, buffer);
    if (count === buffer.length) throw new Error('Manifest exceeds 1 MiB');
    return openManifest(JSON.parse(buffer.subarray(0, count).toString('utf8')), trustedAuthor);
  } finally { await reader.close(); }
}

async function readBytes(reader, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await reader.read(buffer, offset, buffer.length - offset, null);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  return offset;
}

async function publish(source, filename, directory, publicNetwork) {
  const reader = await fs.open(source, constants.O_RDONLY | constants.O_NONBLOCK);
  const fileHash = createHash('sha256');
  const blocks = [];
  let size = 0;
  try {
    const before = await reader.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(BLOCK_SIZE * MAX_BLOCKS)) throw new Error('A regular file up to 2 GiB is required');
    await fs.mkdir(directory, { recursive: true });
    const buffer = Buffer.alloc(BLOCK_SIZE);
    while (true) {
      const count = await readBytes(reader, buffer);
      if (!count) break;
      size += count;
      if (size > BLOCK_SIZE * MAX_BLOCKS) throw new Error('File grew beyond the publication limit');
      const bytes = buffer.subarray(0, count);
      const hash = sha256(bytes);
      await storeBlock(directory, hash, bytes);
      fileHash.update(bytes);
      blocks.push(hash);
    }
    const after = await reader.stat({ bigint: true });
    if (BigInt(size) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error('File changed during publication');
    }
  } finally { await reader.close(); }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const author = publicKey.export({ format: 'der', type: 'spki' });
  const manifest = { version: 1, name: path.basename(source), size, blockSize: BLOCK_SIZE,
    fileHash: fileHash.digest('hex'), blocks, authorKey: author.toString('base64') };
  if (publicNetwork !== undefined) Object.assign(manifest, { version: 2, scope: 'public', network: publicNetwork });
  manifest.signature = sign(null, manifestBytes(manifest), privateKey).toString('base64');
  const { id, fingerprint } = openManifest(manifest, sha256(author));
  const staged = `${filename}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(staged, JSON.stringify(manifest) + '\n', { flag: 'wx' });
    await fs.link(staged, filename);
  } finally { await fs.rm(staged, { force: true }); }
  return { id, author: fingerprint, fileHash: manifest.fileHash, blocks: blocks.length };
}

async function storeBlock(directory, hash, bytes) {
  const finalPath = path.join(directory, hash);
  const staged = `${finalPath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(staged, bytes, { flag: 'wx' });
    await fs.rename(staged, finalPath);
  } finally { await fs.rm(staged, { force: true }); }
}

module.exports = { BLOCK_SIZE, HEX_HASH, sha256, openManifest, loadManifest, publish, storeBlock };
