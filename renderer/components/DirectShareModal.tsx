import React, { useEffect, useState } from 'react';
import type { BrowserAccessStatus, DirectShareRequest, DirectShareStatus } from '../../shared/direct-share';
import { PUBLIC_BROWSER_SHARING_ENABLED } from '../../shared/direct-share';
import { useClipboardCopy } from '../utils/useClipboardCopy';
import { useTranslation } from '../utils/i18nContext';
import { Modal } from './Modal';
import { Button } from './Button';
import { Icon } from './Icon';
import { OperationProgress } from './OperationProgress';
import { Select } from './Select';
import { SelectionCheckbox } from './SelectionCheckbox';
import './ShareLinkModal.css';

const errors = {
  DIRECT_ADDRESS: 'direct.error.address', DIRECT_LAN: 'direct.error.lan', DIRECT_BUSY: 'direct.error.busy',
  DIRECT_FILE: 'direct.error.file', DIRECT_PORT: 'direct.error.port', DIRECT_RATE: 'direct.error.rate',
  DIRECT_TIMEOUT: 'direct.error.certTimeout', DIRECT_CERT: 'direct.error.cert',
  DIRECT_CA: 'direct.error.ca', DIRECT_VALIDATION: 'direct.error.validation', DIRECT_STORAGE: 'direct.error.certStorage',
  DIRECT_ROUTER: 'direct.error.router',
  DIRECT_RELAY: 'direct.error.relay', DIRECT_ASSETS: 'direct.error.assets',
  DIRECT_TURN: 'direct.error.turn',
  DIRECT_ACCESS: 'direct.error.access',
} as const;

