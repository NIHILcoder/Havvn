// Shared types for Havvn application
import type { WatchPlaybackEvent } from './room-watch-sync';

// On-completion action (one-shot "when downloads finish → sleep/shutdown/quit").
// Logic lives in shared/completion-action.ts; re-exported here so IPC surfaces
// (preload, renderer) keep importing every wire type from one hub.
import type { CompletionAction, CompletionPending, CompletionActionState } from './completion-action';
export type { CompletionAction, CompletionPending, CompletionActionState } from './completion-action';
import type { Theme } from './theme';
import type { AcrylicStatus } from './appearance';
export type { Theme, ThemeBase, ValidateResult } from './theme';
import type { PluginManifest } from './plugin-manifest';
export type { PluginManifest } from './plugin-manifest';
// Virtual-LAN feature types live in their own dependency-free leaf module; re-export
// the renderer-facing state shapes here so IPC surfaces keep one import hub.
import type { RoomLanState } from './lan-types';
export type {
  RoomLanState,
  RoomLanParticipant,
  LanPeerStatus,
  LanQuality,
  LanSignalKind,
} from './lan-types';
export { MAX_LAN_PEERS } from './lan-types';
// The evaluated connectivity report (pure layer) — the shape rooms.lan.diagnose returns.
import type { LanDiagReport } from './lan-quality';
export type { LanDiagReport, LanDiagCheck, LanCheckId, LanCheckLevel, LanDiagCause } from './lan-quality';
// The room's remembered LAN setup (picked players / game firewall rules).
import type { LanRoomPrefs } from './lan-prefs';
export type { LanRoomPrefs } from './lan-prefs';

import type {
  ConfigField, ConsoleLine, GameVersionRef, ImportScanResult, RoomServerState,
  ServerContentState, ServerScheduleState, ServerScheduleRule, ServerAccessState,
  WorldBackupEntry, ServerPlayersState, ServerAlert, MinecraftPlayerEntry,
} from './gameserver-types';
export type {
  ConfigField, ConsoleLine, GameCaps, GameVersionRef, ImportCandidate, ImportScanResult,
  RoomServerInstance, RoomServerState, ServerContentState, ServerContentSlotView,
  ServerFailReason, ServerRole, ServerStatus, PendingContentConsent, ContentSyncState,
  ServerScheduleState, ServerScheduleRule, ServerAccessState, ServerScheduleAction,
  WorldBackupEntry, ServerPlayersState, ServerAlert, MinecraftPlayerEntry,
} from './gameserver-types';

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'seeding'
  | 'error'
  | 'removed';

export type SourceType = 'magnet' | 'torrent_file' | 'catalog';

export interface Download {
  /** Durable rule receipts; retained across retries and engine restarts. */
  automation?: import('./automation-rules').DownloadAutomation;
  automationCompletedAt?: number;
  categoryOrigin?: 'user' | 'automation';
  id: string;
  name: string;
  sourceType: SourceType;
  sourceUri: string;
  torrentFilePath: string | null;
  // Lowercase hex infoHash, persisted on first add. The native engine keys
  // everything on it (transmission's integer ids don't survive restarts).
  infoHash?: string;
  /** Local permission to temporarily seed this torrent for a specific room. */
  seedCallRoom?: { id: string; enabledAt: number };
  seedCallRequest?: { id: string; roomId: string; at: number; cancelled?: true };
  seedCallHandled?: { id: string; expiresAt: number }[];
  /** A temporary start owned by the native engine, cleared after it stops. */
  seedCallLease?: { request: string; until: number };
  savePath: string;
  status: DownloadStatus;
  progress: number;
  downloadedBytes: number;
  uploadedBytes: number;
  downSpeedBps: number;
  upSpeedBps: number;
  etaSeconds: number | null;
  peers: number;
  seeds: number;
  totalSize: number;
  priority: number; // 0 = low, 1 = normal, 2 = high
  category: string | null;
  selectedFiles?: number[];
  // Source files to seed directly from disk (set for torrents created with
  // "start seeding"). When present the engine seeds these paths instead of
  // trying to download by name — so a custom torrent name can't break it.
  seedPaths?: string[];
  // Priority 1 new fields
  sequentialDownload?: boolean;
  seedRatioLimit?: number;           // Stop seeding at this ratio (0 = unlimited)
  seedTimeLimitMinutes?: number;     // Stop seeding after N minutes (0 = unlimited)
  seedingStartedAt?: number;         // Unix timestamp when seeding began
  maxDownloadSpeed?: number;         // Per-torrent KB/s (0 = unlimited)
  maxUploadSpeed?: number;           // Per-torrent KB/s (0 = unlimited)
  filePriorities?: FilePriority[];   // Per-file priorities, indexed by file index
  /** Lifetime totals preceding a daemon re-add; Transmission resets its session counters. */
  nativeSessionBase?: { downloaded: number; uploaded: number };
  customTrackers?: string[];         // User-added trackers, merged into the announce list on (re)start
  removedTrackers?: string[];        // User-removed trackers, pruned from the live tracker client after start
  createdAt: Date;
  updatedAt: Date;
  lastError: string | null;
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
  downloadDefaults?: DownloadDefaults;
  notificationRule?: import('./notification-policy').NotificationRule;
}

/** Defaults copied to new downloads; undefined inherits the enclosing policy. */
export interface DownloadDefaults {
  savePath?: string;
  seedRatioLimit?: number;
  seedTimeLimitMinutes?: number;
  paused?: boolean;
  sequentialDownload?: boolean;
}

export interface TorrentFile {
  name: string;
  path: string;
  length: number;
  downloaded: number;
  progress: number;
  index?: number;
  priority?: FilePriority;
}

/** An active "share link" — a download re-seeded for browser download over WebRTC. */
export interface ShareInfo {
  downloadId: string;
  name: string;
  infoHash: string;
  magnetURI: string;
  link: string;
  createdAt: number;
}

// ── Friend swarms / private rooms (Phase 3) ────────────────────────────────
// A "room" is a serverless private group: members share an invite code, derive
// a shared key from it, find each other via a tracker rendezvous id derived
// from that key, gossip an add-only file manifest over encrypted WebRTC data
// channels, and
// auto-distribute the files P2P (same WebTorrent swarm infra as share links).

/** One file in a room's shared, add-only manifest. Keyed by infoHash. */
export interface RoomFile {
  fileId: string;        // == infoHash (lowercase hex); the dedupe key
  name: string;
  size: number;
  infoHash: string;
  magnetURI: string;
  addedBy: string;       // memberId of the member who first shared it
  addedByName: string;
  addedAt: number;
  keyEpoch?: string;      // v2 content-key identifier; absent = legacy trial decryption
  enc?: boolean;         // E2E rooms: the seeded torrent is ciphertext (decrypt after download)
  update?: import('./room-file-update').RoomFileUpdate;
  // Folder/section this file sits in. Absent, '', or an id that resolves to no
  // live folder all mean "Uncategorized" — so a peer on an older build that
  // strips the field just shows the file in the flat list, never breaks.
  folderId?: string;
  folderAt?: number;     // last-writer-wins clock for the folder assignment (independent of addedAt)
  // Revive authorization: present only when this add lifts an AUTHENTICATED
  // tombstone (a file the owner/author had deleted). Signed by the owner or the
  // original deleter; a peer that still holds the tombstone accepts the
  // resurrection only if this verifies — so a member can't un-delete someone's
  // file by re-adding it. `revAt` is the deletion timestamp this revive undoes,
  // so the revive is self-describing (ordering doesn't depend on a receiver's
  // clock or which deletion it happens to hold): a revive supersedes any tombstone
  // whose `at` is <= revAt, and is stale against a newer one.
  revBy?: string;        // memberId that authorized the revive (owner or original deleter)
  revPub?: string;       // revBy's Ed25519 public key (PEM)
  revAt?: number;        // the tombstone `at` this revive lifts
  revSig?: string;       // signature over reviveCanonical(topic, {fileId, revAt, revBy})
}

/**
 * A named folder/section for organizing a room's shared files. Optional overlay
 * on the flat manifest: a room with no folders renders exactly as before. `at`
 * is the last-edit clock (ms) used for last-writer-wins convergence across peers.
 */
export interface RoomFolder {
  id: string;
  name: string;
  icon: string;
  color: string;
  at: number;
  /**
   * Section membership: id of the top-level folder (section) this folder nests
   * under. ABSENT (no own property) means "author doesn't know about hierarchy"
   * — merge preserves the current value, so edits from pre-2.23 clients don't
   * flatten the tree. An explicit EMPTY STRING means root — '' and not
   * undefined, because JSON (hello wire, disk persistence) drops
   * undefined-valued keys and the explicit placement would silently degrade to
   * "unknown". One level only: resolution follows a single hop and grouping
   * renders any deeper/dangling/cyclic chain at the root.
   */
  parentId?: string;
}

/** A room folder as persisted to disk (same shape; re-served on restart). */
export type PersistedRoomFolder = RoomFolder;

/**
 * A manifest entry persisted to disk so a room shows — and re-seeds — its files
 * immediately on restart, before any peer reconnects. Carries the on-disk path
 * so a file shared from its ORIGINAL location (outside the room folder) can be
 * re-seeded without the original sharer having to re-add it.
 */
export interface PersistedRoomFile extends RoomFile {
  localPath?: string;   // plaintext on disk (original for shared, room folder for downloaded)
  cipherPath?: string;  // E2E rooms only: the ciphertext we actually seed
  torrentFile?: string; // base64 torrent metadata for local verification; never gossiped
  localOriginal?: boolean; // user-selected source, which must never be moved/deleted
  localShareFingerprint?: string; // encrypted share dedupe, derived with the local identity
  partialDownload?: boolean; // writable download slot allocated by this client
  receiveRequested?: boolean; // explicit local download still pending, independently of auto-fetch
  receiveApproved?: boolean; // local consent for this exact file ID, never gossiped
  allowUnscanned?: boolean; // separately confirmed when antivirus is unavailable
  scanBlocked?: boolean; // a previous scan rejected this version on this device
  receivePaused?: boolean; // local pause, never broadcast; survives restart
  seedingStopped?: boolean; // local preference; keep verified copies without advertising them
  localError?: RoomFileError; // local failure only; never gossiped to peers
}

import type { RoomCapabilities } from './room-capabilities';

/** A member of a room (including yourself). */
export interface RoomMember extends RoomCapabilities {
  memberId: string;      // stable per-install identity
  name: string;
  avatarSeed: string;    // deterministic seed for the identicon (defaults to memberId)
  online: boolean;
  isSelf: boolean;
  lastSeen: number;
  have: string[];        // fileIds this member reports holding complete
  seedingStopped?: string[]; // locally held files this peer has stopped sharing
  role: 'owner' | 'member';  // owner = room creator; can kick + rekey
  muted?: boolean;       // locally hidden/ignored on THIS install (not broadcast)
  relayed?: boolean;     // online but reached only via another member (no direct wire)
  profileVerified?: boolean;
  color?: string;        // profile display color (signed 'profile' gossip; '' / absent = default)
  status?: string;       // short status line (signed 'profile' gossip)
  avatarImg?: string;    // custom avatar data URL (signed 'profile' gossip; absent = identicon)
  /** Browser guest (no desktop install). Unsigned hello/ping field — display only. */
  guest?: boolean;
  watchSync?: boolean; // signed playback v2 advertised by HELLO; display only
}

/** A chat message in a room (gossiped between members; capped + persisted locally). */
export interface RoomChatMessage {
  id: string;            // stable id (dedupes re-delivery across wires)
  at: number;            // sender's clock (ms)
  memberId: string;      // who sent it
  name: string;          // sender display name at send time
  avatarSeed: string;    // sender avatar at send time
  text: string;          // message body (already trimmed + length-capped)
  // The sender's Ed25519 signature over the message, kept so a message re-served
  // as backfill to a peer that was offline still self-authenticates (verifyChat).
  pub?: string;
  sig?: string;
  chatV?: 2;            // absent = legacy body signature; quote is not authenticated
  contextSig?: string;  // v2 signs the body AND reply pointer/name/text, topic-bound
  receivedAt?: number;  // local receipt clock only; never trusted from gossip
  signedTopic?: string; // local signature context, retained for authenticated pins across a rekey
  // Renderer resolves the parent by id and falls back to this quote snapshot.
  replyTo?: string;
  replyName?: string;    // parent author name at reply time
  replyText?: string;    // parent body snapshot (truncated)
}

/** Local acknowledgement; it does not promise delivery to remote members. */
export interface RoomChatAck { ok: true; id: string; state: 'saved-locally'; }
export interface RoomChatDraft {
  text: string;
  reply?: { id: string; name: string; text: string };
  editId?: string;
  messageId?: string;
  compose?: { text: string; reply?: { id: string; name: string; text: string }; messageId?: string };
}
export interface RoomPreferenceResult {
  ok: true;
  saved: true;
  /** True after a live engine acknowledgment; false also covers a lost reply. */
  applied: boolean;
  state?: RoomState;
  error?: string;
}

