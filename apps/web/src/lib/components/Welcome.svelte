<script lang="ts">
  // A browser that is nobody's machine yet (web stories 01, 02): a name, and nothing else.
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';
  import { clearMachineCode, pendingMachineCode } from '$lib/invitation';

  let { onstarted }: { onstarted: () => void } = $props();
  let name = $state('');
  let problem = $state('');
  let saving = $state(false);
  // A code scanned from another machine opens the browser with it in hand (web story 01, path B).
  let code = $state(pendingMachineCode() ?? '');
  let adding = $state(!!pendingMachineCode());
  let joining = $state(false);

  /** The name this browser gives in strands it starts or joins: needed on either path. */
  async function saveName(): Promise<boolean> {
    if (!name.trim()) { problem = t('profile.nameRequired'); return false; }
    const saved = await app.model!.profile.save({ name: name.trim() });
    if (!saved.ok) { problem = errorWords(saved.error); return false; }
    return true;
  }

  async function start(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    saving = true;
    const named = await saveName();
    saving = false;
    if (named) onstarted();
  }

  // Web story 01: this browser joins the person's own machines, and their strands come with it.
  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const { isMachineCode, joinWithCode } = await import('$lib/machines');
    if (!name.trim()) { problem = t('profile.nameRequired'); return; }
    if (!isMachineCode(code)) { problem = t('machines.notCode'); return; }
    problem = ''; joining = true;
    try {
      await joinWithCode(code);
      clearMachineCode();
      if (await saveName()) onstarted();
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      joining = false;
    }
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
  {#if adding}
    <form onsubmit={add}>
      <p class="small muted">{t('machines.addBody')}</p>
      <label for="code">{t('machines.codeLabel')}</label>
      <input id="code" bind:value={code} autocomplete="off" />
      {#if joining}<p class="muted" role="status">{t('machines.joining')}</p>{/if}
      <button class="button" type="submit" disabled={joining}>{t('common.continue')}</button>
    </form>
  {:else}
    <button class="button plain" type="button" onclick={() => { adding = true; problem = ''; }}>{t('machines.add')}</button>
  {/if}
</main>

<style>
  form { display: grid; gap: 0.5rem; width: min(24rem, 100%); text-align: left; }
  .note { max-width: 28rem; }
</style>
