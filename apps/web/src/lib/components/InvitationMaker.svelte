<script lang="ts">
  // An invitation (mobile stories 02, 05): into a new strand, or into `strandId`. The terms are the
  // phone's, with its defaults: a private strand, for one person, good for a week, and no right to add
  // or remove people. The link is the main thing to hand over; the code can be scanned from the screen.
  import { INVITATION_VALIDITY, type Invitation, type InvitationValidity } from '@chat/core';
  import QRCode from 'qrcode';
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';

  let { strandId }: { strandId?: string } = $props();
  const model = app.model!;
  let visibility = $state<'private' | 'public'>('private');
  let grantsInviteRight = $state(false);
  let singleUse = $state(true);
  let validity = $state<InvitationValidity>('week');
  let note = $state('');
  let invitation = $state<Invitation | null>(null);
  let code = $state('');
  let problem = $state('');
  let unreachable = $state(false);
  let making = $state(false);
  let copied = $state(false);

  // A new strand's kind is chosen here; its node starts getting ready meanwhile (`prepare`).
  $effect(() => { if (!strandId) model.invitations.prepare(visibility); });
  // An open strand's invitation is for anyone, and grants no rights: nobody can be removed there.
  $effect(() => { if (visibility === 'public') { singleUse = false; grantsInviteRight = false; } });

  async function make(): Promise<void> {
    making = true; problem = ''; unreachable = false;
    const result = await model.invitations.create({
      ...(strandId ? { strandId } : { visibility, ...(note.trim() ? { note: note.trim() } : {}) }),
      grantsInviteRight, singleUse, validForMs: INVITATION_VALIDITY[validity],
    });
    making = false;
    if (!result.ok) {
      // Nobody could answer it: the phone's two ways out (mobile story 42).
      if (result.error.kind === 'unreachable') unreachable = true;
      else problem = errorWords(result.error);
      return;
    }
    invitation = result.value;
    code = await QRCode.toString(result.value.qrPayload, { type: 'svg', margin: 1 });
  }

  async function copy(): Promise<void> {
    await navigator.clipboard.writeText(invitation!.url);
    copied = true;
  }
</script>

{#if invitation}
  <div class="code">{@html code}</div>
  <label class="small muted" for="link">{t('invite.link')}</label>
  <input id="link" readonly value={invitation.url} onfocus={event => event.currentTarget.select()} />
  <div class="actions">
    <button class="button primary" type="button" onclick={copy}>{copied ? t('common.copied') : t('common.copy')}</button>
    {#if invitation.strandId}<a class="button plain" href="#/s/{invitation.strandId}">{t('common.done')}</a>{/if}
  </div>
  <p class="small muted">{t('invite.historyWarning')}</p>
  {#if invitation.expiresAt}<p class="small muted">{t('invite.expires', undefined, { when: new Date(invitation.expiresAt).toLocaleString() })}</p>{/if}
{:else}
  <form class="terms" onsubmit={event => { event.preventDefault(); void make(); }}>
    {#if !strandId}
      <fieldset>
        <legend>{t('invite.kind')}</legend>
        <label><input type="radio" bind:group={visibility} value="private" /> {t('invite.private')} <span class="small muted">{t('invite.privateBody')}</span></label>
        <label><input type="radio" bind:group={visibility} value="public" /> {t('invite.public')} <span class="small muted">{t('invite.publicBody')}</span></label>
      </fieldset>
    {/if}
    {#if visibility === 'private'}
      <fieldset>
        <legend>{t('invite.whoCanUse')}</legend>
        <label><input type="radio" bind:group={singleUse} value={true} /> {t('invite.forOne')} <span class="small muted">{t('invite.forOneBody')}</span></label>
        <label><input type="radio" bind:group={singleUse} value={false} /> {t('invite.forAnyone')} <span class="small muted">{t('invite.forAnyoneBody')}</span></label>
      </fieldset>
      <fieldset>
        <legend>{t('invite.rights')}</legend>
        <label><input type="checkbox" bind:checked={grantsInviteRight} /> {t('invite.canInviteOn')}</label>
        {#if grantsInviteRight}<p class="small muted">{t(singleUse ? 'invite.rightsBody' : 'invite.anyoneAndRights')}</p>{/if}
      </fieldset>
    {/if}
    <label>{t('invite.goodForLabel')}
      <select bind:value={validity}>
        <option value="day">{t('invite.validDay')}</option>
        <option value="week">{t('invite.validWeek')}</option>
        <option value="month">{t('invite.validMonth')}</option>
      </select>
    </label>
    {#if !strandId}
      <label>{t('invite.noteLabel')}<input bind:value={note} placeholder={t('invite.notePlaceholder')} maxlength="500" /></label>
      <p class="small muted">{t('invite.noteHint')}</p>
    {/if}
    <button class="button primary" type="submit" disabled={making}>{making ? t('invite.working') : t('invite.generate')}</button>
  </form>
{/if}
{#if problem}<p class="error" role="alert">{problem}</p>{/if}
{#if unreachable}
  <div class="ways">
    <h2>{t('invite.unreachableWays')}</h2>
    <p><strong>{t('invite.wayBorrow')}</strong> {t('invite.wayBorrowBody')}</p>
    <p><strong>{t('invite.wayOwn')}</strong> {t('invite.wayOwnBody')}</p>
    <a class="button" href="#/settings">{t('invite.relaySlowManage')}</a>
  </div>
{/if}

<style>
  .code { width: min(18rem, 100%); background: #fff; padding: 0.5rem; border-radius: 8px; }
  .actions { display: flex; gap: 0.5rem; }
  .terms { display: grid; gap: 0.75rem; }
  fieldset { border: 1px solid var(--border); border-radius: 8px; display: grid; gap: 0.4rem; }
  fieldset label { display: block; }
  select { font: inherit; margin-left: 0.5rem; }
  .ways { display: grid; gap: 0.5rem; }
</style>
