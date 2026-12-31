<script lang="ts">
  // A relay offered by a link (mobile story 42): `#/relay/<address>`. It proposes and never applies:
  // the person reads what it costs and chooses. An address that names no exact machine is refused,
  // and so is one this page cannot reach (a plain ws:// address on a page served over https).
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import { t, errorWords } from '$lib/i18n';

  const model = app.model!;
  // The rest of the path: the router has already decoded it, so the address's own slashes are there.
  const addr = $derived(page.params.addr?.startsWith('/') ? page.params.addr : `/${page.params.addr ?? ''}`);
  const parts = $derived(addr.split('/').filter(Boolean));
  const host = $derived(parts.find((_, i) => ['dns4', 'dns6', 'dnsaddr', 'ip4', 'ip6'].includes(parts[i - 1] ?? '')) ?? null);
  /** The machine the address pins (`/p2p/<id>`): without one, nothing says which machine answers. */
  const peerId = $derived(parts.includes('p2p') ? parts[parts.lastIndexOf('p2p') + 1] ?? null : null);
  /** Plain WebSocket, which a page served over https may not open. */
  const insecure = $derived(location.protocol === 'https:' && /\/ws(\/|$)/.test(addr) && !/\/(wss|tls|webrtc-direct)(\/|$)/.test(addr));
  let problem = $state('');
  let busy = $state(false);

  async function accept(): Promise<void> {
    busy = true;
    const prefs = await model.prefs.get();
    if (!prefs.ok) { problem = errorWords(prefs.error); busy = false; return; }
    const next = prefs.value.relayAddrs.includes(addr) ? prefs.value.relayAddrs : [...prefs.value.relayAddrs, addr];
    const r = await model.prefs.set({ relayAddrs: next });
    if (!r.ok) { problem = errorWords(r.error); busy = false; return; }
    await goto('#/machines', { replaceState: true });
  }
</script>

<section class="page">
  {#if !peerId}
    <h1>{t('relay.badTitle')}</h1><p class="muted">{t('relay.badBody')}</p>
  {:else if insecure}
    <h1>{t('relay.badTitle')}</h1><p class="muted">{t('web.relayInsecure')}</p>
  {:else}
    <h1>{t('relay.title')}</h1>
    <p class="muted">{t('relay.lede')}</p>
    <p class="small">{t('relay.host')}: <strong>{host ?? '—'}</strong><br />{t('relay.peer')}: <code>{peerId}</code></p>
    <p>{t('relay.cost')}</p>
    <p class="small muted">{t('relay.costNote')}</p>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <div class="row">
      <button class="button primary" type="button" disabled={busy} onclick={accept}>{t('relay.accept')}</button>
      <a class="button plain" href="#/">{t('relay.decline')}</a>
    </div>
  {/if}
</section>

<style>
  .row { display: flex; gap: 0.5rem; }
  code { overflow-wrap: anywhere; }
</style>
