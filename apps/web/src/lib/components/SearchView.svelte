<script lang="ts">
  // Finding something that was said (mobile story 32): strand by strand, since there is no index and
  // most strands are asleep until something wakes them; the results come as each strand is read.
  // Given a query, it starts at once; given a strand, it looks only there.
  import type { SearchHit } from '@chat/core';
  import { untrack } from 'svelte';
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';

  let { initial = '', strandId }: { initial?: string; strandId?: string } = $props();
  const model = app.model!;
  // The query it opened with; the person edits it from there.
  let query = $state(untrack(() => initial));
  let hits = $state<SearchHit[]>([]);
  let progress = $state<{ searched: number; total: number; skipped: number } | null>(null);
  let problem = $state('');
  let done = $state(false);
  let running: AbortController | null = null;

  async function run(): Promise<void> {
    running?.abort();
    const q = query.trim();
    if (!q) return;
    const ctrl = (running = new AbortController());
    hits = []; progress = null; problem = ''; done = false;
    for await (const batch of model.search.run(q, { ...(strandId ? { strandId } : {}), signal: ctrl.signal })) {
      if (ctrl.signal.aborted) return;
      if (!batch.ok) { problem = errorWords(batch.error); break; }
      hits = [...hits, ...batch.value.results];
      progress = { searched: batch.value.strandsSearched, total: batch.value.strandsTotal, skipped: batch.value.strandsSkipped };
    }
    if (!ctrl.signal.aborted) done = true;
  }
  $effect(() => { if (query) void run(); return () => running?.abort(); });

  // The match, marked: before, match, after.
  const parts = (h: SearchHit) => [h.snippet.slice(0, h.matchRange[0]), h.snippet.slice(h.matchRange[0], h.matchRange[1]), h.snippet.slice(h.matchRange[1])];
</script>

<section class="page">
  {#if strandId}<a class="small" href="#/s/{strandId}">‹ {t('common.back')}</a>{/if}
  <form class="row" onsubmit={event => { event.preventDefault(); void run(); }}>
    <input bind:value={query} aria-label={t('actions.search')} placeholder={t('actions.search')} />
    <button class="button primary" type="submit">{t(strandId ? 'search.inStrand' : 'search.everywhere')}</button>
  </form>
  {#if !strandId}<p class="small muted">{t('strands.searchCost')}</p>{/if}
  {#if progress && !done}<p class="small muted" role="status">{t('search.progress', undefined, { a: progress.searched, b: progress.total })}</p>{/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {#if done && !hits.length}<h2>{t('search.noneTitle')}</h2><p class="muted">{t('search.none')}</p>{/if}
  {#if done && progress?.skipped}<p class="small muted">{t('search.partial', undefined, { n: progress.skipped })}</p>{/if}
  <ul class="hits">
    {#each hits as hit (`${hit.strandId} ${hit.messageId}`)}
      <li><a href="#/s/{hit.strandId}">
        <span class="small muted">{hit.strandTitle} · {hit.senderName} · {new Date(hit.timestamp).toLocaleString()}</span>
        <span>{parts(hit)[0]}<mark>{parts(hit)[1]}</mark>{parts(hit)[2]}</span>
      </a></li>
    {/each}
  </ul>
</section>

<style>
  .page { overflow-y: auto; }
  .row { display: flex; gap: 0.5rem; }
  .hits { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
  .hits a { display: grid; gap: 0.15rem; padding: 0.5rem 0.75rem; background: var(--surfaceAlt); border-radius: 8px; color: inherit; text-decoration: none; }
  mark { background: var(--accent); color: var(--accentText); border-radius: 3px; }
</style>