/** An entry in a room's activity log (locally observed; capped + persisted). */
export interface RoomEvent {
  id: string;
  at: number;
  type: 'created' | 'joined' | 'left' | 'file-added' | 'file-removed' | 'kicked' | 'rekeyed' | 'ownership-transferred';
  actorId: string;       // who did it (memberId), '' if unknown
  actorName: string;
  fileName?: string;     // for file-added / file-removed
  targetName?: string;   // for kicked / ownership-transferred (the removed member's / new owner's name)
}

/** Local transfer status of one room file on this machine. */
export type RoomFilePhase = 'awaiting-approval' | 'waiting-source' | 'paused' | 'queued' | 'downloading' | 'verifying' | 'ciphertext-ready' | 'waiting-key' | 'decrypting' | 'scanning' | 'scan-unavailable' | 'scan-blocked' | 'ready' | 'error';
export interface RoomFileError {
  stage: 'transfer' | 'verification' | 'decryption' | 'local-file';
  code: 'authentication' | 'missing-file' | 'disk-full' | 'permission' | 'changed-file' | 'failed';
  message: string;
}
export interface RoomTransfer {
  fileId: string;
  progress: number;      // 0..1
  status: 'seeding' | 'downloading' | 'queued' | 'done' | 'error';
  downSpeed: number;     // bytes/s
  lastReceivedAt?: number; // last progress increase during the current receive
  peers: number;
  haveLocally: boolean;
  receivePaused?: boolean;
  queuePosition?: number; // waiting position across all rooms, absent when active
  released?: boolean;    // user stopped seeding this file to unlock it on disk
  localPath?: string;    // real on-disk path (original for shared, room folder for downloaded)
  localStamp?: string;   // local filesystem identity recorded after content verification
  cipherPath?: string;   // E2E rooms only: the ciphertext we seed for this file
  phase?: RoomFilePhase; // progress describes transfer bytes, not decryption progress
  cipherReady?: boolean; // full ciphertext passed original torrent verification
  updateBytes?: { reused: number; download: number };
  error?: RoomFileError;
}

/** Full live state of one room, pushed to the renderer. */
/** Main-process engine lifecycle, independent of a room's peer count. */
export interface RoomEngineStatus {
  state: 'stopped' | 'starting' | 'ready' | 'failed';
  message?: string;
}

export interface RoomState {
  roomId: string;        // local uuid
  name: string;
  /** Owner-set room topic (signed, LWW; absent = none). */
  topic?: string;
  code: string;          // the secret invite code (speakable; unpinned = trust-on-first-use owner)
  invite: string;        // shareable invite that also PINS the owner ("<code>~<ownerId>") when known — prefer this for sharing
  folder: string;        // local shared folder path
  topicHash: string;     // internal signature domain separator, sha1(code) — NOT the tracker rendezvous (that is key-derived and never sent here)
  createdAt: number;
  ownerId: string;       // memberId of the room owner ('' until learned)
  watchPolicy?: import('./room-watch-host').WatchPolicy;
  canManage: boolean;    // this install is the owner (may kick/rekey)
  keyRotation?: import('./room-key-rotation').RoomKeyRotationState;
  e2e: boolean;          // end-to-end encryption: file bytes seeded as ciphertext
  members: RoomMember[];
  files: RoomFile[];
  manifestLimited?: boolean;
  folders?: RoomFolder[];   // room sections (absent/empty = flat list, legacy behaviour)
  transfers: Record<string, RoomTransfer>;
  connection?: import('./room-diagnostics').RoomConnectionDiagnostics;
  resources?: { policy: import('./room-resources').RoomResourcePolicy; voicePriorityActive: boolean; fileUpBps: number; fileDownBps: number };
  receiveQueue?: { active: number; waiting: number; waitingBytes: number; concurrency: number };
  history: RoomEvent[];  // recent activity, newest last
  chat: RoomChatMessage[];  // recent chat messages, newest last
  connected: boolean;    // tracker rendezvous connected
  peerCount: number;     // live gossip peers right now
  autoFetch: boolean;    // auto-download files peers share; false = fetch manually per file
  upKbps: number;        // per-room upload ceiling, KB/s (0 = shared room budget)
  downKbps: number;      // per-room download ceiling, KB/s (0 = shared room budget)
  kicked?: boolean;      // the owner removed us from this room (session-only)
  kickedBy?: string;     // display name of who removed us
  typingMemberIds?: string[]; // members composing a chat message right now (self excluded, ~4s TTL)
  fileReacts?: Record<string, Record<string, string[]>>; // fileId → emoji → reacting memberIds
  chatReacts?: Record<string, Record<string, string[]>>; // chat msgId → emoji → reacting memberIds
  chatEdits?: Record<string, { text: string; at: number }>; // chat msgId → author's latest edit (LWW by at)
  chatPins?: import('./room-chat-pins').RoomChatPin[];
  chatLastReadAt?: number; // this device's receipt watermark; never gossiped
  memberProg?: Record<string, Record<string, number>>;   // memberId → fileId → coarse download % (0-100; a member's 'have' implies 100)
  voice: RoomVoiceState; // serverless mesh voice channel state (who's in the call, who's talking)
  lan: RoomLanState; // serverless virtual-LAN session state (who's admitted, their vIPs) — mirrors `voice`
  /** Gossiped game-server state, one entry per member currently hosting
   *  instances in this room (never our own). Several members may host at once,
   *  so this is a list keyed by `hostId` — not a single slot they overwrite. */
  srvMirrors?: import('./gameserver-types').ServerMirrorState[];
  serverPreparation?: import('./server-readiness').ServerPreparationReport[];
  /** Per-folder auto-fetch overrides (local pref): folderId → forced on/off;
   *  a folder with no entry inherits `autoFetch`. */
  folderFetch?: Record<string, boolean>;
}

/** Connection quality of OUR link to a voice peer (from WebRTC getStats: RTT +
 *  packet loss). Absent for self and for peers we have no direct PC to. */
export type VoiceQuality = 'good' | 'fair' | 'poor';

/** A participant currently in a room's voice channel. */
export interface RoomVoiceParticipant {
  memberId: string;
  waitingForSlot?: boolean;
  muted: boolean;
  /** Deafened (hears no one). Authenticated by voice-state-v2; legacy cosmetic. */
  deafened?: boolean;
  speaking: boolean;
  /** This member is sharing their screen (click to watch). */
  sharing: boolean;
  /** OUR link quality to this peer (RTT + loss); absent until first sampled. */
  quality?: VoiceQuality;
  /** The link dropped and is re-establishing (ICE disconnected / reconnecting). */
  reconnecting?: boolean;
  connection?: import('./room-voice-recovery').VoiceLinkState;
  reconnectAttempts?: number;
}

/** A shareable screen/window from desktopCapturer (picker entry). */
export interface ScreenSourceInfo {
  id: string;
  name: string;
  display: boolean;  // true = a whole screen, false = a single window
  systemAudioSupported?: boolean; // current engine capture supports loopback on Windows
}

/** The room's voice channel as this install sees it. `inVoice`/`muted` are OUR own
 *  state; `participants` includes self (when in voice) plus every peer we've heard
 *  announce voice presence. Session-only — never persisted. */
/** Mic transmit mode: always open, gated by voice activity (auto-mute on silence),
 *  or push-to-talk. */
export type VoiceInputMode = 'always' | 'vad' | 'ptt';

export interface RoomVoiceState {
  micUnavailable?: boolean;
  inVoice: boolean;
  muted: boolean;
  deafened: boolean;
  transmitting: boolean;  // mic is live right now (for the mic-live indicator)
  inputMode: VoiceInputMode;
  sharing: boolean;       // WE are sharing our screen
  shareSettings?: import('./screen-share').ScreenShareSettings;
  participants: RoomVoiceParticipant[];
}

/** Global (all-rooms) voice hardware/processing settings, applied engine-side.
 *  Device ids are from the ENGINE window's enumeration — deviceId is salted
 *  per-origin, so ids from the main renderer would not match. */
/** Noise-suppression engine: off, the browser's built-in DSP, or the RNNoise neural
 *  network (WASM AudioWorklet in the capture pipeline). */
export type NoiseSuppressionMode = 'off' | 'standard' | 'enhanced';

export interface VoiceSettings {
  inputDeviceId: string | null;   // null = system default
  outputDeviceId: string | null;  // null = system default
  inputGain: number;              // mic gain multiplier, 0..2 (1 = unity)
  masterVolume: number;           // output master, 0..1 (multiplied into per-user volume)
  vadThreshold: number;           // voice-activity open threshold (0-255 avg magnitude)
  echoCancellation: boolean;
  noiseSuppressionMode: NoiseSuppressionMode;
  autoGainControl: boolean;
}

/** An audio device as enumerated inside the engine window. */
export interface VoiceDeviceInfo {
  deviceId: string;
  kind: 'audioinput' | 'audiooutput';
  label: string;
}

/** Lightweight room listing entry. */
export interface RoomSummary {
  storageError?: 'unavailable' | 'decrypt-failed' | 'migration-failed' | 'write-failed' | 'unsupported';
  roomId: string;
  name: string;
  code: string;
  folder: string;
  memberCount: number;
  onlineCount: number;
  fileCount: number;
  createdAt: number;
  /** End-to-end encrypted room — sharing makes an encrypted on-disk copy. */
  e2e?: boolean;
  /** Networking torn down by the VPN kill-switch (VPN dropped) — nothing is
   *  seeding or announcing until the VPN returns. */
  suspended?: boolean;
  /** A virtual-LAN session is active in this room (rail-collapsed entry-point badge). */
  lan?: boolean;
  /** Unread chat messages from others since the room was last viewed. */
  unread?: number;
  /** OS notifications silenced for this room (per-install preference). */
  notifyMuted?: boolean;
  notifyMode?: import('./room-chat-tools').RoomNotifyMode;
  notificationRule?: import('./notification-policy').NotificationRule;
}

/** This install's identity in rooms. */
export interface RoomProfile {
  memberId: string;
  name: string;
  avatarSeed: string;
  /** Display color for the name in chat/rail ('' / absent = theme default). Hex #rrggbb. */
  color?: string;
  /** Short free-text status shown under the name ('' / absent = none). */
  status?: string;
  /** Custom avatar as a data:image/(png|jpeg|webp);base64 URL, hard-capped; '' / absent = identicon. */
  avatarImg?: string;
}

export type FilePriority = 'skip' | 'low' | 'normal' | 'high';

export interface TrackerInfo {
  url: string;
  // connected = announced OK and re-announce scheduled; updating = added but no
  // successful announce yet; error = the tracker connection was torn down.
  status: 'connected' | 'updating' | 'disconnected' | 'error';
  peers: number;
  lastAnnounce?: number; // epoch ms of the last announce (formatted/localized in the UI)
}

/** A single connected peer, surfaced in the per-torrent Peers tab. */
export interface PeerInfo {
  address: string;                 // ip:port
  client?: string;                 // decoded client name + version
  connType: 'tcp-in' | 'tcp-out' | 'utp-in' | 'utp-out' | 'webrtc' | 'web-seed' | 'other';
  downSpeed: number;               // bytes/sec from this peer
  upSpeed: number;                 // bytes/sec to this peer
  downloaded: number;              // bytes received from this peer (session)
  uploaded: number;                // bytes sent to this peer (session)
  progress: number;                // 0..1 — how much of the torrent the peer has
  flags: {
    interested: boolean;           // we are interested in the peer
    choking: boolean;              // we are choking the peer
    peerInterested: boolean;       // the peer is interested in us
    peerChoking: boolean;          // the peer is choking us
  };
  /** Transmission peer flag string (D/d/U/u/E/T/I/…); synthesized on webtorrent. */
  flagStr?: string;
  /** ISO 3166-1 alpha-2 from the offline geo DB; absent when unresolved. */
  country?: string;
}

/** Have-map for the Pieces tab: `buckets` is a 0..1 fill per UI cell. */
export interface TorrentPieces {
  pieceCount: number;
  pieceSize: number;
  haveCount: number;
  buckets: number[];
}

export interface DownloadStats {
  id: string;
  progress: number;
  downloadedBytes: number;
  uploadedBytes: number;
  downSpeedBps: number;
  upSpeedBps: number;
  etaSeconds: number | null;
  peers: number;
  seeds: number;
  status: DownloadStatus;
  /** Transient engine observation; not persisted as a download state. */
  operation?: import('./operations').OperationState;
}

