import React, { useState } from 'react';
import { Button } from '../../../components/Button';
import { useTranslation } from '../../../utils/i18nContext';

const launchCommands = 'node --env-file=./registry.env public-service.cjs registry\n' +
  'node --env-file=./storage.env public-service.cjs storage';
const checkCommand = 'node public-pilot.cjs check https://registry.example.org:8443';

export function PublicShareHelp() {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [folder, setFolder] = useState('');
  const [failed, setFailed] = useState(false);

  async function saveKit() {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const destination = await window.api.publicShares.savePilotKit();
      if (destination) setFolder(destination);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }

  return (
    <div className="stg-sub public-share-help">
      <details>
        <summary data-setting-label={t('settings.publicShares.help.recipient')}>{t('settings.publicShares.help.recipient')}</summary>
        <ol>
          <li>{t('settings.publicShares.help.getAddress')}</li>
          <li>{t('settings.publicShares.help.connect')}</li>
          <li>{t('settings.publicShares.help.openFile')}</li>
        </ol>
      </details>
      <details>
        <summary data-setting-label={t('settings.publicShares.help.operator')}>{t('settings.publicShares.help.operator')}</summary>
        <p>{t('settings.publicShares.help.requirements')}</p>
        <Button type="button" size="sm" variant="secondary" loading={saving} onClick={() => void saveKit()}>
          {t('settings.publicShares.help.saveKit')}
        </Button>
        {failed && <p role="alert">{t('settings.publicShares.help.saveKitError')}</p>}
        {!failed && folder && (
          <p role="status" className="public-share-help-saved">
            {t('settings.publicShares.help.savedKit')} <code>{folder}</code>
          </p>
        )}
        <ol>
          <li>{t('settings.publicShares.help.prepare')}</li>
          <li>
            {t('settings.publicShares.help.start')}
            <pre><code>{launchCommands}</code></pre>
          </li>
          <li>
            {t('settings.publicShares.help.checkNodes')}
            <pre><code>{checkCommand}</code></pre>
          </li>
        </ol>
        <p>{t('settings.publicShares.help.fullGuide')}</p>
      </details>
    </div>
  );
}
