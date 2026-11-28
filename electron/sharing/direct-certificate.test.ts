import 'reflect-metadata';
import * as acme from 'acme-client';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { createHash, webcrypto, X509Certificate } from 'node:crypto';
import { Pkcs10CertificateRequest, X509CertificateGenerator } from '@peculiar/x509';
import { expect, it, vi } from 'vitest';
import { directCertificate, usableIdentity, type DirectIdentity } from './direct-certificate';

it('negotiates a real IP TLS-ALPN challenge, finalizes a shortlived order and reuses the resulting keypair', async () => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const address = '127.0.0.1', base = 'https://ca.invalid/';
  const crypto = webcrypto as unknown as Crypto;
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair;
  let account: string | undefined, identity: DirectIdentity | undefined, pem: string | undefined;
  let proof = '', validated = false, rejectValidation = false;
  const order = { identifiers: [{ type: 'ip', value: address }], authorizations: [base + 'auth'], finalize: base + 'finish' };
  const store = { account: () => account, saveAccount: (v: string) => { account = v; }, identity: () => identity,
    saveIdentity: (v: DirectIdentity) => { identity = v; } };
  const previous = acme.axios.defaults.adapter;
  const adapter = vi.fn(async config => {
    const route = config.url.slice(base.length);
    const jws = config.data ? JSON.parse(config.data) : {};
    const payload = jws.payload ? JSON.parse(Buffer.from(jws.payload, 'base64url').toString()) : null;
    const headers: Record<string, string> = { 'replay-nonce': 'nonce' };
    let data: unknown;
    let status = 200;
    switch (route) {
      case 'directory': data = { newNonce: base + 'nonce', newAccount: base + 'account', newOrder: base + 'new' }; break;
      case 'nonce': data = ''; break;
      case 'account': {
        const jwk = JSON.parse(Buffer.from(jws.protected, 'base64url').toString()).jwk;
        const thumb = createHash('sha256').update(JSON.stringify(jwk, Object.keys(jwk).sort())).digest('base64url');
        proof = 'test-token.' + thumb;
        expect(payload.termsOfServiceAgreed).toBe(true);
        status = 201; headers.location = base + 'acct'; data = { status: 'valid' }; break;
      }
      case 'new':
        expect(payload).toEqual({ identifiers: order.identifiers, profile: 'shortlived' });
        status = 201; headers.location = base + 'order'; data = { ...order, status: 'pending' }; break;
      case 'auth':
        data = { identifier: order.identifiers[0], status: validated ? (rejectValidation ? 'invalid' : 'valid') : 'pending',
          ...(rejectValidation && validated ? { error: { detail: 'Timeout during connect' } } : {}),
          challenges: [{ type: 'tls-alpn-01', token: 'test-token', url: base + 'challenge' }] }; break;
      case 'challenge': {
        // The temporary ALPN proof is self-signed. Verify its IP and the
        // account-bound challenge digest, just as the validator would.
        const socket = tls.connect({ host: address, port, servername: '1.0.0.127.in-addr.arpa',
          ALPNProtocols: ['acme-tls/1'], rejectUnauthorized: false });
        try {
          await once(socket, 'secureConnect');
          expect(socket.alpnProtocol).toBe('acme-tls/1');
          const leaf = new X509Certificate(socket.getPeerCertificate().raw);
          expect(leaf.checkIP(address)).toBe(address);
          expect(acme.crypto.isAlpnCertificateAuthorizationValid(leaf.toString(), proof)).toBe(true);
        } finally { socket.destroy(); }
        validated = true; data = { status: 'valid' }; break;
      }
      case 'order': data = { ...order, status: pem ? 'valid' : 'ready', certificate: pem ? base + 'cert' : undefined }; break;
      case 'finish': {
        expect(validated).toBe(true);
        const csr = new Pkcs10CertificateRequest(Buffer.from(payload.csr, 'base64url'));
        expect(await csr.verify(crypto)).toBe(true);
        const leaf = await X509CertificateGenerator.create({
          serialNumber: '01', issuer: 'CN=Test', subject: csr.subject, publicKey: csr.publicKey,
          signingKey: keys.privateKey, signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
          extensions: csr.extensions, notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 160 * 3600_000),
        }, crypto);
        pem = leaf.toString('pem'); data = { ...order, status: 'processing' }; break;
      }
      case 'cert': data = pem; break;
      default: throw Error('Unexpected CA request ' + route);
    }
    return { data, status, statusText: '', headers, config };
  });
  acme.axios.defaults.adapter = adapter;
  try {
    const signal = new AbortController().signal;
    const fresh = await directCertificate(address, address, port, store, signal, base + 'directory');
    expect(usableIdentity(fresh, address)).toBe(true);
    expect(usableIdentity(fresh, '127.0.0.2')).toBe(false);
    expect(usableIdentity(fresh, address, Date.now() + 159 * 3600_000)).toBe(false);
    adapter.mockClear();
    expect(await directCertificate(address, address, port, store, signal, base + 'directory')).toEqual(fresh);
    expect(adapter).not.toHaveBeenCalled();
    identity = undefined;
    validated = false;
    rejectValidation = true;
    await expect(directCertificate(address, address, port, store, signal, base + 'directory'))
      .rejects.toMatchObject({ message: 'DIRECT_VALIDATION', cause: { message: 'Timeout during connect' } });
  } finally { acme.axios.defaults.adapter = previous; }
});
