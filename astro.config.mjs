// @ts-check
import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import tailwindcss from '@tailwindcss/vite';

// Static output for Cloudflare Pages: no adapter, no SSR runtime, no secrets.
// Cloudflare Pages build command: `npm run build`, output directory: `dist`.
export default defineConfig({
  site: 'https://emtido.com',
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [preact()],
  vite: {
    plugins: [tailwindcss()],
  },
});
