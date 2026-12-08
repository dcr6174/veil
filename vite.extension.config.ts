/**
 * Builds the Chrome extension into dist-extension/, reusing src/detect.ts and src/mask.ts.
 *
 *   vite build -c vite.extension.config.ts                 popup, options, background worker
 *   vite build -c vite.extension.config.ts --mode content  content script (one classic IIFE file,
 *                                                           because content scripts cannot be modules)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = resolve(__dirname, 'extension');
const outDir = resolve(__dirname, 'dist-extension');

/** Emit manifest.json with the version taken from package.json. */
function manifest(): Plugin {
  return {
    name: 'veil-manifest',
    generateBundle() {
      const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'));
      const m = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));
      m.version = pkg.version;
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(m, null, 2) + '\n' });
    },
  };
}

export default defineConfig(({ mode }) =>
  mode === 'content'
    ? {
        root,
        publicDir: false,
        build: {
          outDir,
          emptyOutDir: false,
          target: 'es2022',
          minify: false,
          lib: {
            entry: resolve(root, 'src/content.ts'),
            formats: ['iife'],
            name: 'VeilContent',
            fileName: () => 'content.js',
          },
        },
      }
    : {
        root,
        base: './',
        publicDir: resolve(root, 'public'),
        plugins: [manifest()],
        build: {
          outDir,
          emptyOutDir: true,
          target: 'es2022',
          minify: false,
          modulePreload: false,
          rollupOptions: {
            input: {
              popup: resolve(root, 'popup.html'),
              options: resolve(root, 'options.html'),
              background: resolve(root, 'src/background.ts'),
            },
            output: {
              entryFileNames: (c) => (c.name === 'background' ? 'background.js' : 'assets/[name].js'),
              chunkFileNames: 'assets/[name].js',
              assetFileNames: 'assets/[name][extname]',
            },
          },
        },
      },
);
