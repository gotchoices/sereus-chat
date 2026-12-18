import type { Result } from './result.js';

export type Prefs = {
  theme: 'system' | 'light' | 'dark';
  language: string;
  notifyDefault: 'all' | 'mentions' | 'none';
  storageCeilingBytes: number | null;
  /**
   * The largest attachment this person sends without being asked (story 20, path C): their own
   * setting, never a platform rule. `null` sends any size. A send over it is refused with the
   * size and the limit (`ChatError.tooLarge`), and can be let through once (`SendInput.overLimit`).
   */
  sendLimitBytes: number | null;
  perStrandOverrides: number;
  /**
   * Relays this device borrows to be reachable. Device-local, never strand data.
   * Moves to `reachability` in Phase 5, where the node's start options hold them.
   */
  relayAddrs: string[];
};

export interface PrefsModel {
  get(): Promise<Result<Prefs>>;
  /** Merges the patch and returns the result. */
  set(patch: Partial<Prefs>): Promise<Result<Prefs>>;
}