/** A DNS-over-HTTPS resolver the engine can route tracker/peer lookups through.
 *  `url` is a DoH JSON endpoint (RFC 8484 JSON, i.e. accepts `?name=&type=` and
 *  returns `{ Answer: [...] }`). Built-in presets use literal-IP endpoints so they
 *  work even when the system resolver itself is down. */
export interface DohTemplate {
  id: string;
  name: string;
  url: string;
  builtIn?: boolean;
}

/** Built-in DoH resolvers. IP-based endpoints so resolving them needs no DNS
 *  (avoids a bootstrap loop and survives a broken router resolver). */
export const BUILTIN_DOH_TEMPLATES: DohTemplate[] = [
  { id: 'cloudflare',          name: 'Cloudflare (1.1.1.1)',           url: 'https://1.1.1.1/dns-query', builtIn: true },
  { id: 'cloudflare-security', name: 'Cloudflare — block malware (1.1.1.2)', url: 'https://1.1.1.2/dns-query', builtIn: true },
  { id: 'google',              name: 'Google (8.8.8.8)',               url: 'https://8.8.8.8/resolve',   builtIn: true },
];

/** Resolve the active DoH endpoint URL from settings + custom templates. Pure so
 *  both the main process and the torrent host can compute it identically.
 *  Returns '' when DoH is off or the selected template no longer exists. */
export function resolveActiveDohUrl(
  s: { dohEnabled: boolean; dohTemplateId: string },
  custom: DohTemplate[],
): string {
  if (!s.dohEnabled) return '';
  const all = [...BUILTIN_DOH_TEMPLATES, ...(custom || [])];
  return all.find((t) => t.id === s.dohTemplateId)?.url || '';
}

/** A per-network settings overlay. Only the fields set here override the user's
 *  base settings while the matching network is active; everything else falls back
 *  to the base. All overrides apply live (no restart). */
export interface NetworkProfileOverrides {
  maxDownKbps?: number;            // 0 = unlimited
  maxUpKbps?: number;              // 0 = unlimited
  maxConnectionsGlobal?: number;
  adaptiveUpload?: boolean;
  dohEnabled?: boolean;
}

/** A named network profile. Matched to a network by `networkKey` (the default
 *  gateway's MAC — stable across reconnects, works wired + wireless). */
export interface NetworkProfile {
  id: string;
  name: string;
  networkKey: string;              // normalized gateway MAC; '' = not bound to a network yet
  networkLabel?: string;           // friendly last-seen name (SSID / connection name)
  overrides: NetworkProfileOverrides;
}

/** The network the machine is currently on. */
export interface NetworkInfo {
  key: string;                     // normalized gateway MAC ('' when undetectable)
  label: string;                   // SSID / connection name / interface
  gatewayIp?: string;
  ssid?: string;
  iface?: string;
}

export interface AppSettings {
  id: number;
  resourceMode?: import('./resource-mode').ResourceMode;
  // Which download engine the torrent host runs. 'native' = the bundled
  // transmission-daemon sidecar (default); 'webtorrent' = the legacy in-process
  // engine, kept as a fallback until feature parity. Restart-only.
  // Dev override: HAVVN_ENGINE=native|webtorrent.
  engine?: 'native' | 'webtorrent';
  defaultDownloadDir: string;
  maxDownKbps: number;
  maxUpKbps: number;
  // Alternative ("turbo"/turtle) speed limits — a second set you flip to with
  // one click. When altSpeedEnabled, these replace the normal limits live.
  altSpeedEnabled: boolean;
  altDownKbps: number;             // 0 = unlimited
  altUpKbps: number;               // 0 = unlimited
  maxActiveDownloads: number;
  minimizeToTray: boolean;
  closeToTray: boolean;
  autoLaunch: boolean;
  autoUpdate: boolean;
  /** Update feed channel: 'beta' opts into GitHub prereleases; default 'stable'. */
  updateChannel?: 'stable' | 'beta';
  // Advanced network settings
  enableDHT: boolean;
  enablePEX: boolean;
  enableLSD: boolean;
  // µTP transport (experimental). Reaches µTP-only peers TCP misses. Default is
  // platform-based (off on Windows, on elsewhere) due to a historic native-module
  // crash on Windows; takes effect after a restart (set at engine creation).
  enableUtp: boolean;
  // BitTorrent protocol encryption (MSE/PE). Native daemon only; webtorrent
  // has no MSE. Default `preferred` matches the sidecar's historical hardcode.
  encryption: 'required' | 'preferred' | 'tolerated';
  maxConnections: number;          // per-torrent connection ceiling
  // Global connection budget across ALL torrents. The effective per-torrent limit
  // is scaled down as more torrents run so the total never exceeds this — prevents
  // saturating the router's NAT table / exhausting OS sockets (which can drop the
  // whole machine's connectivity and crash the engine under load).
  maxConnectionsGlobal: number;
  portMin: number;
  portMax: number;
  portForwarding: boolean;         // Forward the listening port via UPnP (default true)
  // Adaptive upload throttle ("bufferbloat protection"). When on, the engine
  // watches WAN latency and auto-lowers the upload rate so seeding never chokes
  // the rest of the connection — no manual KB/s tuning needed. Opt-in because it
  // makes periodic lightweight latency probes to a public host (default false).
  adaptiveUpload: boolean;
  // DNS-over-HTTPS for the torrent engine. When on, tracker/peer hostnames are
  // resolved through an encrypted DoH resolver instead of the OS/router DNS —
  // bypasses a broken or censoring router resolver and hides which trackers you
  // contact from the ISP. Opt-in (default false). dohTemplateId selects the
  // active resolver from the built-in + custom template list.
  dohEnabled: boolean;
  dohTemplateId: string;
  dohCustomTemplates: DohTemplate[];
  // Smart network profiles: auto-apply a settings overlay (limits / adaptive /
  // DoH) based on which network you're on, keyed by the gateway MAC. Off by
  // default; the profile list lives in networkProfiles (a separate store key).
  networkProfilesEnabled: boolean;
  // Proxy settings
  proxyEnabled: boolean;
  proxyType: 'http' | 'https' | 'socks5';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyPassword: string;
  // Watch folder
  watchFolderEnabled: boolean;
  watchFolderPath: string;
  watchFolderDeleteAfterAdd: boolean;
  // Clipboard magnet watcher (main-process 2s poll; opt-in, default OFF).
  // Optional: absent on installs that predate 2.11 — treat as false.
  clipboardWatchEnabled?: boolean;
  // Move completed downloads to another folder, then keep seeding from there
  autoMoveEnabled: boolean;
  autoMovePath: string;
  // Mobile web remote (LAN control + streaming from a phone browser)
  webRemoteEnabled: boolean;
  webRemotePort: number;
  webRemoteToken: string;          // random; carried in the pairing URL/QR
  // Default seeding limits
  defaultSeedRatioLimit: number;     // 0 = unlimited
  defaultSeedTimeLimitMinutes: number; // 0 = unlimited
  // Notifications
  enableNotifications: boolean;
  enableSounds: boolean;
  notifyOnComplete: boolean;
  notifyOnError: boolean;
  notificationPolicy?: import('./notification-policy').NotificationPolicy;
  // Disk-space guard
  diskGuardEnabled: boolean;       // Auto-pause all torrents when free space is low
  diskGuardMinFreeMB: number;      // Threshold in MB (default 2048)
  // Sharing
  roomResources?: import('./room-resources').RoomResourcePolicy;
  shareUseTurn?: boolean;          // Use TURN relays for share links (default true).
                                   // Off = more private (no third-party relay) but
                                   // won't connect through symmetric NAT.
  // Optional user-supplied TURN relay (zero-cost ladder, last resort). Covers the
  // rare both-symmetric-NAT case that peer-relay can't, and relays file bytes too.
  // One side configuring it is enough: that member's relay address is publicly
  // reachable. Credential is encrypted at rest.
  customTurnUrl?: string;          // e.g. "turn:relay.example.com:3478" ('' = none)
  customTurnUsername?: string;
  customTurnCredential?: string;
  // Optional user-supplied WebRTC rendezvous trackers, comma/newline-separated.
  // REPLACES the public default set for rooms, share links and remote cast — for
  // people running their own bittorrent-tracker, or who would rather not announce
  // to public ones. Empty or all-invalid ⇒ the public defaults are used, so a typo
  // can never leave a room with nothing to announce to. See resolveTrackers().
  customTrackers?: string;         // e.g. "wss://tracker.example.com" ('' = defaults)
  // Virtual-LAN (Phase 2B): are we willing to FORWARD another pair's LAN frames
  // when they have no direct path? Absent ⇒ true. Two costs, both deliberate and
  // both user-visible in the room's LAN panel:
  //   • bandwidth — forwarding spends this install's uplink (hard token-bucket
  //     capped, and the panel shows a live "Relaying for N" readout);
  //   • privacy — the tunnel is DTLS per LEG, so a relaying install TERMINATES
  //     the encryption and can read the plaintext LAN packets it forwards. That
  //     fact is stated in the toggle's own description string, not only here.
  // Turning it off publishes relay:false, which removes this install from every
  // peer's candidate set, and stops forwarding on the very next packet.
  lanRelayEnabled?: boolean;
  updatedAt: Date;
}

// Privacy Settings types
export interface PrivacyConfig {
  anonymousMode: boolean;
  encryptStorage: boolean;
  disableLogs: boolean;
  vpnCheck: boolean;
  clearDataOnExit: boolean;
  ephemeralPeerId: boolean;
  sanitizeLogs: boolean;
  vpnKillSwitch: boolean;   // Auto-pause all torrents if the VPN drops
  vpnBindEngine?: boolean;  // Bind the native engine's peer sockets to the VPN
                            // adapter (fail-closed; applied at engine start).
                            // Optional: absent on installs that predate 2.11.
}

/**
 * What the RUNNING native engine is bound to. Null status = feature off or the
 * webtorrent engine (which cannot bind). `fallback` means the engine started
 * with no VPN present and was bound to loopback — working, but peerless until
 * the VPN connects and the guard re-binds it.
 */
export interface VpnBindStatus {
  enabled: boolean;
  boundIp: string | null;  // null while in the loopback fallback
  iface: string | null;
  fallback: boolean;
}

/** privacy:getVpnBindStatus reply: live engine state + the persisted toggle. */
export interface VpnBindReport {
  running: VpnBindStatus | null; // null: webtorrent engine or mirror not yet fed
  configured: boolean;
}

/** app:vpnBindStatus push payload (guard → renderer). */
export interface VpnBindEvent {
  kind: 'lost' | 'rebound' | 'restored';
  boundIp?: string;
}

export interface VPNDetectionResult {
  state: import('./vpn-status').VpnState;
  isVPNActive: boolean;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  indicators: {
    vpnInterface: boolean;
    vpnDNS: boolean;
    vpnRoutes: boolean;
  };
  details: {
    detectedInterfaces: string[];
    routedInterface?: string;
    ipv6Bypass: boolean;
    proxyConfigured: boolean | null;
    publicIP?: string;
    localIP?: string;
    vpnProvider?: string;
  };
}

/** UPnP port-forwarding status surfaced in Advanced settings. */
export type PortForwardState = 'disabled' | 'mapping' | 'mapped' | 'unsupported' | 'failed';
export interface PortForwardStatus {
  state: PortForwardState;
  port: number | null;
  method: 'upnp' | null;
  externalIp?: string;
  error?: string;
  updatedAt: number;
}

/** One-call privacy snapshot for the dashboard (VPN + geo/ISP of public IP). */
export interface IpInfo {
  state: import('./vpn-status').VpnState;
  ip?: string;
  country?: string;
  region?: string;
  city?: string;
  org?: string;            // ISP / hosting org, e.g. "AS9009 M247 Europe SRL"
  vpnActive: boolean;
  vpnProvider?: string;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  interfaces: string[];
  routedInterface?: string;
  ipv6Bypass: boolean;
  proxyConfigured: boolean | null;
  proxyIp?: string;
  proxyCountry?: string;
  // Direct HTTPS probe, not a measurement of the addresses seen by torrent peers.
  fetchedAt: number;
}

// One country's aggregated presence in the live swarm map. Peers are grouped by
// country (resolved offline via a country-level IP DB) — never by exact address,
// so no peer IP leaves the machine and none is shown in the UI.
export interface SwarmGeoPoint {
  country: string;   // ISO 3166-1 alpha-2, uppercase
  count: number;     // connected peer-connections resolved to this country
  downBps: number;   // aggregate download speed from these peers
  upBps: number;     // aggregate upload speed to these peers
  seeds: number;     // of `count`, how many are complete (seeders)
}

/** Transport mix of the connections behind a SwarmGeo snapshot. */
export interface SwarmTransport {
  total: number;     // connections with a known transport
  utp: number;
  tcp: number;
  webrtc: number;    // webtorrent engine only
  encrypted: number; // protocol-encrypted connections (webrtc counts — DTLS)
}

