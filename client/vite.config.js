import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'fs';
import { oxypaceResponsiveRemPlugin } from './vite-responsive-rem-plugin.js';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'));

// Base path logic:
// - desktop build → './' (relative paths for Electron)
// - production portal build → '/portal' (served under oxypace.com.tr/portal)
// - development → '/' (local dev server)
const portalBase = process.env.VITE_APP_TARGET === 'desktop' ? './' : '/';

export default defineConfig({
    base: portalBase,
    plugins: [react(), tailwindcss(), oxypaceResponsiveRemPlugin()],
    define: {
        // Inject package.json version so Footer (and any component) can read it at runtime
        'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
    },
    server: {
        port: 5173,
        proxy: {
            '/api': {
                target: 'http://localhost:5000',
                changeOrigin: true,
                secure: false,
            },
        },
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        sourcemap: false,
        // Performance optimizations (esbuild is default and faster)
        minify: 'esbuild',
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes('node_modules')) {
                        if (id.includes('three') || id.includes('globe.gl') || id.includes('react-globe.gl')) {
                            return 'globe-visualization';
                        }
                        if (id.includes('@livekit') || id.includes('livekit-client')) {
                            return 'livekit';
                        }
                        if (id.includes('lucide-react')) {
                            return 'lucide';
                        }
                        if (id.includes('hls.js')) {
                            return 'hls-player';
                        }
                        if (id.includes('react-player') || id.includes('vidstack') || id.includes('@vidstack') || id.includes('media-icons')) {
                            return 'media-players';
                        }
                        if (id.includes('@ffmpeg') || id.includes('gif.js') || id.includes('gifuct-js')) {
                            return 'media-transcoder';
                        }
                        if (id.includes('socket.io-client')) {
                            return 'socket';
                        }
                        return 'vendor';
                    }
                }
            }
        },
        chunkSizeWarningLimit: 500,
    },
    esbuild: {
        drop: ['console', 'debugger'], // Remove console.log in production
    },
});
