# Stories: web

The browser version does everything the phone does, in the same words. The
[mobile stories](../mobile/index.md) are the core stories and apply here too; their background is
[theory.md](../mobile/theory.md). These stories cover only what clearly differs.

One idea runs through all of them. **A browser is one more of a person's machines, not a second
person.** Bob's phone and Bob's browser are the same Bob, in the same strands, seen by others as
one member. He joins a strand once; adding a browser adds a machine, not a membership.

| # | Story | Adds to |
|---|---|---|
| [01](01-adding-this-browser.md) | Adding this browser | mobile [42](../mobile/42-staying-connected.md), [30](../mobile/30-my-strands.md) |
| [02](02-starting-in-a-browser.md) | Starting in a browser | mobile [01](../mobile/01-first-run.md), [03](../mobile/03-respond-to-an-invitation.md) |
| [03](03-closing-the-tab.md) | Closing the tab | mobile [10](../mobile/10-catching-up.md), [42](../mobile/42-staying-connected.md) |
| [04](04-at-a-desk.md) | At a desk | mobile [11](../mobile/11-writing-a-message.md), [20](../mobile/20-sending-media.md), [21](../mobile/21-receiving-media.md), [30](../mobile/30-my-strands.md) |

## Small differences

These need no story of their own.

| Mobile story | In a browser |
|---|---|
| [01](../mobile/01-first-run.md) First run | Covered by [02](02-starting-in-a-browser.md) for someone whose first machine is a browser. Someone who already has the phone app adds the browser instead ([01](01-adding-this-browser.md)). |
| [02](../mobile/02-start-a-strand.md) Start a strand | The same. The code can fill a large screen for someone to scan, and the link is easier to copy into an email. |
| [03](../mobile/03-respond-to-an-invitation.md) Respond to an invitation | An invitation opened on a computer can be accepted right there ([02](02-starting-in-a-browser.md)). Someone who has the phone app is offered that instead, so they join as the person they already are. |
| [05](../mobile/05-add-someone-to-a-strand.md) Add someone | The same. |
| [10](../mobile/10-catching-up.md)–[13](../mobile/13-correcting-a-message.md) Everyday messaging | The same; the keyboard is covered in [04](04-at-a-desk.md). What Bob read on one machine is read on all of them. |
| [20](../mobile/20-sending-media.md) Sending media | Files come from the computer, by choosing, dragging or pasting ([04](04-at-a-desk.md)). Recording and the camera need the browser's permission; a computer without a camera can still send files. |
| [21](../mobile/21-receiving-media.md) Receiving media | Saving goes to the computer's downloads. |
| [23](../mobile/23-a-shared-drive.md) A shared drive | The same, with files from and to the computer. |
| [30](../mobile/30-my-strands.md)–[33](../mobile/33-managing-a-strand.md) Strands and housekeeping | The same strands as on Bob's phone. Leaving or quieting a strand on one machine does it for Bob, not for one machine. |
| [40](../mobile/40-my-profile.md) My profile | The same Bob: what others see of him is the same from every machine. |
| [41](../mobile/41-settings.md) Settings | Settings belong to the machine, as on the phone: the browser has its own. |
| [42](../mobile/42-staying-connected.md) Staying connected | The browser appears among Bob's machines. It is not the machine that stays awake for him: it is as asleep as a closed tab ([03](03-closing-the-tab.md)). A page served securely can reach only machines that offer a secure address, and says so when one does not. |
| [43](../mobile/43-reminded-to-check-in.md) Reminded to check in | Open, below. |
| [44](../mobile/44-told-when-something-arrives.md) Told when something arrives | The same notices, sent to the address Bob chose. Whether a browser can also be told directly is open, below. |
| [90](../mobile/90-voice-and-video-call.md) Voice and video call | Parked, as on mobile. |

## Open

Questions for the owner, to settle before the stories are final:

- **A computer Bob is only borrowing.** Health's web stories let a borrowed computer join as a
  machine that keeps nothing and works through Bob's other machines. Is that wanted here, and does
  sereus offer such a machine? Not found in sereus 3.0.2.
- **Protecting what a browser holds.** At first, what a browser holds is protected only by the
  computer it is on. A later choice could lock it behind something Bob already has, such as his
  fingerprint or a passkey, asked for when he opens the app. Which, and when?
- **Reminders in a browser** ([43](../mobile/43-reminded-to-check-in.md)). Only while a tab is open,
  through the browser's own notifications, or not at all?
- **Where the app is served from.** From sereus.org, or from a copy Bob or his group runs at an
  address of their own. Both should be the same app; is anything about the second user-visible?

## When generating

Appeus lists only this folder's stories when it works out what a web screen depends on. Each web
consolidation must also list the mobile stories it uses under `dependsOn`, or a change to one won't
mark the web screen as stale.
