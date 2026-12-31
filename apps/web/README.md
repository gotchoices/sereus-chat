# Sereus Chat on the web

The browser version of Sereus Chat: the same core as the phone app (`packages/core`), with its own
Sereus node in the tab. A browser is one more of a person's machines (`design/stories/web`).
SvelteKit with the static adapter and hash routing, so one build serves from any static host.

## Run it

```sh
yarn install
VITE_RELAY_ADDR=/dns4/relay.sereus.org/tcp/4011/ws/p2p/12D3KooWMD7E7UH4rkCqiFE69n7FNqrKo1Xx3yDUU8JvwtaH39bD yarn dev
```

`yarn dev` and `yarn build` build the linked packages first. `VITE_RELAY_ADDR` is the relay a new
browser starts with; a tab reaches nobody without one (Settings changes it).

## Test it

- `yarn test:e2e`: Playwright, with a relay of its own (`e2e/relay.mjs`). Two browsers start a strand
  and talk; a browser joins another's machines and speaks as that person. Chromium, Firefox and
  WebKit (`--project=chromium` for one).
- `test/gui/phone-and-browser.mjs <serial>`: a phone and a browser together (see its header).

## Publish it

`./publish --dry-run`, then `./publish`: builds for `https://sereus.org/chat/web/` and copies it
there. A page served over https can only reach a relay at a secure address, so the build names the
sereus relay's `webrtc-direct` address (the script says how to change it). The site's invitation
page links here ("use it in this browser").

## Where things are

- `src/lib/host/`: the node (cadre-core's edge node over IndexedDB) and chat's slots: the only place
  that builds Sereus.
- `src/lib/model.ts`: the core's Sereus model; screens bind the core's stores directly.
- `src/routes/`, `src/lib/components/`: the screens (`design/specs/web`).
- `src/lib/tab.ts`: one tab at a time runs the node.
