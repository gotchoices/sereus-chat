/**
 * An invitation arrives after the `#`, where the app's own addresses also are
 * (design/specs/web/navigation.md). It is taken out before the router looks, so that it is neither
 * treated as an address nor left in the browser's history, and kept for this tab only, so that a
 * reload while joining doesn't lose it. From Score.
 */
import { isMachineCodeFragment, machineCodeFrom, parseInviteToken } from '@chat/core';

const KEY = 'chat-invitation';
/** A machine code that arrived the same way (`buildMachineCodeUrl`, web story 01 path B). */
const MACHINE_KEY = 'chat-machine-code';

export function takeInvitation(): boolean {
  const fragment = location.hash.slice(1);
  if (!fragment || fragment.startsWith('/')) return false;
  const machine = isMachineCodeFragment(fragment);
  sessionStorage.setItem(machine ? MACHINE_KEY : KEY, machine ? machineCodeFrom(fragment) ?? '' : fragment);
  history.replaceState(history.state, '', `${location.pathname}${location.search}#/${machine ? '' : 'join'}`);
  return true;
}

export const pendingMachineCode = (): string | null => sessionStorage.getItem(MACHINE_KEY);
export const clearMachineCode = (): void => sessionStorage.removeItem(MACHINE_KEY);

/** A pasted invitation link, kept as the pending invitation. False if it is not one. */
export function setInvitation(text: string): boolean {
  const token = parseInviteToken(text);
  if (!token) return false;
  sessionStorage.setItem(KEY, token);
  return true;
}

export const pendingInvitation = (): string | null => sessionStorage.getItem(KEY);
export const clearInvitation = (): void => sessionStorage.removeItem(KEY);
