<script lang="ts">
  // Everything shared in one strand, in one place (mobile story 21), by kind.
  import type { Attachment } from '@chat/core';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import AttachmentView from '$lib/components/AttachmentView.svelte';
  import MediaViewer from '$lib/components/MediaViewer.svelte';
  import { followStrand } from '$lib/follow';
  import { t, errorWords } from '$lib/i18n';

  const model = app.model!;
  const strandId = $derived(page.params.id!);
  const kinds = ['all', 'image', 'video', 'file', 'voice'] as const;
  let kind = $state<(typeof kinds)[number]>('all');
  let items = $state<Attachment[] | null>(null);
  let problem = $state('');
  let viewing = $state<{ a: Attachment; url: string | null } | null>(null);

  async function load(): Promise<void> {
    const r = await model.media.list(strandId, kind === 'all' ? undefined : { kind });
    if (r.ok) { items = r.value; problem = ''; } else problem = errorWords(r.error);
  }
  $effect(() => { void kind; void load(); return followStrand(strandId, () => void load()); });

  function fetch(a: Attachment): void {
    void model.media.fetch(strandId, a.id).then(r => {
      if (r.ok) void load();
      else if (r.error.reason !== 'still-arriving') problem = errorWords(r.error);
    });
  }
</script>

<section class="page">
  <a class="small" href="#/s/{strandId}/info">‹ {t('common.back')}</a>
  <div class="kinds" role="tablist">
    {#each kinds as k (k)}
      <button role="tab" type="button" aria-selected={kind === k} class={{ button: true, primary: kind === k }} onclick={() => { kind = k; }}>{t(`media.kind.${k}`)}</button>
    {/each}
  </div>
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {#if items && !items.length}
    <h2>{t('media.emptyTitle')}</h2><p class="muted">{t('media.empty')}</p>
  {/if}
  <ul class="grid">
    {#each items ?? [] as a (a.id)}
      <li>
        <AttachmentView {a} fetch={() => fetch(a)} open={(att, url) => { viewing = { a: att, url }; }} />
        {#if a.messageId}<a class="small" href="#/s/{strandId}">{t('viewer.goToMessage')}</a>{/if}
      </li>
    {/each}
  </ul>
</section>

{#if viewing}<MediaViewer a={viewing.a} url={viewing.url} onclose={() => { viewing = null; }} />{/if}

<style>
  .page { overflow-y: auto; }
  .kinds { display: flex; gap: 0.4rem; flex-wrap: wrap; }
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: 0.75rem; }
  .grid li { display: grid; gap: 0.25rem; }
</style>
