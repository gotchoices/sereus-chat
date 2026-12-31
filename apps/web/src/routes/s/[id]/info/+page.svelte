<script lang="ts">
  // Who is in a strand, what it is, and what the person can do about it (mobile stories 05, 30, 31,
  // 33), as the phone's StrandDetail. A member is not an address: there is no "message them" here.
  import type { Invitation, Member, StrandState } from '@chat/core';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import { ask } from '$lib/ask.svelte';
  import { t, errorWords } from '$lib/i18n';
  import { followStrand } from '$lib/follow';
  import { statusLabel, statusSentence } from '$lib/strand-status';

  const model = app.model!;
  const strandId = $derived(page.params.id!);
  let strand = $state<StrandState | null>(null);
  let members = $state<Member[]>([]);
  let mediaCount = $state(0);
  let invites = $state<Invitation[]>([]);
  let muted = $state<'none' | 'soft' | 'hard'>('none');
  let archived = $state(false);
  let note = $state<string | null>(null);
  let problem = $state('');
  /** The member whose actions are open, and the private name or note being edited. */
  let menuFor = $state<string | null>(null);
  let naming = $state<{ member: Member; text: string; everywhere: boolean; others: number; used: string[] } | null>(null);
  let noting = $state<string | null>(null);

  async function load(): Promise<void> {
    const id = strandId;
    const [s, m] = await Promise.all([model.strands.state(id), model.members.list(id)]);
    if (s.ok && m.ok) {
      strand = s.value;
      // Me first, then those who can add and remove, then everyone else.
      members = [...m.value].sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.isManager) - Number(a.isManager) || a.name.localeCompare(b.name));
      problem = '';
    } else problem = errorWords(!s.ok ? s.error : !m.ok ? m.error : { kind: 'unexpected', message: '' });
    void model.media.list(id).then(r => { if (r.ok) mediaCount = r.value.length; });
    void model.invitations.listOutstanding().then(r => { if (r.ok) invites = r.value.filter(i => i.strandId === id && i.direction !== 'incoming'); });
    // This browser's own settings: never a reason to fail the page.
    void model.strands.settings(id).then(r => { if (r.ok) { muted = r.value.muted; archived = r.value.archived; } });
    void model.strands.note(id).then(r => { if (r.ok) note = r.value; });
  }
  $effect(() => { void load(); return followStrand(strandId, () => void load()); });

  const report = <T,>(r: { ok: true; value: T } | { ok: false; error: { kind: string; message: string } }) => { if (!r.ok) problem = errorWords(r.error); return r.ok; };
  const nobodyElse = $derived(members.length > 0 && members.every(m => m.isMe));
  /** Invitations exist only for a strand that can still grow: private and not settled (story 05). */
  const canGrow = $derived(!!strand && strand.visibility === 'private' && !strand.settled);

  async function openNaming(member: Member): Promise<void> {
    menuFor = null;
    const used = await model.members.nicknames();
    const uses = member.nickname ? await model.members.nicknameUses(member.nickname) : null;
    naming = { member, text: member.nickname ?? '', everywhere: false, others: uses?.ok ? Math.max(0, uses.value - 1) : 0, used: used.ok ? used.value : [] };
  }
  async function saveNaming(name: string | null): Promise<void> {
    const n = naming!;
    naming = null;
    if (report(await model.members.setNickname(strandId, n.member.id, name?.trim() || null, { everywhere: n.everywhere }))) await load();
  }
  async function remove(member: Member): Promise<void> {
    menuFor = null;
    if (!await ask(t('strand.removeTitle', undefined, { name: member.name }), t('strand.removeBody'), t('strand.removeConfirm'), true)) return;
    if (report(await model.members.remove(strandId, member.id))) await load();
  }
  async function saveNote(text: string | null): Promise<void> {
    noting = null;
    if (report(await model.strands.setNote(strandId, text))) note = text?.trim() || null;
  }
  async function forgetInvitation(inv: Invitation): Promise<void> {
    if (!await ask(t('strand.invitationTitle'), t('invite.forgetNote'), t('invite.forget'), true)) return;
    await model.invitations.cancel(inv.id);
    await load();
  }

  async function cycleMute(): Promise<void> {
    const was = muted;
    muted = muted === 'none' ? 'soft' : muted === 'soft' ? 'hard' : 'none';
    if (!report(await model.strands.setMuted(strandId, muted))) muted = was;
  }
  async function toggleHidden(): Promise<void> {
    archived = !archived;
    if (!report(await model.strands.setArchived(strandId, archived))) archived = !archived;
  }

  /** Leave; if this browser still holds messages here it has not sent, ask before withdrawing them. */
  async function leave(keepIdentity: boolean): Promise<void> {
    const r = await model.strands.leave(strandId, { keepIdentity });
    if (r.ok) { await goto('#/', { replaceState: true }); return; }
    if (r.error.kind !== 'unsent-messages') { problem = errorWords(r.error); return; }
    const box = await model.messages.outbox(strandId);
    const n = box.ok ? box.value.waiting : 1;
    if (!await ask(t('chat.leaveUnsent.title'), t('chat.leaveUnsent.body', undefined, { n }), t('chat.leaveUnsent.confirm'), true)) return;
    const again = await model.strands.leave(strandId, { keepIdentity, discardUnsent: true });
    if (again.ok) await goto('#/', { replaceState: true });
    else problem = errorWords(again.error);
  }
  async function confirmLeave(): Promise<void> {
    if (await ask(t('strand.leaveTitle'), t('strand.leaveBody'), t('actions.leave'), true)) await leave(true);
  }
  async function confirmForget(): Promise<void> {
    if (!await ask(t('strand.forgetTitle'), t('strand.forgetBody'), t('common.continue'), true)) return;
    if (await ask(t('strand.forgetConfirm'), undefined, t('strand.forgetIt'), true)) await leave(false);
  }
  async function confirmResign(): Promise<void> {
    const others = (strand?.managerCount ?? 1) - 1;
    if (!await ask(t('strand.resignTitle'), t(others > 0 ? 'strand.resignExposed' : 'strand.resignFinal'), t('strand.resignConfirm'), true)) return;
    if (report(await model.members.resignManager(strandId))) await load();
  }
