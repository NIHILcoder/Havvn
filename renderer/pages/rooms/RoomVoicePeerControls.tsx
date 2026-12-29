import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { useTranslation } from '../../utils/i18nContext';
import { useAnchoredDialog } from '../../utils/useAnchoredDialog';
import type { PeerVoicePref } from '../../utils/voicePrefs';

export function RoomVoicePeerControls({ id, anchor, name, preference, onVolume, onCommit, onToggleMute, onClose }: {
  id: string;
  anchor: HTMLButtonElement;
  name: string;
  preference: PeerVoicePref;
  onVolume: (volume: number) => void;
  onCommit: () => void;
  onToggleMute: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const slider = useRef<HTMLInputElement>(null);
  const { doc, ref, dismiss, style, side } = useAnchoredDialog(anchor, onClose, slider);
  const volume = preference.muted ? 0 : preference.volume;
  const label = `${t('rooms.voice.volume')} · ${name}`;
  return createPortal(
    <div ref={ref} id={id} className="room-voice-pop" role="dialog" aria-label={label} style={style} data-side={side}>
      <div className="room-voice-pop-head">
        <div className="room-voice-pop-name">
          <strong>{name}</strong>
          <span>{t('rooms.voice.volume')}</span>
        </div>
        <button type="button" className="room-voice-pop-close" aria-label={t('common.close')} title={t('common.close')} onClick={dismiss}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="room-voice-pop-level">
        <input ref={slider} type="range" min={0} max={100} value={volume} className="room-voice-vol"
          aria-label={label} aria-valuetext={`${volume}%`}
          onChange={event => onVolume(event.currentTarget.valueAsNumber)}
          onPointerUp={onCommit} onPointerCancel={onCommit} onBlur={onCommit} />
        <span aria-hidden="true">{volume}%</span>
      </div>
      <Button variant="ghost" size="sm" type="button" className={`room-voice-pop-mute${preference.muted ? ' on' : ''}`}
        icon={<Icon name={preference.muted ? 'volume-x' : 'headphones'} size={15} />} onClick={onToggleMute}>
        {t(preference.muted ? 'rooms.voice.peerUnmute' : 'rooms.voice.peerMute')}
      </Button>
    </div>,
    doc.body,
  );
}
