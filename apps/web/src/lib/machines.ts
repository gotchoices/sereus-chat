/** The core's machine codes (`@chat/core/sereus`, web story 01), over this browser's node. */
import { isMachineCode, joinWithCode as join, makeMachineCode as make } from '@chat/core/sereus';
import { edge } from './host/chat-host';

export { isMachineCode };
export const makeMachineCode = (): Promise<string> => make(edge);
export const joinWithCode = (text: string): Promise<void> => join(edge, text);
