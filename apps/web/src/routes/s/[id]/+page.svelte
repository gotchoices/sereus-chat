<script lang="ts">
  // One strand's conversation (mobile stories 10–13, web story 04): Enter sends, Shift+Enter starts a
  // new line, and an unsent message is kept as a draft in this browser.
  import { chatStore, isSending, type ChatStore } from '@chat/core';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';
  import { strandList } from '$lib/strand-list';

  const model = app.model!;
  const strandId = $derived(page.params.id!);
  let chat = $state<ChatStore | null>(null);
  let text = $state('');
  let problem = $state('');
  let list = $state<HTMLOListElement | null>(null);

  // A new store and draft for each strand opened.
  $effect(() => {
    const id = strandId;
    chat = chatStore(model, id);
    text = '';
    problem = '';
    void model.messages.draft(id).then(r => { if (r.ok && strandId === id) text = r.value; });
  });

  const view = $derived(chat ? $chat : null);
  const ready = $derived(view?.state === 'ready' ? view.value : null);
  const names = $derived(new Map((ready?.members ?? []).map(m => [m.id, m.name])));
  const strands = strandList();
  const title = $derived($strands.state === 'ready' ? $strands.value.strands.find(s => s.id === strandId)?.title ?? '' : '');
  const me = $derived(ready?.members.find(m => m.isMe)?.id ?? null);

  // The newest message read, and the view kept at the bottom.
  $effect(() => {
    const messages = ready?.messages ?? [];
    const last = messages.findLast(m => !isSending(m));
    if (last) void model.messages.markRead(strandId, last.timestamp);
    queueMicrotask(() => list?.lastElementChild?.scrollIntoView({ block: 'end' }));
  });

  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  function edited(): void {
    clearTimeout(draftTimer);
    const id = strandId;
    const draft = text;
    draftTimer = setTimeout(() => { void model.messages.saveDraft(id, draft); }, 400);
  }

  async function send(): Promise<void> {
    const content = text.trim();
    if (!content || !chat) return;
    text = '';
    clearTimeout(draftTimer);
    void model.messages.saveDraft(strandId, '');
    const sent = await chat.send({ content });
    if (!sent.ok) { problem = errorWords(sent.error); text = content; }
  }

  function key(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const deliveryWords = (state: string) => t(`chat.delivery.${state}`, '');
</script>

<header>
  <a class="back" href="#/" aria-label={t('common.back')}>‹</a>
  <h1>{title}</h1>
</header>

{#if view?.state === 'failed'}
  <p class="error pad">{errorWords(view.error)}</p>
{:else if !ready || (ready.opening && !ready.messages.length)}
  <p class="muted pad">{t('chat.connecting')}</p>
{:else if !ready.messages.length}
  <div class="pad"><h2>{t('chat.emptyTitle')}</h2><p class="muted">{t(ready.members.length > 1 ? 'chat.empty' : 'chat.emptyAlone')}</p></div>
{/if}

<ol bind:this={list} aria-live="polite">
  {#each ready?.messages ?? [] as message (message.id)}
    <li class={{ mine: message.memberId === me }} data-message={message.id}>
      {#if message.memberId !== me}<span class="who small">{names.get(message.memberId) ?? ''}</span>{/if}
      <p class="content">{message.content}</p>
      <span class="when small muted">
        {time(message.timestamp)}
        {#if message.delivery}· {deliveryWords(message.delivery.state)}{/if}
      </span>
    </li>
  {/each}
</ol>

<form onsubmit={event => { event.preventDefault(); void send(); }}>
  {#if problem}<p class="error small" role="alert">{problem}</p>{/if}
  <textarea bind:value={text} oninput={edited} onkeydown={key} rows="2" placeholder={t('chat.placeholder')} aria-label={t('chat.placeholder')} title={t('compose.enterHint')}></textarea>
  <button class="button primary" type="submit" disabled={!text.trim()}>{t('actions.send')}</button>
</form>

<style>
  header { display: flex; align-items: center; gap: 0.5rem; padding: 0.75rem 1rem; border-bottom: 1px solid var(--divider); }
  .back { font-size: 1.5rem; text-decoration: none; }
  @media (min-width: 900px) { .back { display: none; } }
  .pad { padding: 1rem; }
  ol { flex: 1; overflow-y: auto; list-style: none; margin: 0; padding: 1rem; display: flex; flex-direction: column; gap: 0.5rem; }
  li { max-width: 75%; align-self: flex-start; background: var(--surfaceAlt); border-radius: 16px; padding: 0.5rem 0.75rem; display: grid; gap: 0.15rem; }
  li.mine { align-self: flex-end; background: var(--accent); color: var(--accentText); }
  li.mine .when { color: inherit; opacity: 0.8; }
  .who { font-weight: 600; }
  .content { white-space: pre-wrap; overflow-wrap: anywhere; }
  form { display: flex; gap: 0.5rem; align-items: flex-end; padding: 0.75rem 1rem; border-top: 1px solid var(--divider); flex-wrap: wrap; }
  textarea { flex: 1; resize: none; }
  form .error { flex-basis: 100%; }
</style>
