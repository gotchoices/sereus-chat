<script lang="ts">
  import '../app.css';
  import { colors } from '@chat/resources';
  import { onMount, type Snippet } from 'svelte';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import { setLanguage, t } from '$lib/i18n';
  import { look } from '$lib/look.svelte';
  import { canRun, claimTab, insideAnotherApp, takeOver } from '$lib/tab';
  import { clearMachineCode, pendingMachineCode } from '$lib/invitation';
  import StrandList from '$lib/components/StrandList.svelte';
  import Welcome from '$lib/components/Welcome.svelte';
  import AskDialog from '$lib/components/AskDialog.svelte';

  let { children }: { children: Snippet } = $props();
  let place = $state<'opening' | 'welcome' | 'here' | 'elsewhere' | 'unsupported' | 'failed'>('opening');
  let problem = $state('');
  /** A machine code opened in a browser that already is someone's machine: said once. */
  let already = $state(false);

  const variables = (theme: Record<string, string>) => Object.entries(theme).map(([name, value]) => `--${name}:${value}`).join(';');
  // The person's theme: one palette, or the system's choice between the two.
  const theme = $derived(look.theme === 'system'
    ? `<style>:root{${variables(colors.light)}}@media(prefers-color-scheme:dark){:root{${variables(colors.dark)}}}</style>`
    : `<style>:root{${variables(colors[look.theme])};color-scheme:${look.theme}}</style>`);

  // Only the tab that holds the lock builds a node (web story 03, two tabs).
  async function open(): Promise<void> {
    if (!canRun()) { place = 'unsupported'; return; }
    const { chatModel, boot, stopNode } = await import('$lib/model');
    const mine = await claimTab(async () => { place = 'elsewhere'; await stopNode(); });
    if (!mine) { place = 'elsewhere'; return; }
    // Asks the browser not to clear this site's data when it runs short of space.
    void navigator.storage?.persist?.();
    await boot();
    // The person's language and theme before anything is shown.
    const prefs = await chatModel.prefs.get();
    if (prefs.ok) { setLanguage(prefs.value.language); look.theme = prefs.value.theme; }
    app.model = chatModel;
    const profile = await chatModel.profile.get();
    place = profile.ok && profile.value.name.trim() ? 'here' : 'welcome';
    if (place === 'here' && pendingMachineCode()) { clearMachineCode(); already = true; }
  }

  onMount(() => {
    open().catch((error: unknown) => {
      console.error('[chat] could not open:', error);
      problem = error instanceof Error ? error.message : String(error);
      place = 'failed';
    });
  });

  // One pane on a narrow window: the list at the root, the strand elsewhere (web story 04).
  const atRoot = $derived(page.route.id === '/');
</script>

<svelte:head>{@html theme}<title>Sereus Chat</title></svelte:head>

{#if place === 'here'}
  {#if insideAnotherApp()}<div class="banner">{t('web.inApp')}</div>{/if}
  {#if already}<div class="banner" role="status">{t('machines.already')} <button class="button plain" type="button" onclick={() => { already = false; }}>{t('common.ok')}</button></div>{/if}
  <div class={{ panes: true, 'at-root': atRoot }}>
    <aside><StrandList /></aside>
    <main>{@render children()}</main>
  </div>
{:else if place === 'welcome'}
  <Welcome onstarted={() => { place = 'here'; }} />
{:else}
  <main class="page start">
    {#if place === 'opening'}<p class="muted">{t('web.loading')}</p>
    {:else if place === 'unsupported'}<p>{t('web.unsupported')}</p>
    {:else if place === 'failed'}
      <p class="error">{t('web.failed', undefined, { reason: problem })}</p>
      <button class="button primary" type="button" onclick={() => location.reload()}>{t('web.tryAgain')}</button>
    {:else}
      <h1>{t('web.elsewhere')}</h1>
      <p class="muted">{t('web.elsewhereBody')}</p>
      <button class="button primary" type="button" onclick={takeOver}>{t('web.useHere')}</button>
    {/if}
  </main>
{/if}

<AskDialog />

<style>
  .panes { display: grid; grid-template-columns: minmax(16rem, 22rem) 1fr; height: 100dvh; }
  aside { border-right: 1px solid var(--divider); overflow-y: auto; }
  main { overflow: hidden; display: flex; flex-direction: column; min-width: 0; }
  @media (max-width: 899px) {
    .panes { grid-template-columns: 1fr; }
    .panes.at-root main, .panes:not(.at-root) aside { display: none; }
  }
</style>
