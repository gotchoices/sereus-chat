<script lang="ts">
  // An attachment opened at full size (mobile story 21): a photo shown, anything else offered for
  // saving to the computer. Escape closes.
  import type { Attachment } from '@chat/core';
  import { t } from '$lib/i18n';

  let { a, url, onclose }: { a: Attachment; url: string | null; onclose: () => void } = $props();
  let dialog = $state<HTMLDialogElement | null>(null);
  $effect(() => { dialog?.showModal(); });
</script>

<dialog bind:this={dialog} onclose={onclose} aria-label={a.name ?? a.type}>
  {#if url && a.type === 'image'}<img src={url} alt={a.name ?? ''} />
  {:else if url && a.type === 'video'}<!-- svelte-ignore a11y_media_has_caption --><video src={url} controls></video>
  {:else}<p>{a.name ?? a.type}</p>{/if}
  <div class="actions">
    {#if url}<a class="button primary" href={url} download={a.name ?? 'attachment'}>{t('common.save')}</a>{/if}
    <button class="button" type="button" onclick={() => dialog?.close()}>{t('common.close')}</button>
  </div>
</dialog>

<style>
  dialog { border: 0; border-radius: 12px; padding: 1rem; background: var(--surface); color: var(--textPrimary); max-width: 92vw; max-height: 92vh; }
  dialog::backdrop { background: var(--overlay); }
  img, video { max-width: 88vw; max-height: 76vh; display: block; margin: 0 auto 0.75rem; }
  .actions { display: flex; gap: 0.5rem; justify-content: flex-end; }
</style>
