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
  },
  welcome: {
    title: 'Sereus Chat',
    lede: 'Talk with the people you choose. No account, no sign-up.',
    start: 'Start here',
    onlyMachine: 'For now this browser is your only machine. If you clear it or lose this computer, your place goes with it. Adding your phone or another machine protects against that.',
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
