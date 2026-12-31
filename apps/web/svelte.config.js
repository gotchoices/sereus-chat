import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    // Static files only: the app is itself a Sereus peer, so there is nothing for a server to do, and
    // the same build serves from sereus.org or a copy of one's own (design/specs/web/navigation.md).
    adapter: adapter({ pages: process.env.BUILD_DIR ?? 'build' }),
    // Every page is after the `#`, so one file serves them all and the web server needs no rules.
    router: { type: 'hash' },
    // The folder it is published to, such as /chat/web. Empty in development.
    paths: { base: /** @type {'' | `/${string}`} */ (process.env.BASE_PATH ?? '') },
    // Type-check the linked core against this app's copy of the stack, as the bundler does.
    typescript: {
      config: tsconfig => {
        tsconfig.compilerOptions.paths = {
          ...tsconfig.compilerOptions.paths,
          '@quereus/quereus': ['../node_modules/@quereus/quereus'],
          '@serfab/cadre-core': ['../node_modules/@serfab/cadre-core'],
          '@serfab/cadre-client': ['../node_modules/@serfab/cadre-client'],
        };
        return tsconfig;
      },
    },
  },
};

export default config;
