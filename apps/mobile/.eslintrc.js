/**
 * The stack boundary (docs/app-family.md, "Where an app touches the stack"): app code
 * imports the Sereus stack only where it builds its host — the polyfill entry, polyfills/
 * and src/host/. Everything else goes through @chat/core.
 * Until the migration's Phase 6 the data layer and screens still break this rule; the
 * count is tracked in docs/STATUS.md and goes to zero.
 */
const STACK = [
  '@serfab/*',
  // cadre-client's root entry loads no stack code (its own test enforces it): screens bind its
  // stores and types directly. Its subpaths (/sereus, /app-link, /lifecycle) stay host-only.
  '!@serfab/cadre-client',
  '@serfab/cadre-client/*',
  '@optimystic/*',
  '@quereus/*',
  'libp2p',
  '@libp2p/*',
  'p2p-fret',
  '@chainsafe/*',
  '@multiformats/*',
  'rn-leveldb',
];

module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      files: ['src/**/*.{ts,tsx,js}', 'App.tsx'],
      excludedFiles: ['src/host/**'],
      rules: {
        'no-restricted-imports': ['error', {
          patterns: [{
            group: STACK,
            message: 'Stack imports belong in the host (src/host/) or the polyfill entry; elsewhere use @chat/core.',
          }],
        }],
      },
    },
  ],
};
