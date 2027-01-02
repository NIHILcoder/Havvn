/**
 * Sidebar Component — two-pillar navigation.
 *
 * The product has two hearts, and the rail says so: a Downloads | Rooms pillar
 * switch sits right under the brand, and the middle of the rail is CONTEXTUAL
 * to the active pillar — status filters for transfers, the room list + who's
 * online for rooms. Everything else (Search / RSS / Create / Swarm / Settings)
 * lives as utility icons in the footer, still one click (and hotkey) away.
 */

import React, { useState, useEffect, useRef } from 'react';
import { LensSelection } from '../components/LensSelection';
import { Icon, IconName, LogoMark, Wordmark, Identicon } from '../components';
import { useTranslation } from '../utils/i18nContext';
import { ErrorMessage } from '../components/ErrorMessage';
import { GlassRefraction } from '../components/GlassRefraction';
import type { RoomSummary } from '../../shared/types';
import { useDownloadViews } from '../utils/download-views';
import { useNavigation } from '../utils/navigation';
import { favoriteKey, favoriteCommandId, NAVIGATION_PAGES, type NavigationPage } from '../../shared/navigation';
import { executeCommand, type Command } from '../commands/registry';
import './SidebarFavorites.css';

export type PageId = NavigationPage;
export type FilterMode = 'all' | 'downloading' | 'completed' | 'paused' | 'error';

/** A friend currently online in one of your rooms (fed from room pushes). */
export interface OnlinePerson {
  memberId: string;
  name: string;
  avatarSeed: string;
  roomName: string;
  roomId?: string;
}

interface FilterItem {
  id: FilterMode;
  label: string;
  icon: IconName;
  colorClass?: string;
}

interface UtilItem {
  id: PageId;
  label: string;
  icon: IconName;
}

interface DownloadCounts {
  all: number;
  downloading: number;
  completed: number;
  paused: number;
  error: number;
}

