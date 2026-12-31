<script lang="ts">
  // A strand's shared drive (mobile story 23): folders and files kept apart from the conversation, the
  // same for everyone in the strand. Files come from the computer and are saved back to it.
  import type { DriveFile, DriveFolder, DriveListing, KeepFor } from '@chat/core';
  import { page } from '$app/state';
  import { app } from '$lib/app.svelte';
  import { ask } from '$lib/ask.svelte';
  import { sizeText } from '$lib/attachments';
  import { objectUrl, pickedUri } from '$lib/host/files';
  import { followStrand } from '$lib/follow';
  import { t, errorWords } from '$lib/i18n';

  const model = app.model!;
  const strandId = $derived(page.params.id!);
  const folderId = $derived(page.params.folder ?? null);
  let listing = $state<DriveListing | null>(null);
  let problem = $state('');
  let busy = $state('');
  let keepFor = $state<KeepFor>('month');
  let newFolder = $state<{ name: string; onlyMe: boolean } | null>(null);
  let renaming = $state<{ kind: 'folder' | 'file'; id: string; was: string; name: string } | null>(null);
  let picker = $state<HTMLInputElement | null>(null);
  const keeps: KeepFor[] = ['day', 'week', 'month', 'year'];

  async function load(): Promise<void> {
    const r = await model.drive.list(strandId, folderId);
    if (r.ok) { listing = r.value; problem = ''; } else problem = errorWords(r.error);
  }
  $effect(() => { void folderId; void load(); return followStrand(strandId, () => void load()); });

  const report = (r: { ok: boolean; error?: { kind: string; message: string } }) => { if (!r.ok && r.error) problem = errorWords(r.error); return r.ok; };
  const folderHref = (id: string | null) => `#/s/${strandId}/drive${id ? `/${id}` : ''}`;

  async function addFiles(files: Iterable<File>): Promise<void> {
    const list = [...files];
    busy = t('drive.adding', undefined, { n: list.length });
    for (const file of list) {
      if (!report(await model.drive.addFile(strandId, folderId, { uri: pickedUri(file), name: file.name, mimeType: file.type || undefined, keepFor }))) break;
    }
    busy = '';
    await load();
  }
  async function makeFolder(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const made = newFolder!;
    if (!made.name.trim()) return;
    newFolder = null;
    if (report(await model.drive.addFolder(strandId, folderId, made.name.trim(), { addPolicy: made.onlyMe ? 'creator' : 'anyone' }))) await load();
  }
  async function open(file: DriveFile): Promise<void> {
    const r = await model.drive.open(strandId, file.id);
    if (!r.ok) { problem = r.error.reason === 'still-arriving' ? t('drive.stillArriving') : errorWords(r.error); return; }
    const url = await objectUrl(r.value.uri);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url; a.download = file.name; a.click();
  }
  const rename = (kind: 'folder' | 'file', item: DriveFolder | DriveFile) => { renaming = { kind, id: item.id, was: item.name, name: item.name }; };
  async function saveName(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const r = renaming!;
    renaming = null;
    if (r.name.trim() && r.name.trim() !== r.was && report(await model.drive.rename(strandId, r.kind, r.id, r.name.trim()))) await load();
  }
  async function remove(kind: 'folder' | 'file', item: DriveFolder | DriveFile): Promise<void> {
    if (!await ask(`${t('drive.remove')} ${item.name}?`, t('drive.removeNote'), t('drive.remove'), true)) return;
    if (report(await model.drive.remove(strandId, kind, item.id))) await load();
  }
  async function keepLonger(file: DriveFile, longer: KeepFor): Promise<void> {
    if (report(await model.drive.keep(strandId, file.id, longer))) await load();
  }
</script>

