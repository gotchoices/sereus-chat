<script lang="ts">
  // This browser's own settings (mobile stories 40, 41): the name and picture others see, how the app
  // looks and speaks, the person's own limit for attachments, what this browser holds, and the
  // relays through which it can be reached (mobile story 42). Settings belong to the machine: the
  // person's other machines may be set differently.
  import type { Prefs, Profile, StorageUsage } from '@chat/core';
  import { app } from '$lib/app.svelte';
  import { sizeText } from '$lib/attachments';
  import { browserFiles, objectUrl, pickedUri } from '$lib/host/files';
  import { languages, t, errorWords } from '$lib/i18n';
  import { look } from '$lib/look.svelte';
  import { ask } from '$lib/ask.svelte';

  const model = app.model!;
  const MB = 1024 * 1024;
  const SEND_LIMITS_MB = [10, 25, 100];
  const LANGUAGE_NAMES: Record<string, string> = { en: 'English', es: 'Español' };
  let profile = $state<Profile>({ name: '', avatarUri: null });
  let photo = $state<string | null>(null);
  let prefs = $state<Prefs | null>(null);
  let usage = $state<StorageUsage | null>(null);
  let adding = $state('');
  let problem = $state('');
  let saved = $state(false);
  let picker = $state<HTMLInputElement | null>(null);

  $effect(() => {
    void model.profile.get().then(r => { if (r.ok) profile = { ...r.value }; });
    void model.prefs.get().then(r => { if (r.ok) prefs = r.value; });
    void model.media.storageUsage().then(r => { if (r.ok) usage = r.value; });
  });
  $effect(() => {
    const uri = profile.avatarUri;
    photo = null;
    if (uri) void objectUrl(uri).then(url => { photo = url; });
  });

  async function saveProfile(next: Profile): Promise<void> {
    problem = '';
    if (!next.name.trim()) { problem = t('profile.nameRequired'); return; }
    const r = await model.profile.save({ ...next, name: next.name.trim() });
    if (!r.ok) { problem = errorWords(r.error); return; }
    profile = { ...next };
    saved = true;
  }
  /** A picture of one's own: kept in this browser, as the phone keeps its own (story 40). */
  async function choosePhoto(file: File): Promise<void> {
    const uri = browserFiles.cachePath(`avatar-${crypto.randomUUID()}`, file.name);
    await browserFiles.copy!(pickedUri(file), uri);
    await saveProfile({ ...profile, avatarUri: uri });
  }
  async function patch(change: Partial<Prefs>): Promise<void> {
    problem = '';
    const r = await model.prefs.set(change);
    if (!r.ok) { problem = errorWords(r.error); return; }
    prefs = r.value;
    if (change.theme) look.theme = change.theme;
    // Only the app's own words change, and they are read at start.
    if (change.language) location.reload();
  }
  function addRelay(event: SubmitEvent): void {
    event.preventDefault();
    const addr = adding.trim();
    if (!addr || !prefs) return;
    adding = '';
    void patch({ relayAddrs: prefs.relayAddrs.includes(addr) ? prefs.relayAddrs : [...prefs.relayAddrs, addr] });
  }
  const sendLimitOptions = $derived.by(() => {
    const mbs = [...SEND_LIMITS_MB];
    const current = prefs?.sendLimitBytes;
    if (current && !mbs.includes(Math.round(current / MB))) mbs.push(Math.round(current / MB));
    return mbs.sort((a, b) => a - b);
  });
  async function forget(): Promise<void> {
    if (!await ask(t('web.forgetTitle'), t('web.forgetBody'), t('web.forget'), true)) return;
    const { forgetHere } = await import('$lib/host/forget');
    await forgetHere();
    location.replace(location.pathname);
  }
  const overCeiling = $derived(!!(prefs?.storageCeilingBytes && usage && usage.totalBytes > prefs.storageCeilingBytes));
</script>

