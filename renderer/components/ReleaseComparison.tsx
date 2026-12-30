import React, { useState } from 'react';
import type { ReleaseGroup } from '../../shared/release-groups';
import type { MergedResult } from '../../shared/search-dedupe';
import type { ReleaseMedia } from '../../shared/release-languages';
import { releaseComparison } from '../../shared/release-comparison';
import { useTranslation } from '../utils/i18nContext';
import { formatBytes } from '../utils/format-helpers';
import Modal from './Modal';
import { Button } from './Button';
import { Icon } from './Icon';
import './ReleaseComparison.css';

type Evidence = { value: string; from?: 'title' | 'api'; source?: string };
const fromTitle = (values: string[]): Evidence[] => values.length ? [{ value: values.join(' · '), from: 'title' }] : [];
const FIELD_LABELS = ['table.size', 'search.media.resolution', 'search.media.codec', 'search.media.voice',
  'search.preferences.language', 'search.compare.subtitles', 'search.compare.format'] as const;

export function ReleaseComparison({ group, onClose, onDownload, onPreview, showDownloadFor, downloadState }: {
  group: ReleaseGroup; onClose: () => void; onDownload: (row: MergedResult) => void;
  onPreview?: (row: MergedResult) => void;
  showDownloadFor?: (row: MergedResult) => (() => void) | undefined;
  downloadState: (row: MergedResult) => { busy: boolean; added: boolean; completed: boolean };
}) {
  const { t, language } = useTranslation();
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const languageNames = new Intl.DisplayNames([language], { type: 'language' });
  const dateFormat = new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'medium' });
  const languages = (codes?: string[]) => [...(codes ?? [])].sort().map(code => languageNames.of(code) ?? code).join(', ');
  const unknown = t('search.compare.unknown');
  const subtitleText = (media: ReleaseMedia) => {
    if (media.hasSubtitles === false && media.subtitleLanguages?.length) return t('search.compare.conflict');
    if (media.hasSubtitles === false) return t('search.compare.noSubtitles');
    return languages(media.subtitleLanguages) || (media.hasSubtitles === true ? t('search.compare.subtitlesPresent') : unknown);
  };
  const time = (at?: number) => Number.isFinite(at) && at! > 0 && at! <= 8.64e15 ? dateFormat.format(at) : unknown;
  const columns = group.releases.map(row => {
    const { title, reported, sources } = releaseComparison(row);
    const audio: Evidence[] = reported.filter(({ media }) => media.audioLanguages?.length)
      .map(({ source, media }) => ({ value: languages(media.audioLanguages), from: 'api', source: source.indexer || source.provider }));
    const subtitles: Evidence[] = reported.filter(({ media }) => media.hasSubtitles !== undefined || media.subtitleLanguages?.length)
      .map(({ source, media }) => ({ value: subtitleText(media), from: 'api', source: source.indexer || source.provider }));
    if (title.audioLanguages?.length) audio.push({ value: languages(title.audioLanguages), from: 'title' });
    if (title.hasSubtitles !== undefined) subtitles.push({ value: subtitleText(title), from: 'title' });
    const size = row.size > 0 && Number.isFinite(row.size) ? [{ value: formatBytes(row.size) }] : [];
    const fields: Record<typeof FIELD_LABELS[number], Evidence[]> = {
      'table.size': size,
      'search.media.resolution': fromTitle(title.resolutions),
      'search.media.codec': fromTitle(title.codecs),
      'search.media.voice': fromTitle(title.voices),
      'search.preferences.language': audio,
      'search.compare.subtitles': subtitles,
      'search.compare.format': fromTitle([...title.sources, ...title.features]),
    };
    return { row, sources, fields };
  });
  const differences = new Set(FIELD_LABELS.filter(label => {
    const known = columns.flatMap(({ fields }) => fields[label].length ?
      [JSON.stringify([...new Set(fields[label].map(item => item.value))].sort())] : []);
    return new Set(known).size > 1;
  }));
  const filterActive = onlyDifferences && differences.size > 0;
  const visible = filterActive ? FIELD_LABELS.filter(label => differences.has(label)) : FIELD_LABELS;
  return <Modal size="full" className="release-comparison" title={t('search.compare.title')} onClose={onClose}>
    <header className="comparison-summary">
      <div>
        <h2 className="comparison-work">{[group.title, group.year, group.episode].filter(Boolean).join(' · ')}</h2>
        <p className="comparison-explanation">{t('search.compare.summary')}</p>
      </div>
      {columns.length > 1 && <Button variant={filterActive ? 'primary' : 'secondary'} size="sm"
        aria-pressed={filterActive} disabled={!differences.size} onClick={() => setOnlyDifferences(value => !value)}
        icon={<Icon name="filter" size={14} />}>{t('search.compare.onlyDifferences')}</Button>}
    </header>
    <div className="comparison-grid">
      {columns.map(({ row, sources, fields }, index) => {
        const state = downloadState(row);
        const showDownload = state.added ? showDownloadFor?.(row) : undefined;
        return <article className="comparison-card" key={JSON.stringify([row.infoHash, row.title, row.size, index])}
          style={{ gridRow: `span ${visible.length + 3}` }}>
          <div className="comparison-card-head">
            <h3>{row.title}</h3>
            <span className="comparison-swarm">
              <span>{t('search.compare.seeds')} <strong>{row.seeds}</strong></span>
              <span>{t('search.compare.leechers')} <strong>{row.leechers}</strong></span>
            </span>
          </div>
          <dl>
            {visible.map(label => <div key={label} className="comparison-parameter" data-field={label} data-different={differences.has(label) || undefined}>
              <dt>{t(label)}</dt>
              <dd>{fields[label].length ? fields[label].map(({ value, from, source }, i) => <span className="comparison-evidence" key={i}>
                <span>{value}</span>
                {from && <small>{t(from === 'title' ? 'search.compare.fromTitle' : 'search.compare.fromApi')}{source ? ` · ${source}` : ''}</small>}
              </span>) : <span className="comparison-unknown">{unknown}</span>}</dd>
            </div>)}
          </dl>
          <details className="comparison-sources">
            <summary>{t('search.compare.sources')} <span>({sources.length})</span></summary>
            <ul>{sources.map((source, i) => <li key={i}>
              <strong>{[source.provider, source.indexer].filter(Boolean).join(' · ')}</strong>
              <span>{t('search.compare.seeds')}: {source.seeds} · {t('search.compare.leechers')}: {source.leechers}</span>
              <span className="comparison-check" title={t('search.compare.hint')}>{t('search.compare.received')}: {time(source.checkedAt)}</span>
            </li>)}</ul>
          </details>
          <div className="comparison-actions">
            {onPreview && <Button variant="secondary" size="sm" onClick={() => onPreview(row)}>{t('search.preview.title')}</Button>}
            {showDownload
              ? <Button className="comparison-download" size="sm" variant="primary" onClick={showDownload}>{t('search.added.show')}</Button>
              : <Button className="comparison-download" size="sm" variant={state.added ? 'secondary' : 'primary'} loading={state.busy}
                disabled={state.busy || state.added || (!row.magnetUri && !row.torrentUrl && !row.sourceRefs?.length)} onClick={() => onDownload(row)}>
                {t(state.completed ? 'search.state.downloaded' : state.added ? 'search.state.inDownloads' : 'search.download')}
              </Button>}
          </div>
        </article>;
      })}
    </div>
  </Modal>;
}
