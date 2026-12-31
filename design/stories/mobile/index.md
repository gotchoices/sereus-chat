# Stories Index (mobile)

The set of stories we intend to write, in reading order, and where each came from. Not a story
itself.

Background all of them assume: [theory.md](theory.md). Progress per story is tracked in
[STATUS.md](STATUS.md). Files excluded from the index itself: `AGENTS.md`, `README.md`,
`STATUS.md`, `theory.md`.

Numbering leaves gaps so stories can be inserted without renumbering. A stub file exists for every
planned story; it states the topic and what it must cover.

## Grouping

- **01–05 Getting connected** — first run through a strand that has grown
- **10–13 Everyday messaging** — reading, writing, replying, correcting
- **20–23 Media** — sending, receiving, passing on, and the strand's shared drive
- **30–33 Strands and housekeeping** — the list, the membership, finding, managing
- **40–44 Me and my app** — profile, settings, what a user notices of their own machines, being reminded to look, and being told when something arrives
- **90 Calls** — kept as an objective, developed last

## The set

| # | Story | State |
|---|-------|-------|
| 01 | [First run](01-first-run.md) | drafted |
| 02 | [Start a strand](02-start-a-strand.md) | drafted, revised |
| 03 | [Respond to an invitation](03-respond-to-an-invitation.md) | drafted, revised |
| 04 | [Our first conversation](04-our-first-conversation.md) | drafted |
| 05 | [Add someone to a strand](05-add-someone-to-a-strand.md) | drafted |
| 10 | [Catching up](10-catching-up.md) | drafted |
| 11 | [Writing a message](11-writing-a-message.md) | drafted |
| 12 | [Replying and mentioning](12-replying-and-mentioning.md) | drafted |
| 13 | [Correcting a message](13-correcting-a-message.md) | drafted |
| 20 | [Sending media](20-sending-media.md) | renamed, awaiting revision |
| 21 | [Receiving media](21-receiving-media.md) | drafted |
| 23 | [A shared drive](23-a-shared-drive.md) | drafted |
| 30 | [My strands](30-my-strands.md) | renamed, awaiting revision |
| 31 | [Who's in this strand](31-whos-in-this-strand.md) | drafted |
| 32 | [Finding something](32-finding-something.md) | renamed, awaiting revision |
| 33 | [Managing a strand](33-managing-a-strand.md) | drafted |
| 40 | [My profile](40-my-profile.md) | drafted |
| 41 | [Settings](41-settings.md) | drafted |
| 42 | [Staying connected](42-staying-connected.md) | drafted |
| 43 | [Reminded to check in](43-reminded-to-check-in.md) | revised |
| 44 | [Told when something arrives](44-told-when-something-arrives.md) | drafted |
| 90 | [Voice and video call](90-voice-and-video-call.md) | parked |

## Provenance

01–04 and 13, 20, 30, 32, 33, 40, 90 descend from the nine unnumbered stories written before the
sereus vocabulary landed. 01/02 and 03/04 are splits of the former `discovery.md` and
`responding.md`, which each carried two stories.

## Deliberate deferrals

Decisions, not gaps:

- **Voice and video calling** — kept as an objective, sequenced last (90). Likely built on a
  non-sereus library, and likely needs at least one participant running a full-time cadre node.
  Group calling is a further question and is not assumed.
- **Threading** — quote-reply and `@`-mentions instead (12). Threading is a different screen model.
- **Forwarding between strands** (was 22, drafted then dropped) — **a strand boundary is a real
  boundary, and the app builds no door through it.** Carrying something across is done by hand:
  select the text, paste it, say where it came from. It then reads as what it is — your claim, in
  your words. Two reasons. A strand's contract may pledge confidentiality in human language the app
  cannot read, so any warning it offered would imply an assessment it is not qualified to make, and
  its silence would imply an all-clear. And the app should not build a one-tap path for the very
  thing it exists to make deliberate. It does not police the contract and does not nag; it declines
  to *facilitate*, which is a different thing. Attachments cross the same way — save out, attach in
  ([21](21-receiving-media.md), [20](20-sending-media.md)). Sharing things onward for its own sake
  belongs to a future social capability, not to this app.
- **Cadre management** — sereus's to design. The app renders a component it does not own; story 42
  covers only what a user perceives.
- **Web and desktop** — stories are per-target. The browser version ([web](../web/index.md)) uses
  these stories and adds only what differs; a browser is one more of a person's machines, not a
  second person. Desktop is not planned.

## Out of the app's hands

Recorded so stories stay consistent and do not re-invent them — see [sereus.md](../../specs/domain/sereus.md) for the
full set of assumptions:

- There is no directory. Nobody can be looked up, and a strand carries a member's display identity,
  not a route to them.
- A private strand has *n* managers, no owner. A manager may grant permission to invite members and
  managers.
- A strand cannot be deleted, only left, unless you are its last member. Leaving is a local act:
  your cadre stops taking part, and keeping your key lets you return as the same member.
- A strand is public or private at creation. There is no maximum-size setting: a manager may invite
  anyone at any time, each invitation says whether its holder becomes a manager, and a manager may
  resign. A strand with no managers can never grow — which is how a permanently two-party strand is
  made.
- A new member holds the whole history. Confidentiality is bounded by what the strand agreed to at
  formation, never by read filters.
