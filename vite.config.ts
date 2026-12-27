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
        description: 'Full songs only — YouTube Music catalog with an Innertube engine, by Mouade',
        theme_color: '#0b0f0e',
        background_color: '#0b0f0e',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any'},
          {src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable'},
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg}'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/(lrclib\.net|discoveryprovider\.audius\.co)\//,
            handler: 'NetworkFirst',
            options: {cacheName: 'mj-api', expiration: {maxEntries: 80, maxAgeSeconds: 3600}},
          },
          {
            urlPattern: /^https:\/\/(yt3\.googleusercontent\.com|i\.ytimg\.com)\//,
            handler: 'CacheFirst',
            options: {cacheName: 'mj-artwork', expiration: {maxEntries: 160, maxAgeSeconds: 7 * 24 * 3600}},
          },
        ],
      },
    }),
  ],
})