<section class="page">
  <h1>{t('settings.title')}</h1>
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}

  <h2>{t('actions.profile')}</h2>
  <div class="profile">
    {#if photo}<img class="avatar" src={photo} alt="" />{:else}<span class="avatar initial" aria-hidden="true">{profile.name.slice(0, 1).toUpperCase() || '?'}</span>{/if}
    <div class="row">
      <input bind:this={picker} type="file" accept="image/*" hidden onchange={event => { const f = event.currentTarget.files?.[0]; if (f) void choosePhoto(f); event.currentTarget.value = ''; }} />
      <button class="button" type="button" onclick={() => picker?.click()}>{t('web.choosePhoto')}</button>
      {#if profile.avatarUri}<button class="button plain" type="button" onclick={() => saveProfile({ ...profile, avatarUri: null })}>{t('web.removePhoto')}</button>{/if}
    </div>
  </div>
  <form class="stack" onsubmit={event => { event.preventDefault(); void saveProfile(profile); }}>
    <label for="name">{t('profile.nameLabel')}</label>
    <input id="name" bind:value={profile.name} oninput={() => { saved = false; }} placeholder={t('profile.namePlaceholder')} />
    <p class="small muted">{t('profile.sharedNote')}</p>
    <button class="button" type="submit">{saved ? t('common.done') : t('common.save')}</button>
  </form>

  {#if prefs}
    <h2>{t('settings.appearance')}</h2>
    <div class="row" role="radiogroup" aria-label={t('settings.appearance')}>
      {#each ['system', 'light', 'dark'] as const as mode (mode)}
        <label><input type="radio" name="theme" checked={prefs.theme === mode} onchange={() => patch({ theme: mode })} /> {t(`settings.${mode}`)}</label>
      {/each}
    </div>

    <h2>{t('settings.language')}</h2>
    <select aria-label={t('settings.language')} value={prefs.language} onchange={event => patch({ language: event.currentTarget.value })}>
      {#each languages as code (code)}<option value={code}>{LANGUAGE_NAMES[code] ?? code}</option>{/each}
    </select>
    <p class="small muted">{t('settings.languageNote')}</p>

    <h2>{t('settings.sendLimit')}</h2>
    <select aria-label={t('settings.sendLimit')} value={prefs.sendLimitBytes === null ? 'none' : String(Math.round(prefs.sendLimitBytes / MB))}
      onchange={event => patch({ sendLimitBytes: event.currentTarget.value === 'none' ? null : Number(event.currentTarget.value) * MB })}>
      {#each sendLimitOptions as mb (mb)}<option value={String(mb)}>{mb} MB</option>{/each}
      <option value="none">{t('settings.noLimit')}</option>
    </select>
    <p class="small muted">{t('settings.sendLimitNote')}</p>

    <h2>{t('settings.storage')}</h2>
    {#if overCeiling}<p class="banner">{t('settings.overCeiling')}</p>{/if}
    {#if usage}
      <p>{sizeText(usage.totalBytes)}{prefs.storageCeilingBytes ? ` / ${sizeText(prefs.storageCeilingBytes)}` : ''}</p>
      <ul class="rows">
        {#each usage.byStrand as s (s.strandId)}<li><a href="#/s/{s.strandId}/media">{s.title}</a> <span class="small muted">{sizeText(s.bytes)}</span></li>{/each}
      </ul>
    {/if}
    <p class="small muted">{t('settings.ceilingNote')}</p>

    <h2>{t('relays.title')}</h2>
    {#if !prefs.relayAddrs.length}<p class="muted">{t('relays.none')}</p>{/if}
    <ul class="rows">
      {#each prefs.relayAddrs as relay (relay)}
        <li><code>{relay}</code> <button class="button plain" type="button" onclick={() => patch({ relayAddrs: prefs!.relayAddrs.filter(r => r !== relay) })}>{t('common.remove')}</button></li>
      {/each}
    </ul>
    <form class="stack" onsubmit={addRelay}>
      <label for="relay">{t('relays.add')}</label>
      <input id="relay" bind:value={adding} placeholder="/dns4/…/tcp/…/wss/p2p/…" />
      <button class="button" type="submit">{t('common.save')}</button>
    </form>
  {/if}

  <h2>{t('network.title')}</h2>
  <a class="button" href="#/machines">{t('web.myMachines')}</a>

  <h2>{t('web.forgetSection')}</h2>
  <p class="small muted">{t('web.forgetHint')}</p>
  <button class="button" type="button" onclick={forget}>{t('web.forget')}</button>
</section>

<style>
  .page { overflow-y: auto; }
  .stack { display: grid; gap: 0.4rem; }
  .row { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; }
  .rows { padding: 0; list-style: none; display: grid; gap: 0.3rem; }
  .profile { display: flex; gap: 1rem; align-items: center; }
  .avatar { width: 4rem; height: 4rem; border-radius: 50%; object-fit: cover; }
  .initial { display: grid; place-items: center; background: var(--surfaceAlt); font-size: 1.5rem; }
  select { font: inherit; }
  code { overflow-wrap: anywhere; font-size: 0.8rem; }
</style>
