import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const HTML_STRING_SINKS = ['innerHTML', 'outerHTML', 'insertAdjacentHTML'];

export default defineConfig(
    globalIgnores(['dist/', 'coverage/', 'playwright-report/', 'test-results/']),
    js.configs.recommended,
    {
        files: ['**/*.ts'],
        extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
        languageOptions: {
            globals: globals.browser,
            parserOptions: { projectService: true },
        },
        rules: {
            '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
            // Ein `default` ist eine bewusste Entscheidung für alle übrigen Fälle.
            '@typescript-eslint/switch-exhaustiveness-check': [
                'error',
                { considerDefaultExhaustiveForUnions: true },
            ],
            // tsconfig verlangt die Klammerschreibweise für Indexsignaturen.
            '@typescript-eslint/dot-notation': 'off',
            eqeqeq: ['error', 'always', { null: 'ignore' }],
        },
    },
    {
        files: ['src/**/*.ts'],
        rules: {
            'no-restricted-properties': [
                'error',
                ...HTML_STRING_SINKS.map((property) => ({
                    property,
                    message: 'Elemente über h() aus src/ui/dom.ts erzeugen.',
                })),
            ],
        },
    },
    {
        files: ['src/core/**/*.ts'],
        rules: {
            'no-restricted-globals': ['error', 'document', 'window', 'localStorage'],
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: [
                                '**/ui/**',
                                '**/views/**',
                                '**/plot/**',
                                '**/src/calculus/**',
                                '**/fractal/**',
                                '**/*-view.ts',
                            ],
                        },
                    ],
                },
            ],
        },
    },
);
