# User Story: Closing the tab

## Story Overview

As somebody who uses chat in a browser  
I want closing the tab to be no different from my phone going to sleep  
So that I never lose anything by closing it, and find everything when I come back.

Context: Bob's browser is one of his machines ([01](01-adding-this-browser.md)), beside his phone and
a machine of his own that stays awake ([42](../mobile/42-staying-connected.md)).

## Sequence

1. At the end of the day Bob closes the tab, halfway through a reply to Susan.
2. Overnight, people write to him. His machine that stays awake answers for him, as it does while
   his phone sleeps.
3. In the morning he opens Sereus Chat's address in the same browser. He is still himself, with the
   same strands; nothing asks him to sign in or join again.
4. The browser catches up the way the phone does after a night asleep
   ([10](../mobile/10-catching-up.md)), and his half-written reply to Susan is waiting where he left it.

### Alternative Path A: the browser's data is gone

3.1. Bob, or the browser itself, cleared what the browser held.
3.2. Sereus Chat opens as if for the first time. The browser is no longer one of his machines, but
     nothing of his is lost: his other machines have it all.
3.3. He adds the browser again ([01](01-adding-this-browser.md)). From his phone he can remove the
     machine it used to be.
3.4. Had the browser been his only machine, his place would be gone with it, which is what
     [02](02-starting-in-a-browser.md) step 5 warned about.

### Alternative Path B: two tabs

3.1. Bob opens Sereus Chat in a second tab while the first is still open.
3.2. The two do not conflict: either both work, or the second offers to take over from the first.
     Nothing he writes is sent twice.

### Alternative Path C: only the browser was awake

2.1. Bob has no machine that stays awake, only his phone and this browser, and both are asleep.
2.2. What people write waits until one of his machines is awake, exactly as with a sleeping phone
     ([42](../mobile/42-staying-connected.md) step 7).

## Acceptance Criteria

- [ ] Closing or reloading the tab loses nothing, including a half-written message
- [ ] Reopening in the same browser needs no sign-in, joining or code
- [ ] A browser that has been closed catches up as a phone does after sleeping
- [ ] The app asks the browser to keep its data, where browsers allow that
- [ ] A cleared browser opens as a first visit without an error, and can be added again
- [ ] A second tab can't damage anything or send a message twice

## Variants

- happy: the tab reopened next morning
- empty: the browser's data was cleared
- edge: two tabs
