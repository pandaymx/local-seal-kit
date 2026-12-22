import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const PRECACHE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.wasm',
  '.png',
  '.svg',
  '.webmanifest',
  '.json',
]);

function walkDistFiles(rootDir: string, currentDir = rootDir): string[] {
  const results: string[] = [];
  if (!fs.existsSync(currentDir)) return results;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDistFiles(rootDir, full));
    } else if (entry.isFile()) {
      const rel = './' + path.relative(rootDir, full).replace(/\\/g, '/');
      if (rel === './sw.js') continue;
      if (PRECACHE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        results.push(rel);
      }
    }
  }
  return results.sort();
}

function offlinePwaPlugin(): Plugin {
  let outDir = 'dist';
  let isBuild = false;

  return {
    name: 'local-seal-offline-pwa',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    transformIndexHtml(html) {
      if (!isBuild) return html;
      const metaTag = `    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />\n`;
      if (html.includes('Content-Security-Policy')) return html;
      return html.replace('<head>', `<head>\n${metaTag}`);
    },
    closeBundle() {
      if (!isBuild || !fs.existsSync(outDir)) return;
      const files = walkDistFiles(outDir);
      const urls = Array.from(new Set(['./', './index.html', ...files]));
      const buildStamp = new Date().toISOString().replace(/[:.]/g, '-');
      const cacheName = `local-seal-kit-${buildStamp}`;

      const swSource = `// Auto-generated offline-first Service Worker for LocalSeal Kit (印匣)
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(urls, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        PRECACHE_URLS.map((url) => {
          const resolved = new URL(url, self.registration.scope).href;
          return cache.add(new Request(resolved, { cache: 'reload' })).catch((err) => {
            console.warn('[SW] Precache skipped:', resolved, err);
          });
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('local-seal-kit-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Strict zero-upload / local-only: never proxy external origins through SW
  if (url.origin !== self.location.origin) {
    event.respondWith(
      new Response('Blocked external network request (LocalSeal offline policy)', {
        status: 503,
        statusText: 'Offline Only',
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match(new URL('./index.html', self.registration.scope).href);
          }
          return new Response('Offline resource unavailable', { status: 503 });
        });
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
`;

      fs.writeFileSync(path.join(outDir, 'sw.js'), swSource, 'utf8');
      console.log(`[offline-pwa] Generated dist/sw.js with ${urls.length} precached local assets.`);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), offlinePwaPlugin()],
  optimizeDeps: {
    exclude: ['@jsquash/webp', '@jsquash/avif'],
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'esnext',
    assetsInlineLimit: 0,
  },
});
