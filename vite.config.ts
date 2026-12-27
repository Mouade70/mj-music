import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {VitePWA} from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'MJ Music',
        short_name: 'MJ Music',
        description: 'Full songs only — never 30-second previews. By Mouade.',
        theme_color: '#121110',
        background_color: '#121110',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any'},
          {src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable'},
        ],
      },
      workbox: {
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
