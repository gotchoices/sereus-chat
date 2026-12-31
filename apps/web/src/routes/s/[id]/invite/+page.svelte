<script lang="ts">
  // Add someone to a strand that can still grow (mobile story 05).
  import { page } from '$app/state';
  import InvitationMaker from '$lib/components/InvitationMaker.svelte';
  import { t } from '$lib/i18n';
</script>

<section class="page">
  <a class="small" href="#/s/{page.params.id}/info">‹ {t('common.back')}</a>
  <h1>{t('strand.addSomeone')}</h1>
  <InvitationMaker strandId={page.params.id} />
</section>
