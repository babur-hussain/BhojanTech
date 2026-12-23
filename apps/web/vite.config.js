import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
// https://vitejs.dev/config/
export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
    build: {
        target: 'es2020',
        cssMinify: true,
        reportCompressedSize: false,
        chunkSizeWarningLimit: 650,
        rollupOptions: {
            output: {
                manualChunks: function (id) {
                    if (!id.includes('node_modules'))
                        return;
                    if (/\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(react|react-dom|react-router-dom|react-router|scheduler|zustand)\//.test(id)) {
                        return 'vendor-react';
                    }
                    if (id.includes('@lottiefiles')) {
                        return 'vendor-lottie';
                    }
                    if (id.includes('recharts') || id.includes('d3-')) {
                        return 'vendor-charts';
                    }
                    if (id.includes('firebase')) {
                        return 'vendor-firebase';
                    }
                    if (id.includes('@zxing')) {
                        return 'vendor-barcode';
                    }
                    if (id.includes('react-markdown') || id.includes('remark-') || id.includes('unified') || id.includes('micromark')) {
                        return 'vendor-markdown';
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
