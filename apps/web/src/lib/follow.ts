/**
 * Re-read a strand's page when the strand changes, or the list does (the strand opening after a
 * reload: a page read while it was still re-attaching would otherwise stay "not on this device").
 */
import { app } from './app.svelte';

export function followStrand(strandId: string, reload: () => void): () => void {
  let pending: ReturnType<typeof setTimeout> | undefined;
  // Several changes at once read once.
  const soon = () => { clearTimeout(pending); pending = setTimeout(reload, 250); };
  const offStrand = app.model!.changes.strand(strandId, soon);
  const offList = app.model!.changes.strands(soon);
  return () => { clearTimeout(pending); offStrand(); offList(); };
}
