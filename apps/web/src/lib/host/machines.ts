/**
 * Adding a machine to the person's own (web story 01), with what Sereus supports today: an owner's
 * machine makes an owner grant, a code that makes whichever machine redeems it another owner of the
 * person's cadre, and the new machine joins with it (`EdgeNode.joinCadre`; sereus docs/cadre/apps.md,
 * "An app joins an existing cadre"). The browser takes the cadre's strands along only if it had
 * founded none, which a browser on Welcome has not.
 *
 * Host-level, not the core's: joining switches the edge node to another party, which only the app
 * that built the node can do. The model follows through `NodeHost.onRebuilt`.
 */
import { decodeCadreInvitation, decodeOwnerGrant, OWNER_GRANT_PREFIX } from '@serfab/cadre-core';
import type { EdgeJoinProgress } from '@serfab/cadre-core/edge-node';
import { edge } from './chat-host';

/** How long a code for another machine stays good. */
const GRANT_VALID_MS = 24 * 60 * 60 * 1000;

/** A code that makes one more machine an owner of this person's cadre, once. */
export async function makeMachineCode(): Promise<string> {
  const { encoded } = await edge.createOwnerGrant({ label: 'Another machine', expiresInMs: GRANT_VALID_MS, uses: 1 });
  return encoded;
}

/** True if the text is a code for joining a cadre: an owner grant, or a machine invitation. */
export function isMachineCode(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.startsWith(OWNER_GRANT_PREFIX)) return true;
  try { decodeCadreInvitation(trimmed); return true; } catch { return false; }
}

/** Join the cadre the code names, as one more of that person's machines. */
export async function joinWithCode(text: string, onProgress?: (progress: EdgeJoinProgress) => void): Promise<void> {
  const trimmed = text.trim();
  const credential = trimmed.startsWith(OWNER_GRANT_PREFIX) ? decodeOwnerGrant(trimmed) : decodeCadreInvitation(trimmed);
  await edge.joinCadre(credential, { relayAddrs: edge.options?.relayAddrs, onProgress });
}
