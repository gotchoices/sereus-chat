# User Story: Adding this browser

## Story Overview

As somebody who already uses Sereus Chat on a phone  
I want my conversations in a browser at my desk  
So that I can write at a keyboard and read on a big screen, as myself, without joining anything twice.

Context: Bob has used the phone app for months ([10](../mobile/10-catching-up.md)) and has a machine
of his own that stays awake ([42](../mobile/42-staying-connected.md)). He spends his working day at
a computer and is tired of picking up his phone to answer.

## Sequence

1. Bob opens Sereus Chat in the browser on his work computer. It says this browser is not one of
   anybody's machines yet, and offers two ways on: add it to the machines he already has, or start
   here as somebody new ([02](02-starting-in-a-browser.md)).
2. He chooses to add it. The browser says what to do on a machine he already has.
3. On his phone, where he manages his machines ([42](../mobile/42-staying-connected.md)), he asks
   to add another machine. The phone says what this does: the new machine becomes another of his
   machines, able to read and write everything he can. It gives him something to carry to the
   browser: a code to scan, or text to copy. He carries it across.
4. The browser is now one of Bob's machines. His strands appear, the same ones as on his phone,
   with their history. He joined nothing and accepted no invitation.
5. He answers Susan from the browser. On Susan's side the message is from Bob, as any other is.
   Nothing tells her, or needs to, which of his machines he used.
6. Later, on the train, his phone shows the message he sent from his desk, and the conversation
   read up to where he left it.

### Alternative Path A: the code has gone stale

3.1. Bob uses a code made some time ago, or one already used.
3.2. He is told which of the two it is, and that his phone can make another.

### Alternative Path B: scanning instead of pasting

3.1. The browser is on another phone or a tablet, whose camera can read a code from Bob's phone.
3.2. He scans the code there, and the browser opens with it in hand. The rest is the same.

### Alternative Path C: the other way round

3.1. Some machines can instead show their own code, for the phone to scan or paste, as a machine
     of his own that stays awake does ([42](../mobile/42-staying-connected.md) step 8). Either
     direction ends the same way.

### Alternative Path D: nothing else is reachable

4.1. Bob's phone and his always-awake machine are both out of reach when he comes to his desk the
     next day.
4.2. The browser shows what it already has, and says plainly that it is not in touch with his other
     machines. What he writes is kept and goes on once one of them is reachable.

### Alternative Path E: removing it

1. Bob changes jobs and leaves the work computer behind.
2. From his phone he removes the browser from his machines, and is told what that does: it can no
   longer read or write anything of his.
3. He also tells the browser itself to forget him, if he still can, so nothing of his is left on a
   computer he no longer controls.

## Acceptance Criteria

- [ ] A browser that is nobody's machine yet offers to join an existing person's machines or to start as somebody new
- [ ] Adding a browser is done with a machine the person already has, by a code carried from one to the other: scanned where a camera can, pasted otherwise
- [ ] Before confirming, the person is told the browser will read and write everything they can
- [ ] Once added, the person's strands and their history are there, without joining any strand again
- [ ] Others see the person as one member, whichever machine they write from
- [ ] What is read and written on one machine shows on the others
- [ ] A stale or used code is refused, saying which of the two it was
- [ ] With none of the person's other machines reachable, the browser says so, shows what it has, and keeps what is written
- [ ] A browser can be removed from another of the person's machines, and can be told to forget the person

## Variants

- happy: a browser added from the phone, with strands
- empty: a browser that is nobody's machine yet
- error: a stale or used code; no other machine reachable
