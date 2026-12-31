<script lang="ts">
  // One strand's conversation (mobile stories 10–13, 20, 21; web story 04). Enter sends, Shift+Enter
  // starts a new line; an unsent message is kept as a draft in this browser. Files come by choosing,
  // dropping or pasting, and are seen before sending. A message's menu: on one's own, edit, delete,
  // withdraw while waiting; on another's, reply and react; copy on either.
  import { chatStore, isSending, type Attachment, type ChatStore, type Message } from '@chat/core';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import { stage, toAttachments, sizeText, type Staged } from '$lib/attachments';
  import AttachmentView from '$lib/components/AttachmentView.svelte';
  import MediaViewer from '$lib/components/MediaViewer.svelte';
  import { t, errorWords } from '$lib/i18n';
  import { strandList } from '$lib/strand-list';

  const model = app.model!;
  const strandId = $derived(page.params.id!);
  let chat = $state<ChatStore | null>(null);
  let text = $state('');
  let staged = $state<Staged[]>([]);
  let replyTo = $state<Message | null>(null);
  let editing = $state<Message | null>(null);
  let menu = $state<string | null>(null);
  let viewing = $state<{ a: Attachment; url: string | null } | null>(null);
  let tooLarge = $state<{ text: string; files: Staged[]; replyTo: string | null; words: string } | null>(null);
  let problem = $state('');
  let dragging = $state(false);
  let readFrom = $state<string | null>(null);
  let list = $state<HTMLOListElement | null>(null);
  let picker = $state<HTMLInputElement | null>(null);
  let box = $state<HTMLTextAreaElement | null>(null);

  // A new store, draft and read line for each strand opened.
  $effect(() => {
    const id = strandId;
    chat = chatStore(model, id);
    text = ''; staged = []; replyTo = null; editing = null; problem = ''; readFrom = null;
    void model.messages.draft(id).then(r => { if (r.ok && strandId === id) text = r.value; });
    void model.messages.readPosition(id).then(r => { if (r.ok && strandId === id) readFrom = r.value; });
  });

  const view = $derived(chat ? $chat : null);
  const ready = $derived(view?.state === 'ready' ? view.value : null);
  const names = $derived(new Map((ready?.members ?? []).map(m => [m.id, m.name])));
  const me = $derived(ready?.members.find(m => m.isMe)?.id ?? null);
  const messages = $derived(ready?.messages ?? []);
  const byId = $derived(new Map(messages.map(m => [m.id, m])));
  /** The first message newer than where the person had read to when the strand opened (story 10). */
  const firstUnread = $derived(readFrom ? messages.find(m => m.memberId !== me && m.timestamp > readFrom!)?.id ?? null : null);
  const strands = strandList();
  const title = $derived($strands.state === 'ready' ? $strands.value.strands.find(s => s.id === strandId)?.title ?? '' : '');
  const outbox = $derived(ready?.outbox);

  // The newest message read, and the view kept at the bottom.
  $effect(() => {
    const last = messages.findLast(m => !isSending(m));
    if (last) void model.messages.markRead(strandId, last.timestamp);
    queueMicrotask(() => list?.lastElementChild?.scrollIntoView({ block: 'end' }));
  });

  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  function edited(): void {
    if (editing) return;
    clearTimeout(draftTimer);
    const id = strandId;
    const draft = text;
    draftTimer = setTimeout(() => { void model.messages.saveDraft(id, draft); }, 400);
  }

  function addFiles(files: Iterable<File>): void {
    staged = [...staged, ...[...files].map(stage)];
  }

  async function send(overLimit = false): Promise<void> {
    if (!chat) return;
    if (editing) {
      const target = editing;
      const content = text.trim();
      editing = null; text = '';
      if (content && content !== target.content) {
        const r = await chat.edit(target.id, content);
        if (!r.ok) problem = errorWords(r.error);
      }
      return;
    }
    const content = text.trim();
    const files = staged;
    if (!content && !files.length) return;
    const quoting = replyTo?.id ?? null;
    text = ''; staged = []; replyTo = null; problem = '';
    clearTimeout(draftTimer);
    void model.messages.saveDraft(strandId, '');
    const attachments = toAttachments(files);
    const sent = await chat.send({ content, replyToId: quoting, ...(me ? { memberId: me } : {}), ...(attachments.length ? { attachments } : {}), ...(overLimit ? { overLimit } : {}) });
    if (sent.ok) return;
    // A write that failed, or a file over the person's own limit: what they wrote and picked stays.
    text = content; staged = files;
    const big = sent.error.kind === 'too-large' ? sent.error.tooLarge : undefined;
    if (big) {
      tooLarge = { text: content, files, replyTo: quoting, words: t('chat.tooLarge.body', undefined, { name: big.name ?? '', size: sizeText(big.bytes), limit: sizeText(big.limitBytes) }) };
    } else problem = errorWords(sent.error);
  }

  function sendAnyway(): void {
    const was = tooLarge!;
    tooLarge = null;
    text = was.text; staged = was.files;
    replyTo = was.replyTo ? byId.get(was.replyTo) ?? null : null;
    void send(true);
  }

  function key(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    } else if (event.key === 'Escape' && (editing || replyTo)) {
      if (editing) text = '';
      editing = null; replyTo = null;
    }
  }

  function pasted(event: ClipboardEvent): void {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) { event.preventDefault(); addFiles(files); }
  }

  function dropped(event: DragEvent): void {
    event.preventDefault();
    dragging = false;
    if (event.dataTransfer?.files.length) addFiles(event.dataTransfer.files);
  }

  function fetchAttachment(id: string): void {
    void model.media.fetch(strandId, id).then(r => {
      // "Still arriving" is not an error: the chip keeps saying so, and it is tried again.
      if (!r.ok && r.error.reason !== 'still-arriving') problem = errorWords(r.error);
    });
  }

  function act(what: () => unknown): void {
    menu = null;
    void Promise.resolve(what());
  }
  const edit = (m: Message) => act(() => { editing = m; replyTo = null; text = m.content; box?.focus(); });
  const reply = (m: Message) => act(() => { replyTo = m; editing = null; box?.focus(); });
  const remove = (m: Message) => act(async () => { const r = await chat!.delete(m.id); if (!r.ok) problem = errorWords(r.error); });
  const react = (m: Message) => act(async () => { const r = await chat!.react(m.id, '👍'); if (!r.ok) problem = errorWords(r.error); });
  const withdraw = (m: Message) => act(async () => {
    const r = await chat!.discard(m.id);
    if (!r.ok) problem = r.error.kind === 'unavailable' ? t('chat.outbox.alreadySending') : errorWords(r.error);
  });
  const copy = (m: Message) => act(() => navigator.clipboard.writeText(m.content));

  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const deliveryWords = (state: string) => t(`chat.delivery.${state}`, '');
  /** What a reply quotes, in a line: who and what, or an ellipsis when the message is not here. */
  const quoteText = (id: string) => {
    const quoted = byId.get(id);
    return quoted ? `${names.get(quoted.memberId) ?? ''}: ${quoted.content}` : '…';
  };
  const reactionsOf = (m: Message) => Object.entries(m.reactions.reduce<Record<string, number>>((n, r) => ({ ...n, [r.symbol]: (n[r.symbol] ?? 0) + 1 }), {}));
