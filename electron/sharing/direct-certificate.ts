import { createPrivateKey, X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import * as acme from 'acme-client';
import { DIRECT_SHARE_TTL } from '../../shared/direct-share';
import { listenDirect } from './direct-listener';

export interface DirectIdentity { key: string; cert: string }
export interface CertificateStore {
  account(): string | undefined;
  saveAccount(value: string): void;
  identity(): DirectIdentity | undefined;
  saveIdentity(value: DirectIdentity): void;
}

export function usableIdentity(identity: DirectIdentity, address: string, now = Date.now()): boolean {
  const leaf = new X509Certificate(identity.cert);
  return !!leaf.checkIP(address) && leaf.checkPrivateKey(createPrivateKey(identity.key))
    && Date.parse(leaf.validFrom) <= now && Date.parse(leaf.validTo) > now + DIRECT_SHARE_TTL + 300_000;
}

export async function directCertificate(address: string, host: string, port: number, store: CertificateStore,
  signal: AbortSignal, directoryUrl = acme.directory.letsencrypt.production): Promise<DirectIdentity> {
  const cached = store.identity();
  if (cached && usableIdentity(cached, address)) return cached;
  let accountKey = store.account();
  if (!accountKey) {
    accountKey = (await acme.crypto.createPrivateEcdsaKey()).toString();
    signal.throwIfAborted();
    store.saveAccount(accountKey);
  }
  acme.axios.defaults.timeout = 15_000;
  const client = new acme.Client({ directoryUrl, accountKey, backoffAttempts: 12, backoffMin: 1000, backoffMax: 4000 });
  await client.createAccount({ termsOfServiceAgreed: true });
  signal.throwIfAborted();
  // auto() only creates DNS orders. An IP order requires the shortlived profile.
  const payload = { identifiers: [{ type: 'ip', value: address }], profile: 'shortlived' };
  const order = await client.createOrder(payload);
  const authorizations = await client.getAuthorizations(order);
  for (const auth of authorizations) {
    signal.throwIfAborted();
    if (auth.status === 'valid') continue;
    const challenge = auth.challenges.find(item => String(item.type) === 'tls-alpn-01');
    if (!challenge) throw Error('DIRECT_CERT');
    const proof = await client.getChallengeKeyAuthorization(challenge);
    const [key, cert] = await acme.crypto.createAlpnCertificate(auth, proof);
    const verifier = tls.createServer({ key, cert, ALPNProtocols: ['acme-tls/1'], handshakeTimeout: 5000 }, socket => socket.end());
    const close = await listenDirect(verifier, host, port, signal);
    try {
      await client.completeChallenge(challenge);
      await client.waitForValidStatus(auth).catch(error => {
        signal.throwIfAborted();
        throw new Error('DIRECT_VALIDATION', { cause: error });
      });
    } finally { close(); }
  }
  signal.throwIfAborted();
  const [key, csr] = await acme.crypto.createCsr({ altNames: [address] }, await acme.crypto.createPrivateEcdsaKey());
  await client.waitForValidStatus(order);
  signal.throwIfAborted();
  const finalized = await client.finalizeOrder(order, csr);
  const identity = { key: key.toString(), cert: await client.getCertificate(finalized) };
  signal.throwIfAborted();
  if (!usableIdentity(identity, address)) throw Error('DIRECT_CERT');
  store.saveIdentity(identity);
  return identity;
}
