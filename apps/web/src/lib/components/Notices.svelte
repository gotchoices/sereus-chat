<script lang="ts">
  // Notices for this browser (mobile story 44), as the phone sets them up (its NotifierSetupModal):
  // choose a notification service, hand it the address (copied, or opened in the service's app where
  // it has one), send a test, save. A machine of the person's that stays awake sends them. The
  // address is a secret: shown for copying, never logged.
  import type { NotifierProvider, NotifierSettings, NotifierStatus } from '@chat/core';
  import { app } from '$lib/app.svelte';
  import { ask } from '$lib/ask.svelte';
  import { t, errorWords } from '$lib/i18n';

  const notifier = app.model!.notifier;
  const providers = notifier.providers();
  let status = $state<NotifierStatus | null>(null);
  let setting = $state(false);
  let provider = $state<NotifierProvider | null>(null);
  let input = $state<Record<string, string>>({});
  let settings = $state<NotifierSettings | null>(null);
  let tested = $state<'no' | 'busy' | 'ok'>('no');
  let problem = $state('');
  let copied = $state(false);

  async function load(): Promise<void> {
    const r = await notifier.status();
    if (r.ok) status = r.value;
  }
  $effect(() => {
    void load();
    const off = [app.model!.changes.notifier(() => void load()), app.model!.changes.cadre(() => void load())];
    return () => off.forEach(f => f());
  });

  // A generated address is made once per choice, so the address handed over is the one saved.
  $effect(() => {
    if (!provider) return;
    const r = notifier.prepare(provider.id, { ...input });
    settings = r.ok ? r.value : null;
    problem = !r.ok && (input.url || input.server) ? errorWords(r.error) : '';
    tested = 'no';
  });
  const handover = $derived(settings ? notifier.handover(settings) : null);

  function reset(): void { setting = false; provider = null; input = {}; settings = null; tested = 'no'; problem = ''; copied = false; }

  async function test(): Promise<void> {
    tested = 'busy';
    const r = await notifier.test(settings!);
    tested = r.ok ? 'ok' : 'no';
    problem = r.ok ? '' : errorWords(r.error);
  }
  async function save(): Promise<void> {
    if (tested !== 'ok' && !await ask(t('notices.saveUntested'), t('notices.saveUntestedBody'), t('notices.saveAnyway'))) return;
    const r = await notifier.save(settings!);
    if (!r.ok) { problem = errorWords(r.error); return; }
    reset();
    await load();
  }
  async function turnOff(): Promise<void> {
    if (!await ask(t('notices.offTitle'), t('notices.offBody'), t('notices.off'), true)) return;
    await notifier.clear();
    await load();
  }
</script>

<h2>{t('notices.title')}</h2>
{#if status?.enabled && !setting}
  <p>{t('notices.on')} <span class="small muted">{status.description}</span></p>
  {#if status.machineAwake === false}<p class="small muted">{t('notices.noMachine')}</p>{/if}
  {#if status.lastFailure}<p class="small error">{t('notices.failed', undefined, { message: status.lastFailure.message })}</p>{/if}
  <div class="row">
    <button class="button" type="button" onclick={() => { setting = true; }}>{t('notices.change')}</button>
    <button class="button plain" type="button" onclick={turnOff}>{t('notices.off')}</button>
  </div>
{:else if !setting}
  <p class="small muted">{t('notices.offHint')}</p>
  <button class="button" type="button" onclick={() => { setting = true; }}>{t('notices.setUp')}</button>
{:else if !provider}
  <p>{t('notices.choose')}</p>
  <ul class="rows">
    {#each providers as p (p.id)}
      <li><button class="row-button" type="button" onclick={() => { provider = p; }}>{p.name} <span class="small muted">{t(`notices.hint.${p.secret}`)}</span></button></li>
    {/each}
  </ul>
  <p class="small muted">{t('notices.thisDevice')}</p>
  <button class="button plain" type="button" onclick={reset}>{t('common.cancel')}</button>
{:else}
  <p>{provider.secret === 'generated' ? t('notices.generated', undefined, { name: provider.name }) : t('notices.supplied')}</p>
  {#if provider.secret === 'supplied'}
    {#each provider.fields as f (f.key)}
      <label>{f.label}<input type={f.kind === 'secret' ? 'password' : 'text'} placeholder={f.placeholder ?? ''} autocomplete="off"
        value={input[f.key] ?? ''} oninput={event => { input = { ...input, [f.key]: event.currentTarget.value }; }} /></label>
    {/each}
  {:else if handover}
    <p class="small">{t('notices.yourAddress')}</p>
    <code data-testid="notifier-address">{handover.copyText}</code>
    <p class="small muted">{t('notices.allow', undefined, { name: provider.name })}</p>
    <div class="row">
      <button class="button" type="button" onclick={() => { void navigator.clipboard.writeText(handover.copyText); copied = true; }}>{copied ? t('common.copied') : t('common.copy')}</button>
      {#if handover.subscribeLink}<a class="button" href={handover.subscribeLink}>{t('notices.openIn', undefined, { name: provider.name })}</a>{/if}
    </div>
  {/if}
  <p class="small muted">{t('notices.carries')}</p>
  {#if problem}<p class="error small" role="alert">{problem}</p>{/if}
  <div class="row">
    <button class="button" type="button" disabled={!settings || tested === 'busy'} onclick={test}>{tested === 'busy' ? t('notices.testing') : tested === 'ok' ? t('notices.testSent') : t('notices.test')}</button>
    <button class="button primary" type="button" disabled={!settings} onclick={save}>{t('common.save')}</button>
    <button class="button plain" type="button" onclick={reset}>{t('common.cancel')}</button>
  </div>
{/if}

<style>
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
  .row-button { display: grid; width: 100%; text-align: left; font: inherit; color: inherit; background: var(--surfaceAlt); border: 0; border-radius: 8px; padding: 0.5rem 0.75rem; cursor: pointer; }
  code { overflow-wrap: anywhere; display: block; }
  label { display: grid; gap: 0.25rem; }
</style>