// Live snapshot for the swarm world map (polled by the renderer).
export interface SwarmGeo {
  points: SwarmGeoPoint[];
  totalConns: number; // total peer-connections considered (incl. unresolved/IPv6)
  resolved: number;   // connections resolved to a country
  torrents: number;   // active torrents contributing peers
  transport?: SwarmTransport;
  dht?: boolean;      // whether peer discovery via DHT is enabled
}

// Live network-health snapshot for the adaptive-throttle indicator.
export interface NetworkHealth {
  adaptive: {
    active: boolean;          // throttle enabled AND its probe loop is running
    latencyMs: number | null; // last measured WAN round-trip
    baselineMs: number | null;// unloaded baseline it compares against
    capKbps: number;          // current adaptive upload ceiling, -1 = unlimited
    congested: boolean;       // last sample exceeded the congestion threshold
  };
  uploadBps: number;          // current aggregate upload throughput (bytes/sec)
}

/**
 * The transport flags the RUNNING engine was actually constructed with — what a
 * changed setting has to be compared against to know whether a restart is owed.
 *
 * `null` means the running engine applies these live and no restart is ever
 * needed (transmission pushes all of them over RPC). Only the webtorrent client
 * reports a shape here, because it fixes utp/dht in its constructor.
 *
 * PEX and LSD are absent on purpose: webtorrent has no PEX switch and no LSD
 * implementation, so there is no running value to diverge from.
 */
export interface RunningTransport {
  utp: boolean;
  dht: boolean;
}

// Scheduler types
export interface ScheduleEntry {
  id: string;
  days: number[];      // 0-6 (Sun-Sat)
  startTime: string;   // "HH:MM"
  endTime: string;     // "HH:MM"
  speedLimit?: number; // Optional speed limit in KB/s
}

export interface SchedulerConfig {
  enabled: boolean;
  schedules: ScheduleEntry[];
}

// Create Torrent types
export interface CreateTorrentOptions {
  name?: string;
  comment?: string;
  createdBy?: string;
  announceList: string[][];
  urlList?: string[];
  private?: boolean;
  pieceLength?: number; // in bytes, must be power of 2
  source?: string;
}

export interface CreateTorrentRequest {
  requestId?: string; // Correlates progress and cancellation with this creation only.
  sourcePaths: string[]; // Files or folders to include
  outputPath: string; // Where to save .torrent file
  options: CreateTorrentOptions;
  startSeeding?: boolean; // Auto-start seeding after creation
  excludePaths?: string[]; // Absolute file paths to exclude from the torrent
}

// A node in the real (recursive) file tree returned by fs:getFileTree
export interface FsFileNode {
  path: string;        // absolute path
  name: string;
  size: number;
  isDirectory: boolean;
  children?: FsFileNode[];
}

export interface CreateTorrentResult {
  torrentFilePath: string;
  infoHash: string;
  magnetUri: string;
  totalSize: number;
  pieceCount: number;
  pieceLength: number;
  /** Saving metadata succeeds independently of the optional seeding action. */
  seedingStatus?: 'not-requested' | 'queued' | 'failed';
  seedingError?: string;
  /** Opaque main-process receipt for starting/retrying this saved result. */
  seedRetryId?: string;
}

export interface CreateTorrentProgress {
  requestId?: string;
  stage: 'hashing' | 'writing' | 'verifying' | 'complete';
  progress: number; // 0-1
  message: string;
}

// Collaborative Seeding Network types
export interface SeederInfo {
  peerId: string;          // Anonymous peer ID (hash)
  lastSeen: number;        // Timestamp
  uploadSpeed: number;     // Current upload speed in bytes/s
  reputation: number;      // Reputation score (0-100)
  seedingTime: number;     // How long seeding this torrent (seconds)
}

export interface SeedingPriority {
  infoHash: string;
  rarity: number;          // 0-100 (100 = very rare, few seeders)
  demand: number;          // 0-100 (how many people want to download)
  importance: number;      // 0-100 (importance for ecosystem)
  bounty: number;          // Points reward for seeding this torrent
}

export interface UserReputation {
  userId: string;          // Anonymous user ID
  points: number;          // Accumulated points
  uploadedTotal: number;   // Total uploaded bytes
  downloadedTotal: number; // Total downloaded bytes
  ratio: number;           // Upload/Download ratio
  rareTorrentsSeeded: number; // How many rare torrents seeded
  level: number;           // Level (1-10)
  badges: string[];        // ["FirstSeeder", "RareCollector", "SpeedDemon"]
  createdAt: Date;
  updatedAt: Date;
}

export interface SeedingRecommendation {
  downloadId: string;
  torrentName: string;
  allocatedBandwidth: number; // KB/s
  expectedBounty: number;
  reason: string;
  priority: SeedingPriority;
}

export interface SeedingPlan {
  torrents: SeedingRecommendation[];
  totalExpectedBounty: number;
}

export interface ReputationTransaction {
  id: string;
  type: 'earn' | 'spend' | 'bonus';
  amount: number;
  reason: string;
  timestamp: number;
  metadata?: {
    infoHash?: string;
    downloadId?: string;
    badge?: string;
  };
}

export interface Badge {
  id: string;
  name: string;
  description: string;
  icon: string;
  earnedAt: Date | null;
}

// IPC API types
export interface AddDownloadRequest extends DownloadDefaults {
  /** Main-generated only. The proxy strips caller-supplied receipts. */
  automation?: import('./automation-rules').DownloadAutomation;
  sourceType: SourceType;
  sourceUri: string;
  savePath?: string;
  name?: string;
  selectedFiles?: number[];
  // Category to file the download under, as a Category id ("movies", …). Lands
  // on Download.category. Without this, everything grabbed by RSS or added from
  // search arrived unlabelled and had to be sorted by hand.
  categoryId?: string;
  // Add without starting: the record shows up paused and waits to be resumed.
  paused?: boolean;
  /** Opaque registered search sources; resolved in main, never persisted as capabilities. */
  searchSourceRefs?: string[];
}

export interface TorrentInfo {
  name: string;
  files: {
    path: string;
    size: number;
    index: number;
  }[];
  totalSize: number;
}

// RSS types
export interface RSSFeed {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  autoDownload: boolean;
  filter?: string;              // Regex filter for item names
  lastChecked?: string;         // ISO date string
  intervalMinutes: number;      // Check interval
  savePath?: string;            // Override default save path
  categoryId?: string;          // Category applied to everything this feed grabs
  addPaused?: boolean;          // Grab into the list without starting the transfer

  // Health. A feed that 404s used to look exactly like a healthy one.
  lastError?: string;
  lastStatus?: 'ok' | 'failed' | 'unchanged';
  consecutiveFailures?: number; // Drives the retry backoff
  lastItemCount?: number;

  // Conditional GET, so an unchanged feed costs one 304 instead of the document.
  etag?: string;
  lastModified?: string;
}

/**
 * An auto-download rule.
 *
 * Replaces the one-regex-per-feed arrangement, where a feed could carry exactly
 * one filter going to exactly one path — you couldn't follow a show across two
 * feeds, run two rules over one feed, or disable a rule without disabling the
 * feed.
 */
export interface RSSRule {
  id: string;
  name: string;
  enabled: boolean;
  feedIds: string[];            // Empty = every feed
  mode: 'wildcard' | 'regex';   // Wildcard by default; few people write regex
  include: string;
  exclude?: string;
  minSize?: number;             // Bytes
  maxSize?: number;
  minSeeds?: number;
  maxAgeDays?: number;
  savePath?: string;
  categoryId?: string;
  addPaused?: boolean;
  /** One copy per episode, whichever release group posts it. */
  smartEpisode?: boolean;
  /** Ignore anything before this point, e.g. "S02E03". */
  startFrom?: string;
  lastMatch?: string;           // ISO date of the most recent grab
  /** Episode keys already taken, so a re-post isn't grabbed again. */
  grabbedKeys?: string[];
}

export interface RSSItem {
  guid: string;
  title: string;
  link: string;                 // Magnet or torrent URL
  pubDate?: string;
  downloaded: boolean;
  read?: boolean;               // Seen by the user — drives the unread count
  ignored?: boolean;            // Dismissed: kept for dedupe, hidden from the list
  pendingAutoGrab?: boolean;    // New since seeding, awaiting a rule decision or retry
  size?: number;
  seeds?: number;               // When the feed publishes one (torrent:seeds, nyaa:seeders)
  feedId: string;
}

// Search types
export interface SearchProvider {
  id: string;
  name: string;
  url: string;                  // Jackett base URL or custom API URL (for 'script': absolute script path)
  apiKey?: string;
  // Optional login for auth'd indexers (e.g. a RuTracker script plugin). Stored
  // encrypted at rest like apiKey; passed to script providers as TH_USERNAME /
  // TH_PASSWORD env vars so the scraping stays in the (userland) plugin.
  username?: string;
  password?: string;
  enabled: boolean;
  type: 'jackett' | 'torznab' | 'custom' | 'archive' | 'script' | 'rutracker';
  builtIn?: boolean;            // Pre-seeded provider (e.g. Internet Archive) — not user-removable
}

// Result of probing the host for a usable Python interpreter (for 'script' providers)
export interface PythonStatus {
  found: boolean;
  path?: string;                // Resolved interpreter (e.g. "python3", "C:\\Python\\python.exe")
  version?: string;             // e.g. "Python 3.12.1"
}

export interface SearchResult {
  /** Stable source/topic identity until the user requests its actual torrent. */
  deferredSource?: string;
  /** Time main received the provider response. A cache replay keeps this time. */
  checkedAt?: number;
  /** Optional source-reported track labels; not a file inspection. */
  media?: import('./release-languages').ReleaseMedia;
  /** Opaque source identities registered by main; retained when merging results. */
  sourceRefs?: string[];
  /** Persistent source fingerprints generated in main; no URLs or secrets. */
  historyKeys?: string[];
  title: string;
  magnetUri?: string;
  torrentUrl?: string;
  size: number;
  seeds: number;
  leechers: number;
  provider: string;              // The configured provider (e.g. "Jackett")
  // The indexer the row actually came from. Jackett/Prowlarr aggregate many
  // trackers behind one provider, and without this every row was labelled with
  // the aggregator's name.
  indexer?: string;
  publishDate?: string;
  category?: string;
  infoHash?: string;
  detailsUrl?: string;           // Release page, for "open in browser"
  grabs?: number;                // Times downloaded, where the indexer reports it
  freeleech?: boolean;           // Torznab downloadvolumefactor === 0
  imdbId?: string;
}

/** A category an indexer actually supports, from its Torznab caps document. */
export interface SearchCategory {
  id: string;
  name: string;
}

/**
 * What a provider says it can do. The category dropdown was hardcoded newznab
 * numbers, which mean nothing to a custom or script provider and only
 * coincidentally match a given Torznab indexer.
 */
export interface SearchCaps {
  categories: SearchCategory[];
  /** False when the indexer's caps document says plain search is unavailable. */
  searchAvailable: boolean;
}

/** How one provider fared during a search — rendered as a status strip. */
export interface ProviderStat {
  nextPage?: string;
  errorCode?: import('./provider-network').ProviderNetworkError['code'];
  providerId?: string;
  name: string;
  count: number;
  ms: number;
  error?: string;
  state: 'pending' | 'ok' | 'failed';
}

/**
 * One push from an in-flight search. Providers report as they finish rather
 * than the whole search waiting on its slowest member (a script provider can
 * take 25 seconds); the final message carries `done`.
 */
export interface SearchProgress {
  searchId: string;
  done: boolean;
  stat?: ProviderStat;
  results?: SearchResult[];
}

// IP Blocklist types
export interface IPBlocklist {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  lastUpdated?: string;         // ISO date string
  entryCount?: number;
}


export interface AppUpdateStatus {
  kind: 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'dev-disabled';
  version?: string;
  percent?: number;
  message?: string;
}

