import { ROOM_KEY_LIMIT, type RoomE2ECfg, type RoomKeyPage } from '../shared/room-keyring';

const text = new TextEncoder();
const epochPrefix = text.encode('th-room-content-epoch:v2\0');

async function contentKey(secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) return;
  const raw = Uint8Array.from(secret.match(/../g)!, pair => Number.parseInt(pair, 16));
  const input = new Uint8Array(epochPrefix.length + raw.length);
  input.set(epochPrefix);
  input.set(raw, epochPrefix.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  const epoch = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return { epoch, raw };
}

/** Call only with proofs verified by the guest mesh. Keys stay in this tab. */
export class GuestFileKeys {
  private readonly keys = new Map<string, Uint8Array<ArrayBuffer>>();
  private cfg?: RoomE2ECfg;
  private readonly pages = new Set<number>();
  private nextPage = 0;
  private topic = '';
  private closed = false;

  lookup(epoch?: string): Uint8Array<ArrayBuffer>[] {
    if (!epoch) return [...this.keys.values()].reverse();
    const key = this.keys.get(epoch);
    return key ? [key] : [];
  }

  private add(entry: Awaited<ReturnType<typeof contentKey>>): void {
    if (entry && (this.keys.size < ROOM_KEY_LIMIT || this.keys.has(entry.epoch))) this.keys.set(entry.epoch, entry.raw);
  }

  async adoptConfig(cfg: RoomE2ECfg, topic: string): Promise<boolean> {
    if (this.closed || !cfg.e2e || (this.topic === topic && this.cfg?.sig === cfg.sig && this.cfg.prevSig === cfg.prevSig && this.cfg.keys?.sig === cfg.keys?.sig)) return false;
    const current = await contentKey(cfg.secret);
    if (this.closed || !current || (cfg.keys && cfg.keys.epoch !== current.epoch)) return false;
    const previous = await Promise.all((cfg.prevSig ? [...(cfg.prevSecrets ?? [])].reverse() : []).map(contentKey));
    if (this.closed) return false;
    if (this.topic !== topic || this.cfg?.keys?.root !== cfg.keys?.root) { this.pages.clear(); this.nextPage = 0; }
    this.topic = topic;
    this.cfg = cfg;
    previous.forEach(entry => this.add(entry));
    this.add(current);
    return true;
  }

  async adoptPage(page: RoomKeyPage, topic: string): Promise<boolean> {
    const cfg = this.cfg;
    if (this.closed || !cfg?.keys || this.topic !== topic || page.ownerId !== cfg.ownerId || page.pub !== cfg.pub
      || page.root !== cfg.keys.root || page.epoch !== cfg.keys.epoch || page.total !== cfg.keys.total
      || this.pages.has(page.page)) return false;
    const entries = await Promise.all(page.entries.map(({ secret }) => contentKey(secret)));
    if (this.closed || entries.some((entry, index) => entry?.epoch !== page.entries[index].epoch)) return false;
    entries.forEach(entry => this.add(entry));
    this.pages.add(page.page);
    return true;
  }

  nextRequestBatch(topic: string): Array<{ root: string; page: number }> {
    const meta = this.cfg?.keys;
    if (this.topic !== topic || !meta || this.pages.size === meta.pages) return [];
    const requests: Array<{ root: string; page: number }> = [];
    for (let scanned = 0; scanned < meta.pages && requests.length < 4; scanned++) {
      const page = this.nextPage;
      this.nextPage = (page + 1) % meta.pages;
      if (!this.pages.has(page)) requests.push({ root: meta.root, page });
    }
    return requests;
  }

  clear(): void {
    this.closed = true;
    this.keys.clear();
    this.cfg = undefined;
    this.pages.clear();
  }
}
