/**
 * Screenshare UI: the source picker (which screen/window to share) and the
 * viewing overlay (a peer's stream — or our own self-preview).
 *
 * The media plane lives in the hidden room-engine window; a MediaStream cannot
 * cross Electron windows, so the overlay opens a LOCAL loopback RTCPeerConnection
 * (host candidates only — nothing leaves the machine) whose far end is the
 * engine's ScreenForwarder. Signaling rides IPC: the engine offers
 * (onRoomScreenSignal), we answer via rooms.screen.signal; 'end' means the
 * stream is gone and the overlay closes itself.
 *
 * The picker portals to the OWNING document's <body> (its opener lives inside the
 * room's container-query subtree, whose containment would trap a fixed backdrop) —
 * owning, not the main window's, because the panel that opens it can be detached
 * into its own window. ScreenView renders INLINE in the room Stage — no fixed
 * backdrop to trap, and it still goes fullscreen via requestFullscreen() (the top
 * layer escapes containment). Fullscreen state is read off the STAGE ELEMENT'S
 * document: `requestFullscreen()` sets `fullscreenElement` on that element's
 * document, so checking any other one reports "not fullscreen" and the toggle
 * stops toggling.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { Button } from './Button';
import { useTranslation } from '../utils/i18nContext';
import { HostWindowRealm, useHostWindow, usePortalTarget } from '../utils/hostWindow';
import { useHostToast } from '../utils/hostToast';
import type { ScreenSourceInfo } from '../../shared/types';
import type { ScreenShareSettings } from '../../shared/screen-share';
import { DEFAULT_ROOM_RESOURCES } from '../../shared/room-resources';
import { loadScreenSharePrefs, saveScreenSharePrefs, useScreenShareSelection } from '../utils/screenSharePrefs';
import { ScreenQualitySettings } from './ScreenQualitySettings';
import { ContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './ContextMenu';
import { ErrorMessage } from './ErrorMessage';
import { usePopout } from '../utils/popout';
import { SCREEN_VIEW_FRAME } from '../../shared/player-windows';
import { IS_MAC, WindowControls } from '../layout/WindowControls';
import { minimizeDockWindow, toggleMaximizeDockWindow, useDockWindowMaximized } from '../pages/rooms/dock/dockWindowChrome';
import './ScreenShare.css';

export const ScreenSourcePicker: React.FC<{
  onClose: () => void;
  onPick: (sourceId: string, withAudio: boolean, settings: ScreenShareSettings) => void | Promise<void>;
  bitrateLimitKbps?: number;
}> = ({ onClose, onPick, bitrateLimitKbps = DEFAULT_ROOM_RESOURCES.screenBitrateKbps }) => {
  const { t } = useTranslation();
  // No element of our own to read an ownerDocument from — the portal container
  // is needed before anything mounts — so this is the context case. With no
  // provider above (the whole main tree) it IS `document.body`, unchanged.
  const portalTarget = usePortalTarget();
  const [sources, setSources] = useState<ScreenSourceInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [displays, setDisplays] = useState(true);
  const [preview, setPreview] = useState<{ id: string; pending: true } | { id: string; pending: false; image: string | null } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewRequest = useRef<object | null>(null);
  const { settings, manual, setSettings, choosePreset } = useScreenShareSelection(loadScreenSharePrefs);
  const starting = useRef(false);
  const [launching, setLaunching] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  const mounted = useRef(true), pending = useRef(false), request = useRef<object | null>(null);
  // Opt-in system audio (M20): off by default — sharing system audio shares
  // everything playing, and the call echo canceller is best-effort. Windows only.
  const [withAudio, setWithAudio] = useState(false);
  const selectedSource = sources?.find(source => source.id === selected);
  const audioSupported = selectedSource?.systemAudioSupported === true;
  const start = async () => {
    if (!selectedSource || starting.current) return;
    starting.current = true;
    setLaunching(true); setStartFailed(false);
    try {
      await onPick(selectedSource.id, audioSupported && withAudio, settings);
      if (!mounted.current) return;
      saveScreenSharePrefs(settings, manual);
      onClose();
    } catch {
      if (mounted.current) setStartFailed(true);
    } finally {
      starting.current = false;
      if (mounted.current) setLaunching(false);
    }
  };
  const refresh = useCallback(() => {
    if (pending.current || starting.current) return;
    const id = {}; request.current = id;
    const active = () => mounted.current && request.current === id;
    pending.current = true; setSources(null); setFailed(false); setPreview(null); setWithAudio(false); setStartFailed(false);
    window.api.rooms.screen.sources()
      .then(value => {
        if (!active()) return;
        setSources(value);
        setSelected(current => value.some(source => source.id === current) ? current : null);
        setDisplays(current => value.some(source => source.display === current) ? current : value[0]?.display ?? true);
      })
      .catch(() => { if (active()) { setFailed(true); setSources([]); } })
      .finally(() => { if (active()) pending.current = false; });
  }, []);
  // A late reply belongs to this picker session, including StrictMode remounts.
  useEffect(() => {
    mounted.current = true; refresh();
    return () => { mounted.current = false; request.current = null; previewRequest.current = null; pending.current = false; };
  }, [refresh]);

  const select = (id: string | null) => {
    if (id === selected) return;
    setSelected(id); setPreview(null); setWithAudio(false); setStartFailed(false);
  };
  const refreshPreview = async () => {
    if (!selectedSource || previewRequest.current || starting.current) return;
    const { id } = selectedSource;
    const token = {}; previewRequest.current = token;
    setPreviewBusy(true); setPreview({ id, pending: true });
    const finish = (image: string | null) => {
      if (previewRequest.current !== token || !mounted.current) return;
      setPreview(current => current?.id === id ? { id, pending: false, image } : current);
    };
    try { finish(await window.api.rooms.screen.previewSource(id)); }
    catch { finish(null); }
    finally {
      if (previewRequest.current === token) {
        previewRequest.current = null;
        setPreviewBusy(false);
      }
    }
  };
  const screens = sources?.filter(source => source.display) ?? [];
  const windows = sources?.filter(source => !source.display) ?? [];
  const tile = (s: ScreenSourceInfo) => (
    <button key={s.id} type="button" className={`ssp-tile${selected === s.id ? ' selected' : ''}`}
      disabled={launching} onClick={() => select(s.id)} title={s.name} aria-pressed={selected === s.id}>
      <Icon name={s.display ? 'monitor' : 'external-link'} size={17} />
      <span className="ssp-name">{s.name}</span>
      {selected === s.id && <Icon name="check" size={16} className="ssp-check" />}
    </button>
  );

  return createPortal(
    <Modal
      onClose={onClose} title={t('rooms.screen.pickerTitle')} icon="screen-share" size="lg" className="ssp-dialog"
      bodyClassName="ssp-body" busy={launching} refract={false}
      footer={
        <div className="ssp-footer">
          <div className="ssp-summary" aria-live="polite">
            <strong className="ssp-selection" title={selectedSource?.name}>{selectedSource?.name ?? t('rooms.screen.chooseSource')}</strong>
            {selectedSource && <span className="ssp-sound-state">
              <Icon name={audioSupported && withAudio ? 'volume-2' : 'volume-x'} size={13} />
              {t(audioSupported && withAudio ? 'rooms.screen.audioOn' : 'rooms.screen.audioOff')}
            </span>}
          </div>
          <Button variant="primary" type="button" className="ssp-start" icon={<Icon name="screen-share" size={16} />}
            onClick={() => void start()} disabled={!selectedSource} loading={launching}>{t(launching ? 'rooms.screen.starting' : 'rooms.screen.start')}</Button>
          {startFailed && <p className="ssp-start-error" role="alert">{t('rooms.screen.startFailed')}</p>}
        </div>
      }
    >
      <div className="ssp-source-tools">
        <div className="ssp-kinds" role="group" aria-label={t('rooms.screen.chooseSource')}>
          {[{ display: true, count: screens.length }, { display: false, count: windows.length }].map(kind => (
            <button type="button" key={String(kind.display)} aria-pressed={displays === kind.display}
              disabled={!kind.count || launching} onClick={() => {
                if (displays !== kind.display) { setDisplays(kind.display); select(null); }
              }}>
              {t(kind.display ? 'rooms.screen.screens' : 'rooms.screen.windows')}
              <span>{kind.count}</span>
            </button>
          ))}
        </div>
        <button type="button" className="ssp-refresh" onClick={refresh} disabled={sources === null || launching}
          aria-busy={sources === null} title={t('rooms.screen.refresh')} aria-label={t('rooms.screen.refresh')}>
          <Icon name="refresh-cw" size={15} />
        </button>
      </div>
      <div className="ssp-source-area">
        {failed ? (
          <div className="ssp-loading ssp-error" role="alert">{t('rooms.screen.sourcesFailed')}</div>
        ) : sources === null ? (
          <div className="ssp-loading" role="status">{t('common.loading')}</div>
        ) : sources.length === 0 ? (
          <div className="ssp-loading">{t('rooms.screen.noSources')}</div>
        ) : (
          <div className="ssp-sources" role="group" aria-label={t(displays ? 'rooms.screen.screens' : 'rooms.screen.windows')}>
            {(displays ? screens : windows).map(tile)}
          </div>
        )}
        <div className="ssp-preview">
          <button type="button" className="ssp-preview-btn" onClick={() => void refreshPreview()}
            disabled={!selectedSource || previewBusy || launching} aria-busy={preview?.pending || undefined}>
            <Icon name="image" size={15} />{t(preview?.pending ? 'common.loading' : preview && !preview.pending && preview.image
              ? 'rooms.screen.refreshPreview' : 'rooms.screen.showPreview')}
          </button>
          {preview && !preview.pending && (preview.image
            ? <img className="ssp-thumb" src={preview.image} decoding="async" alt={selectedSource?.name ?? ''} />
            : <span className="ssp-hint" role="status">{t('rooms.screen.previewUnavailable')}</span>)}
        </div>
      </div>
      <div className="ssp-audio-setting">
        <label className={`ssp-audio${!audioSupported ? ' unavailable' : ''}`}>
          <input type="checkbox" checked={audioSupported && withAudio} disabled={!audioSupported || launching} onChange={(e) => setWithAudio(e.target.checked)} />
          <Icon name="volume-2" size={13} /> {t('rooms.screen.shareAudio')}
        </label>
        {selectedSource && <p className="ssp-hint">{t(audioSupported ? 'rooms.screen.shareAudioHint' : 'rooms.screen.shareAudioUnavailable')}</p>}
      </div>
      <ScreenQualitySettings settings={settings} bitrateLimitKbps={bitrateLimitKbps}
        onChoose={choosePreset} onChange={setSettings} disabled={launching} />
    </Modal>,
    portalTarget,
  );
};

export const ScreenView: React.FC<{
  roomId: string;
  memberId: string;
  title: string;
  onClose: () => void;
  isSelf?: boolean;
  settings?: ScreenShareSettings;
  bitrateLimitKbps?: number;
  onDetachedChange?: (detached: boolean) => void;
  theater?: boolean;
  onToggleTheater?: () => void;
}> = ({ roomId, memberId, title, onClose, isSelf = false, settings, bitrateLimitKbps,
  onDetachedChange, theater = false, onToggleTheater }) => {
  const { t } = useTranslation();
  const host = useHostWindow();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const homeSlot = useRef<HTMLDivElement>(null), windowSlot = useRef<HTMLDivElement>(null);
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = host.document.createElement('div');
    setSurface(element);
    return () => element.remove();
  }, [host.document]);
  const { popout, root, portal, openPopout, closePopout } = usePopout(SCREEN_VIEW_FRAME, `${t('rooms.screen.watching')} · ${title}`);
  const detached = !!popout && !popout.closed;
  const maximized = useDockWindowMaximized(SCREEN_VIEW_FRAME, detached);
  const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
  const [fit, setFit] = useState<'contain' | 'cover'>('contain');
  const [dimensions, setDimensions] = useState('');
  // Only react to negotiated size changes. Never sample pixels from a shared desktop.
  useEffect(() => {
    const video = videoRef.current;
    setDimensions('');
    if (!video) return;
    const update = () => setDimensions(video.videoWidth ? `${video.videoWidth} × ${video.videoHeight}` : '');
    video.addEventListener('resize', update);
    return () => video.removeEventListener('resize', update);
  }, [roomId, memberId, surface]);
  const [muted, setMuted] = useState(false), [volume, setVolume] = useState(100);
  const [audioError, setAudioError] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [appliedQuality, setAppliedQuality] = useState<ScreenShareSettings | null>(null);
  useEffect(() => { setMenu(null); setQualityOpen(false); }, [roomId, memberId]);
  // Keep the accepted selection visible until room state delivers the new capture settings.
  useEffect(() => { setAppliedQuality(null); }, [roomId, memberId, settings?.height, settings?.fps, settings?.bitrateKbps]);
  const [fullscreenOn, setFullscreenOn] = useState(false);
  const fullscreenExitAt = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Through a ref for the same reason `onClose` is: the signalling effect must NOT
  // re-run when the realm changes (it would tear down the loopback peer connection
  // mid-stream), and it must still toast into whichever window it is in NOW.
  const toast = useHostToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(t); tRef.current = t;

  // The portal target and video element stay the SAME. Moving their DOM between
  // documents must never recreate the loopback PC or send watchStop/watchStart.
  useLayoutEffect(() => {
    if (!surface) return;
    surface.className = 'ssv-mount';
    (detached ? windowSlot.current : homeSlot.current)?.appendChild(surface);
    const video = videoRef.current;
    if (video?.srcObject) void video.play().catch(() => {});
  }, [surface, detached, root]);
  useEffect(() => {
    if (!popout || !surface) return;
    // Rescue the live DOM synchronously, BEFORE the child document is destroyed.
    const rescue = () => { homeSlot.current?.appendChild(surface); };
    popout.addEventListener('beforeunload', rescue);
    return () => popout.removeEventListener('beforeunload', rescue);
  }, [popout, surface]);
  useEffect(() => { onDetachedChange?.(detached); }, [detached, onDetachedChange]);
  useEffect(() => {
    if (popout && !popout.closed) popout.document.title = `${t('rooms.screen.watching')} · ${title}`;
  }, [popout, title, t]);
  const attach = () => {
    setMenu(null); setQualityOpen(false);
    if (surface) homeSlot.current?.appendChild(surface);
    closePopout();
  };
  const detach = () => {
    setMenu(null);
    if (detached) attach();
    else if (!openPopout()) toastRef.current.error(t('rooms.screen.detachFailed'));
  };
  useEffect(() => {
    const video = videoRef.current;
    if (video) { video.muted = isSelf || muted; video.volume = volume / 100; }
  }, [isSelf, muted, volume, detached]);
  useEffect(() => {
    if (isSelf) return;
    let active = true;
    const timer = host.window.setTimeout(() => {
      Promise.resolve().then(() => window.api.rooms.screen.playback(roomId, memberId, volume / 100, muted))
        .then(result => { if (active) setAudioError(!result?.ok); })
        .catch(() => { if (active) setAudioError(true); });
    }, 80);
    return () => { active = false; host.window.clearTimeout(timer); };
  }, [roomId, memberId, volume, muted, isSelf, host]);

  useEffect(() => {
    let dead = false, ended = false;
    const pc = new RTCPeerConnection({ iceServers: [] }); // loopback — host candidates only
    const active = () => !dead && !ended;
    const finish = (error?: unknown) => {
      if (!active()) return;
      ended = true;
      if (error) toastRef.current.error(String(error instanceof Error ? error.message : error));
      try { pc.close(); } catch { /* already closed */ }
      closeRef.current();
    };
    pc.ontrack = ({ streams }) => {
      if (!active()) return;
      const v = videoRef.current;
      if (v && streams[0]) {
        v.srcObject = streams[0];
        v.play().catch(() => { /* video-only autoplay is permitted; ignore */ });
      }
    };
    // If the engine (forwarder) dies without sending 'end' — e.g. its renderer
    // crashed — the loopback drops; close the frozen overlay instead of hanging.
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') finish();
    };
    // IPC delivery may put an ICE candidate ahead of its offer. Serialize SDP
    // work and keep early candidates until setRemoteDescription has completed.
    let signals = Promise.resolve();
    const earlyIce: RTCIceCandidateInit[] = [];
    // Subscribe BEFORE asking the engine to start, so the offer can't beat us.
    const off = window.api.onRoomScreenSignal((msg) => {
      if (!active() || msg.roomId !== roomId || msg.memberId !== memberId) return;
      if (msg.kind === 'end') { finish(); return; }
      signals = signals.then(async () => {
          if (!active()) return;
          if (msg.kind === 'offer') {
            await pc.setRemoteDescription(msg.data as RTCSessionDescriptionInit);
            if (!active()) return;
            await pc.setLocalDescription();
            if (!active()) return;
            const d = pc.localDescription;
            if (d) {
              const result = await window.api.rooms.screen.signal(roomId, memberId, 'answer', { type: d.type, sdp: d.sdp });
              if (!result?.ok) throw new Error(tRef.current('rooms.screen.connectFailed'));
            }
            while (active() && earlyIce.length) await pc.addIceCandidate(earlyIce.shift()!);
          } else if (msg.kind === 'ice') {
            if (pc.remoteDescription) await pc.addIceCandidate(msg.data as RTCIceCandidateInit);
            else {
              if (earlyIce.length >= 256) throw new Error(tRef.current('rooms.screen.connectFailed'));
              earlyIce.push(msg.data as RTCIceCandidateInit);
            }
          }
      }).catch(error => { if (active()) finish(error); });
    });
    pc.onicecandidate = ({ candidate }) => {
      if (active() && candidate) void window.api.rooms.screen.signal(roomId, memberId, 'ice', candidate.toJSON())
        .then(result => { if (!result?.ok) throw new Error(tRef.current('rooms.screen.connectFailed')); })
        .catch(error => { if (active()) finish(error); });
    };
    window.api.rooms.screen.watchStart(roomId, memberId)
      .then(result => { if (!result?.ok) throw new Error(tRef.current('rooms.screen.connectFailed')); })
      .catch(error => { if (active()) finish(error); });
    return () => {
      dead = true;
      earlyIce.length = 0;
      off();
      try { pc.close(); } catch { /* ignore */ }
      // A new participant must not inherit the previous person's last frame.
      if (videoRef.current) videoRef.current.srcObject = null;
      window.api.rooms.screen.watchStop(roomId, memberId).catch(() => { /* ignore */ });
    };
  }, [roomId, memberId]);

  // Escape closes the overlay (unless we're in fullscreen — there the browser's
  // Escape exits fullscreen first, matching every other dialog's muscle memory).
  // Both halves come from the STAGE's own window: binding the key on the main
  // window while the stage is fullscreen in a child leaves a fullscreen window
  // with no content (main sees `fullscreenElement === null`, closes the overlay).
  useEffect(() => {
    const el = stageRef.current;
    const doc = el?.ownerDocument ?? host.document;
    const win = doc.defaultView ?? host.window;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !doc.fullscreenElement && Date.now() - fullscreenExitAt.current > 250 && !e.defaultPrevented && !menu && !qualityOpen) {
        e.stopPropagation(); closeRef.current();
      }
    };
    setFullscreenOn(!!doc.fullscreenElement);
    const onFullscreen = () => {
      if (!doc.fullscreenElement) fullscreenExitAt.current = Date.now();
      setFullscreenOn(!!doc.fullscreenElement); setMenu(null);
    };
    win.addEventListener('keydown', onKey);
    doc.addEventListener('fullscreenchange', onFullscreen);
    return () => { win.removeEventListener('keydown', onKey); doc.removeEventListener('fullscreenchange', onFullscreen); };
  }, [host, detached, menu, qualityOpen]);

  const fullscreen = () => {
    const el = cardRef.current;
    if (!el) return;
    // Element-derived, never context-derived: requestFullscreen() sets
    // fullscreenElement on THIS element's document, so reading it anywhere else
    // makes the second click request fullscreen again instead of exiting.
    const doc = el.ownerDocument;
    if (doc.fullscreenElement) void doc.exitFullscreen();
    else void el.requestFullscreen().catch(() => { /* ignore */ });
  };

  const togglePlaybackMute = () => {
    if (volume === 0) { setVolume(100); setMuted(false); }
    else setMuted(!muted);
  };
  const divider: ContextMenuItem = { label: '', onClick: () => {}, divider: true };
  const items: ContextMenuItem[] = [
    { label: t(fullscreenOn ? 'rooms.screen.exitFullscreen' : 'rooms.screen.fullscreen'), icon: fullscreenOn ? 'minimize' : 'maximize', onClick: fullscreen },
    { label: t(fit === 'contain' ? 'rooms.screen.fill' : 'rooms.screen.fit'), icon: 'maximize', onClick: () => setFit(fit === 'contain' ? 'cover' : 'contain') },
    ...(!detached && onToggleTheater ? [{ label: t(theater ? 'rooms.theater.off' : 'rooms.theater.on'), icon: 'monitor' as const, onClick: onToggleTheater }] : []),
    divider,
    isSelf
      ? { label: t('rooms.screen.quality'), icon: 'settings', onClick: () => setQualityOpen(true) }
      : { label: t(muted || volume === 0 ? 'rooms.screen.unmutePlayback' : 'rooms.screen.mutePlayback'),
        icon: muted || volume === 0 ? 'volume-x' : 'volume-2', onClick: togglePlaybackMute },
    divider,
    { label: t(detached ? 'player.attach' : 'player.detach'), icon: detached ? 'minimize' : 'external-link', onClick: detach, disabled: fullscreenOn },
    { label: t('rooms.screen.closeView'), icon: 'x', onClick: onClose },
    ...(isSelf ? [divider, {
      label: t('rooms.screen.stop'), icon: 'screen-share' as const, danger: true, onClick: () => {
        void window.api.rooms.screen.shareStop(roomId).catch(() => toastRef.current.error(t('rooms.screen.stopFailed')));
      },
    }] : []),
  ];
  const showMenu = (event: React.MouseEvent) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); };
  const node = (
    <div className={`ssv-card ssv-inline${detached ? ' ssv-detached' : ''}`} ref={cardRef} onContextMenu={showMenu}
      onKeyDown={event => {
        if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
          event.preventDefault(); const box = stageRef.current?.getBoundingClientRect();
          setMenu({ x: (box?.left ?? 0) + 24, y: (box?.top ?? 0) + 24 });
        }
      }}>
      <header className="ssv-head" data-native-controls={detached && IS_MAC || undefined} onDoubleClick={event => {
        if (detached && !(event.target as Element).closest('button')) toggleMaximizeDockWindow(SCREEN_VIEW_FRAME);
      }}>
        <div className="ssv-title">
          <span className="ssv-status" data-live={!!dimensions} role="status">
            <span className="ssv-status-dot" aria-hidden="true" />
            {t(dimensions ? 'rooms.screen.onAir' : 'rooms.connecting')}
          </span>
          <strong title={title}>{title}</strong>
          {dimensions && <span className="ssv-size">{dimensions}</span>}
        </div>
        <div className="ssv-actions">
          <button type="button" className="ssv-btn ssv-menu-trigger" onClick={event => {
            setMenu(menu ? null : { trigger: event.currentTarget });
          }}
            title={t('rooms.screen.menu')} aria-label={t('rooms.screen.menu')} aria-haspopup="menu" aria-expanded={!!menu}>
            <Icon name="more-horizontal" size={18} />
          </button>
          <button type="button" className="ssv-btn" onClick={fullscreen} title={t(fullscreenOn ? 'rooms.screen.exitFullscreen' : 'rooms.screen.fullscreen')} aria-label={t(fullscreenOn ? 'rooms.screen.exitFullscreen' : 'rooms.screen.fullscreen')} aria-pressed={fullscreenOn}>
            <Icon name={fullscreenOn ? 'minimize' : 'maximize'} size={16} />
          </button>
          {!detached && <button type="button" className="ssv-btn" onClick={detach} disabled={fullscreenOn} title={t('player.detach')} aria-label={t('player.detach')}>
            <Icon name="external-link" size={16} />
          </button>}
          {detached ? <WindowControls maximized={maximized} labels={{ minimize: t('window.minimize'), maximize: t('window.maximize'), restore: t('window.restore'), close: t('player.attach') }}
            onMinimize={() => minimizeDockWindow(SCREEN_VIEW_FRAME)} onToggleMaximize={() => toggleMaximizeDockWindow(SCREEN_VIEW_FRAME)} onClose={attach} /> : <button type="button" className="ssv-btn" onClick={onClose} title={t('rooms.screen.closeView')} aria-label={t('rooms.screen.closeView')}>
            <Icon name="x" size={16} />
          </button>}
        </div>
      </header>
      <div className="ssv-stage" ref={stageRef} onDoubleClick={fullscreen} tabIndex={0} aria-label={t('rooms.screen.menu')}>
        <video ref={videoRef} className="ssv-video" style={{ objectFit: fit }} autoPlay playsInline muted={isSelf || muted} />
      </div>
      {!isSelf && <div className="ssv-sound">
        <button type="button" className="ssv-btn" onClick={togglePlaybackMute} aria-label={t(muted || volume === 0 ? 'rooms.screen.unmutePlayback' : 'rooms.screen.mutePlayback')} aria-pressed={muted || volume === 0}><Icon name={muted || volume === 0 ? 'volume-x' : 'volume-2'} size={14} /></button>
        <input type="range" min={0} max={100} value={volume} onChange={event => setVolume(Number(event.target.value))} aria-label={t('rooms.screen.playbackVolume')} />
        <span>{volume}%</span>
        {audioError && <span role="status">{t('rooms.screen.audioSettingsFailed')}</span>}
      </div>}
      {menu && <ContextMenu anchor={menu} items={items} onClose={() => setMenu(null)} autoFocus refract={false}
        className="ssv-menu" label={t('rooms.screen.menu')} portalTarget={fullscreenOn ? cardRef.current : undefined} />}
      {isSelf && qualityOpen && <ScreenQualityDialog roomId={roomId}
        initial={appliedQuality ?? settings ?? loadScreenSharePrefs()} bitrateLimitKbps={bitrateLimitKbps}
        onApplied={value => { setAppliedQuality(value); setQualityOpen(false); }}
        onClose={() => setQualityOpen(false)} />}
    </div>
  );
  return <>
    <div className="ssv-slot" ref={homeSlot} hidden={detached} />
    {detached && <div className="ssv-away">
      <Icon name="external-link" size={28} />
      <p>{t('rooms.screen.detachedHint')}</p>
      <div><Button variant="secondary" onClick={() => openPopout()}>{t('rooms.screen.focusWindow')}</Button>
        <Button variant="ghost" onClick={attach}>{t('player.attach')}</Button></div>
    </div>}
    {portal(<div className="ssv-slot ssv-popout-slot" ref={windowSlot} />)}
    {surface ? createPortal(<HostWindowRealm window={popout}>{node}</HostWindowRealm>, surface) : node}
  </>;
};

