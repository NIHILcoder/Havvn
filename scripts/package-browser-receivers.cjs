/* eslint-disable @typescript-eslint/no-require-imports -- Build-time asset packaging. */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'dist/guest');
const webTorrentDist = path.join(path.dirname(require.resolve('webtorrent')), 'dist');

function replace(text, from, to) {
  if (!text.includes(from)) throw Error('Browser receiver source changed: ' + from);
  return text.replace(from, to);
}

for (const page of ['room', 'share', 'watch']) {
  let html = fs.readFileSync(path.join(root, 'docs', page, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  // Guest pages use system fonts and bundled JS even if the browser can only
  // reach the Havvn host. The legacy Pages copies can still serve old links.
  html = html.replace(/^.*(?:fonts\.googleapis\.com|fonts\.gstatic\.com).*\r?\n/gm, '');
  const legacyWebTorrent = '<script src="https://cdn.jsdelivr.net/npm/webtorrent@1.9.7/webtorrent.min.js"></script>';
  if (page === 'room') {
    html = replace(html, legacyWebTorrent + '\n  <script src="./guest.js"></script>', `<script type="module">
  import WebTorrent from './webtorrent.js';
  globalThis.WebTorrent = WebTorrent;
  await import('./guest.js');
  </script>`);
  }
  if (page === 'share') {
    html = replace(html, legacyWebTorrent + '\n<script>', `<script src="./rendezvous.js"></script>
<script type="module">
  import WebTorrent from './webtorrent.js';
  globalThis.WebTorrent = WebTorrent;`);
    html = replace(html, "    var raw = '';", `    var custom = new URLSearchParams(location.search).getAll('tr').filter(t => t.startsWith('wss://'));
    if (custom.length) TRACKERS = custom;
    var raw = '';`);
    html = replace(html, "    try { raw = decodeURIComponent(location.hash.replace(/^#/, '')); } catch (e) {}",
      `    var fragments = location.hash.slice(1).split('&ice=', 2);
    try { raw = decodeURIComponent(fragments[0]); } catch (e) {}
    var peerTurn = window.HavvnBrowser.parseBrowserTurn(fragments[1]);`);
    html = replace(html, 'var ICE_SERVERS = noTurn ? STUN_SERVERS : STUN_SERVERS.concat(TURN_SERVERS);',
      'var ICE_SERVERS = !noTurn && peerTurn ? [peerTurn] : STUN_SERVERS;');
    html = replace(html, "    client.on('error',", `    var worker = 'serviceWorker' in navigator
      ? navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(controller => client.createServer({ controller })).catch(() => null)
      : Promise.resolve(null);
    client.on('error',`);
    const previewStart = html.indexOf("              file.appendTo(");
    const previewEnd = html.indexOf('            };', previewStart);
    if (previewStart < 0 || previewEnd < 0) throw Error('Missing file preview');
    html = html.slice(0, previewStart) + `              var media = document.createElement('video');
              media.controls = true; media.playsInline = true; $('media').appendChild(media);
              void worker.then(async server => {
                if (server) file.streamTo(media);
                else media.src = URL.createObjectURL(await file.blob());
                media.addEventListener('error', () => setNote('This format cannot be played in your browser. Download the file to play it.', true), { once: true });
                await media.play().catch(() => {});
              }).catch(() => setNote('Could not open this file.', true));
` + html.slice(previewEnd);
    html = replace(html, `file.getBlobURL(function (err, url) {
              if (err) { dl.disabled = false; dl.textContent = 'Download'; return; }
              var a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
              dl.disabled = false; dl.textContent = 'Download';
            });`, `void file.blob().then(blob => {
              var url = URL.createObjectURL(blob);
              var a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 60000);
            }).catch(() => setNote('Could not save this file.', true)).finally(() => {
              dl.disabled = false; dl.textContent = 'Download';
            });`);
  }
  if (page === 'watch') {
    html = replace(html, '<script type="module">', '<script src="./rendezvous.js"></script>\n<script type="module">');
    html = replace(html, "  try { raw = decodeURIComponent(location.hash.replace(/^#/, '')); } catch (e) {}",
      `  const fragments = location.hash.slice(1).split('&ice=', 2);
  try { raw = decodeURIComponent(fragments[0]); } catch (e) {}
  const peerTurn = window.HavvnBrowser.parseBrowserTurn(fragments[1]);`);
    html = replace(html, 'const iceServers = noTurn ? STUN : STUN.concat(TURN);', 'const iceServers = !noTurn && peerTurn ? [peerTurn] : STUN;');
    const importStart = html.indexOf('  // ── Signaling via bittorrent-tracker');
    const importEnd = html.indexOf('  const topic', importStart);
    if (importStart < 0 || importEnd < 0) throw Error('Missing watch tracker loader');
    html = html.slice(0, importStart) + html.slice(importEnd);
    const peerStart = html.indexOf("    peer.on('data',");
    const peerEnd = html.indexOf('  setTimeout(', peerStart);
    if (peerStart < 0 || peerEnd < 0) throw Error('Missing watch receiver');
    html = html.slice(0, peerStart) + `    peer.onData(d => {
      let msg; try { msg = JSON.parse(d); } catch { return; }
      if (msg.t === 'init') { started = true; onInit(msg.mime); }
      else if (msg.t === 'end') { ended = true; flush(); }
    });
    peer.onBinary(onChunk);
    peer.onClose(() => { ended = true; flush(); if (!started) fail('The sender disconnected.'); });
  }
  const trackers = new URLSearchParams(location.search).getAll('tr').filter(t => t.startsWith('wss://'));
  const session = window.HavvnBrowser.startRendezvous({ infoHashHex: topic, peerIdHex: peerId,
    announce: trackers.length ? trackers : TRACKERS, iceServers, onPeer: wire });
  window.addEventListener('pagehide', () => session.stop(), { once: true });

` + html.slice(peerEnd);
    html = replace(html, '  // Parse the session id', `  const media = new URLSearchParams(location.search).get('media');
  if (media && /^\\/_havvn\\/file\\/[a-zA-Z0-9_-]{32}$/.test(media)) {
    v.src = media;
    v.addEventListener('playing', () => { setStatus('Streaming', true); note(''); });
    v.addEventListener('error', () => fail('The media stream is unavailable or has expired.'));
    setStatus('Ready to play', false);
    await v.play().catch(() => {});
  } else {
  // Parse the session id`);
    html = replace(html, '</script>\n</body>', '}\n</script>\n</body>');
  }
  if (/<(?:script|link)\b[^>]*(?:src|href)=["']https?:\/\//i.test(html) || /\bimport\(["']https?:\/\//i.test(html)) {
    throw Error('Browser receiver has an external asset: ' + page);
  }
  fs.writeFileSync(path.join(out, page + '.html'), html);
}
fs.copyFileSync(path.join(root, 'docs/room/styles.css'), path.join(out, 'styles.css'));
fs.copyFileSync(path.join(webTorrentDist, 'webtorrent.min.js'), path.join(out, 'webtorrent.js'));
fs.copyFileSync(path.join(webTorrentDist, 'sw.min.js'), path.join(out, 'sw.js'));
fs.copyFileSync(path.join(root, 'guest/room-guest.html'), path.join(out, 'room-guest.html'));
fs.copyFileSync(path.join(root, 'assets/logo/mark-gloss.svg'), path.join(out, 'guest-mark.svg'));
fs.copyFileSync(path.join(root, 'assets/logo/wordmark.svg'), path.join(out, 'guest-wordmark.svg'));

// Use the desktop's appearance tokens and its Latin and Cyrillic typefaces.
// The guest receiver serves one local stylesheet, including these font subsets.
const fontRules = [];
for (const [family, weight] of [['inter', 400], ['inter', 600], ['chakra-petch', 700], ['exo-2', 700]]) {
  const stylesheet = require.resolve(`@fontsource/${family}/${weight}.css`);
  const rules = fs.readFileSync(stylesheet, 'utf8').match(/@font-face\s*\{[^}]+\}/g) ?? [];
  for (const rule of rules) {
    const resource = rule.match(/src:\s*url\(\.\/files\/([\w-]+\.woff2)\)/)?.[1];
    if (!resource || !['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'].some(subset => resource.startsWith(`${family}-${subset}-${weight}-`))) continue;
    const font = fs.readFileSync(path.join(path.dirname(stylesheet), 'files', resource)).toString('base64');
    fontRules.push(rule.replace(/src:[^\r\n]+/, `src: url('data:font/woff2;base64,${font}') format('woff2');`));
  }
}
const guestStyle = [path.join(root, 'renderer/styles/variables.css'), path.join(root, 'guest/guest-access.css')]
  .map(file => fs.readFileSync(file, 'utf8'));
fs.writeFileSync(path.join(out, 'guest-access.css'), [...fontRules, ...guestStyle].join('\n'));