interface SidebarProps {
  currentPage: PageId;
  onNavigate: (page: PageId) => void;
  filterMode: FilterMode;
  archiveVisible?: boolean;
  onFilterChange: (filter: FilterMode) => void;
  downloadCounts: DownloadCounts;
  activeDownloads?: number;
  rooms?: RoomSummary[];
  onlinePeople?: OnlinePerson[];
  /** Navigate to the rooms page focused on a specific room. */
  onOpenRoom?: (roomId: string) => void;
  /** The room currently open on the rooms page (highlighted in the rail). */
  activeRoomId?: string | null;
  onOpenView?: (id: string) => void;
  getCommands?: () => readonly Command[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onNavigate,
  filterMode,
  archiveVisible = false,
  onFilterChange,
  downloadCounts,
  activeDownloads = 0,
  rooms = [],
  onlinePeople = [],
  onOpenRoom,
  activeRoomId = null,
  onOpenView,
  getCommands = () => [],
}) => {
  const { t } = useTranslation();
  const { catalog: savedViews } = useDownloadViews();
  const { preferences, error: navigationError } = useNavigation();
  const [favoriteError, setFavoriteError] = useState(''), [pending, setPending] = useState<string | null>(null);
  const running = useRef(false);
  const commands = new Map(getCommands().map(command => [command.id, command]));
  const pinnedViews = savedViews.views.filter(view => view.pinned && !preferences.favorites.some(item => item.kind === 'view' && item.id === view.id));
  const activateFavorite = async (id: string) => {
    if (running.current) return;
    running.current = true; setPending(id); setFavoriteError('');
    try { await executeCommand(id, getCommands, t('commands.missing')); }
    catch (cause) { setFavoriteError(cause instanceof Error ? cause.message : t('commands.failed')); }
    finally { running.current = false; setPending(null); }
  };
  const [appVersion, setAppVersion] = useState('');

  useEffect(() => {
    window.api.getAppVersion().then(setAppVersion).catch(() => {});
  }, []);

  // The pillar is DERIVED, not stored: the rooms page is the rooms pillar,
  // everything else (downloads + utilities) shows the transfers context.
  const pillar: 'transfers' | 'rooms' = currentPage === 'rooms' ? 'rooms' : 'transfers';

  const filterItems: FilterItem[] = [
    { id: 'all', label: t('filter.all'), icon: 'list' },
    { id: 'downloading', label: t('filter.downloading'), icon: 'download', colorClass: 'downloading' },
    { id: 'completed', label: t('filter.completed'), icon: 'check-circle', colorClass: 'completed' },
    { id: 'paused', label: t('filter.paused'), icon: 'pause', colorClass: 'paused' },
    { id: 'error', label: t('filter.error'), icon: 'alert-triangle', colorClass: 'error' },
  ];
  const activeFilter = currentPage === 'downloads' && !savedViews.activeId
    ? filterItems.findIndex(filter => filter.id === filterMode) : -1;

  const utilItems: UtilItem[] = [
    ...preferences.utilities.filter(item => item.visible).map(item => {
      const page = NAVIGATION_PAGES.find(page => page.id === item.id)!;
      return { id: item.id, label: t(page.labelKey), icon: page.icon };
    }),
    { id: 'settings', label: t('nav.settings'), icon: 'settings' },
  ];

  const totalOnline = onlinePeople.length;

  return (
    <aside className="sidebar">
      <GlassRefraction variant="chrome" strength={.7} />
      {/* Header */}
      <div className="sidebar-header">
        <div className="sidebar-logo" aria-hidden="true">
          <LogoMark size={48} />
        </div>
        <span className="sidebar-title"><Wordmark /></span>
      </div>

      {/* Pillar switch */}
      <div className="pillar-switch" role="tablist" aria-label={t('nav.mainSections')}>
        <button
          className={`pillar-btn ${pillar === 'transfers' ? 'on' : ''}`}
          role="tab"
          aria-selected={pillar === 'transfers'}
          aria-label={t('nav.downloads')}
          title={t('nav.downloads')}
          onClick={() => onNavigate('downloads')}
        >
          <Icon name="download" size={18} />
          <span className="pillar-label">{t('nav.downloads')}</span>
          {activeDownloads > 0 && <span className="pillar-count">{activeDownloads}</span>}
        </button>
        <button
          className={`pillar-btn ${pillar === 'rooms' ? 'on' : ''}`}
          role="tab"
          aria-selected={pillar === 'rooms'}
          aria-label={t('nav.rooms')}
          title={t('nav.rooms')}
          onClick={() => onNavigate('rooms')}
        >
          <Icon name="users" size={18} />
          <span className="pillar-label">{t('nav.rooms')}</span>
          {totalOnline > 0 && <span className="pillar-count">{totalOnline}</span>}
        </button>
        <LensSelection value={pillar} />
      </div>

      {/* Contextual middle */}
      <nav className="sidebar-nav">
        {navigationError && <p className="sidebar-favorite-error" role="alert">{t('navigation.storageHint')}</p>}
        {preferences.favorites.length > 0 && <div className="nav-section sidebar-favorites" aria-busy={!!pending}>
          <div className="nav-section-title">{t('navigation.favorites')}</div>
          {preferences.favorites.map(favorite => {
            const id = favoriteCommandId(favorite), command = commands.get(id), reason = command?.disabledReason() ?? (!command ? t('commands.missing') : null);
            const label = command?.title ?? `${t(`navigation.unavailable.${favorite.kind}`)} · ${favorite.id.slice(-8)}`;
            const page = NAVIGATION_PAGES.find(page => (page.id === 'create-torrent' ? page.id : `open-${page.id}`) === id);
            const active = favorite.kind === 'room' ? currentPage === 'rooms' && activeRoomId === favorite.id
              : favorite.kind === 'view' ? currentPage === 'downloads' && savedViews.activeId === favorite.id : page?.id === currentPage;
            return <button key={favoriteKey(favorite)} type="button" data-favorite-key={favoriteKey(favorite)} className={`nav-subitem ${active ? 'active' : ''}`}
              disabled={!!reason || !!pending} aria-label={label} title={reason || command?.description || label} onClick={() => { void activateFavorite(id); }}>
              <span className="nav-subitem-icon"><Icon name={favorite.kind === 'room' ? 'users' : favorite.kind === 'view' ? 'filter' : page?.icon ?? 'play'} size={14} /></span>
              <span className="sidebar-favorite-name sidebar-item-label">{label}</span>
            </button>;
          })}
          {favoriteError && <p className="sidebar-favorite-error" role="alert"><ErrorMessage error={favoriteError} /></p>}
          <LensSelection value={`${currentPage}:${activeRoomId}:${savedViews.activeId}`} />
        </div>}
        {pillar === 'transfers' ? (
          <div className="nav-section">
            <div className="nav-section-title">{t('nav.menu')}</div>
            <div className="sidebar-filters" style={{
              '--ap-filter-count': filterItems.length, '--ap-filter-index': activeFilter,
            } as React.CSSProperties}>
              {filterItems.map((filter, index) => (
                <button
                  key={filter.id}
                  className={`nav-subitem ${activeFilter === index ? 'active' : ''} ${filter.colorClass || ''}`}
                  aria-pressed={activeFilter === index}
                  aria-label={filter.label}
                  title={filter.label}
                  onClick={() => { onNavigate('downloads'); onFilterChange(filter.id); }}
                >
                  <span className="nav-subitem-icon">
                    <Icon name={filter.icon} size={14} />
                  </span>
                  <span className="sidebar-item-label">{filter.label}</span>
                  <span className={`nav-subitem-badge ${filter.colorClass || ''}`}>
                    {downloadCounts[filter.id] || 0}
                  </span>
                </button>
              ))}
              <span hidden className="lens-selection" aria-hidden="true" />
            </div>
            {pinnedViews.length > 0 && <>
              <div className="nav-section-title">{t('views.pinned')}</div>
              {pinnedViews.map(view => <button key={view.id} type="button"
                className={`nav-subitem ${currentPage === 'downloads' && !archiveVisible && savedViews.activeId === view.id ? 'active' : ''}`}
                aria-label={view.name} title={view.name} onClick={() => onOpenView?.(view.id)}>
                <span className="nav-subitem-icon"><Icon name="filter" size={14} /></span><span className="download-view-name sidebar-item-label">{view.name}</span>
              </button>)}
            </>}
            {preferences.showHistory && <button className={`nav-subitem ${currentPage === 'watch-history' ? 'active' : ''}`}
              aria-label={t('library.title')} title={t('library.title')} onClick={() => onNavigate('watch-history')}>
              <span className="nav-subitem-icon"><Icon name="film" size={14} /></span><span className="sidebar-item-label">{t('library.title')}</span>
            </button>}
            <LensSelection value={currentPage === 'downloads' ? savedViews.activeId ?? null : currentPage} />
          </div>
        ) : (
          <div className="nav-section">
            <div className="nav-section-title">{t('rooms.title')}</div>
            {rooms.length === 0 ? (
              <div className="rooms-ctx-empty">
                <p>{t('rooms.emptyDesc')}</p>
              </div>
            ) : (
              rooms.map((room) => (
                <button
                  key={room.roomId}
                  className={`room-nav-item ${activeRoomId === room.roomId ? 'active' : ''}`}
                  aria-label={room.name}
                  title={room.name}
                  onClick={() => (onOpenRoom ? onOpenRoom(room.roomId) : onNavigate('rooms'))}
                >
                  <span className="room-nav-ic" aria-hidden="true">
                    {room.name.trim().slice(0, 2).toUpperCase() || '?'}
                  </span>
                  <span className="room-nav-text">
                    <span className="room-nav-name">{room.name}</span>
                    <span className="room-nav-sub">
                      {room.onlineCount > 1
                        ? `${room.onlineCount - 1} ${t('rooms.rail.online')} · ${room.fileCount} ${t('rooms.rail.files')}`
                        : `${room.memberCount} ${t('rooms.rail.members')} · ${room.fileCount} ${t('rooms.rail.files')}`}
                    </span>
                  </span>
                  {room.unread ? (
                    <span className="room-nav-unread" title={t('rooms.rail.unread')}>{room.unread > 99 ? '99+' : room.unread}</span>
                  ) : room.onlineCount > 1 && <span className="room-nav-live" />}
                </button>
              ))
            )}

            {onlinePeople.length > 0 && (
              <>
                <div className="nav-section-title online-now-title">{t('rooms.rail.onlineNow')}</div>
                {onlinePeople.map((p) => (
                  <button
                    key={p.memberId}
                    className="room-nav-item person"
                    aria-label={p.name}
                    title={p.name}
                    onClick={() => (p.roomId && onOpenRoom ? onOpenRoom(p.roomId) : onNavigate('rooms'))}
                  >
                    <Identicon seed={p.avatarSeed} memberId={p.memberId} size={26} online />
                    <span className="room-nav-text">
                      <span className="room-nav-name">{p.name}</span>
                      <span className="room-nav-sub">{p.roomName}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
            <LensSelection value={activeRoomId} />
          </div>
        )}
      </nav>

      {/* Footer: utilities + version */}
      <div className="sidebar-footer">
        <div className="sidebar-utils" role="navigation" aria-label={t('nav.utilities')}>
          {utilItems.map((util) => (
            <button
              key={util.id}
              className={`sidebar-util-btn ${currentPage === util.id ? 'active' : ''}`}
              onClick={() => onNavigate(util.id)}
              title={util.label}
              aria-label={util.label}
            >
              <Icon name={util.icon} size={17} />
            </button>
          ))}
          <LensSelection value={currentPage} />
        </div>
        <div className="sidebar-version">
          Havvn{appVersion ? ` v${appVersion}` : ''}
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