export interface IpcApi {
  devices: import('./device-ui').DevicesApi;
  automation: import('./automation-rules').AutomationApi;
  events: import('./app-events').AppEventsApi;
  externalPlayer: import('./external-player').ExternalPlayerApi;
  historyPlayback: {
    relocations: () => Promise<import('./media-relocation').MediaRelocationView[]>;
    chooseRelocation: (target: import('./media-relocation').MediaRelocationTarget, folder?: boolean) => Promise<import('./media-relocation').MediaRelocationPreview | null>;
    confirmRelocation: (token: string) => Promise<import('./media-relocation').MediaRelocationView>;
    cancelRelocation: (token: string) => Promise<void>;
    libraryFiles: (id: string, limit?: number) => Promise<import('./history-playback').HistoryLibraryFiles>;
    files: (id: string) => Promise<import('./history-playback').HistoryPlaybackFile[]>;
    stream: (id: string, index: number, opts?: import('./history-playback').HistoryPlaybackOptions) => ReturnType<IpcApi['getStreamUrl']>;
    audio: (id: string, index: number) => Promise<import('./player-preferences').AudioTrack[]>;
    subtitles: (id: string, index: number) => Promise<import('./player-preferences').SubtitleTrack[]>;
    vtt: (id: string, index: number, key: string) => Promise<string>;
    duration: (id: string, index: number) => Promise<number | null>;
    stop: (id: string) => Promise<void>;
  };
  // Downloads
  addDownload: (request: AddDownloadRequest) => Promise<Download>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  removeDownload: (id: string, deleteFiles: boolean, previewToken?: string) => Promise<import('./download-removal').DownloadRemovalResult>;
  previewDownloadDeletion: (id: string) => Promise<import('./download-removal').DownloadDeletionPreview>;
  getDownloadUndo: () => Promise<import('./download-removal').DownloadUndoState>;
  onNotificationSound: (callback: () => void) => () => void;
  undoDownloadRemoval: (token: string) => Promise<import('./download-removal').DownloadUndoResult>;
  onDownloadUndoChanged: (callback: () => void) => () => void;
  seedingLibrary: {
    list: () => Promise<import('./seeding-library').SeedingLibraryState>;
    hide: (id: string, hidden: boolean) => Promise<void>;
    restore: (id: string, mode: import('./seeding-library').SeedRestoreMode) => Promise<import('./seeding-library').SeedRestoreResult>;
    forget: (id: string) => Promise<void>;
    onChanged: (callback: () => void) => () => void;
  };
  stopSeeding: (id: string) => Promise<void>;
  retryDownload: (id: string) => Promise<void>;
  recheckDownload: (id: string) => Promise<void>;
  getDownloads: () => Promise<Download[]>;
  inspectDownloadHelp: (id: string) => Promise<import('./download-help').DownloadHelpReport>;
  getTorrentFiles: (id: string) => Promise<TorrentFile[]>;
  getStreamUrl: (id: string, fileIndex: number, opts?: { transcode?: boolean; audioTrack?: number; startTime?: number }) => Promise<{ url: string; name: string; kind: 'video' | 'audio' | 'other'; transcoded: boolean; startTime?: number }>;
  stopStream: (id: string, fileIndex?: number) => Promise<void>;
  getEpisodePrefetchSupport: () => Promise<{ supported: boolean }>;
  getEngineCapabilities: () => Promise<import('./engine-capabilities').EngineCapabilities>;
  seedCalls: {
    state: (id: string) => Promise<import('./seed-calls').SeedCallState>;
    act: (id: string, roomId: string, action: import('./seed-calls').SeedCallAction) => Promise<import('./seed-calls').SeedCallError | undefined>;
  };
  prefetchEpisode: (id: string, request: import('./episode-prefetch').EpisodePrefetchRequest) => Promise<import('./episode-prefetch').EpisodePrefetchResult>;
  stopEpisodePrefetch: (id: string, lease: string) => Promise<void>;
  shareStart: (downloadId: string) => Promise<ShareInfo>;
  directShare: {
    discover(): Promise<string | null>;
    status(): Promise<import('./direct-share').DirectShareStatus>;
    start(input: import('./direct-share').DirectShareRequest, downloadId?: string): Promise<import('./direct-share').DirectShareLink | null>;
    stop(): Promise<void>;
  };
  browserAccess: {
    status(): Promise<import('./direct-share').BrowserAccessStatus>;
    start(input: import('./direct-share').BrowserAccessRequest): Promise<import('./direct-share').BrowserAccessStatus>;
    stop(): Promise<void>;
    enableRelay(): Promise<string>;
    disableRelay(): Promise<void>;
    voiceRelay(enabled: boolean): Promise<import('./direct-share').BrowserAccessStatus>;
    roomLink(roomId: string): Promise<string>;
  };
  roomGuest: {
    list(roomId: string): Promise<import('./room-guest-access').RoomGuestGrant[]>;
    create(roomId: string, label: string, permissions: import('./room-guest-access').RoomGuestPermissions): Promise<{ grant: import('./room-guest-access').RoomGuestGrant; url: string }>;
    update(roomId: string, id: string, permissions: import('./room-guest-access').RoomGuestPermissions): Promise<import('./room-guest-access').RoomGuestGrant>;
    revoke(roomId: string, id: string): Promise<void>;
    open(url: string): Promise<void>;
  };
  shareStop: (downloadId: string) => Promise<{ ok: boolean }>;
  shareGet: (downloadId: string) => Promise<(ShareInfo & { peers: number }) | null>;
  shareList: () => Promise<ShareInfo[]>;
  getTorrentInfo: (params: { torrentPath?: string; magnetUri?: string }) => Promise<TorrentInfo>;
  setDownloadCategory: (id: string, category: string | null) => Promise<void>;
  getAppStats: () => Promise<{
    totalDownloads: number;
    totalUploaded: string;
    totalDownloaded: string;
    diskUsage: string;
    activeDownloads: number;
    completedDownloads: number;
  }>;
  // Priority 1: new torrent controls
  setSequentialDownload: (id: string, enabled: boolean) => Promise<void>;
  setFilePriority: (id: string, fileIndex: number, priority: FilePriority) => Promise<void>;
  setSeedRatioLimit: (id: string, ratio: number) => Promise<void>;
  setSeedTimeLimit: (id: string, minutes: number) => Promise<void>;
  // Peers
  getPeers: (id: string) => Promise<PeerInfo[]>;
  /** Drop a connected peer by address (`ip:port`). persist = also write a /32 into the blocklist. */
  banPeer: (address: string, persist: boolean) => Promise<void>;
  // Live swarm world map: peers across all active torrents, grouped by country.
  getSwarmGeo: () => Promise<SwarmGeo>;
  // Tracker management
  getTrackers: (id: string) => Promise<TrackerInfo[]>;
  addTracker: (id: string, url: string) => Promise<void>;
  removeTracker: (id: string, url: string) => Promise<void>;
  reannounceDownload: (id: string) => Promise<void>;
  getPieces: (id: string) => Promise<TorrentPieces>;
  setDownloadLocation: (id: string, location: string, move: boolean) => Promise<void>;

  // Settings
  getSettings: () => Promise<AppSettings>;
  resourceMode: {
    get: () => Promise<import('./resource-mode').ResourceModeSnapshot>;
    set: (mode: import('./resource-mode').ResourceMode) => Promise<import('./resource-mode').ResourceModeSnapshot>;
    onChanged: (listener: (snapshot: import('./resource-mode').ResourceModeSnapshot) => void) => () => void;
  };
  getEffectiveSettings: () => Promise<import('./effective-settings').EffectiveSettingsSnapshot>;
  applyWorkingProfile: (request: import('./working-profiles').WorkingProfileRequest) => Promise<{ success: boolean }>;
  updateSettings: (settings: Partial<AppSettings>) => Promise<AppSettings>;
  exportSettings: (options?: import('./interface-preferences').SettingsTransferOptions) => Promise<{ success: boolean; path?: string }>;
  importSettings: (options?: import('./interface-preferences').SettingsTransferOptions) => Promise<{ success: boolean }>;
  restoreSettings: (options?: import('./interface-preferences').SettingsTransferOptions) => Promise<{ success: boolean }>;
  recoverSettingsTransfer: () => Promise<{ success: boolean }>;
  getSettingsTransferStatus: () => Promise<import('./interface-preferences').SettingsTransferStatus>;
  getSettingsExportOperation: () => Promise<import('./operations').OwnedOperation | null>;
  onSettingsExportOperation: (callback: () => void) => () => void;
  onCategoriesChanged: (callback: () => void) => () => void;
  // Watch folder
  getWatchFolderStatus: () => Promise<{ active: boolean; path: string }>;
  setWatchFolder: (path: string, enabled: boolean, deleteAfterAdd: boolean) => Promise<void>;

  // System
  getAutoLaunch: () => Promise<boolean>;
  setAutoLaunch: (enabled: boolean) => Promise<{ success: boolean }>;
  setCloseToTray: (enabled: boolean) => Promise<{ success: boolean }>;
  setMinimizeToTray: (enabled: boolean) => Promise<{ success: boolean }>;
  // Auto-update
  getUpdateStatus: () => Promise<AppUpdateStatus | null>;
  checkForUpdates: () => Promise<{ ok: boolean; reason?: string }>;
  downloadUpdate: () => Promise<{ ok: boolean }>;
  quitAndInstallUpdate: () => Promise<{ ok: boolean }>;
  onUpdateStatus: (callback: (status: AppUpdateStatus) => void) => () => void;
  getAppVersion: () => Promise<string>;
  relaunchApp: () => Promise<{ ok: boolean }>;
  getRunningEngine: () => Promise<'native' | 'webtorrent'>;
  isDefaultClient: () => Promise<boolean>;
  setDefaultClient: () => Promise<{ success: boolean }>;

  // Categories
  getCategories: () => Promise<Category[]>;
  addCategory: (category: Omit<Category, 'id'>) => Promise<Category>;
  updateCategory: (id: string, category: Partial<Category>) => Promise<Category>;
  deleteCategory: (id: string) => Promise<void>;

  // Scheduler
  getScheduler: () => Promise<SchedulerConfig>;
  updateScheduler: (config: Partial<SchedulerConfig>) => Promise<SchedulerConfig>;

  // File dialogs
  selectDirectory: () => Promise<string | null>;
  selectTorrentFile: () => Promise<{ path: string; content: string } | null>;
  selectTorrentFiles: () => Promise<string[]>;
  selectFilesForTorrent: () => Promise<string[] | null>;
  selectFolderForTorrent: () => Promise<string | null>;
  selectSaveTorrentPath: (defaultName: string) => Promise<string | null>;
  
  // File system operations
  getPathInfo: (path: string) => Promise<{
    isDirectory: boolean;
    size: number;
    fileCount: number;
    name: string;
  }>;
  getFileTree: (sourcePaths: string[]) => Promise<FsFileNode[]>;

  // Shell operations
  openPath: (path: string) => Promise<void>;
  showItemInFolder: (path: string) => Promise<void>;

  // Cache management
  clearCache: () => Promise<{ success: boolean }>;
  storage: {
    scan(id: string): Promise<import('./storage-overview').StorageReport>;
    cancel(id: string): Promise<void>;
    onProgress(callback: (progress: import('./storage-overview').StorageProgress) => void): () => void;
  };

  // Create torrent
  createTorrent: (request: CreateTorrentRequest) => Promise<CreateTorrentResult>;
  cancelCreateTorrent: (requestId: string) => Promise<boolean>;
  retryCreatedTorrentSeed: (seedRetryId: string) => Promise<CreateTorrentResult>;
  getDefaultTrackers: () => Promise<string[][]>;

  // Stats subscription
  onDownloadStats: (callback: (stats: DownloadStats[]) => void) => () => void;
  onCreateTorrentProgress: (callback: (progress: CreateTorrentProgress) => void) => () => void;

  // Privacy & Security
  getPrivacyConfig: () => Promise<PrivacyConfig>;
  updatePrivacyConfig: (updates: Partial<PrivacyConfig>) => Promise<PrivacyConfig>;
  getVpnBindStatus: () => Promise<VpnBindReport>;
  checkVPN: () => Promise<VPNDetectionResult>;
  getIpInfo: () => Promise<IpInfo>;
  getNetworkHealth: () => Promise<NetworkHealth>;
  /** Transport flags the running engine was built with; null = applied live. */
  getRunningTransport: () => Promise<RunningTransport | null>;
  // DNS-over-HTTPS resolver management
  getDohTemplates: () => Promise<DohTemplate[]>;                       // built-in + custom
  addDohTemplate: (name: string, url: string) => Promise<DohTemplate>; // add a custom resolver
  deleteDohTemplate: (id: string) => Promise<{ ok: boolean }>;         // remove a custom resolver
  testDohResolver: (url: string) => Promise<{ ok: boolean; ms?: number; ip?: string; error?: string }>;
  // Smart network profiles
  getCurrentNetwork: () => Promise<NetworkInfo>;
  getNetworkProfiles: () => Promise<{ profiles: NetworkProfile[]; activeId: string | null; current: NetworkInfo }>;
  saveNetworkProfile: (profile: NetworkProfile) => Promise<NetworkProfile>;
  deleteNetworkProfile: (id: string) => Promise<{ ok: boolean }>;
  onNetworkProfile: (callback: (payload: { current: NetworkInfo; activeId: string | null }) => void) => () => void;
  isEncryptionAvailable: () => Promise<boolean>;
  clearAllData: () => Promise<{ success: boolean }>;
  openLogsFolder: () => Promise<{ ok: boolean }>;
  clearLogs: () => Promise<{ removed: number }>;
  getPortForwardStatus: () => Promise<PortForwardStatus>;

