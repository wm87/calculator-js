import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Prüfsummen der Skripte, die im HTML selbst stehen; jedes andere eingebettete Skript ist verboten. */
const hashInlineScripts = (html: string): string[] =>
    Array.from(
        html.matchAll(/<script>(.*?)<\/script>/gs),
        ([, source = '']) => `'sha256-${createHash('sha256').update(source).digest('base64')}'`,
    );

const contentSecurityPolicyOf = (html: string): string =>
    [
        "default-src 'none'",
        `script-src ${["'self'", ...hashInlineScripts(html)].join(' ')}`,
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
        transformIndexHtml: (html) => [
            {
                tag: 'meta',
                attrs: {
                    'http-equiv': 'Content-Security-Policy',
                    content: contentSecurityPolicyOf(html),
                },
                injectTo: 'head-prepend',
            },
        ],
    };
}

/** Die ältesten Versionen aus dem README; danach richtet sich, was der Build umschreibt. */
const BROWSERS = ['chrome110', 'edge110', 'firefox121', 'safari16'];

export default defineConfig(({ mode }) => ({
    // Relative Pfade: Der Build läuft an jeder Adresse, auch im Unterordner von GitHub Pages.
    base: './',
    plugins: [contentSecurityPolicy()],
    test: {
        environment: 'jsdom',
        include: ['tests/**/*.test.ts'],
        setupFiles: mode === 'fuzz' ? 'tests/setup-fuzz.ts' : 'tests/setup.ts',
        // Eine leere Liste ließe Prüfungen in einer Schleife sonst unbemerkt aus.
        expect: { requireAssertions: true },
        // Bricht nur Hänger ab: Mit Coverage braucht mancher Beweis über 20 s, unter Last mehr.
        testTimeout: mode === 'fuzz' ? 600_000 : 120_000,
        hookTimeout: 30_000,
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            // Der Einstieg startet nur die App; ihn prüft Playwright.
            exclude: ['src/main.ts'],
            reporter: ['text', 'lcov', 'html'],
            thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
        },
    },
    build: {
        target: BROWSERS,
        // Der Ersatz für alte Browser lädt mit fetch() nach, was die CSP verbietet.
        modulePreload: { polyfill: false },
        // Die Lizenztexte der gebündelten Bibliotheken; der Minifier entfernt sie aus dem Code.
        license: { fileName: 'licenses.txt' },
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
}));
