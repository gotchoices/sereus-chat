<script lang="ts">
  // Start a strand (mobile story 02): an invitation that founds it.
  import InvitationMaker from '$lib/components/InvitationMaker.svelte';
  import { t } from '$lib/i18n';
</script>

<section class="page">
  <h1>{t('actions.newStrand')}</h1>
  <InvitationMaker />
</section>
