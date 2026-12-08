/** Message shapes passed between the content script, background worker and popup. */
export type VaultEntries = [token: string, value: string][];

export type Message =
  | { type: 'vault:save'; entries: VaultEntries }
  | { type: 'vault:load' }
  | { type: 'vault:get' }
  | { type: 'vault:clear' }
  | { type: 'restore'; text: string };

export interface TabState {
  host: string;
  active: boolean;
  entries: VaultEntries;
}

export const vaultKey = (tabId: number) => `vault:${tabId}`;
