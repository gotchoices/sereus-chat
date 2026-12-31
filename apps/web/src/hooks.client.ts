// SvelteKit runs this before anything else, and the Sereus libraries need the polyfills first.
import './polyfills';
import { takeInvitation } from '$lib/invitation';

takeInvitation();
// Another invitation opened in a tab that already has the app changes only the fragment.
window.addEventListener('hashchange', event => {
  if (!takeInvitation()) return;
  event.stopImmediatePropagation();
  location.reload();
}, { capture: true });