</script>

<section class="page">
  <a class="small" href="#/s/{strandId}">‹ {t('common.back')}</a>
  {#if problem}<p class="error" role="alert">{problem} <button class="button plain" type="button" onclick={load}>{t('common.retry')}</button></p>{/if}

  <h2>{t('strand.whatThisIs')}</h2>
  {#if strand}<p><strong>{statusLabel(strand)}</strong> — {statusSentence(strand)}</p>{:else if !problem}<p class="muted">{t('web.loading')}</p>{/if}

  <h2>{t('strand.noteSection')}</h2>
  {#if noting !== null}
    <form class="stack" onsubmit={event => { event.preventDefault(); void saveNote(noting); }}>
      <label for="note">{t('strand.noteTitle')}</label>
      <textarea id="note" bind:value={noting} maxlength="500" rows="3" placeholder={t('strand.notePlaceholder')}></textarea>
      <p class="small muted">{t('strand.noteNote')}</p>
      <div class="row">
        <button class="button primary" type="submit">{t('strand.nicknameSave')}</button>
        {#if note}<button class="button" type="button" onclick={() => saveNote(null)}>{t('strand.noteRemove')}</button>{/if}
        <button class="button plain" type="button" onclick={() => { noting = null; }}>{t('common.cancel')}</button>
      </div>
    </form>
  {:else}
    <button class="row-button" type="button" onclick={() => { noting = note ?? ''; }}>
      <span>{note ?? t('strand.noteAdd')}</span><span class="small muted">{t('strand.noteOnlyYou')}</span>
    </button>
  {/if}

  <h2>{t('strand.members')}</h2>
  <ul class="rows">
    {#each members as member (member.id)}
      <li>
        <button class="row-button" type="button" disabled={member.isMe} data-member={member.id}
          onclick={() => { menuFor = menuFor === member.id ? null : member.id; }}>
          <span>{member.name}</span>
          <span class="small muted">{[member.isMe ? t('strand.you') : null, member.nickname ? t('strand.nicknameOwn', undefined, { name: member.ownName }) : null, member.isManager ? t('strand.manager') : null].filter(Boolean).join(' · ')}</span>
        </button>
        {#if menuFor === member.id}
          <div class="menu" role="menu">
            <a role="menuitem" href="#/new">{t('strand.startStrand')}</a>
            <button role="menuitem" type="button" onclick={() => openNaming(member)}>{t(member.nickname ? 'strand.nicknameChange' : 'strand.nickname')}</button>
            {#if strand?.canIManage}<button role="menuitem" type="button" class="danger" onclick={() => remove(member)}>{t('strand.remove')}</button>{/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if nobodyElse}<p class="small muted">{t('strand.nobodyYet')}</p>{/if}

  {#if naming}
    <form class="stack" onsubmit={event => { event.preventDefault(); void saveNaming(naming!.text); }}>
      <label for="nickname">{t('strand.nicknameTitle', undefined, { name: naming.member.ownName })}</label>
      <input id="nickname" bind:value={naming.text} placeholder={t('strand.nicknamePlaceholder')} list="used-names" />
      <datalist id="used-names">{#each naming.used as used (used)}<option value={used}></option>{/each}</datalist>
      <p class="small muted">{t('strand.nicknameNote', undefined, { name: naming.member.ownName })}</p>
      {#if naming.member.nickname && naming.others > 0}
        <label><input type="checkbox" bind:checked={naming.everywhere} /> {t('strand.nicknameEverywhere', undefined, { n: naming.others, name: naming.member.nickname })}</label>
      {/if}
      <div class="row">
        <button class="button primary" type="submit">{t('strand.nicknameSave')}</button>
        {#if naming.member.nickname}<button class="button" type="button" onclick={() => saveNaming(null)}>{t('strand.nicknameRemove')}</button>{/if}
        <button class="button plain" type="button" onclick={() => { naming = null; }}>{t('common.cancel')}</button>
      </div>
    </form>
  {/if}

  {#if canGrow}
    <h2>{t('strand.invitationsOut', undefined, { n: invites.length })}</h2>
    <ul class="rows">
      {#each invites as inv (inv.id)}
        <li class="invite">
          <span>{t('strand.invitationTitle')}{inv.expiresAt ? ` · ${t('invite.expires', undefined, { when: new Date(inv.expiresAt).toLocaleDateString() })}` : ''}</span>
          <button class="button plain" type="button" onclick={() => navigator.clipboard.writeText(inv.url)}>{t('common.copy')}</button>
          <button class="button plain" type="button" onclick={() => forgetInvitation(inv)}>{t('invite.forget')}</button>
        </li>
      {/each}
    </ul>
    {#if strand?.canIManage}<a class="button" href="#/s/{strandId}/invite">{t('strand.makeInvitation')}</a>{/if}
    <p class="small muted">{t('strand.othersInvitations')}</p>
  {/if}

  <h2>{t('strand.sharedHere')}</h2>
  <a class="row-button" href="#/s/{strandId}/media"><span>{t('strand.mediaCount', undefined, { n: mediaCount })}</span></a>
  <a class="row-button" href="#/s/{strandId}/drive"><span>{t('strand.drive')}</span><span class="small muted">{t('strand.driveHint')}</span></a>

  <h2>{t('strand.thisConversation')}</h2>
  <button class="row-button" type="button" onclick={cycleMute}>
    <span>{t('actions.mute')}</span>
    <span class="small muted">{muted === 'soft' ? t('strand.muteSoftOn') : muted === 'hard' ? t('strand.muteHardOn') : t('strand.muteHint')}</span>
  </button>
  <button class="row-button" type="button" onclick={toggleHidden}>
    <span>{archived ? t('actions.unhide') : t('actions.hide')}</span><span class="small muted">{t('strand.hideHint')}</span>
  </button>
  <button class="row-button" type="button" onclick={confirmLeave}><span>{t('actions.leave')}</span></button>
  <button class="row-button" type="button" onclick={confirmForget}><span>{t('strand.forget')}</span></button>

  {#if strand?.canIManage}
    <h2>{t('strand.managing')}</h2>
    <button class="row-button" type="button" onclick={confirmResign}><span>{t('strand.resign')}</span></button>
  {/if}

  <p class="small muted">{t('strand.noDelete')}</p>
</section>

<style>
  .page { overflow-y: auto; }
  h2 { margin-top: 0.5rem; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; }
  .rows li { position: relative; }
  .row-button { display: grid; gap: 0.1rem; width: 100%; text-align: left; font: inherit; color: inherit; text-decoration: none;
    background: var(--surfaceAlt); border: 0; border-radius: 8px; padding: 0.55rem 0.75rem; cursor: pointer; }
  .row-button:disabled { cursor: default; }
  .menu { display: grid; margin-top: 0.25rem; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .menu a, .menu button { font: inherit; text-align: left; padding: 0.45rem 0.9rem; background: none; border: 0; color: inherit; cursor: pointer; text-decoration: none; }
  .menu .danger { color: var(--danger); }
  .invite { display: flex; align-items: center; gap: 0.5rem; }
  .invite span { flex: 1; }
  .stack { display: grid; gap: 0.4rem; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; }
</style>
