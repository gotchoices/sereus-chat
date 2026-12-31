<script lang="ts">
  // A browser that is nobody's machine yet (web stories 01, 02): a name, and nothing else.
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';

  let { onstarted }: { onstarted: () => void } = $props();
  let name = $state('');
  let problem = $state('');
  let saving = $state(false);

  async function start(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!name.trim()) { problem = t('profile.nameRequired'); return; }
    saving = true;
    const saved = await app.model!.profile.save({ name: name.trim() });
    saving = false;
    if (!saved.ok) { problem = errorWords(saved.error); return; }
    onstarted();
  }
</script>

<main class="page start">
  <h1>{t('welcome.title')}</h1>
  <p class="muted">{t('welcome.lede')}</p>
  <form onsubmit={start}>
    <label for="name">{t('profile.nameLabel')}</label>
    <input id="name" bind:value={name} placeholder={t('profile.namePlaceholder')} autocomplete="nickname" />
    <p class="small muted">{t('profile.noAccount')}</p>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <button class="button primary" type="submit" disabled={saving}>{t('welcome.start')}</button>
  </form>
  <p class="small muted note">{t('welcome.onlyMachine')}</p>
</main>

<style>
  form { display: grid; gap: 0.5rem; width: min(24rem, 100%); text-align: left; }
  .note { max-width: 28rem; }
</style>