</script>

<header>
  <a class="back" href="#/" aria-label={t('common.back')}>‹</a>
  <h1>{title}</h1>
  <a class="details small" href="#/s/{strandId}/search" aria-label={t('search.inStrand')} title={t('search.inStrand')}>⌕</a>
  <a class="details small" href="#/s/{strandId}/info">{t('strands.openDetails')}</a>
</header>

{#if outbox && (outbox.waiting || outbox.failed.length)}
  <div class="outbox small" role="status">
    {#if outbox.waiting}
      <p>{outbox.waiting === 1 ? t('chat.outbox.waitingOne') : t('chat.outbox.waiting', undefined, { n: outbox.waiting })}{outbox.waitingForMembers ? ` · ${t('chat.outbox.waitingForMembers')}` : ''}</p>
    {/if}
    {#each outbox.failed as failure (failure.id)}
      <p class="error">{t('chat.outbox.notSent', undefined, { what: failure.preview ?? '' })} ({t(`chat.outbox.reason.${failure.reason}`, failure.reason)})
        <button class="button plain" type="button" onclick={() => void chat?.dismissFailure(failure.id)}>{t('chat.outbox.dismiss')}</button></p>
    {/each}
  </div>
{/if}

{#if view?.state === 'failed'}
  <p class="error pad">{errorWords(view.error)}</p>
{:else if !ready || (ready.opening && !messages.length)}
  <p class="muted pad">{t('chat.connecting')}</p>
{:else if !messages.length}
  <div class="pad"><h2>{t('chat.emptyTitle')}</h2><p class="muted">{t(ready.members.length > 1 ? 'chat.empty' : 'chat.emptyAlone')}</p></div>
{/if}

<ol bind:this={list} aria-live="polite" class={{ dragging }}
  ondragover={event => { event.preventDefault(); dragging = true; }} ondragleave={() => { dragging = false; }} ondrop={dropped}>
  {#each messages as message (message.id)}
    {#if message.id === firstUnread}<li class="unread-line small">{t('chat.unread')}</li>{/if}
    <li class={{ message: true, mine: message.memberId === me }} data-message={message.id}>
      {#if message.memberId !== me}<span class="who small">{names.get(message.memberId) ?? ''}</span>{/if}
      {#if message.replyToId}
        <blockquote class="small">{quoteText(message.replyToId)}</blockquote>
      {/if}
      {#if message.content}<p class="content">{message.content}</p>{/if}
      {#each message.attachments as a (a.id)}
        <AttachmentView {a} fetch={() => fetchAttachment(a.id)} open={(att, url) => { viewing = { a: att, url }; }} />
      {/each}
      <span class="when small">
        {time(message.timestamp)}{#if message.editedAt} · {t('web.edited')}{/if}
        {#if message.delivery} · {deliveryWords(message.delivery.state)}{/if}
        {#each reactionsOf(message) as [symbol, n] (symbol)} <span class="reaction">{symbol}{n > 1 ? n : ''}</span>{/each}
      </span>
      {#if !isSending(message)}
        <button class="more" type="button" aria-label={t('web.messageMenu')} aria-expanded={menu === message.id}
          onclick={() => { menu = menu === message.id ? null : message.id; }}>⋯</button>
        {#if menu === message.id}
          <div class="menu" role="menu">
            {#if message.memberId === me}
              <button role="menuitem" type="button" onclick={() => edit(message)}>{t('actions.edit')}</button>
              <button role="menuitem" type="button" onclick={() => remove(message)}>{t('actions.delete')}</button>
              {#if message.delivery?.discardable}<button role="menuitem" type="button" onclick={() => withdraw(message)}>{t('chat.outbox.discard')}</button>{/if}
            {:else}
              <button role="menuitem" type="button" onclick={() => reply(message)}>{t('actions.reply')}</button>
              <button role="menuitem" type="button" onclick={() => react(message)}>{t('actions.react')}</button>
            {/if}
            <button role="menuitem" type="button" onclick={() => copy(message)}>{t('actions.copy')}</button>
          </div>
        {/if}
      {/if}
    </li>
  {/each}
</ol>

<form onsubmit={event => { event.preventDefault(); void send(); }} ondragover={event => event.preventDefault()} ondrop={dropped}>
  {#if problem}<p class="error small wide" role="alert">{problem}</p>{/if}
  {#if editing}<p class="small muted wide">{t('chat.editing')} <button class="button plain" type="button" onclick={() => { editing = null; text = ''; }}>{t('common.cancel')}</button></p>{/if}
  {#if replyTo}<p class="small muted wide">{t('chat.replyingTo', undefined, { name: names.get(replyTo.memberId) ?? '' })} <button class="button plain" type="button" onclick={() => { replyTo = null; }}>{t('common.cancel')}</button></p>{/if}
  {#if staged.length}
    <ul class="staged wide" aria-label={t('actions.attach')}>
      {#each staged as s (s.id)}
        <li>
          {#if s.preview}<img src={s.preview} alt={s.file.name} />{:else}<span class="small">{s.file.name}</span>{/if}
          <span class="small muted">{sizeText(s.file.size)}</span>
          <button class="button plain" type="button" aria-label="{t('common.remove')} {s.file.name}" onclick={() => { staged = staged.filter(x => x.id !== s.id); }}>×</button>
        </li>
      {/each}
    </ul>
  {/if}
  <input bind:this={picker} type="file" multiple hidden data-testid="attach-input"
    onchange={event => { addFiles(event.currentTarget.files ?? []); event.currentTarget.value = ''; }} />
  <button class="button plain" type="button" onclick={() => picker?.click()} aria-label={t('actions.attach')} title={t('actions.attach')}>＋</button>
  <textarea bind:this={box} bind:value={text} oninput={edited} onkeydown={key} onpaste={pasted} rows="2"
    placeholder={t('chat.placeholder')} aria-label={t('chat.placeholder')} title={t('compose.enterHint')}></textarea>
  <button class="button primary" type="submit" disabled={!text.trim() && !staged.length}>{editing ? t('common.save') : t('actions.send')}</button>
</form>

{#if viewing}<MediaViewer a={viewing.a} url={viewing.url} onclose={() => { viewing = null; }} />{/if}

{#if tooLarge}
  <div class="banner big" role="alertdialog" aria-label={t('chat.tooLarge.title')}>
    <p><strong>{t('chat.tooLarge.title')}</strong> {tooLarge.words}</p>
    <button class="button primary" type="button" onclick={sendAnyway}>{t('chat.tooLarge.sendAnyway')}</button>
    <a class="button plain" href="#/settings">{t('chat.tooLarge.changeLimit')}</a>
    <button class="button plain" type="button" onclick={() => { tooLarge = null; }}>{t('common.cancel')}</button>
  </div>
{/if}

<style>
  header { display: flex; align-items: center; gap: 0.5rem; padding: 0.75rem 1rem; border-bottom: 1px solid var(--divider); }
  header h1 { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .back { font-size: 1.5rem; text-decoration: none; }
  @media (min-width: 900px) { .back { display: none; } }
  .pad { padding: 1rem; }
  .outbox { padding: 0.4rem 1rem; border-bottom: 1px solid var(--divider); color: var(--textSecondary); }
  ol { flex: 1; overflow-y: auto; list-style: none; margin: 0; padding: 1rem; display: flex; flex-direction: column; gap: 0.5rem; }
  ol.dragging { outline: 2px dashed var(--accent); outline-offset: -6px; }
  .message { position: relative; max-width: 75%; align-self: flex-start; background: var(--surfaceAlt); border-radius: 16px; padding: 0.5rem 2rem 0.5rem 0.75rem; display: grid; gap: 0.25rem; }
  .message.mine { align-self: flex-end; background: var(--accent); color: var(--accentText); }
  .mine .when { color: inherit; opacity: 0.8; }
  .when { color: var(--textMuted); }
  .who { font-weight: 600; }
  .content { white-space: pre-wrap; overflow-wrap: anywhere; }
  blockquote { margin: 0; padding-left: 0.5rem; border-left: 3px solid currentColor; opacity: 0.8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .unread-line { align-self: stretch; text-align: center; color: var(--accent); border-top: 1px solid var(--accent); padding-top: 0.2rem; }
  .more { position: absolute; top: 0.2rem; right: 0.3rem; background: none; border: 0; color: inherit; cursor: pointer; font-size: 1.1rem; opacity: 0.6; }
  .menu { position: absolute; top: 1.8rem; right: 0.3rem; z-index: 2; display: grid; background: var(--surface); color: var(--textPrimary); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .menu button { font: inherit; text-align: left; padding: 0.45rem 0.9rem; background: none; border: 0; color: inherit; cursor: pointer; }
  .menu button:hover, .menu button:focus-visible { background: var(--surfaceAlt); }
  .reaction { margin-left: 0.25rem; }
  form { display: flex; gap: 0.5rem; align-items: flex-end; padding: 0.75rem 1rem; border-top: 1px solid var(--divider); flex-wrap: wrap; }
  textarea { flex: 1; resize: none; min-width: 10rem; }
  .wide { flex-basis: 100%; }
  .staged { list-style: none; margin: 0; padding: 0; display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .staged li { display: flex; align-items: center; gap: 0.3rem; background: var(--surfaceAlt); border-radius: 8px; padding: 0.25rem 0.4rem; }
  .staged img { height: 3rem; border-radius: 6px; }
  .big { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
</style>
