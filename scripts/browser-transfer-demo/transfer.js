const MAX_FILE = 4 * 1024 * 1024;
const MAX_PACKET = MAX_FILE + 1024;
const FRAME_BYTES = 16_384;
const TOKEN = /^[\w-]{32}$/;
const KEY = /^[\w-]{43}$/;
const status = document.querySelector('#status');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(text) {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

async function request(path, options) {
  const res = await fetch(path, { ...options, redirect: 'error' });
  if (!res.ok) throw Error(`HTTP ${res.status}`);
  return res;
}

async function seal(file, secret) {
  const name = new TextEncoder().encode(file.name);
  if (file.size > MAX_FILE || !name.length || name.length > 255) throw Error('Выбери файл до 4 МиБ с коротким именем.');
  const plain = new Uint8Array(2 + name.length + file.size);
  new DataView(plain.buffer).setUint16(0, name.length);
  plain.set(name, 2);
  plain.set(new Uint8Array(await file.arrayBuffer()), 2 + name.length);
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return new Blob([iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)]);
}

async function openPacket(packet, secret) {
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packet.subarray(0, 12) }, key, packet.subarray(12));
  const length = new DataView(plain).getUint16(0);
  if (!length || length > 255 || 2 + length > plain.byteLength) throw Error('Файл повреждён.');
  const name = new TextDecoder('utf-8', { fatal: true }).decode(plain.slice(2, 2 + length));
  return { name, bytes: plain.slice(2 + length) };
}

function waitFor(target, event, signal, check = () => true) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    function clean() {
      target.removeEventListener(event, received);
      signal.removeEventListener('abort', aborted);
    }
    function received(value) { if (check()) { clean(); resolve(value); } }
    function aborted() { clean(); reject(signal.reason); }
    target.addEventListener(event, received);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

async function localDescription(peer, description, signal) {
  await peer.setLocalDescription(description);
  if (peer.iceGatheringState !== 'complete') {
    await waitFor(peer, 'icegatheringstatechange', signal, () => peer.iceGatheringState === 'complete');
  }
  signal.throwIfAborted();
  return peer.localDescription.sdp;
}

async function answerOffer(path, offer, packet, headers, parent) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(12_000)]);
  const peer = new RTCPeerConnection();
  try {
    const channelReady = waitFor(peer, 'datachannel', signal);
    // SDP can fail before the channel has been opened.
    void channelReady.catch(() => {});
    await peer.setRemoteDescription({ type: 'offer', sdp: offer });
    const sdp = await localDescription(peer, await peer.createAnswer(), signal);
    await request(path, { method: 'POST', headers, body: sdp, signal });
    const { channel } = await channelReady;
    if (channel.readyState !== 'open') await waitFor(channel, 'open', signal);
    const size = new ArrayBuffer(4);
    new DataView(size).setUint32(0, packet.size);
    channel.send(size);
    channel.bufferedAmountLowThreshold = FRAME_BYTES;
    for (let offset = 0; offset < packet.size; offset += FRAME_BYTES) {
      if (channel.bufferedAmount > 4 * FRAME_BYTES) await waitFor(channel, 'bufferedamountlow', signal);
      signal.throwIfAborted();
      channel.send(await packet.slice(offset, offset + FRAME_BYTES).arrayBuffer());
    }
    // The receiver closes the channel only after every encrypted byte arrives.
    if (channel.readyState === 'open') await waitFor(channel, 'close', signal);
  } finally { peer.close(); }
}

async function publishSignals(id, packet, headers, signal) {
  const path = '/_signal/' + id;
  const seen = new Set();
  await request(path, { method: 'PUT', headers, signal });
  while (!signal.aborted) {
    const offers = await (await request(path, { headers, signal })).json();
    for (const { id, offer } of offers) {
      if (!seen.has(id)) void answerOffer(`${path}/${id}/answer`, offer, packet, headers, signal).catch(() => {});
    }
    seen.clear();
    for (const { id } of offers) seen.add(id);
    await pause(180);
  }
}

async function publishFile(file, publisherToken, controller) {
  const { signal } = controller;
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const packet = await seal(file, secret);
  const ownerHeaders = { Authorization: 'Bearer ' + publisherToken };
  const publication = await request('/_havvn/publish', { method: 'POST', headers: ownerHeaders, signal });
  const { id, key } = await publication.json();
  const headers = { Authorization: 'Bearer ' + key };
  const stop = () => Promise.allSettled([
    request('/_havvn/publish/' + id, { method: 'DELETE', headers }),
    request('/_signal/' + id, { method: 'DELETE', headers: ownerHeaders }),
  ]);
  if (signal.aborted) { await stop(); signal.throwIfAborted(); }
  signal.addEventListener('abort', () => { void stop(); }, { once: true });
  void publishSignals(id, packet, ownerHeaders, signal).catch(() => {});
  void (async () => {
    while (!signal.aborted) {
      const next = await request('/_havvn/next/' + id, { headers, signal });
      if (next.status === 204) continue;
      const transfer = await next.json();
      if (!TOKEN.test(transfer.id)) throw Error('Invalid transfer identifier');
      const deliveryHeaders = { ...headers, 'x-havvn-status': '200', 'x-havvn-content-length': String(packet.size) };
      const delivery = await fetch(`/_havvn/deliver/${id}/${transfer.id}`, {
        method: 'POST', headers: deliveryHeaders, signal, redirect: 'error', body: transfer.method === 'HEAD' ? null : packet,
      }).catch(error => { if (!(error instanceof TypeError)) throw error; });
      if (delivery && !delivery.ok && delivery.status !== 404) throw Error(`Delivery failed: ${delivery.status}`);
    }
  })().catch(error => { if (!signal.aborted) controller.abort(error); });
  return '/receive/' + id + '#' + encode(secret);
}

