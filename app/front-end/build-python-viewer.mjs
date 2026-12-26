// Build the same deck.gl pipeline as a single offline notebook asset.
import { build } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
await build({
  root, configFile: false, envFile: false, publicDir: false,
  resolve: { alias: { '@': path.join(root, 'src') } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  esbuild: { jsx: 'automatic', jsxDev: false },
  build: {
    outDir: path.resolve(root, '../../python/chronogeolab'), emptyOutDir: false,
    lib: { entry: path.join(root, 'src/python-viewer.tsx'), formats: ['iife'], name: 'ChronoGeoLab', fileName: () => 'viewer.js' },
    rollupOptions: { treeshake: { moduleSideEffects: false }, output: { inlineDynamicImports: true } },
    minify: 'esbuild',
  },
});
