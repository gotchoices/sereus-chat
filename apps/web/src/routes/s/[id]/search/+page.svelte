<script lang="ts">
  import { page } from '$app/state';
  import SearchView from '$lib/components/SearchView.svelte';
</script>

<SearchView strandId={page.params.id} />
