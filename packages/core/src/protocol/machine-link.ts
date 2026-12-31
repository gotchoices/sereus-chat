/**
 * A machine code as a link (web story 01, path B): the web app's address with the code after the `#`,
 * so a phone's camera opens the web app with it in hand, and the code, like an invitation, is never
 * sent to a web server. The code itself is Sereus's (an owner grant, `sereus/machines.ts`).
 */
import { INVITE_HOST } from './invite-link.js';

/** Where the web app is served by sereus.org. */
export const WEB_APP_URL = `https://${INVITE_HOST}/chat/web/`;
const MARK = 'add=';

/** The link a camera opens: the web app, with `code` after the `#`. */
export function buildMachineCodeUrl(code: string): string {
  return `${WEB_APP_URL}#${MARK}${encodeURIComponent(code)}`;
}

/**
 * The code in a link or fragment made by {@link buildMachineCodeUrl} (any web app address: a copy
 * served elsewhere takes them too), or the text itself when it is not such a link. Null for empty text.
 */
export function machineCodeFrom(text: string): string | null {
  const s = text.trim();
  if (!s) return null;
  const at = s.indexOf(`#${MARK}`);
  const fragment = at >= 0 ? s.slice(at + 1 + MARK.length) : s.startsWith(MARK) ? s.slice(MARK.length) : null;
  if (fragment === null) return s;
  try { return decodeURIComponent(fragment); } catch { return null; }
}

/** True for a fragment (without its `#`) that carries a machine code. */
export const isMachineCodeFragment = (fragment: string): boolean => fragment.startsWith(MARK);
