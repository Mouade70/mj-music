import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {VitePWA} from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      manifestFilename: 'manifest-v2.webmanifest',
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
        globPatterns: ['**/*.{js,css,html,svg}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/(saavn|saavnx|jiosaavnsearch-up)\.vercel\.app\/api\//,
            handler: 'NetworkFirst',
            options: {cacheName: 'mj-api', networkTimeoutSeconds: 6, expiration: {maxEntries: 90, maxAgeSeconds: 3600}},
          },
          {
            urlPattern: /^https:\/\/c\.saavncdn\.com\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-artwork', expiration: {maxEntries: 220, maxAgeSeconds: 14 * 24 * 3600}},
          },
          {
            urlPattern: /^https:\/\/lrclib\.net\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-lyrics', expiration: {maxEntries: 80, maxAgeSeconds: 30 * 24 * 3600}},
          },
        ],
      },
    }),
  ],
})
