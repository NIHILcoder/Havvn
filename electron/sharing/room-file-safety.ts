import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type RoomFileScanResult = 'clean' | 'blocked' | 'unavailable';

function defenderProgram(): string | undefined {
  const platform = path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft', 'Windows Defender', 'Platform');
  try {
    const versions = fs.readdirSync(platform).filter(name => /^\d+(?:\.\d+)+(?:-\d+)?$/.test(name));
    // Defender retains its previous platform beside the active version.
    versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      const program = path.join(platform, version, 'MpCmdRun.exe');
      if (fs.existsSync(program)) return program;
    }
  } catch { /* Defender may be disabled or absent. */ }
  const program = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Windows Defender', 'MpCmdRun.exe');
  if (fs.existsSync(program)) return program;
}

let scanTail = Promise.resolve();

/** The caller supplies a verified local path. A failed scan never counts as clean. */
export function scanRoomIncomingFile(file: string, signal: AbortSignal): Promise<RoomFileScanResult> {
  const scan = scanTail.then(async (): Promise<RoomFileScanResult> => {
    if (signal.aborted || process.platform !== 'win32' || !path.isAbsolute(file)) return 'unavailable';
    const program = defenderProgram();
    if (!program) return 'unavailable';
    return new Promise(resolve => {
      // A scanner that starts and then fails leaves the file blocked. Only a
      // launch failure is treated as scanner unavailability.
      execFile(program, ['-Scan', '-ScanType', '3', '-DisableRemediation', '-File', file],
        { signal, timeout: 10 * 60_000, windowsHide: true, maxBuffer: 64 * 1024 }, error => {
          if (!error) return resolve('clean');
          const launchFailed = !error.killed && ['ENOENT', 'EACCES', 'EPERM', 'UNKNOWN'].includes(String(error.code));
          resolve(signal.aborted || launchFailed ? 'unavailable' : 'blocked');
        });
    });
  });
  scanTail = scan.then(() => {}, () => {});
  return scan;
}

type RequestWire = { emit(event: string, ...args: any[]): boolean };

/** WebTorrent answers BitTorrent's request event by reading an available piece. */
export function gateRoomFileUploads(wire: RequestWire, canUpload: () => boolean): void {
  const emit = wire.emit;
  wire.emit = function (event, ...args) {
    if (event === 'request' && !canUpload()) {
      args[3]?.(new Error('Room file is awaiting safety clearance'));
      return true;
    }
    return emit.call(this, event, ...args);
  };
}
