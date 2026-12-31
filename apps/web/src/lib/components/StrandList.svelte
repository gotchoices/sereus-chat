<script lang="ts">
  // Every strand, newest first, and a place to paste an invitation (no scanner in a browser).
  import { matchesStrand, sortStrands } from '@chat/core';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
    import { t } from '$lib/i18n';
  import { setInvitation } from '$lib/invitation';
  import { strandList } from '$lib/strand-list';

  const list = strandList();
  let filter = $state('');
  // Narrowing by name (mobile story 30): a hidden strand turns up only when looked for.
  const strands = $derived($list.state === 'ready'
    ? sortStrands($list.value.strands.filter(s => (filter.trim() ? matchesStrand(s, filter, $list.value.memberNames) : !s.archived)), 'recent')
    : []);
  let pasted = $state('');
  let pasteProblem = $state('');

  function openInvitation(event: SubmitEvent): void {
    event.preventDefault();
    if (!setInvitation(pasted)) { pasteProblem = t('join.notInvitation'); return; }
    pasted = ''; pasteProblem = '';
    void goto('#/join');
  }
</script>

<nav aria-label={t('actions.newStrand')}>
  <header>
    <h1>Sereus Chat</h1>
    <a class="button primary" href="#/new">{t('actions.newStrand')}</a>
  </header>
  <div class="pad">
    <input type="search" bind:value={filter} placeholder={t('strands.filter')} aria-label={t('strands.filter')} />
    {#if filter.trim()}
      <a class="small" href="#/search/{encodeURIComponent(filter.trim())}">{t('strands.searchMessages', undefined, { q: filter.trim() })}</a>
    {/if}
  </div>
  {#if $list.state === 'ready' && $list.value.bootError}
    <p class="error">{t('strands.bootFailed')}: {$list.value.bootError}</p>
  {:else if $list.state !== 'ready' || ($list.value.settling && !strands.length)}
    <p class="muted pad">{t('strands.loading')}</p>
  {:else if !strands.length}
    <div class="pad">
      <h2>{t('strands.emptyTitle')}</h2>
      <p class="muted">{t('strands.empty')}</p>
    </div>
  {/if}
  <ul>
    {#each strands as strand (strand.id)}
      <li>
        <a href="#/s/{strand.id}" class={{ current: page.params.id === strand.id }} data-strand={strand.id}>
          <span class="title">{strand.title}</span>
          {#if strand.unreadCount}<span class="unread">{strand.unreadCount}</span>{/if}
          <span class="preview muted small">
            {#if strand.opening}{t('strands.connecting')}
            {:else if strand.draftPreview}{t('strands.draft')}: {strand.draftPreview}
            {:else if strand.lastMessage}{strand.lastMessage.senderName ? `${strand.lastMessage.senderName}: ` : ''}{strand.lastMessage.previewText}
            {:else}{t('strands.noMessages')}{/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
  <form class="pad paste" onsubmit={openInvitation}>
    <label class="small muted" for="paste">{t('join.paste')}</label>
    <div class="row">
      <input id="paste" bind:value={pasted} placeholder={t('join.pastePlaceholder')} />
      <button class="button" type="submit">{t('join.open')}</button>
    </div>
    {#if pasteProblem}<p class="error small">{pasteProblem}</p>{/if}
  </form>
  <a class="pad small" href="#/settings">{t('settings.title')}</a>
</nav>

<style>
  header { display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 1rem; }
  .pad { padding: 0.5rem 1rem; display: block; }
  ul { list-style: none; margin: 0; padding: 0; }
  li a { display: grid; grid-template-columns: 1fr auto; gap: 0.15rem 0.5rem; padding: 0.6rem 1rem; color: inherit; text-decoration: none; border-bottom: 1px solid var(--divider); }
  li a.current { background: var(--surfaceAlt); }
  .title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .preview { grid-column: 1 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .unread { background: var(--accent); color: var(--accentText); border-radius: 999px; padding: 0 0.5rem; font-size: 0.8rem; }
  .paste { display: grid; gap: 0.3rem; }
  .row { display: flex; gap: 0.5rem; }
</style>
