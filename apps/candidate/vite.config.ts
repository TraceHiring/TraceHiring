import { forbidServerImports } from '@trace/config/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Same pattern as `Version` in @trace/shared/contracts (spec §9.4). It is repeated here because a
// tooling config may import only @trace/config (spec §10.1); version-file.test.ts keeps them in step.
const VERSION = /^[0-9a-f]{7,40}$|^dev$/;

/**
 * Emits dist/version.json as { app, version } (`AppVersionFile`, spec §9.3, §9.4).
 * The version is VITE_APP_VERSION when it is a commit SHA, else "dev". It is read from Vite's
 * resolved env, because the `vite-config-env` lint rule bars `process`, `fs` and `loadEnv` here.
 */
export function versionFilePlugin(app: 'candidate'): Plugin {
  let version = 'dev';
  return {
    name: 'trace:version-file',
    configResolved(config) {
      const value: unknown = config.env['VITE_APP_VERSION'];
      version = typeof value === 'string' && VERSION.test(value) ? value : 'dev';
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify({ app, version })}\n`,
      });
    },
  };
}

/**
 * Writes into dist/index.html which files each part of the app is made of: its own script, everything that script imports
 * statically, and their styles, without what the first load brings anyway. src/parts.ts reads it and fetches them before it
 * imports the part. In the page itself, so that the list always fits the scripts of the page that is open; a `<meta>` runs and loads
 * nothing. A part has the name of its file.
 */
export function partFilesPlugin(): Plugin {
  let base = '/';
  return {
    name: 'trace:part-files',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        if (bundle === undefined) return []; // the dev server
        const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
        const filesOf = (first: string, found = new Set<string>()): Set<string> => {
          const chunk = bundle[first];
          if (chunk?.type !== 'chunk' || found.has(first)) return found;
          found.add(first);
          for (const css of chunk.viteMetadata?.importedCss ?? []) found.add(css);
          for (const other of chunk.imports) filesOf(other, found);
          return found;
        };
        const firstLoad = new Set(
          chunks.filter((c) => c.isEntry).flatMap((c) => [...filesOf(c.fileName)]),
        );
        const parts = chunks.flatMap((c) => {
          const name = /([^/\\]+)\.tsx?$/.exec(c.facadeModuleId ?? '')?.[1];
          if (!c.isDynamicEntry || name === undefined) return [];
          const files = [...filesOf(c.fileName)].filter((file) => !firstLoad.has(file));
          return [[name, files.map((file) => `${base}${file}`)] as const];
        });
        const content = JSON.stringify(Object.fromEntries(parts));
        return [{ tag: 'meta', attrs: { name: 'trace-parts', content }, injectTo: 'head' }];
      },
    },
  };
}

/**
 * The dev and preview port, pinned with `strictPort` (d1 security review F9): if it is taken, Vite fails
 * to start instead of moving to the next port, which the Workers' dev origins would not allow. It is the
 * port in `CANDIDATE_APP_ORIGIN` (env.dev) of services/api and workers/edge; scripts/test/app-dev-ports.test.mjs
 * fails when the two drift apart. `vite preview` uses it too, so the local E2E run needs no other origin.
 */
const PORT = 5173;

// No `define` that reads process.env, and envPrefix stays the default `VITE_` (spec §10.1).
export default defineConfig({
  plugins: [forbidServerImports(), react(), versionFilePlugin('candidate'), partFilesPlugin()],
  server: { port: PORT, strictPort: true },
  preview: { port: PORT, strictPort: true },
});
