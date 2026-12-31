<script lang="ts">
  import { asking } from '$lib/ask.svelte';
  import { t } from '$lib/i18n';

  let dialog = $state<HTMLDialogElement | null>(null);
  $effect(() => { if (asking.question) dialog?.showModal(); });
  // Escape or a click outside is "no".
  const close = () => asking.question?.answer(false);
  const q = $derived(asking.question);
</script>

{#if q}
  <dialog bind:this={dialog} onclose={close} aria-labelledby="ask-title">
    <h2 id="ask-title">{q.title}</h2>
    {#if q.body}<p>{q.body}</p>{/if}
    <div class="actions">
      <button class="button" type="button" onclick={close}>{t('common.cancel')}</button>
      <button class={{ button: true, primary: !q.danger, danger: q.danger }} type="button" onclick={() => q.answer(true)}>{q.action}</button>
    </div>
  </dialog>
{/if}

<style>
  dialog { border: 0; border-radius: 12px; padding: 1.25rem; background: var(--surface); color: var(--textPrimary); max-width: min(28rem, 92vw); display: grid; gap: 0.75rem; }
  dialog::backdrop { background: var(--overlay); }
  .actions { display: flex; gap: 0.5rem; justify-content: flex-end; }
  .danger { border-color: var(--danger); color: var(--danger); }
</style>
