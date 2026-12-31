/** The core's machine codes (`@chat/core/sereus`, web story 01), over this browser's node. */
import { buildMachineCodeUrl } from '@chat/core';
import { isMachineCode, joinWithCode as join, makeMachineCode as make } from '@chat/core/sereus';
import { edge } from './host/chat-host';

export { isMachineCode };
/** A code for another machine, as text to paste and as a link a camera opens (web story 01). */
export async function makeMachineCode(): Promise<{ text: string; link: string }> {
  const text = await make(edge);
  return { text, link: buildMachineCodeUrl(text) };
}
export const joinWithCode = (text: string): Promise<void> => join(edge, text);
