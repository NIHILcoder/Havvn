import fs from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import crypto from 'node:crypto';
import { roomFileStatStamp } from './room-file-storage';

// HAVD v1: magic, uint32 header length, JSON header, ordered (uint32 index,
// block bytes) records, then the SHA-256 of the reconstructed plaintext.
const MAGIC = Buffer.from('HAVD0001');
const BLOCK_SIZE = 1024 * 1024;
const MAX_HEADER = 24 * 1024 * 1024; // Includes the base64 of the target torrent metadata.
const DIGEST_SIZE = 32;

interface PatchTarget { metadata: Buffer; iv: Buffer; size: number }

async function readAt(file: FileHandle, buffer: Buffer, position: number): Promise<void> {
  for (let offset = 0; offset < buffer.length;) {
    const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, position + offset);
    if (!bytesRead) throw Error('Truncated room file update');
    offset += bytesRead;
  }
}

function writePrefix(header: Buffer): Buffer {
  const prefix = Buffer.alloc(MAGIC.length + 4);
  MAGIC.copy(prefix);
  prefix.writeUInt32BE(header.length, MAGIC.length);
  return prefix;
}

/** Generate a bounded, streaming delta and return its byte savings before framing. */
export async function writeRoomUpdatePatch(basePath: string, nextPath: string, patchPath: string, target: PatchTarget,
  check: () => void): Promise<number | undefined> {
  const header = Buffer.from(JSON.stringify({ metadata: target.metadata.toString('base64'), iv: target.iv.toString('hex') }));
  const prefix = writePrefix(header);
  let bytes = prefix.length + header.length + DIGEST_SIZE;
  if (header.length > MAX_HEADER || bytes >= target.size || Math.ceil(target.size / BLOCK_SIZE) > 0xffffffff) return;
  const base = await fs.promises.open(basePath, 'r');
  let next: FileHandle | undefined, patch: FileHandle | undefined;
  try {
    next = await fs.promises.open(nextPath, 'r');
    const baseStat = await base.stat({ bigint: true }), nextStat = await next.stat({ bigint: true });
    if (!baseStat.isFile() || !nextStat.isFile() || nextStat.size !== BigInt(target.size)) throw Error('Room update source changed');
    patch = await fs.promises.open(patchPath, 'wx');
    await patch.writeFile(prefix);
    await patch.writeFile(header);
    const digest = crypto.createHash('sha256');
    const oldBlock = Buffer.alloc(BLOCK_SIZE), newBlock = Buffer.alloc(BLOCK_SIZE), index = Buffer.alloc(4);
    let reused = 0;
    for (let offset = 0; offset < target.size; offset += BLOCK_SIZE) {
      check();
      const block = newBlock.subarray(0, Math.min(BLOCK_SIZE, target.size - offset));
      await readAt(next, block, offset);
      digest.update(block);
      if (BigInt(offset + block.length) <= baseStat.size) {
        const old = oldBlock.subarray(0, block.length);
        await readAt(base, old, offset);
        if (old.equals(block)) { reused += block.length; continue; }
      }
      bytes += index.length + block.length;
      if (bytes >= target.size) return;
      index.writeUInt32BE(offset / BLOCK_SIZE);
      await patch.writeFile(index);
      await patch.writeFile(block);
    }
    if (roomFileStatStamp(baseStat) !== roomFileStatStamp(await base.stat({ bigint: true }))
      || roomFileStatStamp(nextStat) !== roomFileStatStamp(await next.stat({ bigint: true }))) throw Error('Room update source changed');
    check();
    await patch.writeFile(digest.digest());
    return reused;
  } finally {
    await Promise.all([base.close(), next?.close(), patch?.close()]);
  }
}

/** Assemble a new slot, validating order, lengths and the completed file before use. */
export async function applyRoomUpdatePatch(basePath: string, patchPath: string, outputPath: string, size: number,
  check: () => void): Promise<PatchTarget> {
  if (!Number.isSafeInteger(size) || size <= 0 || Math.ceil(size / BLOCK_SIZE) > 0xffffffff) throw Error('Invalid room update size');
  const base = await fs.promises.open(basePath, 'r');
  let patch: FileHandle | undefined, output: FileHandle | undefined;
  try {
    patch = await fs.promises.open(patchPath, 'r');
    const patchSize = (await patch.stat()).size;
    const prefix = Buffer.alloc(MAGIC.length + 4);
    await readAt(patch, prefix, 0);
    const headerSize = prefix.readUInt32BE(MAGIC.length);
    const end = patchSize - DIGEST_SIZE;
    if (!prefix.subarray(0, MAGIC.length).equals(MAGIC) || !headerSize || headerSize > MAX_HEADER || prefix.length + headerSize > end) {
      throw Error('Invalid room update header');
    }
    const header = Buffer.alloc(headerSize);
    await readAt(patch, header, prefix.length);
    const fields = JSON.parse(header.toString('utf8'));
    if (!fields || typeof fields.metadata !== 'string' || typeof fields.iv !== 'string' || !/^[a-f0-9]{24}$/.test(fields.iv)) {
      throw Error('Invalid room update target');
    }
    const metadata = Buffer.from(fields.metadata, 'base64'), iv = Buffer.from(fields.iv, 'hex');
    const expectedDigest = Buffer.alloc(DIGEST_SIZE);
    await readAt(patch, expectedDigest, end);
    const baseStat = await base.stat({ bigint: true });
    if (!baseStat.isFile()) throw Error('Invalid previous room file');
    output = await fs.promises.open(outputPath, 'wx');
    const digest = crypto.createHash('sha256'), bytes = Buffer.alloc(BLOCK_SIZE), indexBytes = Buffer.alloc(4);
    let cursor = prefix.length + headerSize, changed = -1;
    for (let offset = 0; offset < size; offset += BLOCK_SIZE) {
      check();
      const index = offset / BLOCK_SIZE;
      if (changed < 0 && cursor < end) {
        if (cursor + indexBytes.length > end) throw Error('Truncated room update index');
        await readAt(patch, indexBytes, cursor);
        changed = indexBytes.readUInt32BE();
        cursor += indexBytes.length;
        if (changed < index || changed * BLOCK_SIZE >= size) throw Error('Invalid room update block order');
      }
      const block = bytes.subarray(0, Math.min(BLOCK_SIZE, size - offset));
      if (changed === index) {
        if (cursor + block.length > end) throw Error('Truncated room update block');
        await readAt(patch, block, cursor);
        cursor += block.length;
        changed = -1;
      } else {
        await readAt(base, block, offset);
      }
      await output.writeFile(block);
      digest.update(block);
    }
    if (cursor !== end || changed !== -1 || !digest.digest().equals(expectedDigest)
      || roomFileStatStamp(baseStat) !== roomFileStatStamp(await base.stat({ bigint: true }))) throw Error('Room update verification failed');
    check();
    return { metadata, iv, size };
  } finally {
    await Promise.all([base.close(), patch?.close(), output?.close()]);
  }
}