export function DirectShareModal({ downloadId, onClose, onPeerLink, accessOnly = false, directHostOnly = false, onReady }: {
  downloadId?: string; onClose(): void; onPeerLink?: () => void; accessOnly?: boolean; directHostOnly?: boolean; onReady?: () => void;
}) {
  const { t, language } = useTranslation();
  const [status, setStatus] = useState<DirectShareStatus>();
  const [access, setAccess] = useState<BrowserAccessStatus>();
  const [mode, setMode] = useState<DirectShareRequest['mode']>(PUBLIC_BROWSER_SHARING_ENABLED ? 'internet' : 'lan');
  const [relayUrl, setRelayUrl] = useState('');
  const [address, setAddress] = useState('');
  const [lan, setLan] = useState('');
  const [highPort, setHighPort] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [starting, setStarting] = useState(false);
  const [configuringVoice, setConfiguringVoice] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [error, setError] = useState<keyof typeof errors | 'generic' | 'copy'>();
  const link = accessOnly ? null : status?.link;
  const busy = starting || (!accessOnly && status?.preparing === true);
  const modes = !accessOnly && access?.origin
    ? [{ value: 'browser', label: t('direct.reuseAccess') }]
    : [{ value: 'internet', label: t('direct.internet') }];
  if (!directHostOnly && (accessOnly || !access?.origin)) modes.push({ value: 'relay', label: t('direct.relayMode') });
  if (!accessOnly) modes.push({ value: 'lan', label: t('direct.lan') });
  const { copy, copied, copying } = useClipboardCopy(link?.url ?? '', {
    onError: () => setError('copy'), onSuccess: () => setError(undefined),
  });
  const relayCopy = useClipboardCopy(access?.relayInvite ?? '', { onError: () => setError('copy') });
  useEffect(() => {
    let active = true;
    const browserStatus = PUBLIC_BROWSER_SHARING_ENABLED ? window.api.browserAccess.status() : undefined;
    Promise.all([window.api.directShare.status(), browserStatus]).then(([value, browser]) => {
      if (!active) return;
      setStatus(value); setAccess(browser); setAddress(value.publicAddress); setLan(value.lanAddresses[0] ?? '');
      if (!accessOnly && browser?.origin) setMode('browser');
    }).catch(() => { if (active) setError('generic'); });
    return () => { active = false; };
  }, [accessOnly]);
  useEffect(() => {
    if (accessOnly || starting || (!link && !status?.preparing)) return;
    let active = true;
    const id = window.setInterval(() => {
      void window.api.directShare.status().then(value => { if (active) setStatus(value); })
        .catch(() => { if (active) setError('generic'); });
    }, 2000);
    return () => { active = false; window.clearInterval(id); };
  }, [link?.url, status?.preparing, starting]); // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    const input: DirectShareRequest = mode === 'internet'
      ? { mode, address: address.trim(), localPort: highPort ? 8443 : 443, acceptTerms: true }
      : mode === 'relay' ? { mode, relayUrl: relayUrl.trim() } : mode === 'browser' ? { mode } : { mode, address: lan };
    if (busy || (mode === 'internet' && !accepted) || (directHostOnly && mode !== 'internet')
      || (!PUBLIC_BROWSER_SHARING_ENABLED && mode !== 'lan')) return;
    setStarting(true); setError(undefined);
    try {
      if (accessOnly && (input.mode === 'internet' || input.mode === 'relay')) {
        const browser = await window.api.browserAccess.start(input);
        setAccess(browser);
        if (!directHostOnly || browser.hosting) onReady?.();
      } else if (!accessOnly) {
        await window.api.directShare.start(input, downloadId);
        setStatus(await window.api.directShare.status());
      }
    } catch (err) {
      const code = String(err).match(/\bDIRECT_[A-Z]+\b/)?.[0];
      setError(code && Object.hasOwn(errors, code) ? code as keyof typeof errors : 'generic');
    } finally { setStarting(false); }
  }
  async function stop() {
    try {
      if (accessOnly) {
        await window.api.browserAccess.stop();
        setAccess(await window.api.browserAccess.status());
        return;
      }
      await window.api.directShare.stop();
      if (busy) { onClose(); return; }
      setStatus(await window.api.directShare.status()); setError(undefined);
    } catch { setError('generic'); }
  }
  async function toggleRelay() {
    try {
      if (access?.relayInvite) await window.api.browserAccess.disableRelay();
      else await window.api.browserAccess.enableRelay();
      setAccess(await window.api.browserAccess.status());
      setError(undefined);
    } catch { setError('generic'); }
  }
  async function toggleVoiceRelay() {
    setConfiguringVoice(true);
    try {
      setAccess(await window.api.browserAccess.voiceRelay(!access?.voiceRelay));
      setError(undefined);
    } catch { setError('DIRECT_TURN'); }
    finally { setConfiguringVoice(false); }
  }
  const activeAccess = accessOnly && access?.origin;
  const relayBlocksHosting = directHostOnly && activeAccess && !access?.hosting;
  async function discover() {
    setDiscovering(true); setError(undefined);
    try {
      const ip = await window.api.directShare.discover();
      if (ip) setAddress(ip); else setError('DIRECT_ROUTER');
    } catch { setError('DIRECT_ROUTER'); }
    finally { setDiscovering(false); }
  }
  return <Modal title={t(accessOnly ? 'direct.browserTitle' : PUBLIC_BROWSER_SHARING_ENABLED ? 'direct.title' : 'direct.lanTitle')} icon="share-2" onClose={onClose} busy={busy} footer={<>
    {PUBLIC_BROWSER_SHARING_ENABLED && onPeerLink && !busy && <Button variant="ghost" onClick={onPeerLink}>{t('direct.peer')}</Button>}
    {link ? <>
      <Button variant="danger" onClick={stop}>{t('share.stop')}</Button>
      <Button variant="primary" onClick={onClose}>{t('share.done')}</Button>
    </> : busy ? <Button variant="secondary" onClick={stop}>{t('common.cancel')}</Button> : activeAccess ? <>
      <Button variant="danger" onClick={stop}>{t('share.stop')}</Button>
      {!relayBlocksHosting && <Button variant="primary" onClick={onReady ?? onClose}>{t('share.done')}</Button>}
    </> : <>
      <Button variant="primary" onClick={start} disabled={!status || (mode === 'internet' ? !accepted || !address.trim() : mode === 'relay' ? !relayUrl.trim() : mode === 'lan' && !lan)}>{t(accessOnly ? 'direct.browserStart' : 'direct.choose')}</Button>
    </>}
  </>}>
    {error && <p role="alert" className="share-action-error">{t(error === 'copy' ? 'common.copyFailed' : error === 'generic' ? 'direct.error.generic' : errors[error])}</p>}
    {link ? <>
      <div className="share-file"><Icon name="file" size={16} /><span title={link.name}>{link.name}</span></div>
      <label htmlFor="direct-url" className="share-label">{t('share.linkLabel')}</label>
      <div className="share-link-row">
        <input id="direct-url" className="share-link-input" value={link.url} readOnly onFocus={event => event.target.select()} />
        <Button variant="primary" onClick={copy} disabled={copying}>{t(copied ? 'share.copied' : 'share.copy')}</Button>
      </div>
      <p className="direct-hint">{t('direct.expires').replace('{time}', new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(link.expiresAt))}</p>
    </> : activeAccess ? <>
      <div className="share-file"><Icon name="globe" size={16} /><span>{activeAccess}</span></div>
      {relayBlocksHosting && <p className="direct-hint">{t('rooms.guestAccess.relayConflict')}</p>}
      {access?.hosting && <>
        <p className="direct-hint">{t('direct.relayHostHint')}</p>
        <Button variant="secondary" onClick={toggleRelay}>{t(access.relayInvite ? 'direct.relayDisable' : 'direct.relayEnable')}</Button>
        {access.relayInvite && <div className="share-link-row">
          <input aria-label={t('direct.relayInvite')} className="share-link-input" type="password" readOnly value={access.relayInvite} />
          <Button variant="secondary" onClick={relayCopy.copy}>{t(relayCopy.copied ? 'share.copied' : 'share.copy')}</Button>
        </div>}
        <p className="direct-hint">{t('direct.voiceRelayHint')}</p>
        <Button variant="secondary" loading={configuringVoice} onClick={toggleVoiceRelay}>
          {t(access.voiceRelay ? 'direct.voiceRelayDisable' : 'direct.voiceRelayEnable')}
        </Button>
      </>}
    </> : busy ? <OperationProgress label={t('direct.preparingLabel')} value={null}
      note={starting && mode === 'internet' ? t('direct.preparingInternet') : starting && mode === 'relay' ? t('direct.preparingRelay') : undefined} />
    : status ? <>
      {PUBLIC_BROWSER_SHARING_ENABLED && (directHostOnly ? <p className="direct-hint">{t('rooms.guestAccess.directRequired')}</p> : <>
        <label className="share-label" htmlFor="direct-mode">{t('direct.reach')}</label>
        <Select id="direct-mode" ariaLabel={t('direct.reach')} value={mode} options={modes}
          onChange={value => { setMode(value as typeof mode); setError(undefined); }} />
      </>)}
      {mode === 'internet' ? <>
        <label htmlFor="direct-address" className="share-label">{t('direct.address')}</label>
        <div className="share-link-row">
          <input id="direct-address" className="share-link-input" autoComplete="off" spellCheck={false} value={address} readOnly={discovering} onChange={e => setAddress(e.target.value)} aria-describedby="direct-network" />
          <Button variant="secondary" size="sm" loading={discovering} onClick={discover}>{t('direct.detect')}</Button>
        </div>
        <p className="direct-hint" id="direct-network">{t('direct.network')}</p>
        <label className="direct-check"><SelectionCheckbox checked={highPort} onChange={e => setHighPort(e.target.checked)} /><span>{t('direct.forward')}</span></label>
        <label className="direct-check"><SelectionCheckbox checked={accepted} onChange={e => setAccepted(e.target.checked)} /><span>{t('direct.accept')} <a href="https://letsencrypt.org/repository/" target="_blank" rel="noreferrer">{t('direct.terms')}</a></span></label>
      </> : mode === 'browser' ? <p className="direct-hint">{access?.origin}</p> : mode === 'relay' ? <>
        <label htmlFor="direct-relay" className="share-label">{t('direct.relayInvite')}</label>
        <input id="direct-relay" className="share-link-input" type="password" value={relayUrl} onChange={event => setRelayUrl(event.target.value)} />
        <p className="direct-hint">{t('direct.relayClientHint')}</p>
      </> : <>
        <label htmlFor="direct-lan" className="share-label">{t('direct.interface')}</label>
        <Select id="direct-lan" ariaLabel={t('direct.interface')} ariaDescribedBy="direct-lan-hint" value={lan}
          options={status.lanAddresses.map(ip => ({ value: ip, label: ip }))} disabled={!status.lanAddresses.length}
          onChange={value => { setLan(value); setError(undefined); }} />
        <p id="direct-lan-hint" className="direct-hint">{t(lan ? 'direct.localHint' : 'direct.error.lan')}</p>
      </>}
    </> : !error && <p role="status">{t('common.loading')}</p>}
  </Modal>;
}
