import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {VitePWA} from 'vite-plugin-pwa'
export default defineConfig({plugins:[react(),VitePWA({registerType:'autoUpdate',manifest:{name:'MJ Music',short_name:'MJ Music',description:'Premium music streaming PWA by Mouade',theme_color:'#faf7f2',background_color:'#faf7f2',display:'standalone',icons:[{src:'/icons/icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'}]},workbox:{globPatterns:['**/*.{js,css,html,svg}'],runtimeCaching:[{urlPattern:/^https:\/\/(discoveryprovider\.audius\.co|itunes\.apple\.com|lrclib\.net)\//,handler:'NetworkFirst',options:{cacheName:'mj-api',expiration:{maxEntries:80,maxAgeSeconds:3600}}}]}})]})
