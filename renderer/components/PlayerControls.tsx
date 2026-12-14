/**
 * PlayerControls — the Ember control bar shared by the in-app players.
 *
 * Transport row with mono timecodes, a progress track with a playhead dot,
 * volume, fullscreen. It only drives a plain <video>/<audio> element — playback
 * events keep firing from the element itself, so watch-together sync and the
 * codec-fallback logic see no difference from the native controls.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Icon } from './Icon';
import { GlassRefraction, PanelRefraction } from './GlassRefraction';
import { useTranslation } from '../utils/i18nContext';
import { PlayerMenu } from './PlayerMenu';
import { readBufferedRanges, type BufferedRange } from '../../shared/playback-buffer';
import './PlayerControls.css';

// Exported for reuse (StreamPlayerModal's "resuming from …" toast).
export const fmtTime = (s: number): string => {
  if (!Number.isFinite(s) || s < 0) return '–:––';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return (h > 0 ? `${h}:` : '') + `${mm}:${String(sec).padStart(2, '0')}`;
};

interface PlayerControlsProps {
  /** The media element to drive (null while it hasn't mounted yet). */
  media: HTMLVideoElement | HTMLAudioElement | null;
  /** Wrapper to fullscreen; omit to hide the button (audio players). */
  fullscreenTarget?: React.RefObject<HTMLElement | null>;
  /** Whether the element itself supports seeking. */
  seekable?: boolean;
  /** Full source duration, including the part before a restarted transcode. */
  sourceDuration?: number | null;
  /** Restart a non-Range stream at an absolute source timestamp. */
  onSeek?: (time: number) => void;
  /** Original timeline offset when a transcode restarts partway through a file. */
  timeOffset?: number;
  /** Extra buttons rendered between volume and fullscreen (subtitles, …). */
  children?: React.ReactNode;
}