async function receivePacket(channel, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let packet;
    let offset = 0;
    function finish(error) {
      signal.removeEventListener('abort', abort);
      channel.onmessage = null;
      channel.onclose = null;
      if (error) reject(error);
      else resolve(packet);
    }
    const abort = () => finish(signal.reason);
    channel.binaryType = 'arraybuffer';
    channel.onclose = () => finish(Error('Direct channel closed'));
    channel.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer)) { finish(Error('Invalid frame')); return; }
      if (!packet && data.byteLength === 4) {
        const length = new DataView(data).getUint32(0);
        if (length < 30 || length > MAX_PACKET) { finish(Error('Invalid packet size')); return; }
        packet = new Uint8Array(length);
      } else {
        if (!packet || data.byteLength > packet.length - offset) { finish(Error('Invalid packet data')); return; }
        packet.set(new Uint8Array(data), offset);
        offset += data.byteLength;
        if (offset === packet.length) finish();
      }
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function receiveDirect(id) {
  const signal = AbortSignal.timeout(5_000);
  const peer = new RTCPeerConnection();
  try {
    const attempt = encode(crypto.getRandomValues(new Uint8Array(24)));
    const path = `/_signal/${id}/${attempt}`;
    const channel = peer.createDataChannel('havvn-transfer');
    const sdp = await localDescription(peer, await peer.createOffer(), signal);
    await request(path + '/offer', { method: 'POST', body: sdp, signal });
    for (;;) {
      const answer = await request(path + '/answer', { signal });
      if (answer.status !== 204) {
        const packet = receivePacket(channel, signal);
        void packet.catch(() => {});
        await peer.setRemoteDescription({ type: 'answer', sdp: await answer.json() });
        return await packet;
      }
      await pause(120);
    }
  } finally { peer.close(); }
}

async function receiveRelayed(id) {
  const res = await request('/_havvn/file/' + id, { signal: AbortSignal.timeout(30_000) });
  const length = Number(res.headers.get('content-length'));
  if (length < 30 || length > MAX_PACKET) { await res.body?.cancel(); throw Error('Некорректный размер передачи.'); }
  return new Uint8Array(await res.arrayBuffer());
}

function sender() {
  const publisherToken = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  const publish = document.querySelector('#publish');
  const revoke = document.querySelector('#revoke');
  const invite = document.querySelector('#invite');
  let current;
  document.querySelector('#sender').hidden = false;
  publish.onclick = async () => {
    const file = document.querySelector('#file').files[0];
    if (!file || !TOKEN.test(publisherToken)) { status.textContent = 'Выбери файл в окне отправителя.'; return; }
    publish.disabled = true;
    current = new AbortController();
    try {
      invite.href = await publishFile(file, publisherToken, current);
      invite.hidden = false;
      revoke.hidden = false;
      status.textContent = 'Файл доступен, пока это окно открыто.';
    } catch (error) {
      current.abort();
      status.textContent = error.message;
      publish.disabled = false;
    }
  };
  revoke.onclick = () => {
    current?.abort();
    invite.hidden = true;
    invite.removeAttribute('href');
    revoke.hidden = true;
    publish.disabled = false;
    status.textContent = 'Ссылка закрыта.';
  };
  addEventListener('pagehide', () => current?.abort());
}

function receiver() {
  const id = location.pathname.split('/').at(-1);
  const secret = location.hash.slice(1);
  const download = document.querySelector('#download');
  document.querySelector('#receiver').hidden = false;
  download.onclick = async () => {
    download.disabled = true;
    status.textContent = 'Подключение к отправителю…';
    status.removeAttribute('data-route');
    try {
      if (!TOKEN.test(id) || !KEY.test(secret)) throw Error('Ссылка повреждена.');
      let route = 'direct';
      let packet;
      try { packet = await receiveDirect(id); }
      catch {
        route = 'relay';
        status.textContent = 'Передача через узел Havvn…';
        packet = await receiveRelayed(id);
      }
      const { name, bytes } = await openPacket(packet, decode(secret));
      const url = URL.createObjectURL(new Blob([bytes]));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 15_000);
      status.dataset.route = route;
      status.textContent = route === 'direct' ? 'Файл получен напрямую.' : 'Файл получен через узел Havvn.';
    } catch { status.textContent = 'Не удалось получить или проверить файл.'; }
    finally { download.disabled = false; }
  };
}

if (location.pathname === '/send') sender();
else receiver();
