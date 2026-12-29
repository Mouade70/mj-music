import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {VitePWA} from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      manifestFilename: 'manifest-v4.webmanifest',
      manifest: {
        name: 'MJ Music',
        short_name: 'MJ Music',
        description: 'MJ Music',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
          {src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
          {src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
          {src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any'},
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        runtimeCaching: [
          {
            // Music API JSON: serve the cached copy instantly and
            // refresh behind it (was NetworkFirst = wait up to 6s).
            urlPattern: /^https:\/\/(saavn|saavnx|jiosaavnsearch-up)\.vercel\.app\/api\//,
            handler: 'StaleWhileRevalidate',
            options: {cacheName: 'mj-api', expiration: {maxEntries: 160, maxAgeSeconds: 1800}},
          },
          {
            urlPattern: /^https:\/\/itunes\.apple\.com\//,
            handler: 'StaleWhileRevalidate',
            options: {cacheName: 'mj-itunes', expiration: {maxEntries: 160, maxAgeSeconds: 3600}},
          },
          {
            urlPattern: /^https:\/\/api\.audius\.co\//,
            handler: 'StaleWhileRevalidate',
            options: {cacheName: 'mj-audius', expiration: {maxEntries: 60, maxAgeSeconds: 1800}},
          },
          {
            // Official artwork CDNs (Apple/Deezer/Saavn): immutable
            // per size, cache-first for a month. These were NOT cached
            // at all before, so every cover re-downloaded per session.
            urlPattern: /^https:\/\/[^/]*mzstatic\.com\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-art-apple', expiration: {maxEntries: 600, maxAgeSeconds: 30 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/[^/]*dzcdn\.net\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-art-deezer', expiration: {maxEntries: 400, maxAgeSeconds: 30 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/c\.saavncdn\.com\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-artwork', expiration: {maxEntries: 400, maxAgeSeconds: 30 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/flagcdn\.com\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-flags', expiration: {maxEntries: 120, maxAgeSeconds: 30 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/lrclib\.net\//,
            handler: 'StaleWhileRevalidate',
            options: {cacheName: 'mj-lyrics', expiration: {maxEntries: 120, maxAgeSeconds: 30 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\//,
            handler: 'StaleWhileRevalidate',
            options: {cacheName: 'mj-font-css', expiration: {maxEntries: 10, maxAgeSeconds: 7 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-fonts', expiration: {maxEntries: 40, maxAgeSeconds: 365 * 24 * 3600}},
          },
          {
            urlPattern: /\/data\/fallback\.json$/,
            handler: 'StaleWhileRevalidate',
            options: {cacheName: 'mj-fallback', expiration: {maxEntries: 4, maxAgeSeconds: 7 * 24 * 3600}},
          },
        ],
      },
    }),
  ],
})
