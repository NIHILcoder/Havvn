import React, { useEffect, useRef, useState } from 'react';
import { MAX_PUBLIC_SHARE_REGISTRY_LENGTH, PUBLIC_SHARE_REGISTRY_CHANGED, type PublicShareRegistryCheck } from '../../../../shared/public-shares';
import { Button } from '../../../components/Button';
import { useTranslation } from '../../../utils/i18nContext';
import { SettingsCard, SettingRow, TextField } from '../controls';
import { PublicShareHelp } from './PublicShareHelp';
import './PublicShareRegistryCard.css';

type Result = PublicShareRegistryCheck | 'saved' | 'cleared' | 'busy' | 'loadError' | 'saveError';

export function PublicShareRegistryCard() {
  const { t } = useTranslation();
  const [saved, setSaved] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState<'load' | 'check' | 'save' | null>('load');
  const [result, setResult] = useState<Result | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const value = await window.api.publicShares.getRegistry();
        if (active) { setSaved(value); setAddress(value); }
      } catch {
        if (active) setResult('loadError');
      } finally {
        if (active) setBusy(null);
      }
    })();
    return () => { active = false; };
  }, [loadAttempt]);

  async function check() {
    if (busy || saved === null || !address.trim()) return;
    setBusy('check');
    setResult(null);
    try {
      const status = await window.api.publicShares.checkRegistry(address);
      if (mounted.current) setResult(status);
    } catch {
      if (mounted.current) setResult('unreachable');
    } finally { if (mounted.current) setBusy(null); }
  }

  async function save() {
    if (busy || saved === null || address.trim() === saved) return;
    setBusy('save');
    setResult(null);
    try {
      const response = await window.api.publicShares.setRegistry(address);
      if (response.status === 'saved') {
        if (response.address !== saved) window.dispatchEvent(new Event(PUBLIC_SHARE_REGISTRY_CHANGED));
        if (mounted.current) {
          setSaved(response.address);
          setAddress(response.address);
          setResult(response.address ? 'saved' : 'cleared');
        }
      } else if (mounted.current) setResult(response.status);
    } catch {
      if (mounted.current) setResult('saveError');
    } finally { if (mounted.current) setBusy(null); }
  }

  const success = result === 'reachable' || result === 'saved' || result === 'cleared';
  return (
    <SettingsCard title={t('settings.publicShares.title')} icon="globe">
      <form className="stg-sub public-share-settings" onSubmit={event => { event.preventDefault(); void save(); }}>
        <SettingRow stack label={t('settings.publicShares.address')} description={t('settings.publicShares.addressHint')}
          control={<TextField inputMode="url" maxLength={MAX_PUBLIC_SHARE_REGISTRY_LENGTH} placeholder="https://registry.example.org"
            value={address} disabled={!!busy || saved === null} invalid={result === 'invalid'}
            onChange={value => { setAddress(value); setResult(null); }} />} />
        <div className="stg-fields">
          {saved === null && result === 'loadError' ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => {
              setBusy('load'); setResult(null); setLoadAttempt(attempt => attempt + 1);
            }}>{t('common.retry')}</Button>
          ) : (
            <>
              <Button type="button" variant="secondary" size="sm" loading={busy === 'check'}
                disabled={!!busy || saved === null || !address.trim()} onClick={() => void check()}>
                {t('settings.publicShares.check')}
              </Button>
              <Button type="submit" variant="primary" size="sm" loading={busy === 'save'}
                disabled={!!busy || saved === null || address.trim() === saved}>{t('common.save')}</Button>
            </>
          )}
        </div>
        {busy === 'load' && <p className="public-share-settings-result" role="status">{t('common.loading')}</p>}
        {result && (
          <p className="public-share-settings-result" role={success ? 'status' : 'alert'} data-result={result}>
            {t(`settings.publicShares.result.${result}`)}
          </p>
        )}
      </form>
      <PublicShareHelp />
    </SettingsCard>
  );
}
