import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DeviceError } from "../../shared/device-pairing";
import { deviceHash } from "./identity";
import type { DeviceVaultStorage } from "./vault";
const owners = new Set<string>();
const MAX_BYTES = 16 * 1024 * 1024;
/** The app's existing single-instance lock remains the cross-process owner.
 * This lease prevents two independent vault handles inside that main process.
 */
export function deviceFilePersistence(
  directory: string,
  crypto: Pick<DeviceVaultStorage, "protect" | "unprotect">,
  initialize = false,
): DeviceVaultStorage {
  if (!path.isAbsolute(directory)) throw new DeviceError("invalid");
  if (initialize) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let root: string;
  try {
    root = fs.realpathSync.native(directory);
  } catch {
    throw new DeviceError("missing");
  }
  if (owners.has(root)) throw new DeviceError("state");
  owners.add(root);
  try {
    const stat = fs.statSync(root, { bigint: true });
    if (!stat.isDirectory()) throw new DeviceError("invalid");
    const binding = deviceHash(
      JSON.stringify([
        "havvn/device-profile/v1",
        process.platform,
        root,
        stat.dev.toString(),
        stat.ino.toString(),
      ]),
    );
    const file = path.join(root, "device-state.json"),
      marker = path.join(root, "device-state.marker");
    let closed = false;
    const readFile = (target: string, max: number): string | null => {
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw new DeviceError("storage");
      }
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > max)
        throw new DeviceError("invalid");
      return fs.readFileSync(target, "utf8");
    };
    const guard = () => {
      if (closed) throw new DeviceError("state");
    };
    const readyMarker = JSON.stringify({ version: 1, binding });
    const syncedWrite = (
      target: string,
      value: string,
      created?: () => void,
    ) => {
      const fd = fs.openSync(target, "wx", 0o600);
      created?.();
      try {
        fs.writeFileSync(fd, value, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    };
    const syncDirectory = () => {
      if (process.platform === "win32") return;
      const fd = fs.openSync(root, "r");
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    };
    const removeTemporary = (temporary: string) => {
      try { fs.unlinkSync(temporary); } catch { /* A leftover staging file is never opened as the vault. */ }
    };
    const publishMarker = (value: string, replace: boolean) => {
      const temporary = path.join(root, `.device-marker-${randomUUID()}.tmp`);
      let created = false;
      try {
        syncedWrite(temporary, value, () => { created = true; });
        if (replace) fs.renameSync(temporary, marker);
        else fs.linkSync(temporary, marker);
      } finally {
        if (created) removeTemporary(temporary);
      }
    };
    const finishInitialization = (temporary: string, staged: string, current: string | null) => {
      if (current === null) fs.linkSync(temporary, file);
      else if (current !== staged) throw new DeviceError("clone");
      syncDirectory();
      publishMarker(readyMarker, true);
      syncDirectory();
      removeTemporary(temporary);
      return staged;
    };
    const read = () => {
      guard();
      const markerValue = readFile(marker, 1024);
      const value = readFile(file, MAX_BYTES);
      if (markerValue === null && value === null) return null;
      if (markerValue === readyMarker && value !== null) return value;
      if (markerValue) {
        let pending: unknown;
        try { pending = JSON.parse(markerValue)?.pending; } catch { /* Invalid marker */ }
        if (typeof pending === "string" && /^\.device-state-[a-f\d-]{36}\.tmp$/.test(pending) &&
            markerValue === JSON.stringify({ version: 1, binding, pending })) {
          const temporary = path.join(root, pending);
          const staged = readFile(temporary, MAX_BYTES);
          if (staged === null) throw new DeviceError("missing");
          return finishInitialization(temporary, staged, value);
        }
      }
      throw new DeviceError(markerValue && value === null ? "missing" : "clone");
    };
    // Recover an interrupted first write before generating any new key.
    read();
    return {
      binding,
      ...crypto,
      read,
      write: (expected, next) => {
        guard();
        if (Buffer.byteLength(next) > MAX_BYTES) throw new DeviceError("size");
        if (read() !== expected) throw new DeviceError("stale");
        const temporary = path.join(root, `.device-state-${randomUUID()}.tmp`);
        let created = false;
        let pending = false;
        try {
          syncedWrite(temporary, next, () => {
            created = true;
          });
          if (read() !== expected) throw new DeviceError("stale");
          if (expected === null) {
            // Persist the reference before publishing the first device identity.
            publishMarker(JSON.stringify({ version: 1, binding, pending: path.basename(temporary) }), false);
            pending = true;
            syncDirectory();
            finishInitialization(temporary, next, null);
          } else {
            fs.renameSync(temporary, file);
            syncDirectory();
          }
        } finally {
          if (created && !pending) removeTemporary(temporary);
        }
      },
      close: () => {
        if (!closed) {
          closed = true;
          owners.delete(root);
        }
      },
    };
  } catch (error) {
    owners.delete(root);
    if (error instanceof DeviceError) throw error;
    throw new DeviceError("storage");
  }
}
