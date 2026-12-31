/**
 * Adding a machine to the person's own (web story 01), with what Sereus supports today: an owner's
 * machine makes an owner grant, a code that makes whichever machine redeems it another owner of the
 * person's cadre, and the new machine joins with it (`EdgeNode.joinCadre`; sereus docs/cadre/apps.md,
 * "An app joins an existing cadre"). A machine that founded strands of its own can join only with an
 * owner grant, which these codes are; a new machine has founded none.
 *
 * Over the app's edge node (the phone's `createPhoneNode` and the browser's `createEdgeNode` both
 * make one), not the model: joining switches the node to another party, which only the app that
 * built it can do. The model follows through `NodeHost.onRebuilt`.
 */
import { decodeCadreInvitation, decodeOwnerGrant, OWNER_GRANT_PREFIX } from '@serfab/cadre-core';
import { machineCodeFrom } from '../protocol/index.js';
import type { EdgeJoinProgress, EdgeNode } from '@serfab/cadre-core/edge-node';

/** How long a code for another machine stays good. */
const GRANT_VALID_MS = 24 * 60 * 60 * 1000;

/** A code that makes one more machine an owner of this person's cadre, once. */
export async function makeMachineCode(edge: EdgeNode): Promise<string> {
  const { encoded } = await edge.createOwnerGrant({ label: 'Another machine', expiresInMs: GRANT_VALID_MS, uses: 1 });
  return encoded;
}

/**
 * True if the text is a code for joining a cadre (an owner grant, or a machine invitation), bare or as
 * a link (`buildMachineCodeUrl`).
 */
export function isMachineCode(text: string): boolean {
  const trimmed = machineCodeFrom(text) ?? '';
  if (trimmed.startsWith(OWNER_GRANT_PREFIX)) return true;
  try { decodeCadreInvitation(trimmed); return true; } catch { return false; }
}

/** Join the cadre the code names, as one more of that person's machines. */
export async function joinWithCode(edge: EdgeNode, text: string, onProgress?: (progress: EdgeJoinProgress) => void): Promise<void> {
  const trimmed = machineCodeFrom(text) ?? '';
  const credential = trimmed.startsWith(OWNER_GRANT_PREFIX) ? decodeOwnerGrant(trimmed) : decodeCadreInvitation(trimmed);
  await edge.joinCadre(credential, { relayAddrs: edge.options?.relayAddrs, onProgress });
}
