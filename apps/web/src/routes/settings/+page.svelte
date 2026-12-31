<script lang="ts">
  // This browser's own settings (mobile story 41): the name others see, and the relays through which
  // it can be reached (mobile story 42).
  import { app } from '$lib/app.svelte';
  import QRCode from 'qrcode';
  import { t, errorWords } from '$lib/i18n';

  const model = app.model!;
  let name = $state('');
  let relays = $state<string[]>([]);
  let adding = $state('');
  let problem = $state('');
  let saved = $state(false);
  let machineCode = $state<{ text: string; link: string } | null>(null);
  let machineQr = $state('');

  $effect(() => {
    void model.profile.get().then(r => { if (r.ok) name = r.value.name; });
    void model.prefs.get().then(r => { if (r.ok) relays = r.value.relayAddrs ?? []; });
  });

  async function saveName(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const result = await model.profile.save({ name: name.trim() });
    if (!result.ok) problem = errorWords(result.error);
    else saved = true;
  }

  async function setRelays(next: string[]): Promise<void> {
    problem = '';
    const result = await model.prefs.set({ relayAddrs: next });
    if (!result.ok) { problem = errorWords(result.error); return; }
    relays = next;
  }

  async function makeCode(): Promise<void> {
    problem = '';
    try {
      const { makeMachineCode } = await import('$lib/machines');
      machineCode = await makeMachineCode();
      machineQr = await QRCode.toString(machineCode.link, { type: 'svg', margin: 1 });
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }

  function addRelay(event: SubmitEvent): void {
    event.preventDefault();
    const addr = adding.trim();
    if (!addr) return;
    adding = '';
    void setRelays([...relays, addr]);
  }
</script>

<section class="page">
  <h1>{t('settings.title')}</h1>
  <form onsubmit={saveName}>
    <label for="name">{t('profile.nameLabel')}</label>
    <input id="name" bind:value={name} oninput={() => { saved = false; }} />
    <p class="small muted">{t('profile.sharedNote')}</p>
    <button class="button" type="submit">{saved ? t('common.done') : t('common.save')}</button>
  </form>

  <h2>{t('relays.title')}</h2>
  {#if !relays.length}<p class="muted">{t('relays.none')}</p>{/if}
  <ul>
    {#each relays as relay (relay)}
      <li><code>{relay}</code> <button class="button plain" type="button" onclick={() => setRelays(relays.filter(r => r !== relay))}>{t('common.remove')}</button></li>
    {/each}
  </ul>
  <form onsubmit={addRelay}>
    <label for="relay">{t('relays.add')}</label>
    <input id="relay" bind:value={adding} placeholder="/dns4/…/tcp/…/wss/p2p/…" />
    <button class="button" type="submit">{t('common.save')}</button>
  </form>
  <h2>{t('machines.another')}</h2>
  <p class="small muted">{t('machines.anotherBody')}</p>
  {#if machineCode}
    <p class="small">{t('machines.keepSafe')}</p>
    <div class="code">{@html machineQr}</div>
    <p class="small muted">{t('machines.scanOrPaste')}</p>
    <textarea id="machine-code" readonly rows="4" onfocus={event => event.currentTarget.select()}>{machineCode.text}</textarea>
  {:else}
    <button class="button" type="button" onclick={makeCode}>{t('machines.make')}</button>
  {/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
</section>

<style>
  form { display: grid; gap: 0.4rem; }
  ul { padding: 0; list-style: none; display: grid; gap: 0.3rem; }
  code { overflow-wrap: anywhere; font-size: 0.8rem; }
  .code { width: min(16rem, 100%); background: #fff; padding: 0.5rem; border-radius: 8px; }
</style>
