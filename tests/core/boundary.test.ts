// @vitest-environment node
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ESLint, Linter } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const RULES: readonly string[] = ['no-restricted-imports', 'no-restricted-syntax'];
const eslint = new ESLint();

/**
 * Prüft Quelltext so, wie ihn das Projekt unter diesem Pfad prüft, aber nur mit den Grenzregeln:
 * Die übrigen brauchten Typen und damit das ganze Projekt.
 */
async function lint(path: string, code: string): Promise<string[]> {
    const rules = (await eslint.calculateConfigForFile(path))?.rules ?? {};
    const config: Linter.Config = {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser },
        rules: Object.fromEntries(Object.entries(rules).filter(([name]) => RULES.includes(name))),
    };
    return new Linter().verify(code, config, path).map(({ ruleId, message }) => ruleId ?? message);
}

const importing = (specifier: string): string => `import { x } from '${specifier}';`;

describe('Grenze des Kerns', () => {
    it.each([
        ['src/core/csv.ts', '../calculus/graph.ts'],
        ['src/core/csv.ts', '../app.ts'],
        ['src/core/csv.ts', '../ui/dom.ts'],
        ['src/core/curve/scan.ts', '../../calculus/graph.ts'],
        ['src/core/curve/scan.ts', '../../matrix/sheet.ts'],
        ['src/core/curve/scan.ts', '../../trigonometry/triangle-figure.ts'],
        ['src/core/calculus/integration/parts.ts', '../../../views/view.ts'],
        ['src/core/curve/scan.ts', '../fractal/../../ui/dom.ts'],
        ['src/core/csv.ts', './../ui/dom.ts'],
        ['src/core/csv.ts', '/src/app.ts'],
        ['src/core/csv.ts', 'node:fs'],
        ['src/core/curve/scan.ts', 'chart.js'],
    ])('verbietet in %s den Import von %s', async (path, specifier) => {
        expect(await lint(path, importing(specifier))).toEqual(['no-restricted-imports']);
    });

    it.each([
        ['src/core/csv.ts', './fractal/kinds.ts'],
        ['src/core/curve/scan.ts', '../fractal/kinds.ts'],
        ['src/core/calculus/integration/parts.ts', '../../exact/rational.ts'],
        ['src/plot/plot-view.ts', '../core/curve/scan.ts'],
    ])('erlaubt in %s den Import von %s', async (path, specifier) => {
        expect(await lint(path, importing(specifier))).toEqual([]);
    });

    it.each([
        "await import('../ui/dom.ts');",
        "await import('chart.js');",
        'await import(name);',
        "type T = import('../ui/dom.ts').Child;",
        '/(?<=x)y/;',
    ])('verbietet im Kern auch %s', async (code) => {
        expect(await lint('src/core/csv.ts', code)).toEqual(['no-restricted-syntax']);
    });

    it('lässt Ansichten ihren Code nachladen', async () => {
        expect(await lint('src/app.ts', "await import('./plot/plot-view.ts');")).toEqual([]);
    });

    it('gilt für jede Ordnerebene', async () => {
        const depths = readdirSync('src/core', { recursive: true, encoding: 'utf8' })
            .filter((path) => path.endsWith('.ts'))
            .map((path) => path.split(/[\\/]/).length - 1);
        for (const depth of new Set(depths)) {
            const path = `src/core/${'a/'.repeat(depth)}b.ts`;
            const outside = `${'../'.repeat(depth + 1)}app.ts`;
            expect(await lint(path, importing(outside)), path).toEqual(['no-restricted-imports']);
        }
    });

    it('lässt den Kern nur Namen benutzen, die es auch ohne Browser gibt', () => {
        const directory = resolve('src/core');
        const { config: raw } = ts.readConfigFile(join(directory, 'tsconfig.json'), (path) =>
            ts.sys.readFile(path),
        ) as { config: unknown };
        const { options } = ts.parseJsonConfigFileContent(raw, ts.sys, directory);
        const names = [
            'document',
            'window',
            'localStorage',
            'navigator',
            'location',
            'getComputedStyle',
            'HTMLElement',
            'Worker',
            'fetch',
            'process',
            'globalThis.document',
        ];
        const probe = join(directory, 'probe.ts').replaceAll('\\', '/');
        const source = names.map((name) => `void ${name};`).join('\n');
        const host = ts.createCompilerHost(options);
        const readSource = host.getSourceFile.bind(host);
        host.getSourceFile = (path, languageVersion, ...rest) =>
            path === probe
                ? ts.createSourceFile(path, `${source}\nvoid Math.max(1, 2);`, languageVersion)
                : readSource(path, languageVersion, ...rest);
        const program = ts.createProgram([probe], options, host);
        const file = program.getSourceFile(probe);
        const lines = program
            .getSemanticDiagnostics(file)
            .map(({ start = 0 }) => file?.getLineAndCharacterOfPosition(start).line);
        expect(lines).toEqual(names.map((_, index) => index));
    });
});

describe('Unterstützte Browser', () => {
    it.each([
        '/(?<![a-z])ln/;',
        '/(?<=x)y/;',
        'new RegExp(`(?<!${name})x`);',
        "RegExp('(?<=x)y');",
    ])('verbietet den Blick zurück in %s', async (code) => {
        expect(await lint('src/plot/plot-view.ts', code)).toEqual(['no-restricted-syntax']);
    });

    it('erlaubt benannte Gruppen und den Blick voraus', async () => {
        expect(await lint('src/plot/plot-view.ts', '/(?<name>x)(?=y)(?!z)/;')).toEqual([]);
    });
});
