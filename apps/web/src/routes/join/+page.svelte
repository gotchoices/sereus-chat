<script lang="ts">
  // Respond to an invitation (mobile story 03, web story 02): who invites, on what terms, then join.
  import type { InvitationPreview } from '@chat/core';
  import { goto } from '$app/navigation';
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';
  import { clearInvitation, pendingInvitation } from '$lib/invitation';

  const token = pendingInvitation();
  let preview = $state<InvitationPreview | null>(null);
  let problem = $state(token ? '' : t('join.none'));
  let joining = $state(false);

  $effect(() => {
    if (!token) return;
    void app.model!.invitations.inspect(token).then(result => {
      if (result.ok) preview = result.value;
      else problem = errorWords(result.error);
    });
  });

  const dead: Record<string, string> = { spent: 'accept.spent', expired: 'accept.expired', cancelled: 'accept.cancelled', invalid: 'accept.invalid' };

  async function accept(): Promise<void> {
    joining = true;
    const result = await app.model!.invitations.accept(token!);
    joining = false;
    if (!result.ok) { problem = errorWords(result.error); return; }
    clearInvitation();
    await goto(`#/s/${result.value.strandId}`, { replaceState: true });
  }

  function decline(): void {
    clearInvitation();
    void goto('#/', { replaceState: true });
  }
</script>

<section class="page">
  {#if preview && preview.status !== 'live'}
    <h1>{t(dead[preview.status] ?? 'accept.invalid')}</h1>
    <p class="muted">{t('accept.deadBody')}</p>
  {:else if preview}
    <h1>{preview.inviterName || t('accept.unattributed')} {t('accept.invitesYou')}</h1>
    <p>{t('accept.history')}</p>
    <p>{t(preview.grantsInviteRight ? 'accept.canInvite' : 'accept.cannotInvite')}</p>
    {#if joining}<p class="muted" role="status">{t('accept.joining')}</p>{/if}
    <div class="actions">
      <button class="button primary" type="button" onclick={accept} disabled={joining}>{t('accept.accept')}</button>
      <button class="button plain" type="button" onclick={decline} disabled={joining}>{t('accept.decline')}</button>
    </div>
    <p class="small muted">{t('accept.decliningNote')}</p>
  {:else if !problem}
    <p class="muted">{t('web.loading')}</p>
  {/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
</section>

<style>
  .actions { display: flex; gap: 0.5rem; }
</style>
