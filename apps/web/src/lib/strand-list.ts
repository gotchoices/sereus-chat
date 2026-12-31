/** The one strand-list store, shared by the list beside a strand and the strand's own header. */
import { strandListStore, type Loader, type StrandList } from '@chat/core';
import { app } from './app.svelte';

let list: Loader<StrandList> | null = null;
export const strandList = (): Loader<StrandList> => (list ??= strandListStore(app.model!));
