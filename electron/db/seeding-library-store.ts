import Store from 'electron-store';
import type { SeedingLibraryData } from '../services/seeding-library';

let store: Store<{ library: SeedingLibraryData }> | undefined;

function storage() {
  return store ??= new Store({ name: 'seeding-library', defaults: { library: { hiddenIds: [], archived: [] } } });
}

export const readSeedingLibrary = (): SeedingLibraryData => storage().get('library');
export const writeSeedingLibrary = (data: SeedingLibraryData): void => storage().set('library', data);
export function clearSeedingLibrary(): void { storage().clear(); }
