<script lang="ts">
  // One attachment in a message (mobile story 21): a photo is shown, fetched as soon as it is on
  // screen; anything else is a chip saying what it is and how big, fetched when opened. A null `uri`
  // never means the thing is absent: `locality` says where it stands.
  import type { Attachment } from '@chat/core';
  import { sizeText } from '$lib/attachments';
  import { objectUrl } from '$lib/host/files';
  import { t } from '$lib/i18n';

  let { a, fetch, open }: { a: Attachment; fetch: () => void; open: (a: Attachment, url: string | null) => void } = $props();
  let url = $state<string | null>(null);

  $effect(() => {
    if (a.blob && a.locality !== 'local' && a.type === 'image') fetch();
  });
  $effect(() => {
    const uri = a.locality === 'local' ? a.uri : null;
    url = null;
    if (uri) void objectUrl(uri).then(found => { url = found; });
  });

  const label = $derived(a.locality === 'fetching' ? t('media.fetching') : a.locality === 'unreachable' ? t('media.unreachable') : a.name ?? a.type);
  function chip(): void {
    if (a.locality !== 'local' && a.blob) { fetch(); return; }
    open(a, url);
  }
</script>

{#if a.type === 'image' && url}
  <button class="image" type="button" onclick={() => open(a, url)} aria-label={a.name ?? t('media.kind.image', 'image')}>
    <img src={url} alt={a.name ?? ''} data-attachment={a.id} />
  </button>
{:else}
  <button class="chip" type="button" onclick={chip} data-attachment={a.id}>
    <span class="name">{label}</span>{#if a.byteSize}<span class="small">{sizeText(a.byteSize)}</span>{/if}
  </button>
{/if}

<style>
  .image { padding: 0; border: 0; background: none; cursor: zoom-in; display: block; }
  img { max-width: min(18rem, 100%); max-height: 18rem; border-radius: 10px; display: block; }
  .chip { display: flex; gap: 0.5rem; align-items: center; max-width: 18rem; font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 0.35rem 0.6rem; cursor: pointer; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
