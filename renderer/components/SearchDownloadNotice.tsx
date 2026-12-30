import React from 'react';
import { downloadOperation } from '../../shared/download-operation';
import { useDownloads } from '../state/downloads';
import { useTranslation } from '../utils/i18nContext';
import { Button } from './Button';
import { Icon } from './Icon';
import './SearchDownloadNotice.css';

export function SearchDownloadNotice({ id, onShow, onDismiss }: {
  id: string;
  onShow: (id: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const download = useDownloads(state => state.byId.get(id));
  const observed = useDownloads(state => state.statsById.get(id)?.operation);
  if (!download || download.status === 'removed') return null;
  const operation = observed ?? downloadOperation(download);
  const status = operation.stage === 'checking' || (operation.stage === 'metadata' && download.status === 'downloading')
    ? t(`operation.stage.${operation.stage}`) : t(`status.${download.status}`);
  return <div className="search-download-notice">
    <span className="search-download-notice-icon" aria-hidden="true"><Icon name="check-circle" size={18} /></span>
    <div className="search-download-notice-message" role="status">
      <strong>{t('search.added.title')}</strong>
      <span className="search-download-notice-status">{status}</span>
      <span className="search-download-notice-name" title={download.name}>{download.name}</span>
    </div>
    <Button size="sm" variant="secondary" onClick={() => onShow(id)} icon={<Icon name="download" size={14} />}>
      {t('search.added.show')}
    </Button>
    <Button size="sm" variant="ghost" iconOnly onClick={onDismiss} aria-label={t('common.close')} icon={<Icon name="x" size={16} />} />
  </div>;
}
