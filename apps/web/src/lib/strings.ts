/**
 * Words only the browser shows. Everything that means the same on every device is in the shared
 * catalog (`@chat/resources`, strings/en.json); `t` looks here first, then there.
 */
export const en = {
  web: {
    loading: 'Opening…',
    unsupported: 'This browser can’t run Sereus Chat. Try another browser, or the phone app.',
    privateWindow: 'This window forgets everything when it closes. Use a normal window to keep your place.',
    inApp: 'You are in a browser inside another app, which may not keep your place. Open this page in your usual browser.',
    elsewhere: 'Sereus Chat is open in another tab',
    elsewhereBody: 'It can run in one tab of this browser at a time.',
    useHere: 'Use it here',
    failed: 'Sereus Chat could not start: {{reason}}',
    tryAgain: 'Try again',
    chooseStrand: 'Choose a conversation.',
    edited: 'edited',
    messageMenu: 'More',
  },
  welcome: {
    title: 'Sereus Chat',
    lede: 'Talk with the people you choose. No account, no sign-up.',
    start: 'Start here',
    onlyMachine: 'For now this browser is your only machine. If you clear it or lose this computer, your place goes with it. Adding your phone or another machine protects against that.',
  },
  machines: {
    add: 'Add this browser to machines I already have',
    addBody: 'On a machine you already use, make a code for another machine, and paste it here.',
    codeLabel: 'Code from your other machine',
    notCode: 'That isn’t a code for adding a machine.',
    joining: 'Joining your machines…',
    another: 'Add another machine',
    anotherBody: 'Make a code here and use it on the new machine. It becomes one of your machines, able to read and write everything you can. The code works once, for a day.',
    make: 'Make a code',
    keepSafe: 'Whoever has this code can become one of your machines. Hand it over yourself.',
    scanOrPaste: 'Scan it with the new machine’s camera, or copy the text below into it.',
    already: 'This browser is already one of your machines. A code for another machine is used on that machine.',
  },
  join: {
    paste: 'Have an invitation? Paste its link.',
    pastePlaceholder: 'https://sereus.org/chat/invite/#…',
    open: 'Open',
    notInvitation: 'That isn’t a Sereus Chat invitation.',
    none: 'There is no invitation to answer.',
  },
  // Shared words that name a phone.
  chat: {
    delivery: {
      waiting: 'Saved in this browser, waiting to send',
      here: 'Sent, not yet delivered: only this browser has it',
    },
  },
  compose: {
    enterHint: 'Enter sends, Shift+Enter starts a new line',
  },
  invite: {
    link: 'Invitation link',
    reachFirst: 'Nobody could answer an invitation from this browser yet: it has no relay.',
  },
  relays: {
    title: 'Relays',
    add: 'Add a relay address',
    none: 'No relay yet.',
  },
};