  // App events
  onOpenTorrent: (callback: (torrentUri: string) => void) => () => void;
  onOpenRoomPublication: (callback: (filename: string) => void) => () => void;
  publicShares: import('./public-shares').PublicSharesApi;
  onJoinInvite: (callback: (invite: string) => void) => () => void;
  // Renderer announces its IPC listeners are attached (flushes buffered OS opens)
  notifyReady: () => void;
  // Frameless-window controls for the custom HUD title bar.
  win: {
    minimize: () => void;
    toggleMaximize: () => void;
    close: () => void;
    isMaximized: () => Promise<boolean>;
    onMaximizeChange: (callback: (max: boolean) => void) => () => void;
    /** A dock pop-out closed — including deaths its own renderer could never
     *  report (OS close, close-to-tray, a window that died before it ran). */
    onPopoutClosed: (callback: (frameName: string) => void) => () => void;
    /** A pop-out was refused, with the reason, so the UI can explain it. */
    onPopoutDenied: (callback: (info: { frameName: string; reason: string }) => void) => () => void;
    /**
     * Controls for a FRAMELESS dock pop-out, addressed BY FRAME NAME.
     *
     * Not by sender: a pop-out's React tree lives in the MAIN renderer's realm
     * (the room window portals DOM into an about:blank child), so every send from
     * that window's title bar carries the room window as its sender.
     */
    popoutMinimize: (frameName: string) => void;
    popoutToggleMaximize: (frameName: string) => void;
    popoutIsMaximized: (frameName: string) => Promise<boolean>;
    onPopoutMaximizeChange: (callback: (info: { frameName: string; maximized: boolean }) => void) => () => void;
    /**
     * Is the pointer inside ANY window of this app? The dock's drag-out tear-off
     * asks before turning a released tab into a window.
     *
     * It has to be main's answer: renderer screen coordinates are CSS px under
     * `webFrame.setZoomFactor` (so not DIP, and not comparable with window bounds),
     * and a renderer cannot enumerate windows it did not open itself.
     */
    pointerOverApp: () => Promise<boolean>;
  };
  // Mirror the renderer's UI language to main (localizes tray/dialogs/notifications)
  setLanguage: (lang: string) => void;
  // UI scale via webFrame zoom (scales viewport too, unlike CSS zoom)
  setZoomFactor: (factor: number) => void;
  appearance: {
    getAcrylic: () => Promise<AcrylicStatus>;
    setAcrylic: (enabled: boolean, material?: import('./appearance').NativeMaterial) => Promise<AcrylicStatus>;
    onAcrylicChanged: (callback: (status: AcrylicStatus) => void) => () => void;
  };
  // Resolve the absolute path of a dropped/selected File (webUtils.getPathForFile)
  getPathForFile: (file: File) => string;
  // Bulk torrent actions (the tray menu calls the manager directly)
  pauseAll: () => Promise<{ paused: number }>;
  resumeAll: () => Promise<{ resumed: number }>;
  // Alternative ("turbo"/turtle) speed-limit quick toggle
  setAltSpeed: (enabled: boolean) => Promise<{ altSpeedEnabled: boolean }>;
  getAltSpeed: () => Promise<{ altSpeedEnabled: boolean }>;
  // Mobile web remote
  webRemote: {
    getInfo: () => Promise<{ enabled: boolean; running: boolean; url: string | null; port: number }>;
    setEnabled: (enabled: boolean) => Promise<{ enabled: boolean; running: boolean; url: string | null; port: number }>;
    regenToken: () => Promise<{ enabled: boolean; running: boolean; url: string | null; port: number }>;
  };
  onVpnDropped: (callback: (info: { paused: number; rooms?: boolean; publicIP?: string }) => void) => () => void;
  onVpnRestored: (callback: () => void) => () => void;
  // Engine VPN-bind lifecycle: lost = bound address vanished (sockets dead),
  // rebound = engine restarted onto a new VPN IP, restored = same IP came back.
  onVpnBindStatus: (callback: (info: VpnBindEvent) => void) => () => void;
  // On-completion action (one-shot; state lives in main, renderer mirrors it)
  getCompletionAction: () => Promise<CompletionActionState>;
  setCompletionAction: (action: CompletionAction) => Promise<{ ok: boolean }>;
  onCompletionActionChanged: (callback: (action: CompletionAction) => void) => () => void;
  onCompletionActionPending: (callback: (pending: CompletionPending | null) => void) => () => void;
  // Startup "VPN not detected" advisory + its "Don't show again" opt-out
  onVpnWarning: (callback: (info: { publicIP?: string }) => void) => () => void;
  vpnWarningDismissed: () => void;
  onDiskLow: (callback: (info: { paused: number; freeBytes: number; thresholdBytes: number }) => void) => () => void;
  onDiskRecovered: (callback: () => void) => () => void;

  // RSS
  rss: {
    getFeeds: () => Promise<RSSFeed[]>;
    addFeed: (feed: Omit<RSSFeed, 'id'>) => Promise<RSSFeed>;
    updateFeed: (id: string, updates: Partial<RSSFeed>) => Promise<RSSFeed>;
    removeFeed: (id: string) => Promise<void>;
    checkFeed: (id: string) => Promise<RSSItem[]>;
    checkAll: () => Promise<void>;
    getItems: (feedId: string) => Promise<RSSItem[]>;
    markDownloaded: (guid: string) => Promise<void>;
    clearItems: (feedId?: string, onlyDownloaded?: boolean) => Promise<{ removed: number }>;
    markRead: (guids: string[], read?: boolean) => Promise<void>;
    markFeedRead: (feedId?: string) => Promise<{ marked: number }>;
    ignoreItems: (guids: string[], ignored?: boolean) => Promise<void>;

    // OPML — moving a subscription list in or out in one step
    exportOPML: () => Promise<{ success: boolean; count: number; path?: string }>;
    importOPML: () => Promise<{ success: boolean; added: number; skipped: number }>;

    // Auto-download rules
    getRules: () => Promise<RSSRule[]>;
    addRule: (rule: Omit<RSSRule, 'id'>) => Promise<RSSRule>;
    updateRule: (id: string, updates: Partial<RSSRule>) => Promise<RSSRule>;
    removeRule: (id: string) => Promise<void>;
    /** What this rule (saved or not) matches among stored items. */
    previewRule: (rule: RSSRule) => Promise<RSSItem[]>;
    forecastRule: (rule: RSSRule) => Promise<import('./rss-forecast').RssForecast>;
    /** Apply a saved rule to everything already stored. */
    runRule: (id: string) => Promise<{ grabbed: number; skipped: number }>;
  };

  // Search
  search: {
    getDownloadHistory: () => Promise<import('./search-download-history').SearchDownloadHistoryEntry[]>;
    clearDownloadHistory: () => Promise<void>;
    // Kicks off a search and returns immediately with the providers that will
    // report; results arrive over onProgress until `done`. A recent identical
    // search is replayed from cache unless `refresh` is set.
    start: (query: string, category?: string, refresh?: boolean, providerId?: string)
      => Promise<{ searchId: string; providers: string[]; providerIds?: string[]; cached?: boolean }>;
    more: (page: string) => Promise<{ searchId: string; providers: string[]; providerIds?: string[]; cached?: boolean }>;
    cancel: (searchId: string) => Promise<void>;
    onProgress: (callback: (progress: SearchProgress) => void) => () => void;
    getNetworkSettings: () => Promise<import('./provider-network').SearchNetworkSettings>;
    saveNetworkProfile: (profile: Omit<import('./provider-network').SearchNetworkProfile, 'id'> & { id?: string }) => Promise<import('./provider-network').SearchNetworkProfile>;
    setNetworkAccess: (id: string, access: import('./provider-network').ProviderAccess | null) => Promise<void>;
    login: (id: string) => Promise<{ success: boolean; message: string }>;
    logout: (id: string) => Promise<void>;
    resolveSource: (refs: string[]) => Promise<{ sourceType: 'magnet' | 'torrent_file'; sourceUri: string }>;
    releaseDetails: (refs: string[], requestId: string, selected?: string, refresh?: boolean) => Promise<import('./search-release-details').SearchReleaseDetails>;
    releaseImage: (assetId: string, requestId: string) => Promise<string>;
    cancelPreview: (requestId: string) => Promise<void>;
    getProviders: () => Promise<SearchProvider[]>;
    addProvider: (provider: Omit<SearchProvider, 'id'>) => Promise<SearchProvider>;
    updateProvider: (id: string, updates: Partial<SearchProvider>) => Promise<SearchProvider>;
    removeProvider: (id: string) => Promise<void>;
    testProvider: (id: string) => Promise<{ success: boolean; message: string }>;
    // Categories the enabled indexers actually support, unioned. Empty when no
    // provider can answer t=caps (custom/script only).
    getCategories: () => Promise<SearchCategory[]>;
    /** A script plugin's self-description, if it carries one. Null otherwise. */
    readManifest: (scriptPath: string) => Promise<PluginManifest | null>;
    checkPython: (force?: boolean) => Promise<PythonStatus>;
  };

  // Cast to a device on the LAN (HLS transcode / direct, with seeking)
  cast: {
    start: (id: string, fileIndex: number) => Promise<{ url: string; lan: string; port: number } | null>;
    stop: (id: string, fileIndex: number) => Promise<{ ok: boolean }>;
    // Remote streaming over WebRTC (watch on a device outside your network)
    remoteStart: (id: string, fileIndex: number) => Promise<{ url: string; sessionId: string }>;
    remoteStop: (sessionId: string) => Promise<{ ok: boolean }>;
    // Cast to TV (Chromecast / Android TV)
    tvList: () => Promise<Array<{ name: string; host: string }>>;
    tvRefresh: () => Promise<Array<{ name: string; host: string }>>;
    tvPlay: (id: string, fileIndex: number, host: string) => Promise<{ ok: boolean }>;
    tvControl: (host: string, action: 'pause' | 'resume' | 'stop') => Promise<{ ok: boolean }>;
  };

  // Audio tracks for the player (multi-audio MKV; switching restarts the transcode)
  audioTracks: {
    list: (id: string, fileIndex: number) => Promise<import('./player-preferences').AudioTrack[]>;
  };

  // Subtitles for the player (embedded text tracks + sidecar files → WebVTT)
  subtitles: {
    list: (id: string, fileIndex: number) => Promise<import('./player-preferences').SubtitleTrack[]>;
    get: (id: string, fileIndex: number, key: string) => Promise<string>;
  };

