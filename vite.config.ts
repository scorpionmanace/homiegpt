import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** The bundled libraries' licences ask for their notices to travel with the code. */
const license = { fileName: 'licenses.md' };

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
        license,
        rolldownOptions: { output: { entryFileNames: 'cli.js', codeSplitting: false } },
      },
    };
  }
  return {
    root: mode === 'demo' ? 'demo' : 'src/ui',
    plugins: [react(), viteSingleFile()],
    build: { outDir: mode === 'demo' ? '../dist/demo' : '../../dist/ui', emptyOutDir: true, license },
  };
});
