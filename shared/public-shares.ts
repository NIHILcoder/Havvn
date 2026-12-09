export const PUBLIC_SHARE_REGISTRY_CHANGED = 'havvn:public-share-registry-changed';
export const MAX_PUBLIC_SHARE_REGISTRY_LENGTH = 2048;

export interface PublicShareAvailability {
  status: 'protected' | 'available' | 'partial' | 'unknown' | 'unlisted' | 'blocked';
  availableBytes: number;
  responding: number;
  total: number;
}

export interface PublicShare {
  id: string;
  name: string;
  size: number;
  health: PublicShareAvailability;
}

export type PublicShareRegistryCheck = 'reachable' | 'unreachable' | 'blocked' | 'invalid' | 'empty';
export type SavePublicShareRegistryResult =
  | { status: 'saved'; address: string }
  | { status: 'invalid' | 'busy' };

export interface PublicSharesApi {
  getRegistry(): Promise<string>;
  setRegistry(address: string): Promise<SavePublicShareRegistryResult>;
  checkRegistry(address: string): Promise<PublicShareRegistryCheck>;
  savePilotKit(): Promise<string | null>;
  capabilities(): Promise<{ enabled: boolean; canPublish: boolean }>;
  refresh(id: string): Promise<PublicShare>;
  download(id: string): Promise<boolean>;
  publish(): Promise<{ share: PublicShare; saved: boolean } | null>;
  export(id: string): Promise<boolean>;
}
