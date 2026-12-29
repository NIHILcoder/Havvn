import React from 'react';
import { Button } from './Button';
import { Select } from './Select';
import { useTranslation } from '../utils/i18nContext';
import { effectiveScreenBitrate, matchingScreenSharePreset, SCREEN_SHARE_FPS, SCREEN_SHARE_HEIGHTS,
  SCREEN_SHARE_PRESETS, type ScreenShareSettings, type ScreenSharePreset } from '../../shared/screen-share';
import './ScreenQualitySettings.css';

export function ScreenQualitySettings({ settings, bitrateLimitKbps, onChoose, onChange, disabled }: {
  settings: ScreenShareSettings;
  bitrateLimitKbps: number;
  onChoose: (id: ScreenSharePreset | 'manual') => void;
  onChange: (settings: ScreenShareSettings) => void;
  disabled?: boolean;
}) {
  const { t, language } = useTranslation();
  const selected = matchingScreenSharePreset(settings);
  const effective = effectiveScreenBitrate(settings, bitrateLimitKbps);
  const mbps = (value: number) => (value / 1000).toLocaleString(language, { maximumFractionDigits: 3 });
  const bitrates = [...new Set([500, 1000, 2500, 8000, 12000, 20000,
    ...Object.values(SCREEN_SHARE_PRESETS).map(preset => preset.bitrateKbps),
    settings.bitrateKbps,
  ])].filter(value => value > 0).sort((a, b) => a - b);

  return <section className="screen-quality-settings" aria-label={t('rooms.screen.quality')}>
    <div className="screen-quality-presets" role="group" aria-label={t('rooms.screen.presets')}>
      {(['text', 'video', 'economy', 'manual'] as const).map(id =>
        <Button key={id} type="button" size="sm" variant="ghost" disabled={disabled}
          aria-pressed={id === selected} onClick={() => onChoose(id)}>{t(`rooms.screen.preset.${id}`)}</Button>)}
    </div>
    <p className="screen-quality-summary" role="status" data-screen-quality-summary>
      {settings.height}p · {settings.fps} FPS · {settings.bitrateKbps ? `${settings.bitrateKbps} ${t('rooms.screen.kbps')}` : t('rooms.screen.bitrateAuto')}
    </p>
    <div className="screen-quality-fields">
      <div className="screen-quality-field">
        <span>{t('rooms.screen.resolution')}</span>
        <Select disabled={disabled} ariaLabel={t('rooms.screen.resolution')} value={String(settings.height)}
          options={SCREEN_SHARE_HEIGHTS.map(height => ({ value: String(height), label: `${height}p` }))}
          onChange={value => onChange({ ...settings, height: Number(value) as ScreenShareSettings['height'] })} />
      </div>
      <div className="screen-quality-field">
        <span>{t('rooms.screen.frameRate')}</span>
        <Select disabled={disabled} ariaLabel={t('rooms.screen.frameRate')} value={String(settings.fps)}
          options={SCREEN_SHARE_FPS.map(fps => ({ value: String(fps), label: `${fps} FPS` }))}
          onChange={value => onChange({ ...settings, fps: Number(value) as ScreenShareSettings['fps'] })} />
      </div>
      <div className="screen-quality-field">
        <span>{t('rooms.screen.bitrate')}</span>
        <Select disabled={disabled} ariaLabel={t('rooms.screen.bitrate')} value={String(settings.bitrateKbps)}
          options={[{ value: '0', label: t('rooms.screen.bitrateAuto') },
            ...bitrates.map(value => ({ value: String(value), label: `${mbps(value)} ${t('rooms.screen.mbps')}` })),
          ]}
          onChange={value => onChange({ ...settings, bitrateKbps: Number(value) })} />
      </div>
    </div>
    <p className="ssp-hint screen-quality-limit">{t('rooms.screen.bitrateHint').replace('{effective}', mbps(effective)).replace('{limit}', mbps(bitrateLimitKbps))}</p>
  </section>;
}
