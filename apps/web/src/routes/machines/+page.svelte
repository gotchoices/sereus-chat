<script lang="ts">
  // The person's own machines (mobile story 42; web story 01), as the phone's My network shows them:
  // which machines act for them and how each is doing, adding one (a server that shows a code, or a
  // browser or computer, which takes a code from here), removing one, and the owner key to back up.
  import { cadronPresence, shortPeerId, suggestedName, type CadreMachine, type CadreStatus, type CadronPreferences, type NodeCodePreview } from '@chat/core';
  import QRCode from 'qrcode';
  import { app } from '$lib/app.svelte';
  import { ask } from '$lib/ask.svelte';
  import Notices from '$lib/components/Notices.svelte';
  import { t, errorWords } from '$lib/i18n';

  const model = app.model!;
  let status = $state<CadreStatus | null>(null);
  let prefs = $state<CadronPreferences | null>(null);
  let problem = $state('');
  let notice = $state('');
  let adding = $state<'choose' | 'server' | 'browser' | null>(null);
  let serverCode = $state('');
  let preview = $state<NodeCodePreview | null>(null);
  let claiming = $state(false);
  let machineCode = $state<{ text: string; link: string; qr: string } | null>(null);
  let ownerKey = $state<string | null>(null);
  let naming = $state<{ peerId: string; name: string } | null>(null);

  async function load(): Promise<void> {
    const r = await model.cadre.status();
    if (r.ok) { status = r.value; problem = ''; } else problem = errorWords(r.error);
    prefs = await model.cadrons.preferences();
  }
  $effect(() => { void load(); return model.changes.cadre(() => void load()); });

  const label = (m: { peerId: string; addresses: readonly string[]; name?: string | null }) =>
    m.name || prefs?.names[m.peerId] || (suggestedName(m) ? `${suggestedName(m)} (${shortPeerId(m.peerId)})` : `${t('network.machine')} ${shortPeerId(m.peerId)}`);
  const presence = (m: CadreMachine) => t(`network.presence.${cadronPresence(m)}`);

  async function review(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const read = await model.cadre.inspectNodeCode(serverCode);
    if (!read.ok) { problem = errorWords(read.error); return; }
    preview = read.value;
  }
  async function claim(): Promise<void> {
    const p = preview!;
    claiming = true; problem = '';
    const result = await model.cadre.claimNode(serverCode);
    claiming = false;
    if (!result.ok) { problem = errorWords(result.error); return; }
    // Named after its host straight away; the person can change it.
    const host = suggestedName(p);
    if (host) await model.cadrons.setPreferences({ names: { ...(prefs?.names ?? {}), [p.peerId]: host } });
    notice = t('network.added', undefined, { name: host ?? shortPeerId(p.peerId) });
    adding = null; preview = null; serverCode = '';
    await load();
  }
  async function makeCode(): Promise<void> {
    adding = 'browser'; problem = '';
    try {
      const { makeMachineCode } = await import('$lib/machines');
      const made = await makeMachineCode();
      machineCode = { ...made, qr: await QRCode.toString(made.link, { type: 'svg', margin: 1 }) };
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  async function remove(m: CadreMachine): Promise<void> {
    const plan = await model.cadre.planRemoval(m.peerId);
    if (plan.ok && plan.value.refusal) { problem = t(plan.value.refusal === 'self' ? 'network.refusedSelf' : 'network.refusedNoOwner'); return; }
    const also = plan.ok ? [plan.value.invitations ? t('network.alsoInvitations', undefined, { n: plan.value.invitations }) : '', plan.value.closedStrands.length ? t('network.alsoStrands', undefined, { n: plan.value.closedStrands.length }) : ''].filter(Boolean).join(' ') : '';
    if (!await ask(t('network.removeTitle'), `${t('network.removeBody')} ${also}`, t('common.remove'), true)) return;
    const result = await model.cadre.removeMachine(m.peerId);
    if (!result.ok) problem = errorWords(result.error); else notice = t('network.removed');
    await load();
  }
  async function saveName(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const n = naming!;
    naming = null;
    const names = { ...(prefs?.names ?? {}) };
    if (n.name.trim()) names[n.peerId] = n.name.trim(); else delete names[n.peerId];
    const r = await model.cadrons.setPreferences({ names });
    if (!r.ok) problem = errorWords(r.error);
    await load();
  }
  async function togglePreferred(m: CadreMachine): Promise<void> {
    const preferred = prefs?.preferred ?? [];
    const r = await model.cadrons.setPreferences({ preferred: preferred.includes(m.peerId) ? preferred.filter(id => id !== m.peerId) : [...preferred, m.peerId] });
    if (!r.ok) problem = errorWords(r.error);
    await load();
  }
  async function backUp(): Promise<void> {
    if (!await ask(t('network.backUpTitle'), t('network.backUpBody'), t('network.show'))) return;
    const r = await model.cadre.exportOwnerKey();
    if (r.ok) ownerKey = r.value; else problem = errorWords(r.error);
  }
</script>

<section class="page">
  <a class="small" href="#/settings">‹ {t('common.back')}</a>
  <h1>{t('network.title')}</h1>
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if !status}<p class="muted">{t('web.loading')}</p>{:else}
    <p class="small muted">{status.running ? t('network.running') : t('network.stopped')} · {status.ownerEnrolled ? t('network.owner') : t('network.noOwner')}</p>

    <h2>{t('network.machines', undefined, { n: status.machines.length })}</h2>
    <ul class="rows">
      {#each status.machines as m (m.peerId)}
        <li data-machine={m.peerId}>
          <div class="machine">
            <span>{m.thisDevice ? t('network.thisDevice') : label(m)}</span>
            <span class="small muted">{[m.thisDevice ? null : presence(m), m.alwaysOn ? t('network.alwaysOn') : null, m.trusted === false ? t('network.notVerified') : null].filter(Boolean).join(' · ')}</span>
          </div>
          {#if !m.thisDevice}
            <button class="button plain small" type="button" aria-pressed={prefs?.preferred.includes(m.peerId) ?? false} title={t('network.preferred')} onclick={() => togglePreferred(m)}>{prefs?.preferred.includes(m.peerId) ? '★' : '☆'}</button>
            <button class="button plain small" type="button" onclick={() => { naming = { peerId: m.peerId, name: prefs?.names[m.peerId] ?? '' }; }}>{t('drive.rename')}</button>
            {#if status.ownerEnrolled}<button class="button plain small" type="button" onclick={() => remove(m)}>{t('common.remove')}</button>{/if}
          {/if}
        </li>
      {/each}
    </ul>
    {#if status.machines.length <= 1}<p class="small muted">{t('network.onlyThis')}</p>{/if}
    {#if naming}
      <form class="stack" onsubmit={saveName}>
        <label for="machine-name">{t('drive.name')}</label>
        <input id="machine-name" bind:value={naming.name} />
        <div class="row"><button class="button primary" type="submit">{t('common.save')}</button><button class="button plain" type="button" onclick={() => { naming = null; }}>{t('common.cancel')}</button></div>
      </form>
    {/if}

    {#if status.ownerEnrolled}
      {#if !adding}
        <button class="button primary" type="button" onclick={() => { adding = 'choose'; notice = ''; }}>{t('network.add')}</button>
      {:else if adding === 'choose'}
        <div class="row">
          <button class="button" type="button" onclick={() => { adding = 'server'; }}>{t('network.addServer')}</button>
          <button class="button" type="button" onclick={makeCode}>{t('network.addBrowser')}</button>
          <button class="button plain" type="button" onclick={() => { adding = null; }}>{t('common.cancel')}</button>
        </div>
      {:else if adding === 'server'}
        {#if preview}
          <p>{t('network.confirm', undefined, { name: suggestedName(preview) ?? shortPeerId(preview.peerId) })} {t(preview.reach === 'home-network' ? 'network.homeNetwork' : 'network.anywhere')}</p>
          <div class="row">
            <button class="button primary" type="button" disabled={claiming} onclick={claim}>{claiming ? t('network.adding') : t('network.addIt')}</button>
            <button class="button plain" type="button" onclick={() => { preview = null; }}>{t('common.cancel')}</button>
          </div>
        {:else}
          <form class="stack" onsubmit={review}>
            <label for="server-code">{t('network.serverCode')}</label>
            <textarea id="server-code" bind:value={serverCode} rows="3" autocomplete="off" spellcheck="false"></textarea>
            <div class="row"><button class="button primary" type="submit">{t('common.continue')}</button><button class="button plain" type="button" onclick={() => { adding = null; }}>{t('common.cancel')}</button></div>
          </form>
        {/if}
      {:else if adding === 'browser'}
        <p class="small muted">{t('machines.anotherBody')}</p>
        {#if machineCode}
          <p class="small">{t('machines.keepSafe')}</p>
          <div class="code">{@html machineCode.qr}</div>
          <p class="small muted">{t('machines.scanOrPaste')}</p>
          <textarea id="machine-code" readonly rows="4" onfocus={event => event.currentTarget.select()}>{machineCode.text}</textarea>
        {:else}<p class="muted">{t('web.loading')}</p>{/if}
        <button class="button plain" type="button" onclick={() => { adding = null; machineCode = null; }}>{t('common.done')}</button>
      {/if}
    {/if}

    <Notices />

    <h2>{t('network.ownerKey')}</h2>
    {#if status.ownerEnrolled && status.ownerFingerprint}
      <p><code>{status.ownerFingerprint}</code></p>
      <p class="small muted">{t('network.ownerHint')}</p>
      {#if ownerKey}
        <p class="small">{t('network.exportHint')}</p>
        <textarea readonly rows="3" onfocus={event => event.currentTarget.select()}>{ownerKey}</textarea>
      {:else}<button class="button" type="button" onclick={backUp}>{t('network.backUp')}</button>{/if}
    {:else}<p class="small muted">{t('network.ownerNotReady')}</p>{/if}
    <p class="small muted">{t('network.networkId')}: <code>{status.partyId ?? '—'}</code></p>
  {/if}
</section>

<style>
  .page { overflow-y: auto; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
  .rows li { display: flex; align-items: center; gap: 0.3rem; background: var(--surfaceAlt); border-radius: 8px; padding: 0.4rem 0.6rem; }
  .machine { flex: 1; display: grid; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .stack { display: grid; gap: 0.4rem; }
  .code { width: min(16rem, 100%); background: #fff; padding: 0.5rem; border-radius: 8px; }
  code { overflow-wrap: anywhere; }
</style>
