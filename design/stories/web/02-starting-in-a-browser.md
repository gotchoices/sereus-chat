# User Story: Starting in a browser

## Story Overview

As somebody handed an invitation at a computer  
I want to accept it right there  
So that I can talk without installing anything first, and can add my phone later as the same me.

Context: Like Susan in [03](../mobile/03-respond-to-an-invitation.md), but Ana gets Bob's invitation
by email at her desk, and has no app anywhere. What she does after joining is the same as on the
phone ([04](../mobile/04-our-first-conversation.md)).

## Sequence

1. Ana opens the link in her browser. The page explains what she has been sent, as for Susan, and
   offers to accept it here rather than first installing anything.
2. She chooses to stay in the browser. She is asked for a name and nothing else, and can see no
   account is being made ([01](../mobile/01-first-run.md)).
3. She is shown what she is being asked to join, on the same terms as on the phone
   ([03](../mobile/03-respond-to-an-invitation.md) steps 5–6), and accepts.
4. She is in the strand. This browser is her first machine.
5. The app says once, in plain words, that this browser is her only machine for now: if she clears
   it or loses the computer, her place goes with it, and adding a second machine protects against
   that.
6. A week later she installs the phone app and adds the phone to her machines, the way Bob added a
   browser ([01](01-adding-this-browser.md)), in the other direction. Her strands are on her phone,
   and to Bob she is still one Ana.

### Alternative Path A: a browser that can't keep her place

2.1. Ana's browser can't run Sereus Chat, or is a private window that forgets everything when
     closed. The page says so before she joins, and suggests another browser or the phone app.

### Alternative Path B: inside another app

1.1. The link opened in the small browser built into her email app. The page suggests opening it in
     her normal browser, where her place will be kept.

### Alternative Path C: she already has the phone app

1.1. Ana already uses Sereus Chat on her phone.
1.2. The page says that accepting here would make a new, separate Ana. It suggests accepting on her
     phone instead, and adding this browser to her machines if she wants it ([01](01-adding-this-browser.md)).
1.3. She can still choose to start here; the app does not stop her, and is plain about the result.

### Alternative Path D: starting without an invitation

1.1. Ana opens Sereus Chat's address directly, with no invitation.
1.2. She is offered to add this browser to machines she already has, or to start here. She starts
     here, and is then where Bob was in [01](../mobile/01-first-run.md) and [02](../mobile/02-start-a-strand.md).

## Acceptance Criteria

- [ ] An invitation opened in a browser can be accepted there, with a name and nothing else
- [ ] The terms shown before accepting are the same as on the phone
- [ ] A browser that can't keep a person's place is detected before joining, and private windows and in-app browsers are warned about
- [ ] While the browser is a person's only machine, the app says so once, and what a second machine would protect against
- [ ] A phone can be added later to a person who started in a browser, and is the same person to everyone else
- [ ] Someone who already has the app elsewhere is told that accepting here makes a separate person, and is offered the alternative
- [ ] Everything works on a phone-sized browser too

## Variants

- happy: an invitation accepted in a desktop browser
- empty: a browser opened with no invitation
- error: an unsuitable or private browser
