import React, { useMemo } from 'react';
import { useDownloads } from '../state/downloads';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';

type DownloadSidebarProps = Omit<React.ComponentProps<typeof Sidebar>, 'downloadCounts' | 'activeDownloads'> & {
  hiddenDownloadIds?: string[];
};

export const DownloadSidebar: React.FC<DownloadSidebarProps> = ({ hiddenDownloadIds, ...props }) => {
  const counts = useDownloads(s => s.counts);
  const byId = useDownloads(s => s.byId);
  const active = useDownloads(s => s.totals.active);
  const visibleCounts = useMemo(() => {
    if (!hiddenDownloadIds?.length) return counts;
    const visible = { ...counts };
    for (const id of hiddenDownloadIds) {
      const download = byId.get(id);
      if (!download) continue;
      visible.all--;
      switch (download.status) {
        case 'downloading': case 'queued': visible.downloading--; break;
        case 'seeding': visible.seeding--; visible.completed--; break;
        case 'completed': visible.completed--; break;
        case 'paused': visible.paused--; break;
        case 'error': visible.error--; break;
      }
    }
    return visible;
  }, [counts, byId, hiddenDownloadIds]);
  return <Sidebar {...props} downloadCounts={visibleCounts} activeDownloads={active} />;
};

export const DownloadStatusBar: React.FC<Omit<React.ComponentProps<typeof StatusBar>, 'totalDownSpeed' | 'totalUpSpeed' | 'activeDownloads' | 'connectedPeers' | 'availability'>> = props => {
  const down = useDownloads(s => s.totals.downSpeed), up = useDownloads(s => s.totals.upSpeed);
  const active = useDownloads(s => s.totals.active), peers = useDownloads(s => s.totals.peers);
  const availability = useDownloads(s => s.availability);
  return <StatusBar {...props} availability={availability} totalDownSpeed={down} totalUpSpeed={up} activeDownloads={active} connectedPeers={peers} />;
};
