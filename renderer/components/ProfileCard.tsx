/**
 * ProfileCard — the member popover: avatar, colored name, status line, role,
 * presence and share count, plus the mute/kick actions where they apply.
 *
 * Portals to the ANCHOR's document body, not this realm's: chat rows can live
 * in the detached chat window, and `.room-detail-inner` is a container-query
 * subtree that traps position:fixed descendants (the ContextMenu precedent).
 * All dismiss listeners bind to that same document.
 */
import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { RoomMember } from '../../shared/types';
import { publicRoomName } from '../../shared/profile';
import { Button } from './Button';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { PanelRefraction } from './GlassRefraction';
import { useTranslation } from '../utils/i18nContext';
import { useAnchoredDialog } from '../utils/useAnchoredDialog';
import './ProfileCard.css';

interface ProfileCardProps {
  member: RoomMember;
  totalFiles: number;
  anchor: HTMLElement;
  canManage: boolean;
  disabled?: boolean;
  onClose: () => void;
  onMuteToggle?: () => void;
  onKick?: () => void;
  onTransfer?: () => void;
}

export const ProfileCard: React.FC<ProfileCardProps> = ({ member, totalFiles, anchor, canManage, disabled = false, onClose, onMuteToggle, onKick, onTransfer }) => {
  const { t } = useTranslation();
  const nameId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const { doc, ref, dismiss, style, side } = useAnchoredDialog(anchor, onClose, closeButton);

  const name = publicRoomName(member.name, member.memberId);
  const connection = t(member.online ? member.relayed ? 'rooms.relayed' : 'rooms.direct' : 'rooms.offline');
  const canModerate = canManage && member.role !== 'owner';
  const transfer = canModerate && member.online ? onTransfer : undefined;
  const kick = canModerate ? onKick : undefined;
  return createPortal(
    <div
      ref={ref}
      className="profile-card"
      style={style}
      role="dialog"
      aria-labelledby={nameId}
      data-side={side}
    >
      <div className="profile-card-head room-glass-panel">
        <PanelRefraction />
        <Avatar seed={member.avatarSeed} memberId={member.memberId} img={member.avatarImg} size={44} online={member.online} ring={member.isSelf} />
        <div className="profile-card-id">
          <h2 className="profile-card-name" id={nameId} style={member.color ? { color: member.color } : undefined}>{name}</h2>
          <span className="profile-card-presence">{connection}</span>
        </div>
        <button ref={closeButton} type="button" className="profile-card-close" aria-label={t('common.close')} onClick={dismiss}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {member.status && <div className="profile-card-status">{member.status}</div>}
      <div className="profile-card-meta">
        <span><Icon name="download" size={13} />{t('rooms.memberHaveHint').replace('{n}', String(member.have.length)).replace('{total}', String(totalFiles))}</span>
        {member.role === 'owner' && <span className="profile-card-owner"><Icon name="star" size={12} />{t('rooms.owner')}</span>}
        {member.guest && <span className="profile-card-guesttag" title={t('rooms.guestHint')}>{t('rooms.guest')}</span>}
        {member.muted && <span className="profile-card-mutedtag">{t('rooms.muted')}</span>}
      </div>
      <div className="profile-card-protocol">{member.protocolVersion
        ? t('rooms.protocolVersion').replace('{version}', String(member.protocolVersion))
        : t('rooms.protocolLegacy')}</div>
      {!member.isSelf && (onMuteToggle || kick || transfer) && (
        <div className="profile-card-acts">
          {onMuteToggle && (
            <Button variant="ghost" size="sm" disabled={disabled} type="button" className="profile-card-act" onClick={() => { dismiss(); onMuteToggle(); }}>
              <Icon name={member.muted ? 'eye' : 'eye-off'} size={12} /> {member.muted ? t('rooms.unmute') : t('rooms.mute')}
            </Button>
          )}
          {transfer && (
            <Button variant="ghost" size="sm" disabled={disabled} type="button" className="profile-card-act" onClick={() => { dismiss(); transfer(); }}>
              <Icon name="star" size={12} /> {t('rooms.transferOwner')}
            </Button>
          )}
          {kick && (
            <Button variant="ghost" size="sm" disabled={disabled} type="button" className="profile-card-act danger" onClick={() => { dismiss(); kick(); }}>
              <Icon name="x-circle" size={12} /> {t('rooms.kick')}
            </Button>
          )}
        </div>
      )}
    </div>,
    doc.body,
  );
};

export default ProfileCard;
