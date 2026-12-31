/**
 * The app's one `ChatModel`: the core's Sereus model over this browser's host. Screens read through
 * the core's stores (Svelte binds them directly: they follow the Svelte store contract) and act
 * through `chatModel`.
 *
 * A hidden tab is treated as the phone treats the app going to the background (web story 03):
 * strands stop being visited, and the notifier is told this device is away.
 */
import { createSereusModel } from '@chat/core/sereus';
import type { ChatModel, Result } from '@chat/core';
import { chatHost, edge } from './host/chat-host';
import { errorWords } from './i18n';

const sereus = createSereusModel(chatHost);
export const chatModel: ChatModel = sereus.model;

let booting: Promise<void> | null = null;
/** Start-up: start the node and re-attach remembered joins. Once per tab. */
export function boot(): Promise<void> {
  booting ??= (async () => {
    await sereus.boot();
    present(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', () => present(document.visibilityState === 'visible'));
  })();
  return booting;
}

function present(visible: boolean): void {
  if (visible) void chatModel.strands.awaken();
  chatModel.strands.rotate(visible);
  chatModel.notifier.present(visible);
}

/** A model result's value, or its error in words. */
export function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  throw new Error(errorWords(result.error));
}

/** Stop this tab's node, for another tab taking over (`tab.ts`). */
export const stopNode = (): Promise<void> => edge.stop();
