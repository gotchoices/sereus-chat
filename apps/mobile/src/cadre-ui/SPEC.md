# CadreManager component

A React Native drop-in screen for viewing and managing a Sereus cadre — the
user's own machines, and the owner key that binds them. Designed to be
**app-agnostic** so any sereus app can embed it on a settings/profile route.

Developed in chat first. Everything beneath it — reading node codes, sorting a
claim's failure, the machine list, the owner key — is `@serfab/cadre-client`
(`packages/cadre-client`), the UI-agnostic layer every Sereus app can share. The
component's contract is that package's `CadreView` (a `cadre` model and its
change signal), so it renders the same over chat's model, its mock, or a bare
cadre client, and imports nothing from chat.

Whether this component becomes a shared React Native package (layer 2) is
decided by the next app that tries it: shared if it can use it through props,
left as an example to copy if adapting it costs as much as rebuilding it
(`packages/cadre-client/README.md`, "Layers").

## Scope

What the component owns:

- **Network ID** — the party id, tap-to-copy
- **Owner key** — its fingerprint, and a guarded backup
- **My machines** — this device first, then the machines it has claimed;
  add (claim) and remove
- **Notifications** — notices for this device through a notification service of
  the person's own (story 44), when the host passes a `notifier` view

What the component does **not** own:

- **Strand-level membership / partners / guests.** App-specific — chat has its
  own invitation flow. Apps render their own widgets below the component.
- **The scanner.** The host passes `onScan` to offer one, and hands a scanned
  code back as `nodeCode`.

## Adding a machine (sereus 1.14 claiming)

A machine waiting to join shows a **node code** (`sereus-join:…`, as a QR code,
a link or text). The user scans or pastes it; the component reads it, asks —
showing the machine's short peer id, the owner key it will belong to, and
whether it can be reached from anywhere or only on its own network — and then
claims it. A failure says what to do (join its Wi-Fi, check it is running) and
offers to retry when retrying can help.

The code carries a one-time claim secret: it is never logged or displayed back.

## Sections

- **Status strip** — running · owner key on file · how many other machines.
- **Network ID** — one card, truncated, tap to copy.
- **Owner key** — fingerprint and a *Back up* action, behind a confirmation;
  shows the private key in `SecretDisplayModal`. "Not ready" until owner
  genesis has run, and adding is disabled until then.
- **My machines** — "This device" first, never removable. Each other machine:
  short peer id, full peer id (tap to copy), "Always on" and when it was last
  heard from (its own record's last re-publish, not a live probe), remove
  (confirmed). `+` offers
  *Scan its code* (when the host gave `onScan`) or *Paste its code*.
- **One machine in full** (`CadronDetailModal`, story 42 step 10) — touching a
  card opens everything known about it, in sereus's own terms: status (presence,
  exact last-heard time, always on, verified, named first), identity (full peer
  id and identity key, tap to copy), and each published address with where it
  reaches from. When the model has `cadre.detail` (cadre-client after 2.5.0) it
  adds how the machine joined, the connection this device holds to it, what it
  announced (software, whether it relays), and the strands it holds — read when
  the card opens, never for the list. The modal looks for `detail`, so those
  sections appear once that release is installed.

Status is best-effort and never blocks: the list comes from a bounded read of
the control network and fills in when it answers.

## Notifications

Given `notifier` (`@serfab/cadre-client`'s `NotifierView`), a section after the machines:

- **Off:** what it is (told when something arrives, through a notification app of yours, only on
  this device) and *Set up*.
- **On:** the service described without its secret, when the last notice went, *Change* and
  *Turn off* (confirmed: other devices are unaffected).
- Either way, a warning when no machine that stays on is up (or none exists): nothing can be sent.
- **Set up** (`NotifierSetupModal`), driven by the service descriptors, so a new service needs no new
  screen: choose a service; for one whose address the app makes, the address with *Open in …*
  (its subscribe link, Android) and *Copy*, a reminder to open that app once and allow it to show
  notifications (a subscription alone does not), and *Use my own server*; for one that gives the person
  an address, a field to paste it. What a notice carries is said before saving. *Send a test*
  (from this device; its result says to check that permission if nothing appeared), *Save* (asks to confirm when untested).
- **Offered once**, after a machine is added (`shouldOffer('machine-added')`). The host may open the
  setup itself (`openNotifierSetup`), for its own offer.

## Reusability requirements

- **No host-app imports.** Data only through the `CadreView` it is given;
  imports only `@serfab/cadre-client`, React Native and its icon set.
- **Theme via prop or context.** All colors are tokens in [theme.ts](theme.ts);
  `<CadreManager theme={...} />` takes any subset of `CadreManagerTheme`.
- **i18n-friendly.** Visible strings are centralised at the top of the
  component.

## Embedding

```tsx
import { CadreManager } from './cadre-ui';

<CadreManager
  model={chatModel}   // any CadreView: an app's model, its mock, or createCadreClient(...)
  theme={tokens}
  onScan={() => navigation.navigate('QrScanner')}
  nodeCode={route.params?.nodeCode}
  onNodeCodeHandled={() => navigation.setParams({ nodeCode: undefined })}
/>
```

## Identifying a machine

Each machine row is titled with the person's own name for it, else its host name
(`suggestedName`), else "Machine …last8". Under it: the host name and short id, what the person
can match against the machine's own host (tap to copy the full id). A machine that fails this
device's membership check reads "Not verified". After a claim the machine is named after its host,
and "Rename" is offered. Names are kept on this device only.

The status dot: green connected to this device now, amber seen within 15 minutes ("Seen
recently"; not "running", which a machine stays for up to 15 minutes after it stops), grey seen
longer ago, faint never seen.

## Out of scope (today)

- Device invitations (another phone joining as a peer of this cadre)
- Opening a node-code link from outside the app (the `sereus-join:` scheme
  would be claimed by every sereus app on the phone)

## Provenance

Layout from health's *Sereus Connections*, with strand guests removed; the
claiming flow follows health's (`readNodeCode` → approve → `claimNode`).
