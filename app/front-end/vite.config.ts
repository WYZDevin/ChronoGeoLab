import path from "path"
import react from "@vitejs/plugin-react-swc"
import { build, defineConfig, type Plugin } from "vite"
import tailwindcss from '@tailwindcss/vite'

const backendHost = process.env.BACKEND_HOST || '127.0.0.1';
const backendProxyHost = backendHost === '0.0.0.0' ? '127.0.0.1' : backendHost;
const backendPort = process.env.BACKEND_PORT || '8000';
const frontendHost = process.env.FRONTEND_HOST || '127.0.0.1';
const frontendPort = Number(process.env.FRONTEND_PORT || 5173);
const sourceDir = path.resolve(__dirname, 'src');

// A local HTML file cannot import the studio's chunks. Build the read-only
// renderer as one classic script, loaded by the studio only on export.
function htmlMapViewer(): Plugin {
  const id = 'virtual:html-map-viewer';
  return {
    name: 'html-map-viewer',
    resolveId(source) { if (source === id) return '\0' + id; },
    async load(source) {
      if (source !== '\0' + id) return;
      const bundle = await build({
        configFile: false, envFile: false, publicDir: false, logLevel: 'error',
        resolve: { alias: { '@': sourceDir } },
        esbuild: { jsxDev: false },
        define: { 'process.env.NODE_ENV': JSON.stringify('production') },
        build: {
          lib: { entry: path.join(sourceDir, 'html-map/viewer.tsx'), formats: ['iife'], name: 'ChronoGeoLabMap' },
          write: false, minify: 'esbuild',
        },
      });
      const result = Array.isArray(bundle) ? bundle[0] : bundle;
      if (!('output' in result)) throw new Error('Expected a standalone map viewer bundle.');
      const chunk = result.output[0];
      for (const file of Object.keys(chunk.modules)) {
        if (file.startsWith(sourceDir)) this.addWatchFile(file);
      }
      return 'export default ' + JSON.stringify(chunk.code);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), htmlMapViewer()],
  resolve: {
    alias: {
      "@": sourceDir,
    },
  },
  server: {
    host: frontendHost,
    port: frontendPort,
    proxy: {
      '/api': {
        target: `http://${backendProxyHost}:${backendPort}`,
        // Keep Host so Flask recognizes a same-origin request on custom dev ports.
        changeOrigin: false,
        xfwd: true,
      },
    },
  },
})
