/**
 * The running model, once this tab has claimed the node and started it (`routes/+layout.svelte`).
 * Pages render only after that, so they may read `app.model!`.
 */
import type { ChatModel } from '@chat/core';

export const app = $state<{ model: ChatModel | null }>({ model: null });
