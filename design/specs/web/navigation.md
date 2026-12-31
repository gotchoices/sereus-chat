# Web navigation

The same structure as [mobile](../mobile/navigation.md), with these differences.

- **One static file serves the whole app.** Every address follows the `#`, so the app runs from any
  static host: sereus.org (`https://sereus.org/chat/web/`) or a copy at an address of the user's own
  ([index](../../stories/web/index.md), Open). The browser's back button works as usual.
- **Wide windows** show the strand list and the open strand side by side (web [04](../../stories/web/04-at-a-desk.md));
  narrow ones stack them, as on the phone.
- **Not yet a machine.** A browser that is nobody's machine opens on Welcome (web [01](../../stories/web/01-adding-this-browser.md),
  [02](../../stories/web/02-starting-in-a-browser.md)), never on an empty strand list.

## Addresses

| Address | Goes to |
|---|---|
| `#<token>` | Join. The invitation is moved into the tab's session storage and the address becomes `#/join`, so it stays out of the history and is never sent to a server |
| `#add=<code>` | Welcome, adding this browser to the person's machines with the code filled in (taken out of the address the same way) |
| `#/join` | Join (InvitationAcceptance), or Welcome first when the browser is nobody's machine |
| `#/` | StrandList, or Welcome |
| `#/new` | InvitationGenerator, founding a strand |
| `#/s/:id` | ChatInterface |
| `#/s/:id/info`, `#/s/:id/invite` | StrandDetail; InvitationGenerator into that strand |
| `#/s/:id/media`, `#/s/:id/drive/:folder?` | StrandMedia, Drive |
| `#/search/:query?`, `#/s/:id/search` | SearchInterface, everywhere or in one strand |
| `#/settings`, `#/machines` | Settings (with the profile), CadreManager |
| `#/relay/<address>` | RelayOffer (the address's own slashes included) |

The invitation page (`/chat/invite/`) gains an "accept in this browser" choice that opens
`https://sereus.org/chat/web/#<token>`. A self-hosted copy takes a pasted link instead.