<section class="page" aria-label={t('drive.title')} ondragover={event => event.preventDefault()} ondrop={event => { event.preventDefault(); if (event.dataTransfer?.files.length) void addFiles(event.dataTransfer.files); }}>
  <a class="small" href={folderId ? folderHref(listing?.folder?.parentId ?? null) : `#/s/${strandId}/info`}>‹ {t('common.back')}</a>
  <h1>{listing?.folder?.name ?? t('drive.title')}</h1>
  {#if listing?.path.length || listing?.folder}
    <nav class="small" aria-label={t('drive.title')}>
      <a href={folderHref(null)}>{t('drive.top')}</a>{#each listing.path as f (f.id)} / <a href={folderHref(f.id)}>{f.name}</a>{/each}
    </nav>
  {/if}
  {#if listing?.folder?.addPolicy === 'creator' && !listing.folder.mine}<p class="small muted">{t('drive.creatorOnly', undefined, { name: listing.folder.createdByName })}</p>{/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {#if busy}<p class="muted" role="status">{busy}</p>{/if}

  {#if listing?.canAdd}
    <div class="row">
      <input bind:this={picker} type="file" multiple hidden data-testid="drive-input" onchange={event => { void addFiles(event.currentTarget.files ?? []); event.currentTarget.value = ''; }} />
      <button class="button primary" type="button" onclick={() => picker?.click()}>{t('drive.addFiles')}</button>
      <label class="small">{t('drive.keepFor')}
        <select bind:value={keepFor}>{#each keeps as k (k)}<option value={k}>{t(`drive.keep.${k}`)}</option>{/each}</select>
      </label>
      <button class="button" type="button" onclick={() => { newFolder = { name: '', onlyMe: false }; }}>{t('drive.newFolder')}</button>
    </div>
  {/if}
  {#if newFolder}
    <form class="stack" onsubmit={makeFolder}>
      <label for="folder-name">{t('drive.folderName')}</label>
      <input id="folder-name" bind:value={newFolder.name} />
      <label><input type="checkbox" bind:checked={newFolder.onlyMe} /> {t('drive.onlyMeAdds')}</label>
      <p class="small muted">{t('drive.folderNote')}</p>
      <div class="row"><button class="button primary" type="submit">{t('drive.add')}</button><button class="button plain" type="button" onclick={() => { newFolder = null; }}>{t('common.cancel')}</button></div>
    </form>
  {/if}

  {#if renaming}
    <form class="stack" onsubmit={saveName}>
      <label for="rename">{t('drive.rename')} {renaming.was}</label>
      <input id="rename" bind:value={renaming.name} />
      <div class="row"><button class="button primary" type="submit">{t('common.save')}</button><button class="button plain" type="button" onclick={() => { renaming = null; }}>{t('common.cancel')}</button></div>
    </form>
  {/if}
  {#if listing && !listing.folders.length && !listing.files.length}
    {#if listing.folder}<p class="muted">{t('drive.emptyFolder')}</p>{:else}<h2>{t('drive.emptyTitle')}</h2><p class="muted">{t('drive.empty')}</p>{/if}
  {/if}
  <ul class="rows">
    {#each listing?.folders ?? [] as folder (folder.id)}
      <li>
        <a class="item" href={folderHref(folder.id)}>📁 {folder.name}<span class="small muted">{t('drive.by', undefined, { name: folder.mine ? t('drive.you') : folder.createdByName })}</span></a>
        {#if folder.mine}
          <button class="button plain small" type="button" onclick={() => rename('folder', folder)}>{t('drive.rename')}</button>
          <button class="button plain small" type="button" onclick={() => remove('folder', folder)}>{t('drive.remove')}</button>
        {/if}
      </li>
    {/each}
    {#each listing?.files ?? [] as file (file.id)}
      <li data-file={file.name}>
        <button class="item" type="button" onclick={() => open(file)}>
          {file.name} <span class="small muted">{file.fingerprint}</span>
          <span class="small muted">{sizeText(file.size)} · {t('drive.by', undefined, { name: file.mine ? t('drive.you') : file.addedByName })} · {t('drive.keptUntil', undefined, { date: new Date(file.expiresAt).toLocaleDateString() })}</span>
        </button>
        <select class="small" aria-label={t('drive.keepLonger')} onchange={event => { void keepLonger(file, event.currentTarget.value as KeepFor); event.currentTarget.value = ''; }}>
          <option value="">{t('drive.keepLonger')}</option>{#each keeps as k (k)}<option value={k}>{t(`drive.keep.${k}`)}</option>{/each}
        </select>
        {#if file.mine}
          <button class="button plain small" type="button" onclick={() => rename('file', file)}>{t('drive.rename')}</button>
          <button class="button plain small" type="button" onclick={() => remove('file', file)}>{t('drive.remove')}</button>
        {/if}
      </li>
    {/each}
  </ul>
  <p class="small muted">{t('drive.keepLongerNote')}</p>
</section>

<style>
  .page { overflow-y: auto; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
  .rows li { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
  .item { flex: 1; display: grid; text-align: left; font: inherit; color: inherit; text-decoration: none; background: var(--surfaceAlt); border: 0; border-radius: 8px; padding: 0.5rem 0.75rem; cursor: pointer; min-width: 12rem; }
  .stack { display: grid; gap: 0.4rem; }
  select { font: inherit; }
</style>