  // Friend swarms / private rooms (Phase 3)
  rooms: {
    documents: import('./room-documents').DocumentsApi;
    publications: import('./room-publications').RoomPublicationsApi;
    fileSync: {
      checkpointPreview(roomId: string, rootId: string): Promise<import('./room-file-sync-ui').SyncCheckpointPreview>;
      checkpointConfirm(roomId: string, previewId: string): Promise<void>;
      logPreview(roomId: string, rootId: string): Promise<import('./room-file-sync-ui').SyncLogPreview>;
      compactLog(roomId: string, previewId: string): Promise<import('./room-file-sync-ui').SyncLogSummary>;
      openEditor(roomId: string, rootId: string, entryId: string): Promise<import('./room-file-sync-editor').SyncEditorDraft>;
      saveEditor(roomId: string, token: string, text: string): Promise<{ revisionId: string; draft: import('./room-file-sync-editor').SyncEditorDraft | null }>;
      closeEditor(roomId: string, token: string): Promise<void>;
      rights(roomId: string, rootId: string, writers?: string[], moves?: boolean, deletes?: boolean): Promise<import('./room-file-sync-ui').SyncRightsPreview>;
      prepareDelete(roomId: string, rootId: string, entryId: string, resolve?: boolean): Promise<import('./room-file-sync-ui').SyncDeletePreview>;
      missing(roomId: string, rootId: string): Promise<import('./room-file-sync-ui').SyncMissingView>;
      prepareMissingDelete(roomId: string, rootId: string, entryId: string, stamp: string, acknowledgeMass: boolean): Promise<import('./room-file-sync-ui').SyncDeletePreview>;
      confirmDelete(roomId: string, previewId: string, keepBoth?: boolean): Promise<{ copyPath: string | null }>;
      prepareMove(roomId: string, rootId: string, entryId: string, toPath: string): Promise<import('./room-file-sync-ui').SyncMovePreview>;
      confirmMove(roomId: string, previewId: string): Promise<void>;
      pathConflict(roomId: string, rootId: string, entryId: string): Promise<import('./room-file-sync-ui').SyncPathConflict>;
      preparePathResolution(roomId: string, rootId: string, entryId: string, revisionId: string, toPath: string): Promise<import('./room-file-sync-ui').SyncPathPreview>;
      confirmPathResolution(roomId: string, previewId: string): Promise<void>;
      metadata(roomId: string, rootId: string, keep?: number): Promise<import('./room-file-sync-ui').SyncMetadataView>;
      metadataExport(roomId: string, rootId: string, password: string): Promise<import('./room-file-sync-ui').SyncMetadataExportResult | null>;
      metadataImport(roomId: string, rootId: string, password: string): Promise<number | null>;
      metadataConfirm(roomId: string, previewId: string): Promise<void>;
      confirmRights(roomId: string, previewId: string): Promise<void>;
      conflict(roomId: string, rootId: string, entryId: string): Promise<import('./room-file-sync-ui').SyncConflictPreview>;
      resolveConflict(roomId: string, previewId: string, choice: import('./room-file-sync-ui').SyncConflictChoice): Promise<{ copyPath: string | null }>;
      deferConflict(roomId: string, rootId: string, entryId: string): Promise<void>;
      history(roomId: string, rootId: string, entryId: string, offset?: number): Promise<import('./room-file-sync-ui').SyncHistoryPage>;
      fetchHistory(roomId: string, rootId: string, entryId: string): Promise<import('./room-file-sync-ui').SyncHistoryFetchResult>;
      prepareRestore(roomId: string, rootId: string, revisionId: string): Promise<import('./room-file-sync-ui').SyncRestorePreview>;
      restore(roomId: string, previewId: string): Promise<void>;
      cache(roomId: string, rootId: string, limitBytes?: number): Promise<import('./room-file-sync-ui').SyncCacheView>;
      filters(roomId: string, rootId: string, rules?: string[]): Promise<import('./room-file-sync-filters').SyncFilterPreview>;
      filterPage(roomId: string, previewId: string, offset?: number): Promise<import('./room-file-sync-filters').SyncFilterPreview>;
      confirmFilters(roomId: string, previewId: string): Promise<void>;
      backups(roomId: string, rootId: string, policy?: import('./room-file-sync-backups').SyncBackupPolicy): Promise<import('./room-file-sync-backups').SyncBackupPreview>;
      backupPage(roomId: string, previewId: string, offset?: number): Promise<import('./room-file-sync-backups').SyncBackupPreview>;
      confirmBackups(roomId: string, previewId: string): Promise<import('./room-file-sync-backups').SyncBackupResult>;
      trashPreview(roomId: string, rootId: string, selected?: string[]): Promise<import('./room-file-sync-ui').SyncTrashView>;
      trashPage(roomId: string, previewId: string, offset?: number): Promise<import('./room-file-sync-ui').SyncTrashView>;
      trashConfirm(roomId: string, previewId: string): Promise<import('./room-file-sync-ui').SyncTrashResult>;
      trashExport(roomId: string, previewId: string, operationId: string): Promise<import('./room-file-sync-ui').SyncTrashExportResult | null>;
      state(roomId: string): Promise<import('./room-file-sync-ui').SyncRoomView>;
      files(roomId: string, rootId: string, offset?: number, trash?: boolean): Promise<import('./room-file-sync-ui').SyncFilesPage>;
      choose(roomId: string, choice: import('./room-file-sync-ui').SyncFolderChoice): Promise<import('./room-file-sync-ui').SyncFolderPreview | null>;
      confirm(roomId: string, previewId: string): Promise<import('./room-file-sync-ui').SyncRoomView>;
      action(roomId: string, rootId: string, action: import('./room-file-sync-ui').SyncLocalAction, enabled?: boolean): Promise<import('./room-file-sync-ui').SyncRoomView>;
    };
    getProfile: () => Promise<RoomProfile>;
    rollSpiralAvatars: () => Promise<import('./spiral-roll').SpiralRollResult>;
    setProfile: (updates: Partial<Pick<RoomProfile, 'name' | 'avatarSeed' | 'color' | 'status' | 'avatarImg'>>) => Promise<RoomProfile>;
    create: (name: string, e2e?: boolean, autoFetch?: boolean) => Promise<RoomState>;
    join: (code: string, autoFetch?: boolean) => Promise<RoomState>;
    leave: (roomId: string, deleteFiles?: boolean, serverMode?: 'stop' | 'local') => Promise<{ ok: boolean }>;
    list: () => Promise<RoomSummary[]>;
    get: (roomId: string) => Promise<RoomState | null>;
    engineStatus: () => Promise<RoomEngineStatus>;
    diagnose: (roomId: string) => Promise<import('./room-diagnostics').RoomDiagnosticReport>;
    probeConnection: (roomId: string) => Promise<import('./room-connection-help').RoomNetworkProbe>;
    preflight: (roomId: string, action: import('./room-preflight').RoomAction, targetId?: string) => Promise<import('./room-preflight').RoomActionCheck>;
    retryConnection: (roomId: string) => Promise<import('./room-diagnostics').RoomDiagnosticReport>;
    exportDiagnostics: (roomId: string) => Promise<{ success: boolean }>;
    addFiles: (roomId: string, paths: string[], folderId?: string) => Promise<import('./room-file-add').RoomFileAddResult>;
    pickAndAddFiles: (roomId: string, folderId?: string) => Promise<import('./room-file-add').RoomFileAddResult | null>;
    pickFileUpdate: (roomId: string, fileId: string) => Promise<import('./room-file-add').RoomFileAddResult | null>;
    shareDownload: (roomId: string, downloadId: string, selectedPaths?: string[], folderName?: string) => Promise<import('./room-file-add').RoomFileAddResult>;
    listShareableFiles: (downloadId: string) => Promise<import('./room-file-add').RoomShareableList>;
    onAddFilesProgress: (callback: (progress: import('./room-file-add').RoomFileAddProgress) => void) => () => void;
    openFolder: (roomId: string) => Promise<void>;
    openFile: (roomId: string, fileId: string) => Promise<void>;
    revealFile: (roomId: string, fileId: string) => Promise<void>;
    watchFile: (roomId: string, fileId: string) => Promise<{ directUrl: string; hlsUrl: string; playerUrl: string; coverUrl?: string; direct: boolean; kind: string; name: string; streaming?: boolean }>;
    imageUrl: (roomId: string, fileId: string) => Promise<{ url: string }>;
    subtitleList: (roomId: string, fileId: string) => Promise<Array<{ key: string; label: string; lang?: string; source: 'embedded' | 'external' }>>;
    subtitleGet: (roomId: string, fileId: string, key: string) => Promise<string>;
    releaseFile: (roomId: string, fileId: string) => Promise<{ ok: boolean }>;
    reseedFile: (roomId: string, fileId: string) => Promise<{ ok: boolean }>;
    setWatchHost: (roomId: string, hostId: string) => Promise<RoomState>;
    broadcastSync: (roomId: string, payload: import('./room-watch-sync').WatchInput) => Promise<{ ok: boolean }>;
    removeFile: (roomId: string, fileId: string) => Promise<{ ok: boolean }>;
    removeFiles: (roomId: string, fileIds: string[]) => Promise<{ ok: boolean }>;
    rename: (roomId: string, name: string) => Promise<RoomState>;
    setTopic: (roomId: string, text: string) => Promise<RoomState>;
    requestFile: (roomId: string, text: string) => Promise<{ ok: boolean }>;
    markRead: (roomId: string, messageId?: string) => Promise<{ ok: boolean }>;
    pinChat: (roomId: string, messageId: string, on: boolean) => Promise<{ ok: boolean }>;
    searchChat: (roomId: string, filter: import('./room-chat-tools').RoomChatFilter, before?: string) => Promise<import('./room-chat-tools').RoomChatSearchPage>;
    setActiveRoom: (roomId: string | null) => Promise<{ ok: boolean }>;
    // Folders/sections (any member may manage; convergence is last-writer-wins)
    createFolder: (roomId: string, name: string, icon: string, color: string, parentId?: string) => Promise<RoomState>;
    updateFolder: (roomId: string, folderId: string, patch: { name?: string; icon?: string; color?: string; parentId?: string | null }) => Promise<RoomState>;
    deleteFolder: (roomId: string, folderId: string) => Promise<RoomState>;
    assignFile: (roomId: string, fileId: string, folderId: string | null) => Promise<RoomState>;
    assignFiles: (roomId: string, fileIds: string[], folderId: string | null) => Promise<RoomState>;
    setFolderAutoFetch: (roomId: string, folderId: string, mode: boolean | null) => Promise<RoomPreferenceResult>;
    setMuted: (roomId: string, memberId: string, muted: boolean) => Promise<RoomPreferenceResult>;
    setAutoFetch: (roomId: string, autoFetch: boolean) => Promise<RoomPreferenceResult>;
    setNotifyMuted: (roomId: string, muted: boolean) => Promise<{ ok: boolean }>;
    setNotifyMode: (roomId: string, mode: import('./room-chat-tools').RoomNotifyMode) => Promise<{ ok: boolean }>;
    setNotificationRule: (roomId: string, rule: import('./notification-policy').NotificationRule, mode?: import('./room-chat-tools').RoomNotifyMode) => Promise<{ ok: boolean }>;
    fetchFile: (roomId: string, fileId: string) => Promise<RoomState>;
    approveRoomFiles: (roomId: string, fileIds: string[]) => Promise<RoomState>;
    reviewRoomFileScan: (roomId: string, fileId: string, allowUnscanned: boolean) => Promise<RoomState>;
    pauseReceive: (roomId: string, fileId: string) => Promise<RoomState>;
    prioritizeReceive: (roomId: string, fileId: string) => Promise<RoomState>;
    retryDecrypt: (roomId: string, fileId: string) => Promise<{ ok: boolean }>;
    setResources: (policy: import('./room-resources').RoomResourcePolicy) => Promise<import('./room-resources').RoomResourceResult>;
    setLimits: (roomId: string, upKbps: number, downKbps: number) => Promise<RoomPreferenceResult>;
    kick: (roomId: string, memberId: string) => Promise<{ ok: boolean }>;
    rotateKey: (roomId: string) => Promise<RoomState>;
    setKeyRotation: (roomId: string, plan: import('./room-key-rotation').RoomKeyRotationPlan | null) => Promise<RoomState>;
    transferOwner: (roomId: string, memberId: string) => Promise<RoomState>;
    sendChat: (roomId: string, text: string, replyTo?: string, messageId?: string) => Promise<RoomChatAck>;
    chatDraft: (roomId: string) => Promise<RoomChatDraft>;
    saveChatDraft: (roomId: string, draft: RoomChatDraft) => Promise<{ ok: boolean }>;
    editChat: (roomId: string, msgId: string, text: string) => Promise<{ ok: boolean }>;
    typing: (roomId: string) => void;
    reactFile: (roomId: string, fileId: string, emoji: string) => Promise<void>;
    reactChat: (roomId: string, msgId: string, emoji: string) => Promise<void>;
    // Serverless mesh voice channel.
    voice: {
      join: (roomId: string) => Promise<{ ok: boolean; warning?: string }>;
      leave: (roomId: string) => Promise<{ ok: boolean }>;
      reconnect: (roomId: string) => Promise<{ ok: boolean }>;
      mute: (roomId: string, muted: boolean) => Promise<{ ok: boolean }>;
      deafen: (roomId: string, deafened: boolean) => Promise<{ ok: boolean }>;
      volume: (roomId: string, memberId: string, volume: number) => Promise<{ ok: boolean }>;
      inputMode: (roomId: string, mode: VoiceInputMode) => Promise<{ ok: boolean }>;
      ptt: (roomId: string, active: boolean) => Promise<{ ok: boolean }>;
      // Global voice settings (devices/gain/VAD/processing) + the settings modal helpers.
      settings: (settings: VoiceSettings) => Promise<{ ok: boolean }>;
      /** OS-level push-to-talk hook config. `available` = native hook loaded;
       *  `supported` = the given key is expressible by the hook. */
      globalPtt: (enabled: boolean, code: string) => Promise<{ ok: boolean; available: boolean; supported: boolean }>;
      devices: () => Promise<VoiceDeviceInfo[]>;
      micTestStart: (settings: VoiceSettings, monitor?: boolean) => Promise<{ ok: boolean }>;
      micTestStop: () => Promise<{ ok: boolean }>;
      speakerTestStart: (settings: VoiceSettings) => Promise<{ ok: boolean }>;
      speakerTestStop: () => Promise<{ ok: boolean }>;
    };
    // Screenshare over the voice mesh (viewing rides a local loopback PC — see
    // onRoomScreenSignal for the renderer side of its signaling).
    screen: {
      sources: () => Promise<ScreenSourceInfo[]>;
      previewSource: (id: string) => Promise<string | null>;
      shareStart: (roomId: string, sourceId: string, withAudio?: boolean, settings?: import('./screen-share').ScreenShareSettings) => Promise<{ ok: boolean }>;
      shareStop: (roomId: string) => Promise<{ ok: boolean }>;
      configure: (roomId: string, settings: import('./screen-share').ScreenShareSettings) => Promise<{ ok: boolean }>;
      playback: (roomId: string, memberId: string, volume: number, muted: boolean) => Promise<{ ok: boolean }>;
      watchStart: (roomId: string, memberId: string) => Promise<{ ok: boolean }>;
      watchStop: (roomId: string, memberId: string) => Promise<{ ok: boolean }>;
      signal: (roomId: string, memberId: string, kind: 'answer' | 'ice', data: unknown) => Promise<{ ok: boolean }>;
    };
    // Serverless virtual-LAN (Hamachi-like) for games. Host starts a session and
    // admits members (1 UAC per host start); state rides onRoomUpdate wholesale.
    lan: {
      /** Host starts a session and admits the picked members (1 UAC). */
      start: (roomId: string, memberIds: string[]) => Promise<{ ok: boolean; sessionId?: string; warning?: string }>;
      stop: (roomId: string) => Promise<{ ok: boolean }>;
      retry: (roomId: string) => Promise<{ ok: boolean }>;
      /** Host admits one more member into an already-live session. */
      invite: (roomId: string, memberId: string) => Promise<{ ok: boolean }>;
      /** A non-host who has been admitted joins the session's mesh. */
      accept: (roomId: string) => Promise<{ ok: boolean; warning?: string }>;
      /** Host removes a member (host-signed lan-evict). */
      evict: (roomId: string, memberId: string) => Promise<{ ok: boolean }>;
      /**
       * What this room remembers about its LAN setup: the players the host last
       * admitted (pre-ticks the picker) and the game executables that hold a
       * firewall rule (re-applied automatically when a session comes up). A LOCAL
       * convenience — a remembered pick admits nobody by itself; the host still
       * signs the admit. The cryptographic session id is deliberately NOT
       * remembered (see shared/lan-prefs.ts).
       */
      prefs: (roomId: string) => Promise<LanRoomPrefs>;
      /** Connectivity report: main + engine + helper facts, judged by the pure evaluator. */
      diagnose: (roomId: string) => Promise<LanDiagReport>;
      /** Firewall troubleshooter: MAIN opens the .exe picker, the elevated helper adds a scoped rule (no new UAC). */
      allowApp: (roomId: string) => Promise<{ ok: boolean; canceled?: boolean; exe?: string; rule?: string; error?: string }>;
      /** Phase 2B: are we willing to FORWARD another pair's LAN frames? GLOBAL —
       *  the cost is this install's uplink (and, honestly, the relay can read what
       *  it forwards), so this takes no roomId. Persisted as AppSettings.lanRelayEnabled. */
      setRelay: (enabled: boolean) => Promise<{ ok: boolean }>;
    };
    /**
     * Game servers hosted inside a room: a dedicated server process on the
     * host's machine, so a world stays up without anyone having to be in it.
     * Reachability is the virtual LAN's job; this is what runs on top of it.
     */
    servers: {
      preparation: (roomId: string, input: import('./server-readiness').ServerPreparationInput) => Promise<{ ok: boolean }>;
      state: (roomId: string) => Promise<RoomServerState>;
      /** Versions a module offers. A preset may only ever name one of these. */
      versions: (moduleId: string) => Promise<GameVersionRef[]>;
      /** Licence the user must accept before a first install (Minecraft's EULA).
       *  Never accepted implicitly — agreeing on someone's behalf is not ours.
       *  `labelKey` is a translation key; the renderer localises it. */
      legalGate: (moduleId: string) => Promise<{ id: string; labelKey: string; url: string; accepted: boolean } | null>;
      acceptLegal: (moduleId: string) => Promise<{ ok: boolean }>;
      /**
       * Fields the create form should ask for, pre-filled by the core — most
       * importantly a port no sibling instance and no other process holds.
       * Asked of main because a renderer cannot bind a socket to find out, and a
       * hard-coded default is what made every second server in a room fail to bind.
       */
      createForm: (roomId: string, moduleId: string) => Promise<{ schema: ConfigField[]; values: Record<string, string> }>;
      /** `config` is checked against the module's own schema in the main process;
       *  values it rejects fall back to the module's defaults. */
      create: (
        roomId: string, moduleId: string, refId: string, name?: string,
        config?: Record<string, string>,
      ) => Promise<{ instanceId: string }>;
      /**
       * Pick a jar/zip, stage it, and return what the module recognised.
       * `cancelled` when the user dismissed the dialog; `error` is a tagged
       * ImportFailure the UI translates.
       */
      pickImport: (moduleId: string) => Promise<
        | { cancelled: true }
        | ({ cancelled: false } & ImportScanResult)
        | { cancelled: false; error: string; detail?: string }
      >;
      discardImport: (stagingId: string) => Promise<{ ok: boolean }>;
      createImported: (
        roomId: string, moduleId: string, stagingId: string, candidateId: string,
        name?: string, javaMajor?: number,
      ) => Promise<{ instanceId: string }>;
      remove: (instanceId: string, deleteFiles: boolean) => Promise<{ ok: boolean }>;
      start: (instanceId: string) => Promise<{ ok: boolean; reason?: string }>;
      stop: (instanceId: string) => Promise<{ ok: boolean; reason?: string }>;
      restart: (instanceId: string) => Promise<{ ok: boolean; reason?: string }>;
      reinstall: (instanceId: string) => Promise<{ ok: boolean }>;
      cancelInstall: (instanceId: string) => Promise<{ ok: boolean }>;
      /**
       * Re-resolve this instance's version against the live catalog. `available` is
       * the newer build's label, or null when the pinned one is still current.
       *
       * Separate from applying it: checking pins the candidate, applying reinstalls
       * onto it. One button doing both would swap the build under a world on a
       * mis-click, and the world is the part nobody can re-download.
       */
      checkUpdate: (instanceId: string) => Promise<{ current: string; available: string | null }>;
      applyUpdate: (instanceId: string) => Promise<{ ok: boolean }>;
      health: (instanceId: string, roomId?: string) => Promise<import('./server-health').ServerHealthState>;
      queryTicks: (instanceId: string) => Promise<{ available: boolean }>;
      command: (instanceId: string, command: string, roomId?: string) => Promise<{ ok: boolean; reason?: string }>;
      clearFailure: (instanceId: string) => Promise<{ ok: boolean }>;
      setAutoRestart: (instanceId: string, enabled: boolean) => Promise<{ ok: boolean }>;
      getConfig: (instanceId: string) => Promise<{ schema: ConfigField[]; values: Record<string, string> }>;
      saveConfig: (instanceId: string, values: Record<string, string>) => Promise<{ ok: boolean }>;
      openFolder: (instanceId: string) => Promise<{ ok: boolean }>;
      console: (instanceId: string, after?: number, roomId?: string) => Promise<ConsoleLine[]>;
      onConsole: (cb: (payload: { instanceId: string; lines: ConsoleLine[] }) => void) => () => void;
      /** Subscribe main's console tail to ONE instance (null unsubscribes), so a
       *  closed panel costs no IPC traffic. */
      watchConsole: (instanceId: string | null) => Promise<{ ok: boolean }>;
      content: (instanceId: string) => Promise<ServerContentState>;
      setContentFolder: (instanceId: string, slotId: string, folderId: string) => Promise<{ ok: boolean }>;
      clearContentFolder: (instanceId: string, slotId: string) => Promise<{ ok: boolean }>;
      syncContent: (instanceId: string) => Promise<ServerContentState>;
      consentContent: (hashes: string[]) => Promise<{ ok: boolean }>;
      roomFolders: (roomId: string) => Promise<Array<{ id: string; name: string }>>;
      schedule: (instanceId: string) => Promise<ServerScheduleState>;
      setScheduleEnabled: (instanceId: string, enabled: boolean) => Promise<{ ok: boolean }>;
      saveSchedule: (instanceId: string, rules: ServerScheduleRule[]) => Promise<{ ok: boolean }>;
      access: (instanceId: string) => Promise<ServerAccessState>;
      grantOperator: (instanceId: string, memberId: string) => Promise<{ ok: boolean }>;
      revokeOperator: (instanceId: string, memberId: string) => Promise<{ ok: boolean }>;
      backups: (instanceId: string) => Promise<WorldBackupEntry[]>;
      createBackup: (instanceId: string, label?: string, kind?: 'world' | 'server') => Promise<WorldBackupEntry>;
      restoreBackup: (instanceId: string, backupId: string) => Promise<{ ok: boolean }>;
      deleteBackup: (instanceId: string, backupId: string) => Promise<{ ok: boolean }>;
      openBackupsFolder: (instanceId: string) => Promise<{ ok: boolean }>;
      players: (instanceId: string) => Promise<ServerPlayersState>;
      savePlayers: (instanceId: string, patch: { whitelist?: MinecraftPlayerEntry[]; banned?: MinecraftPlayerEntry[]; whitelistEnabled?: boolean }) => Promise<{ ok: boolean }>;
      setUseSystemJava: (instanceId: string, enabled: boolean) => Promise<{ ok: boolean }>;
      setContentAutoSync: (instanceId: string, enabled: boolean) => Promise<{ ok: boolean }>;
      systemJava: () => Promise<{ available: boolean; version?: string; major?: number }>;
      onUpdate: (cb: (payload: { roomId: string; state: RoomServerState }) => void) => () => void;
    };
    diskUsage: (roomId: string) => Promise<import('./room-local-data').RoomDiskUsage>;
    cleanupCopies: (roomId: string, previewId: string, fileIds: string[]) => Promise<{ bytes: number; files: number }>;
    localHistory: (roomId: string, kind: 'chat' | 'event', before?: string) => Promise<import('./room-local-data').RoomHistoryPage>;
    setHistoryRetention: (roomId: string, days: import('./room-local-data').RoomHistoryDays) => Promise<import('./room-local-data').RoomHistoryDays>;
    exportIdentity: (password: string, roomId?: string) => Promise<{ success: boolean; path?: string }>;
    importIdentity: (password: string) => Promise<{ success: boolean; rooms?: number }>;
  };
  // Custom theme sharing (import/export as a JSON file). Imported `data` is
  // untrusted raw JSON — the renderer runs validateTheme() before using it.
  themes: {
    export: (theme: Theme, suggestedName?: string) => Promise<{ success: boolean; path?: string }>;
    import: () => Promise<{ success: boolean; data?: unknown; error?: string }>;
  };
  onRoomUpdate: (callback: (state: RoomState) => void) => () => void;
  onRoomEngineStatus: (callback: (status: RoomEngineStatus) => void) => () => void;
  onRoomSync: (callback: (msg: WatchPlaybackEvent & { roomId: string }) => void) => () => void;
  onRoomOpen: (callback: (roomId: string) => void) => () => void;
  /** Live mic level while a mic test runs: 0-255 avg magnitude (raw, pre-gain), or
   *  -1 when the test auto-stopped on its 60s deadline (UI should exit testing). */
  onVoiceMicLevel: (callback: (level: number) => void) => () => void;
  /** An audio device was plugged/unplugged — re-fetch rooms.voice.devices(). */
  onVoiceDevicesChanged: (callback: () => void) => () => void;
  /** A transient voice warning to surface (e.g. a mid-call mic fell back to default). */
  onVoiceWarning: (callback: (msg: string) => void) => () => void;
  /** A transient LAN notice to toast (UAC cancelled, helper crashed, driver missing,
   *  direct-connect failed). LAN state itself rides onRoomUpdate — no separate channel. */
  onLanWarning: (callback: (msg: string) => void) => () => void;
  /** Game-server alert (crash, OOM, low disk). */
  onServerAlert: (callback: (payload: { roomId: string } & ServerAlert) => void) => () => void;
  /** Screen-watch loopback signaling from the engine (offer/ice/end). The overlay
   *  answers via rooms.screen.signal; 'end' means the stream is gone — close. */
  onRoomScreenSignal: (callback: (msg: { roomId: string; memberId: string; kind: 'offer' | 'ice' | 'end'; data?: unknown }) => void) => () => void;

  // IP Blocklist
  blocklist: {
    getAll: () => Promise<IPBlocklist[]>;
    add: (name: string, url: string) => Promise<IPBlocklist>;
    remove: (id: string) => Promise<void>;
    update: (id: string) => Promise<{ entryCount: number }>;
    setEnabled: (id: string, enabled: boolean) => Promise<void>;
  };

  // Dialog API
  dialog: {
    showOpenDialog: (options: {
      properties?: Array<'openFile' | 'openDirectory' | 'multiSelections'>;
      title?: string;
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }) => Promise<{ canceled: boolean; filePaths: string[] }>;
    showSaveDialog: (options: {
      title?: string;
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }) => Promise<{ canceled: boolean; filePath?: string }>;
  };
}

declare global {
  interface Window {
    api: IpcApi;
  }
}
