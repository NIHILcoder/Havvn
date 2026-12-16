import React, { useState } from 'react';
import type { RoomSummary } from '../../../shared/types';
import { Button, Icon, Modal } from '../../components';
import { useTranslation } from '../../utils/i18nContext';

interface RoomLobbyProps {
  rooms: RoomSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onJoin: () => void;
  onCreate: () => void;
  onClose: () => void;
}

// Keep the dock and its media sessions mounted while browsing room summaries.
export function RoomLobby({ rooms, selectedId, onSelect, onJoin, onCreate, onClose }: RoomLobbyProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = term ? rooms.filter(room => room.name.toLowerCase().includes(term)) : rooms;

  return (
    <Modal title={t('rooms.lobby')} icon="users" size="lg" onClose={onClose} bodyClassName="rooms-lobby"
      footer={<>
        <Button variant="secondary" icon={<Icon name="link" size={14} />} onClick={onJoin}>{t('rooms.join')}</Button>
        <Button variant="primary" icon={<Icon name="plus" size={14} />} onClick={onCreate}>{t('rooms.create')}</Button>
      </>}>
      <label className="rooms-lobby-search">
        <Icon name="search" size={16} />
        <input type="search" autoFocus aria-label={t('rooms.lobby.search')} placeholder={t('rooms.lobby.search')}
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && matches.length === 1 && !event.nativeEvent.isComposing) onSelect(matches[0].roomId);
          }} />
        <span>{matches.length}</span>
      </label>
      <div className="rooms-lobby-grid">
        {matches.map(room => (
          <button type="button" className="rooms-lobby-item" key={room.roomId}
            aria-current={room.roomId === selectedId || undefined} onClick={() => onSelect(room.roomId)}>
            <span className="rooms-lobby-symbol" aria-hidden="true">{Array.from(room.name.trim())[0]?.toUpperCase() || '#'}</span>
            <strong title={room.name}>{room.name}</strong>
            {room.roomId === selectedId && <Icon name="check" size={16} />}
            <span className="rooms-lobby-meta">
              {room.storageError || room.suspended ? (
                <span><Icon name="alert-circle" size={13} /> {t(room.storageError ? 'rooms.storage.title' : 'rooms.suspendedBadge')}</span>
              ) : <>
                <span title={t('rooms.onlineOfTotal')}><Icon name="users" size={13} /> {room.onlineCount}/{room.memberCount}</span>
                <span title={t('rooms.diag.files')}><Icon name="folder" size={13} /> {room.fileCount}</span>
                {room.e2e && <span title={t('rooms.encrypted')}><Icon name="lock" size={12} /></span>}
              </>}
            </span>
          </button>
        ))}
      </div>
      {!matches.length && <p role="status">{t('rooms.lobby.noMatches')}</p>}
    </Modal>
  );
}
