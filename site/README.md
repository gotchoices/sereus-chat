# Sereus Chat — web

The public site for Sereus Chat, served at **https://sereus.org/chat/** (path-based
on the existing `sereus.org` host, so it reuses that site's TLS cert / vhost — no
separate subdomain to provision). Three jobs:

1. **Learn** about Sereus Chat and **download** the app (the landing page).
2. **Handle invitation links** for people who don't have the app yet
   (`/chat/invite/#<token>` → a "you're invited, get the app" page).
3. **Contribute the deep-link association entries** so
   `https://sereus.org/chat/invite/…` opens the app directly on phones that have
   it (Android App Links / iOS Universal Links).

## Contents

| Path | What |
|------|------|
| `index.html`, `styles.css` | The landing page |
| `invite/index.html` | Shown at `/chat/invite/#<token>` when the app isn't installed; reads the token from the fragment |
| `relays.html` | Where to get a relay; its "Use this relay" links hand an offer to the app |
| `relay.html` | Shown at `/chat/relay.html?addr=…` when a relay link can't reach the app |
| `images/logo.svg` | Logo |
| `.well-known/assetlinks.json` | Chat's Android App-Links statement (merged into the apex on deploy) |
| `.well-known/apple-app-site-association` | Chat's iOS Universal-Links detail (merged into the apex on deploy) |
| `server.sh` | Local preview (`./server.sh` → http://localhost:8080/chat/) |
| `publish.sh` | Deploy to `sereus.org/chat` (+ merge into the apex `.well-known`) |

The APK (`chat.apk`) is **not** in this repo — it's built and published separately
into `sereus.org/chat/`, so the `Download APK` link and `publish.sh`'s `--delete`
leave it alone.

## Deep links (App Links / Universal Links) — and the apex `.well-known`

The app registers `https://sereus.org/chat/invite/` (invitation after `#`) (see `../apps/mobile` —
`AndroidManifest.xml`, `ios/mobile/mobile.entitlements`, `src/data/inviteLink.ts`).

**Important:** App Links (Android) and Universal Links (iOS) only read the
association files at the **host root** — `https://sereus.org/.well-known/…`, never
`https://sereus.org/chat/.well-known/…`. That root is **shared** with other Sereus
apps (e.g. health at `sereus.org/health`), so this repo keeps only *chat's own*
association entries in `site/.well-known/`, and `publish.sh` **merges** them into the
apex files by key (`package_name` for Android, `appID` for iOS) — it never
overwrites or `--delete`s the shared files.

Serving requirements for the apex files (`sereus.org/.well-known/`):
- Reachable over **HTTPS with a valid cert**, **no redirect**, **no auth**.
- `apple-app-site-association` served with **`Content-Type: application/json`** and
  **no file extension**.

Fill in before it will verify:

- **`assetlinks.json`** already contains the repo's **debug** signing fingerprint,
  so a debug build verifies as-is. Add your **release** fingerprint to the
  `sha256_cert_fingerprints` array before shipping a release build:
  ```bash
  keytool -list -v -keystore <release.keystore> -alias <alias> | grep 'SHA256:'
  ```
  (Or, with Google Play App Signing, use the fingerprint from Play Console →
  App integrity → App signing key certificate.)
- **`apple-app-site-association`** — names `6849Q7KVP5.org.sereus.chat`: the Apple Developer
  Team ID and bundle id. Change it only if the app is signed by another team.

Also required, once (app side): in Xcode, add the **Associated Domains** capability
to the `mobile` target so `ios/mobile/mobile.entitlements` (`applinks:sereus.org`)
is compiled into the build.

### Invitation and relay pages: static files, no rewrites

**Invitations: `https://sereus.org/chat/invite/#<token>`.**
- **App installed:** the phone hands the link to the app, and the server is never asked.
- **No app:** the browser requests `/chat/invite/`, which Apache serves from `invite/index.html`.
  The page reads the token from after the `#`.
- **Why `#`:** an invitation works for whoever holds it, and a fragment is never sent to the
  server, so it never reaches the access log. A path form (`/chat/invite/<token>`) would need a
  server rewrite; a query (`?t=`) would be logged.
- **Older links:** the app still opens the path-form links handed out before this change, but in a
  browser they 404.

**Relays:** pages link to `relay.html?addr=…` directly. A relay address isn't secret, so a query is
fine.

Nothing here needs `mod_rewrite` or `AllowOverride`; plain static hosting serves it all.

### Launching the app from these pages

Two kinds of link, and the difference matters:

- **Links arriving from outside** (a message, an email, a QR code) use the https
  App Link. Android opens the app when it is installed, and otherwise loads the
  page.
- **Links tapped on a sereus.org page** cannot rely on that. Chrome does not hand
  a same-site link to an app; it stays in the browser (seen on a device with the
  app installed and verified). So `relays.html`, `relay.html` and `invite/index.html`
  launch the app on Android with a Chrome `intent://…#Intent;scheme=sereus;package=org.sereus.chat;S.browser_fallback_url=…;end`
  URL, which falls back to the https page when the app is missing.
  A bare `sereus://` link is not used from a web page, because browsers drop it.

## Preview locally

```bash
./server.sh          # http://localhost:8080/chat/
```

`http.server` does no rewriting, so preview the invite page directly at
`/chat/invite/#DEMO`.

## Publish

```bash
./publish.sh                          # → $USER@gotchoices.org, /var/www/sereus.org
./publish.sh user@host /var/www/sereus.org   # override remote + sereus.org docroot
```

`publish.sh` rsyncs the page content into `sereus.org/chat` (with `--delete`,
scoped to chat's own dir) and **merges** chat's `.well-known` entries into
`sereus.org/.well-known/` without touching other apps' entries. Requires ssh
access to the host that serves `sereus.org`.

## relays.html

Listed relays live here, not in the app. A bundled list ages badly, cannot be
retracted, and would make the app carry infrastructure policy it should not
have; a page can be edited and a listing withdrawn.

Two rules for this page:

- **Listing is vouching.** However it is worded, a relay listed here reads as
  endorsed by the project. Only list operators you are willing to stand behind.
- **A link proposes, it never applies.** `sereus://relay?addr=<urlencoded>` asks
  the app to *offer* a relay; the app shows who runs it and what they would be
  able to see, and the person decides there. Any page on the internet can emit
  that link, and the cost of a bad one is invisible afterwards.

To list a relay, fill in `data-addr` on its `.relay-link` with the full
multiaddr including `/p2p/<peerId>`, e.g.
`/dns4/relay.sereus.org/tcp/4002/wss/p2p/12D3Koo…`. An empty `data-addr` renders
as listed-but-not-running.

### Testing the deep link without the page

    adb shell am start -a android.intent.action.VIEW \
      -d "sereus://relay?addr=%2Fip4%2F10.0.2.2%2Ftcp%2F4002%2Fws%2Fp2p%2F<peerId>" \
      org.sereus.chat

App Links only verify at install time, and the OS fetches the association file
from the **apex** (`https://sereus.org/.well-known/`), never `/chat/.well-known/`.
So a `/chat/relay` link opens the app only once the merged association files are
live *and* the app has been reinstalled (`yarn android`) since.

Until then, the custom scheme works for local testing: `chat://relay?addr=…`
(`sereus://` also needs a rebuild, having only just been added to the manifest).