// Playback-rate presets (session-only; the element remounts reset to 1×, and a
// small effect below re-applies the chosen rate so it survives episode
// auto-advance and audio-track switches).
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const PlayerControls: React.FC<PlayerControlsProps> = ({
  media,
  fullscreenTarget,
  seekable = true,
  sourceDuration,
  onSeek,
  timeOffset = 0,
  children,
}) => {
  const { t } = useTranslation();
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(NaN);
  const [buffered, setBuffered] = useState<BufferedRange[]>([]);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fs, setFs] = useState(false);
  const [rate, setRate] = useState(1);
  const [rateOpen, setRateOpen] = useState(false);
  const [pip, setPip] = useState(false);
  const mediaDocument = media?.ownerDocument;
  const mediaWindow = mediaDocument?.defaultView;
  // Portaled media belongs to the child window and has different constructors.
  const video = media && 'videoWidth' in media ? media : null;
  // True once the element decoded an actual video stream. Gates PiP: rooms
  // plays MUSIC through a CSS-hidden <video>, where a PiP window would be a
  // black rectangle — instanceof alone can't tell the difference.
  const [hasVideo, setHasVideo] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLSpanElement>(null);
  const dragging = useRef(false);
  const dragTarget = useRef<number | null>(null);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  // The rate the USER chose in this player instance — re-applied on element
  // remount (rooms' remote rate-sync still reflects into `rate` via ratechange).
  const rateRef = useRef(1);

  // Mirror the element's state — the element is the source of truth, so remote
  // watch-together commands and codec fallbacks reflect here automatically.
  useEffect(() => {
    if (!media) { setBuffered([]); return; }
    const sync = () => {
      setPlaying(!media.paused);
      setTime(media.currentTime);
      setDuration(media.duration);
      setBuffered(readBufferedRanges(media.buffered));
      setVolume(media.volume);
      setMuted(media.muted);
      setRate(media.playbackRate);
      setHasVideo(!!video && video.videoWidth > 0);
    };
    sync();
    const evs = ['play', 'pause', 'timeupdate', 'durationchange', 'progress', 'volumechange', 'loadedmetadata', 'ended', 'ratechange', 'seeking', 'seeked', 'emptied'];
    for (const ev of evs) media.addEventListener(ev, sync);
    return () => { for (const ev of evs) media.removeEventListener(ev, sync); };
  }, [media, video]);

  // A fresh element starts at 1× (remount per stream URL) — re-apply the chosen
  // rate so speed survives auto-advance / track switches within the session.
  useEffect(() => {
    if (!media) return;
    setRateOpen(false);
    if (preview.current) preview.current.hidden = true;
    if (rateRef.current !== 1 && media.playbackRate !== rateRef.current) {
      media.playbackRate = rateRef.current;
    }
  }, [media]);

  // PiP state mirrors the element (video only; <audio> has no PiP API).
  useEffect(() => {
    if (!video) { setPip(false); return; }
    const on = () => setPip(true);
    const off = () => setPip(false);
    setPip(video.ownerDocument.pictureInPictureElement === video);
    video.addEventListener('enterpictureinpicture', on);
    video.addEventListener('leavepictureinpicture', off);
    return () => {
      video.removeEventListener('enterpictureinpicture', on);
      video.removeEventListener('leavepictureinpicture', off);
    };
  }, [video]);

  useEffect(() => {
    const onFs = () => setFs(!!mediaDocument?.fullscreenElement);
    onFs();
    mediaDocument?.addEventListener('fullscreenchange', onFs);
    return () => mediaDocument?.removeEventListener('fullscreenchange', onFs);
  }, [mediaDocument]);

  const toggle = useCallback(() => {
    if (!media) return;
    if (media.paused) void media.play().catch(() => {});
    else media.pause();
  }, [media]);

  const totalDuration = sourceDuration && Number.isFinite(sourceDuration) && sourceDuration > 0
    ? sourceDuration : Number.isFinite(duration) && duration > 0 ? duration + timeOffset : NaN;
  const canSeek = (seekable || !!onSeek) && Number.isFinite(totalDuration) && totalDuration > 0;
  const absoluteTime = Math.max(0, time + timeOffset);
  const displayTime = scrubTime ?? absoluteTime;

  const seek = useCallback((target: number) => {
    if (!media || !canSeek) return;
    const next = Math.max(0, Math.min(totalDuration, target));
    if (onSeek) onSeek(next);
    else { media.currentTime = Math.max(0, next - timeOffset); setTime(media.currentTime); }
  }, [media, canSeek, totalDuration, timeOffset, onSeek]);

  const pointAt = (event: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    const bar = barRef.current;
    const hint = preview.current;
    if (!bar || !media || !canSeek) return;
    const rect = bar.getBoundingClientRect();
    if (!rect.width) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const target = fraction * totalDuration;
    // Hover never asks the decoder for a frame. Only move the floating label.
    if (hint && bar.offsetParent) {
      const x = bar.offsetLeft + fraction * bar.offsetWidth;
      const bottom = bar.offsetParent.clientHeight - bar.offsetTop + 12;
      const label = fmtTime(target);
      if (hint.textContent !== label) hint.textContent = label;
      hint.style.setProperty('--pc-preview-x', x + 'px');
      hint.style.bottom = bottom + 'px';
      hint.hidden = false;
    }
    if (!commit) return;
    if (onSeek) { dragTarget.current = target; setScrubTime(target); }
    else seek(target);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!canSeek || event.button !== 0) return;
    dragging.current = true;
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* Synthetic events have no active pointer. */ }
    pointAt(event, true);
  };
  const cancelDrag = () => {
    dragging.current = false;
    dragTarget.current = null;
    setScrubTime(null);
    if (preview.current) preview.current.hidden = true;
  };
  const onPointerUp = () => {
    const target = dragTarget.current;
    cancelDrag();
    // Restart FFmpeg once after dragging, rather than for every pointer move.
    if (onSeek && target !== null) seek(target);
  };

  const toggleMute = useCallback(() => {
    if (!media) return;
    if (media.volume === 0) { media.volume = 0.5; media.muted = false; }
    else media.muted = !media.muted;
  }, [media]);
  const setVol = (v: number) => {
    if (!media) return;
    media.volume = v;
    if (v > 0) media.muted = false;
  };

  const toggleFullscreen = useCallback(() => {
    const el = fullscreenTarget?.current;
    if (!el) return;
    const doc = el.ownerDocument;
    if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => {});
    else void el.requestFullscreen().catch(() => {});
  }, [fullscreenTarget]);

  const applyRate = useCallback((r: number) => {
    rateRef.current = r;
    if (media) media.playbackRate = r; // `rate` state follows via 'ratechange'
    setRateOpen(false);
  }, [media]);

  // PiP: HTMLVideoElement with a real video stream only (hasVideo hides it for
  // <audio> AND for audio played through a hidden <video>, e.g. rooms music);
  // works on the live fmp4 transcode too.
  const canPip = video && hasVideo && mediaDocument?.pictureInPictureEnabled && !video.disablePictureInPicture;
  const togglePip = useCallback(() => {
    if (!video) return;
    const doc = video.ownerDocument;
    if (doc.pictureInPictureElement === video) void doc.exitPictureInPicture().catch(() => {});
    else void video.requestPictureInPicture().catch(() => {});
  }, [video]);

  // Keyboard: Space / ←→ / M / F / P — never while typing (chat, inputs).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      // Window is also a valid event target; elements may belong to a popout realm.
      if (e.defaultPrevented || (typeof tgt?.closest === 'function' && (tgt.matches('input,textarea') || tgt.isContentEditable || tgt.closest('button,summary,[role="slider"],[role="combobox"]')))) return;
      if (!media) return;
      if (e.code === 'Space') { e.preventDefault(); toggle(); }
      else if (e.code === 'ArrowLeft' && canSeek) { e.preventDefault(); seek(absoluteTime - 5); }
      else if (e.code === 'ArrowRight' && canSeek) { e.preventDefault(); seek(absoluteTime + 5); }
      else if (e.code === 'KeyM') { toggleMute(); }
      else if (e.code === 'KeyF' && fullscreenTarget) { toggleFullscreen(); }
      // Plain P only: Ctrl+P toggles the downloads view mode and Ctrl+Shift+P
      // is the global pause-all hotkey — both keep listening under the player.
      else if (e.code === 'KeyP' && canPip && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { togglePip(); }
    };
    mediaWindow?.addEventListener('keydown', onKey);
    return () => mediaWindow?.removeEventListener('keydown', onKey);
  }, [media, mediaWindow, toggle, toggleMute, toggleFullscreen, canSeek, absoluteTime, seek, fullscreenTarget, canPip, togglePip]);

  // Only hide controls that cover video. Leave audio and subtitle rows alone.
  useEffect(() => {
    const panel = controls.current;
    const stage = panel?.parentElement;
    if (!playing || !panel || !stage?.matches('.player-stage, .room-player-cinema') || !fullscreenTarget || rateOpen ||
        !media || media.classList.contains('room-player-video-hidden')) return;
    const doc = panel.ownerDocument;
    const host = doc.defaultView;
    if (!host) return;
    let timer: number;
    const wake = () => {
      panel.removeAttribute('data-idle');
      host.clearTimeout(timer);
      timer = host.setTimeout(() => {
        if (!dragging.current && !panel.matches(':hover, :has(:focus-visible), :has(:active)') &&
            host.getComputedStyle(panel).getPropertyValue('--pc-overlay').trim() === '1') {
          panel.setAttribute('data-idle', '');
        }
      }, 2600);
    };
    wake();
    const events = ['pointermove', 'pointerdown', 'pointerup', 'pointerleave', 'focusin', 'focusout'];
    for (const event of events) stage.addEventListener(event, wake);
    doc.addEventListener('keydown', wake, true);
    doc.addEventListener('fullscreenchange', wake);
    media.addEventListener('seeking', wake);
    return () => {
      host.clearTimeout(timer);
      panel.removeAttribute('data-idle');
      for (const event of events) stage.removeEventListener(event, wake);
      doc.removeEventListener('keydown', wake, true);
      doc.removeEventListener('fullscreenchange', wake);
      media.removeEventListener('seeking', wake);
    };
  }, [playing, media, fullscreenTarget, rateOpen]);

  const level = muted ? 0 : volume;
  const pct = Number.isFinite(totalDuration) ? Math.min(100, displayTime / totalDuration * 100) : 100;

  return (
    <div className="pc" ref={controls}>
      <GlassRefraction animatedStrength toneVideo={media?.tagName === 'VIDEO' ? media as HTMLVideoElement : undefined} />
      <button className="pc-btn pc-play" onClick={toggle} title={playing ? t('player.pause') : t('player.play')}>
        <Icon name={playing ? 'pause' : 'play'} size={18} />
      </button>
      <span className="pc-time">{fmtTime(displayTime)}</span>
      <div
        ref={barRef}
        className={`pc-bar ${canSeek ? '' : 'pc-bar-static'}`}
        onPointerDown={onPointerDown}
        onPointerMove={event => pointAt(event, dragging.current)}
        onPointerLeave={() => { if (!dragging.current && preview.current) preview.current.hidden = true; }}
        onPointerUp={onPointerUp}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
        role={canSeek ? 'slider' : undefined}
        tabIndex={canSeek ? 0 : undefined}
        onKeyDown={event => {
          if (!canSeek) return;
          const target = event.key === 'ArrowLeft' ? absoluteTime - 5 : event.key === 'ArrowRight' ? absoluteTime + 5
            : event.key === 'Home' ? 0 : event.key === 'End' ? totalDuration : null;
          if (target !== null) { event.preventDefault(); event.stopPropagation(); seek(target); }
        }}
        aria-label={canSeek ? t('player.seek') : undefined}
        aria-valuemin={0}
        aria-valuemax={Number.isFinite(totalDuration) ? totalDuration : 0}
        aria-valuenow={Math.min(totalDuration || 0, displayTime)}
        aria-valuetext={canSeek ? `${fmtTime(displayTime)} / ${fmtTime(totalDuration)}` : undefined}
      >
        {canSeek && buffered.map((range, index) => {
          const start = Math.min(100, Math.max(0, (range.start + timeOffset) / totalDuration * 100));
          const end = Math.min(100, (range.end + timeOffset) / totalDuration * 100);
          return <span key={index} className="pc-buffer" style={{ left: `${start}%`, width: `${Math.max(0, end - start)}%` }} />;
        })}
        <span className="pc-fill" style={{ width: `${pct}%` }} />
      </div>
      {canSeek && <span className="pc-grip" aria-hidden="true"><PanelRefraction thumb /></span>}
      {canSeek && <span className="pc-hint" ref={preview} hidden aria-hidden="true" />}
      <span className="pc-time pc-duration">{Number.isFinite(totalDuration) ? fmtTime(totalDuration) : '· · ·'}</span>
      <button className="pc-btn" onClick={toggleMute} title={muted || volume === 0 ? t('player.unmute') : t('player.mute')}>
        <Icon name={muted || volume === 0 ? 'volume-x' : 'volume-2'} size={15} />
      </button>
      <input
        className="pc-vol"
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        style={{ '--pc-volume': level } as React.CSSProperties}
        aria-valuetext={Math.round(level * 100) + '%'}
        onChange={(e) => setVol(Number(e.target.value))}
        aria-label={t('player.volume')}
      />
      <span className="pc-grip" aria-hidden="true" style={{ '--pc-volume': level } as React.CSSProperties}>
        <PanelRefraction thumb />
      </span>
      <span className="pc-hint pc-level" aria-hidden="true">{Math.round(level * 100)}%</span>
      <PlayerMenu kind="rate" label={t('player.speed')} trigger={rate + '×'} active={rate !== 1}
        open={rateOpen} onOpenChange={setRateOpen}>
        {RATES.map(r => (
          <button type="button" key={r} className={rate === r ? 'pc-menu-item active' : 'pc-menu-item'}
            aria-pressed={rate === r} onClick={() => applyRate(r)}>
            {r}× {rate === r && <Icon name="check" size={14} />}
          </button>
        ))}
      </PlayerMenu>
      {children}
      {canPip && (
        <button className="pc-btn" onClick={togglePip} title={pip ? t('player.pipExit') : t('player.pip')}>
          <Icon name="pip" size={15} />
        </button>
      )}
      {fullscreenTarget && (
        <button className="pc-btn" onClick={toggleFullscreen} title={fs ? t('player.exitFullscreen') : t('player.fullscreen')}>
          <Icon name={fs ? 'minimize' : 'maximize'} size={15} />
        </button>
      )}
    </div>
  );
};

export default PlayerControls;
