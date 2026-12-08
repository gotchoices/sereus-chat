/**
 * model.ts — this app's one `ChatModel`, chosen once (`USE_SEREUS`): the core's Sereus
 * model over this app's host, or the core's mock over the bundled fixtures.
 *
 * Screens never import this module's implementation choices; they reach the model
 * through `useModel()` and its data through stores (`./bind.ts`).
 */
import { createMockModel, type ChatModel, type MockControls } from '@chat/core';
// Static, not `await import()`: Metro's lazy bundles cannot reach a linked package
// outside the app folder ("Could not load bundle").
import { createSereusModel, type SereusModel } from '@chat/core/sereus';
import { chatHost } from '../host/chat-host';
import { cadreService } from '../host/CadreService';
import { appFixtures } from './mock-fixtures';
import { USE_SEREUS } from './config';
import { AppState } from 'react-native';

const sereus: SereusModel | null = USE_SEREUS ? createSereusModel(chatHost) : null;
const mock: { model: ChatModel; controls: MockControls } | null = USE_SEREUS ? null : createMockModel(appFixtures);

export const chatModel: ChatModel = sereus ? sereus.model : mock!.model;

// Back in front: wake the strand on screen, then the most recently active, one at a time, and
// visit the sleeping ones now and then (the rotation); away: stop visiting.
if (sereus) {
  cadreService.onForeground(() => {
    void chatModel.strands.awaken(); chatModel.strands.rotate(true);
    chatModel.notifier.present(true);
    if (awaySince !== null) lastAwayMs = Date.now() - awaySince;
    awaySince = null;
  });
  cadreService.onBackground(() => {
    chatModel.strands.rotate(false);
    chatModel.notifier.present(false);
    awaySince = Date.now();
  });
}

/** When the app last left the front, and how long the last absence was (story 44's second offer). */
let awaySince: number | null = null;
let lastAwayMs = 0;
/** Away long enough that unread messages had waited for this person: offer notices, once. */
const WAITED_MS = 30 * 60_000;
/** Whether the app just came back from an absence long enough for messages to have waited; asked once per return. */
export function cameBackAfterWaiting(): boolean {
  const waited = lastAwayMs >= WAITED_MS;
  lastAwayMs = 0;
  return waited;
}

/**
 * Start-up for the Sereus model: watch for offered strands, start the node, re-attach
 * remembered joins. App.tsx runs it once the data format is known to be usable.
 */
export async function bootSereus(): Promise<void> {
  await sereus?.boot();
  // Started in front: the lifecycle runner reports only later changes.
  if (sereus && AppState.currentState === 'active') {
    chatModel.strands.rotate(true);
    chatModel.notifier.present(true);
  }
}

/** Mock only: the variant a deep link selected. Signals every store to re-read. */
export function setMockVariant(variant: string): void {
  mock?.controls.setVariant(variant);
}
