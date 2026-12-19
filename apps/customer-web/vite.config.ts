import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: {
    port: 5174, // Separate from management web app (which might use 5173 or something)
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/server\.bhojantech\.lfvs\.in\/api\/v1\/public\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'public-api-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 5 // 5 minutes
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      },
      manifest: {
        name: 'Order from Restaurant',
        short_name: 'Menu',
        description: 'Scan & Order directly from your phone',
        theme_color: '#B91C1C', // Match restaurant primary color
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (/\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(react|react-dom|react-router-dom|react-router|scheduler)\//.test(id)) {
            return 'vendor-react';
          }
          if (id.includes('socket.io-client') || id.includes('axios')) {
            return 'vendor-network';
          }
          if (id.includes('lucide-react')) {
            return 'vendor-icons';
          }
        },
      },
    },
  },
});
