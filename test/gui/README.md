# GUI tests against serchat

A GUI app is driven through its screens by **Maestro** (mobile.dev); the other person in
the conversation is a **serchat** instance driven through its development bridge. One
device is enough.

| Script | What happens |
|---|---|
| `phone-joins-serchat.mjs [serial]` | serchat makes a strand and an invitation; Maestro opens the link on the phone, accepts, sends a message; serchat sees it and replies; Maestro waits for the reply on screen (`flows/join-and-talk.yaml`) |

Flows take `APP_ID`, so the same flows can drive another mobile app (NativeScript) later.
Web apps will use Playwright the same way.

Prerequisites:
- **Maestro** (mobile.dev), known to work: 2.11.0. Install with its own installer,
  `curl -Ls "https://get.maestro.mobile.dev" | bash` (into `~/.maestro`; it uses the Java
  17+ already present). Homebrew's `mobile-dev-inc/tap/maestro` failed to build here, and
  Homebrew's `maestro` *cask* is an unrelated product. The driver turns Maestro's analytics
  off (`MAESTRO_CLI_NO_ANALYTICS=1`). On Android it installs its driver apps on the device
  (`dev.mobile.maestro`, `dev.mobile.maestro.test`).
- The app in a development build with Metro, the phone set up (name and relay).
- serchat built (`yarn workspace serchat build`).

## Regression scenarios

Scenarios that check behaviour and end in pass/fail lines and a summary, with nobody watching.
They share `lib/rig.mjs`:
- checks and a summary;
- a device driven over adb and Maestro;
- cadrons run on this machine with cadre-cli from the ser/sereus clone (so a branch is what
  runs), optionally loading extension packages;
- serchat as the other person, with a cadron of its own (`serchat network add -`), so a strand
  has four machines and its writes do not need the device;
- a capture server standing in for a notification service.

| Script | What it checks | Time |
|---|---|---|
| `notifier-rig.mjs [serial]` | Notices (story 44): a test notice from the device and then through the cadron; a notice when away; once until seen; none while in the app; none for the person's own write; none once turned off. Notices go to a "web address" (the capture server, reached from the device through `adb reverse`). `QUICK=1` runs checks 2–4 only. | ~17 min |

Needs the app installed (`APK=<path>` installs it; the app's data is wiped), Maestro, serchat
built, and ser/sereus built (cadre-cli and cadre-notifier). Exit 0 when every check passed.

Known device quirks the rig works around:
- The S7 sets an override display size (1080x1920 over 1440x2560): input coordinates are in the
  override, so swipes use it.
- Escape (keycode 111) closes a whole modal on the S7: the keyboard is closed with Back, and only
  when it is showing.
- `adb shell input text` mangles a node code: Maestro types it (`flows/rn-enter-node-code.yaml`).
- After the keyboard closes, the first tap on a button in the notices window is sometimes lost:
  the rig taps again when no answer comes.
