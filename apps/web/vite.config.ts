import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// Node built-ins that libp2p's libraries import and a browser never runs (Sereus's
// docs/platforms/browser.md, "Bundling"). `crypto` is left out on purpose: needing it is a mistake.
const empty = at('./src/lib/shims/empty.ts');

// `@chat/core` is linked, so its peers must come from this app's copy of the stack (docs/app-family.md,
// "Linked code must resolve the app's copy of the stack").
const corePeers = Object.keys(
  (JSON.parse(readFileSync(at('../../packages/core/package.json'), 'utf8')) as { peerDependencies: Record<string, string> }).peerDependencies);

/**
 * Fails the build when a package that must be single is bundled from two places (docs/app-family.md,
 * "A build check"): two copies of the stack in one page don't recognize each other's objects.
 */
function oneCopyOf(names: string[]): Plugin {
  return {
    name: 'one-copy-of',
    apply: 'build',
    generateBundle() {
      for (const name of names) {
        const marker = `/node_modules/${name}/`;
        const roots = new Set([...this.getModuleIds()].filter(id => id.includes(marker)).map(id => id.slice(0, id.indexOf(marker) + marker.length)));
        if (roots.size > 1) this.error(`${name} is bundled from ${roots.size} places:\n  ${[...roots].join('\n  ')}`);
      }
    },
  };
}

export default defineConfig({
  plugins: [sveltekit(), oneCopyOf(['@serfab/cadre-core', '@libp2p/interface'])],
  resolve: {
    alias: {
      'node:os': empty, 'node:net': empty, 'node:tls': empty, os: empty, net: empty, tls: empty,
      'node:stream': 'readable-stream', stream: 'readable-stream', 'node:buffer': 'buffer', buffer: 'buffer',
    },
    dedupe: corePeers,
  },
  define: { global: 'globalThis' },
  optimizeDeps: { include: ['buffer'] },
  // Shared packages live outside this folder, and the dev server only serves files it is allowed to.
  server: { fs: { allow: [at('../../packages')] } },
  // Served over https for tests that need a page's https rules (no plain ws://): a throwaway
  // certificate's files, PREVIEW_TLS=<key.pem>:<cert.pem> (test/gui/phone-and-browser.mjs).
  preview: process.env.PREVIEW_TLS
    ? { https: { key: readFileSync(process.env.PREVIEW_TLS.split(':')[0]!), cert: readFileSync(process.env.PREVIEW_TLS.split(':')[1]!) } }
    : {},
});
