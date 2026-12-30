import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {VitePWA} from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifestFilename: 'manifest-v7.webmanifest',
      manifest: {
        id: '/',
        name: 'MJ Music',
        short_name: 'MJ Music',
        description: 'MJ Music — full songs, synced lyrics, your library offline.',
        lang: 'en',
        dir: 'auto',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
        orientation: 'any',
        scope: '/',
        start_url: '/?source=pwa',
        categories: ['music', 'entertainment'],
        prefer_related_applications: false,
        icons: [
          {src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
          {src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
          {src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
        ],
        shortcuts: [
          {name: 'Search', short_name: 'Search', url: '/?tab=search', icons: [{src: '/icons/icon-192.png', sizes: '192x192'}]},
          {name: 'Library', short_name: 'Library', url: '/?tab=library', icons: [{src: '/icons/icon-192.png', sizes: '192x192'}]},
          {name: 'Downloads', short_name: 'Downloads', url: '/?tab=downloads', icons: [{src: '/icons/icon-192.png', sizes: '192x192'}]},
          {name: 'Radio', short_name: 'Radio', url: '/?tab=radio', icons: [{src: '/icons/icon-192.png', sizes: '192x192'}]},
        ],
        share_target: {
          action: '/',
          method: 'GET',
          params: {title: 'title', text: 'text', url: 'url'},
        },
        file_handlers: [
          {
            action: '/?tab=local',
            accept: {
              'audio/mpeg': ['.mp3'],
              'audio/mp4': ['.m4a', '.aac'],
              'audio/wav': ['.wav'],
              'audio/ogg': ['.ogg', '.opus'],
              'audio/flac': ['.flac'],
              'audio/webm': ['.webm'],
            },
          },
        ],
        launch_handler: {client_mode: ['focus-existing', 'auto']},
        handle_links: 'preferred',
      } as never,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        globIgnores: ['**/splash/**', '**/screenshots/**',
          // Lazy chunks cache on first use (runtime cacheFirst), not precache:
          '**/Legal-*.js', '**/lottie_light-*.js', '**/flac-*.js', '**/Collab-*.js',
          '**/local-*.js', '**/Account-*.js', '**/importer-*.js', '**/align-*.js',
          '**/align.worker-*.js', '**/Wizard-*.js', '**/tunemymusic-*.js', '**/mirror-*.js', '**/match-*.js',
          // Language dictionaries + YTM/Invidious fallbacks + lottie
          // animation JSONs: first use only, never install-time.
          '**/fr-de-es-*.js', '**/ru-uk-zh-ja-*.js', '**/ytmusic-*.js',
          '**/invidious-*.js', '**/empty-*.js', '**/success-*.js', '**/music-*.js'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: {enabled: false},
    }),
  ],
  build: {
    // Vendor code in its own long-cached chunk: app updates no longer
    // re-download React/Dexie, and chunks parse in parallel on open.
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          if (/node_modules\/(react|react-dom|scheduler|zustand)\//.test(id)) return 'vendor';
          if (id.includes('node_modules/dexie/')) return 'data';
          return undefined;
        },
      },
    },
  },
})
