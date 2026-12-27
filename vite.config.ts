import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** `vite build` makes the cards. `vite build --mode demo` makes the local preview host. */
export default defineConfig(({ mode }) => ({
  root: mode === 'demo' ? 'demo' : 'src/ui',
  plugins: [react(), viteSingleFile()],
  build: { outDir: mode === 'demo' ? '../dist/demo' : '../../dist/ui', emptyOutDir: true },
}));
