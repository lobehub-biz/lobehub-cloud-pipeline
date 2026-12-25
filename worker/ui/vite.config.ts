import { fileURLToPath } from 'node:url';
import stylex from '@stylexjs/unplugin';
import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import { devFixture } from './dev/fixture';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * Fixed asset names for the worker's shell, plus the stamp it cache-busts them with. StyleX
 * re-emits the stylesheet under a fresh name after appending its rules, so the one CSS asset is
 * renamed back here, after StyleX's own generateBundle.
 */
function shellAssets(): Plugin {
  return {
    name: 'relay-shell-assets',
    apply: 'build',
    generateBundle(_, bundle) {
      const css = Object.values(bundle).filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
      if (css.length !== 1) this.error(`expected one stylesheet, got ${css.map((file) => file.fileName).join(', ') || 'none'}`);
      const [sheet] = css;
      if (sheet.type === 'asset' && sheet.fileName !== CSS) {
        delete bundle[sheet.fileName];
        this.emitFile({ type: 'asset', fileName: CSS, source: sheet.source });
      }
      this.emitFile({ type: 'asset', fileName: '_/version.txt', source: String(Date.now()) });
    },
  };
}
const CSS = '_/app.css';

export default defineConfig({
  root,
  // StyleX runs before Solid: both are Babel passes, and StyleX must see `defineVars` before Solid rewrites the module.
  plugins: [stylex.vite({ useCSSLayers: true }), solid(), shellAssets(), devFixture()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: '_',
    // Fixed names: the worker's shell references them, Workers Static Assets revalidates them by ETag.
    rolldownOptions: {
      input: `${root}src/main.tsx`,
      output: {
        entryFileNames: '_/app.js',
        chunkFileNames: '_/[name]-[hash].js',
        assetFileNames: '_/[name]-[hash][extname]',
      },
    },
  },
});
