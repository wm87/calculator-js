import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const CONTENT_SECURITY_POLICY = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    'trusted-types fx-007-worker',
].join('; ');

/** Nur im Build: Der Dev-Server injiziert für HMR Inline-Styles und WebSocket-Verbindungen. */
function contentSecurityPolicy(): Plugin {
    return {
        name: 'content-security-policy',
        apply: 'build',
        transformIndexHtml: () => [
            {
                tag: 'meta',
                attrs: {
                    'http-equiv': 'Content-Security-Policy',
                    content: CONTENT_SECURITY_POLICY,
                },
                injectTo: 'head-prepend',
            },
        ],
    };
}

export default defineConfig({
    // Relative Pfade: Der Build läuft an jeder Adresse, auch im Unterordner von GitHub Pages.
    base: './',
    plugins: [contentSecurityPolicy()],
    test: {
        environment: 'jsdom',
        include: ['tests/**/*.test.ts'],
        // Unter Last und mit Coverage dauern Nachladen und Beweise länger als die Voreinstellung.
        testTimeout: 30_000,
        hookTimeout: 30_000,
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            // Diese Ansichten brauchen ein echtes Canvas und werden mit Playwright geprüft.
            exclude: ['src/main.ts', 'src/plot/**', 'src/fractal/**', 'src/calculus/graph.ts'],
            reporter: ['text', 'lcov', 'html'],
            thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
        },
    },
    build: {
        target: 'es2022',
        chunkSizeWarningLimit: 700,
        rolldownOptions: {
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: 'charts',
                            test: /[\\/]node_modules[\\/](chart\.js|chartjs-plugin-zoom)[\\/]/,
                        },
                    ],
                },
            },
        },
    },
});
