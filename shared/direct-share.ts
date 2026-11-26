// Re-enable when public links work without per-user inbound networking setup.
export const PUBLIC_BROWSER_SHARING_ENABLED: boolean = false;

export type BrowserAccessRequest =
  | { mode: 'internet'; address: string; localPort: 443 | 8443; acceptTerms: true }
  | { mode: 'relay'; relayUrl: string };

export type DirectShareRequest =
  | BrowserAccessRequest
  | { mode: 'browser' }
  | { mode: 'lan'; address: string };

export interface BrowserAccessStatus {
  origin: string | null;
  relayInvite: string | null;
  hosting: boolean;
  voiceRelay: boolean;
}

export interface DirectShareLink {
  name: string;
  url: string;
  expiresAt: number;
  mode: DirectShareRequest['mode'];
}

export interface DirectShareStatus {
  publicAddress: string;
  lanAddresses: string[];
  link: DirectShareLink | null;
  preparing: boolean;
}

export const DIRECT_SHARE_TTL = 60 * 60 * 1000;