function ScreenQualityDialog({ roomId, initial, bitrateLimitKbps = DEFAULT_ROOM_RESOURCES.screenBitrateKbps, onApplied, onClose }: {
  roomId: string; initial: ScreenShareSettings; bitrateLimitKbps?: number;
  onApplied: (settings: ScreenShareSettings) => void; onClose: () => void;
}) {
  const { t } = useTranslation(), target = usePortalTarget();
  const { settings, manual, setSettings, choosePreset } = useScreenShareSelection(() => initial);
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  const pending = useRef(false);
  useEffect(() => () => { pending.current = false; }, []);
  const changed = settings.height !== initial.height || settings.fps !== initial.fps || settings.bitrateKbps !== initial.bitrateKbps;
  const apply = async () => {
    if (pending.current || !changed) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      const result = await window.api.rooms.screen.configure(roomId, settings);
      if (!pending.current) return;
      if (!result?.ok) throw new Error(t('rooms.screen.settingsFailed'));
      saveScreenSharePrefs(settings, manual); onApplied(settings);
    } catch (reason) { if (pending.current) setError(reason); }
    finally { if (pending.current) { pending.current = false; setBusy(false); } }
  };
  return createPortal(<Modal title={t('rooms.screen.quality')} icon="settings" className="ssv-quality-dialog" onClose={onClose} busy={busy} refract={false}
    footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" loading={busy} disabled={!changed} onClick={() => void apply()}>{t('rooms.screen.applyQuality')}</Button></>}>
    <ScreenQualitySettings settings={settings} bitrateLimitKbps={bitrateLimitKbps}
      onChoose={choosePreset} onChange={setSettings} disabled={busy} />
    <p className="ssp-hint">{t('rooms.screen.liveSettingsHint')}</p>
    {!!error && <div role="alert"><p>{t('rooms.screen.settingsFailed')}</p><ErrorMessage error={error} details /></div>}
  </Modal>, target.ownerDocument.fullscreenElement ?? target);
}
