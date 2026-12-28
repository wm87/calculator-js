import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const HTML_STRING_SINKS = ['innerHTML', 'outerHTML', 'insertAdjacentHTML'];

const LOOKBEHIND = String.raw`/\(\?<[=!]/`;
const NO_LOOKBEHIND = [
    `Literal[regex.pattern=${LOOKBEHIND}]`,
    `TemplateElement[value.raw=${LOOKBEHIND}]`,
    `Literal[value=${LOOKBEHIND}]`,
].map((selector) => ({
    selector,
    message: 'Safari kennt den Blick zurück (?<…) erst ab 16.4 und verwirft sonst die ganze Datei.',
}));

const CORE_MESSAGE = 'Der Kern benutzt nur sich selbst: keine Ansichten, keine Pakete.';

/**
 * Erlaubt im Kern nur Importe, die in `src/core` bleiben: je Ordnerebene einen Schritt hinauf und
 * danach nur noch hinab. Umwege wie `./../ui` oder `../curve/../../ui` passen nicht dazu.
 */
const coreBoundary = (depth) => {
    const start = depth === 0 ? '\\./' : `(\\./|(\\.\\./){1,${depth}})`;
    return {
        files: [`src/core/${'*/'.repeat(depth)}*.ts`],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: `^(?!${start}([a-z0-9-]+/)*[a-z0-9-]+\\.ts$)`,
                            message: CORE_MESSAGE,
                        },
                    ],
                },
            ],
            // Die Regel darüber sieht nur Importe am Anfang der Datei.
            'no-restricted-syntax': [
                'error',
                ...NO_LOOKBEHIND,
                { selector: 'ImportExpression, TSImportType', message: CORE_MESSAGE },
            ],
        },
    };
};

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
            'no-restricted-syntax': ['error', ...NO_LOOKBEHIND],
        },
    },
    // Globale Namen des Browsers fehlen dem Kern schon beim Übersetzen: src/core/tsconfig.json.
    ...[0, 1, 2].map(coreBoundary),
);
