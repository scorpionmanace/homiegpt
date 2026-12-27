import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Three builds, each one file:
 *   vite build                  the cards
 *   vite build --mode demo      the local preview host
 *   vite build --mode server    the server, with everything it needs
 */
export default defineConfig(({ mode }) => {
  if (mode === 'server') {
    return {
      ssr: { noExternal: true },
      build: {
        ssr: 'src/server/cli.ts',
        outDir: 'dist/server',
        emptyOutDir: true,
        target: 'node22',
        // Readable, so an error in the log points at real names.
        minify: false,
        rolldownOptions: { output: { entryFileNames: 'cli.js', codeSplitting: false } },
      },
    };
  }
  return {
    root: mode === 'demo' ? 'demo' : 'src/ui',
    plugins: [react(), viteSingleFile()],
    resolve: {
      // Preact runs the same React code at a fraction of the size. Types and lint rules still come from React.
      alias: [
        { find: 'react-dom/client', replacement: 'preact/compat/client' },
        { find: 'react/jsx-runtime', replacement: 'preact/jsx-runtime' },
        { find: /^react(-dom)?$/, replacement: 'preact/compat' },
      ],
    },
    build: { outDir: mode === 'demo' ? '../dist/demo' : '../../dist/ui', emptyOutDir: true },
  };
});
