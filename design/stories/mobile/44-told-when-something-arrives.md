# User Story: Told when something arrives

## Story Overview

As somebody whose phone is usually asleep  
I want one notice when something new has arrived, through a notification service I chose  
So that I come back when there is a reason to — without the app or anybody else holding a way into my phone.

Context: Bob has a machine of his own that stays awake ([42](42-staying-connected.md)): what
people send him reaches it while his phone sleeps. Nothing can wake the app itself ([41](41-settings.md)
Alt A), but Bob already uses a notification service on his phone — an app that shows
notifications sent to an address of his own. His machine can send to it.

## Roles

| Role | Who | Note |
|------|-----|------|
| The user | Bob | a phone, perhaps a tablet; at least one machine of his own that stays awake |

## Sequence

1. Bob has just set up a machine of his own that stays awake ([42](42-staying-connected.md)) — the
   first moment a notice could reach him. The app mentions, once and briefly, that he can now be
   told when something arrives, and offers to set it up. He can say not now; it is always there
   afterwards, where he manages his own machines. It is off until he sets it.
2. He picks his service from those the app knows. Setting it up asks as little of him as his
   service allows: where the service can take an address from the app, the app makes one and hands
   it to his notification app; otherwise he copies in what his service gives him. He is told, before
   he saves it, what will be sent there: that something new has arrived, in which app, and a link
   to open it — never who it is from or what it says. A service he names can see what it carries,
   so it carries nothing more.
3. He sends a test. A notice appears on his phone, through his notification app, saying it is a
   test. He saves.
4. This applies to the device he set it on. His tablet is not signed up until he does the same
   there, and he can give it the same address or another.
5. He leaves the app. Later, Carol writes. His own machine has it; his phone is asleep.
6. One notice appears in his notification app: something like *New messages in Sereus Chat*, with
   a link.
7. He taps the link. The app opens, catches up ([10](10-catching-up.md)), and shows what is new
   the way it always does.
8. More arrives while he is reading: nothing is sent; he is looking. He leaves. The next arrival,
   after he has gone, brings one notice again.

### Alternative Path A: several things arrive while he is away

6.1. Carol writes three times and Dan once, over an afternoon.
6.2. Bob gets one notice, after the first. Nothing more is sent to this device until he has opened
     the app and left again. A notice means "something is waiting", not one per message.

### Alternative Path B: he ignores the notice

6.1. Bob does nothing about it for a day.
6.2. No second notice follows. He is never pestered; the next notice waits for his next visit.

### Alternative Path C: he opens the app on his own

5.1. Bob opens the app before anything prompts him.
5.2. Nothing is sent while he is in it. When he leaves, he is signed up exactly as before.

### Alternative Path D: two devices

4.1. Bob signs up his phone and his tablet.
4.2. Each gets its own notice, and each is quiet until he has looked on that device. Looking on the
     phone does not take back the notice already on the tablet.
4.3. If both use the same address in his notification app, he gets one notice there, not two.

### Alternative Path E: the link on a device without the app

7.1. Bob taps the link on a computer, or on a phone where the app is not installed.
7.2. It opens a web page that says what the link was for and how to get the app. Nothing about his
     conversations is on it.

### Alternative Path F: nothing of his is awake

1.1. Bob has no machine that stays awake, or it is switched off.
1.2. He is told plainly that notices need one, and pointed to [42](42-staying-connected.md). Until
     then, a reminder to check in ([43](43-reminded-to-check-in.md)) is what he can have.
1.3. If his machine goes quiet after he has set this up, the setting says when a notice was last sent
     and that none can be sent while it is away, rather than implying all is well.

### Alternative Path G: the test does not arrive

3.1. No test notice appears.
3.2. He is told the address may be wrong, or his notification app not set up to show it, and can
     correct it and try again. Nothing is saved until he chooses to.

### Alternative Path H: he stops

1.1. Bob turns notifications off on this device, or forgets the address.
1.2. Nothing more is sent to it. His other devices are unaffected. A reminder
     ([43](43-reminded-to-check-in.md)) remains available.

### Alternative Path I: he came back to things that had waited

1.1. Bob said not now, or was never asked: his machine came first and he skipped past it.
1.2. He opens the app and finds messages that arrived hours ago, while he heard nothing.
1.3. Once he has seen them, the app mentions, once, that he could have been told, and offers to set
     it up. Saying not now ends it; he is not asked again.

### Alternative Path J: no service he uses is offered

2.1. Bob's notification app is not one the app knows.
2.2. If his service gives him a web address to send to, he can use that. Otherwise he is told it
     is not supported yet, and a reminder ([43](43-reminded-to-check-in.md)) is offered instead.

## Acceptance Criteria

- [ ] Notifications are off by default and set per device, in the same place as the user's own
      machines
- [ ] The app offers it once, briefly, when the user first has a machine that stays awake, and once
      after the user finds messages that waited unannounced; "not now" ends each offer
- [ ] The user chooses among the services the app knows, or a service that gives a web address to
      send to; the app ships with no service chosen and never chooses one
- [ ] Setting up asks only what the chosen service needs: where it can take an address from the app,
      the app makes one and hands it over; otherwise the user copies in what the service provides
- [ ] Before saving, the user is told exactly what a notice carries: that something arrived, in which
      app, and a link; never who or what
- [ ] A test notice can be sent before saving
- [ ] When something arrives while the user is away, one notice is sent to each signed-up device, and
      nothing more to that device until the user has opened the app there and left
- [ ] Nothing is sent while the user is in the app
- [ ] Two devices with the same address get one notice there, not two
- [ ] The notice's link opens the app; without the app it opens a page saying how to get it, holding
      nothing about the user's conversations
- [ ] With nothing of the user's awake, the user is told notices need it, pointed to staying connected,
      and offered reminders
- [ ] The setting shows when a notice was last sent, and says when none can be sent
- [ ] Turning it off on one device affects only that device

## Variants

- happy: set up, tested, notice received, link opened, caught up
- quiet: several arrivals, one notice
- no machine: told what notices need; reminders offered
- test fails: address corrected, retried
- offered: after setting up a machine; after finding messages that waited
- unsupported service: a web address, or reminders instead

## Open

**What a notice says.** Content-free for now: the app's name and a link. A richer notice (who wrote)
would tell the notification service more than Bob may want it to know; if it comes, it is his choice
at this setting, not a default.

**More than one of his machines.** Bob may have several that stay awake. He gets one notice, not one
from each — however many he has.

**Relationship to reminders.** With notices set, a reminder ([43](43-reminded-to-check-in.md)) is
unnecessary, and the reminder setting says so; he may keep both.
