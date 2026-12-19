import { defineConfig } from 'vite';

export default defineConfig({
    test: {
        environment: 'jsdom',
        coverage: {
            provider: 'v8',
            reporter: ['text', 'lcov', 'html'],
            thresholds: {
                statements: 75,
                branches: 68,
                functions: 80,
                lines: 82,
            },
        },
    },
    build: {
        target: 'es2022',
        chunkSizeWarningLimit: 700,
        rollupOptions: {
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: 'charts',
                            test: /[\\/]node_modules[\\/](chart\.js|chartjs-plugin-zoom)[\\/]/,
                        },
                        {
                            name: 'math',
                            test: /[\\/]node_modules[\\/]mathjs[\\/]/,
                        },
                    ],
                },
            },
        },
    },
});
