<script lang="ts">
  // Start a strand (mobile story 02): an invitation that founds it, with the phone's default terms
  // (private, one person, a week). The link is the main thing to hand over; the code can be scanned
  // from the screen (design/specs/web/screens/index.md).
  import { INVITATION_VALIDITY, type Invitation } from '@chat/core';
  import QRCode from 'qrcode';
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';

  const model = app.model!;
  let invitation = $state<Invitation | null>(null);
  let code = $state('');
  let problem = $state('');
  let making = $state(false);
  let copied = $state(false);

  model.invitations.prepare('private');

  async function make(): Promise<void> {
    making = true; problem = '';
    const result = await model.invitations.create({ visibility: 'private', grantsInviteRight: false, singleUse: true, validForMs: INVITATION_VALIDITY.week });
    making = false;
    if (!result.ok) { problem = errorWords(result.error); return; }
    invitation = result.value;
    code = await QRCode.toString(result.value.qrPayload, { type: 'svg', margin: 1 });
  }

  async function copy(): Promise<void> {
    await navigator.clipboard.writeText(invitation!.url);
    copied = true;
  }
</script>

<section class="page">
  <h1>{t('actions.newStrand')}</h1>
  {#if invitation}
    <div class="code">{@html code}</div>
    <label class="small muted" for="link">{t('invite.link')}</label>
    <input id="link" readonly value={invitation.url} onfocus={event => event.currentTarget.select()} />
    <div class="actions">
      <button class="button primary" type="button" onclick={copy}>{copied ? t('common.copied') : t('common.copy')}</button>
      {#if invitation.strandId}<a class="button plain" href="#/s/{invitation.strandId}">{t('common.done')}</a>{/if}
    </div>
    <p class="small muted">{t('invite.historyWarning')}</p>
  {:else}
    <button class="button primary" type="button" onclick={make} disabled={making}>{t('invite.generate')}</button>
  {/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
</section>

<style>
  .code { width: min(18rem, 100%); background: #fff; padding: 0.5rem; border-radius: 8px; }
  .actions { display: flex; gap: 0.5rem; }
</style>
