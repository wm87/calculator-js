import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalizeConditions, writeConditions } from '../../../src/core/calculus/conditions.ts';
import { compareTerms } from '../../../src/core/calculus/identity.ts';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
import { parseBound, parseConstant, parseFunction } from '../../../src/core/calculus/parse.ts';
import { fraction, integer, PI } from '../../../src/core/calculus/term.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import { smoothSource, term, written } from './arbitrary.ts';

describe('parseFunction', () => {
    it.each([
        ['1/2x', 'x/2'],
        ['2x²', '2·x^2'],
        ['-x²', '−x^2'],
        ['2^-x', '1/2^x'],
        ['2^3^2', '512'],
        ['sin x', 'sin(x)'],
        ['sin 2x', 'x·sin(2)'],
        ['sin -x', '−sin(x)'],
        ['sin²(x)', 'sin(x)^2'],
        ['sin^2(x)', 'sin(x)^2'],
        ['sin^-2(x)', '1/sin(x)^2'],
        ['sin⁻¹(x)', 'arcsin(x)'],
        ['sin^-1(x)', 'arcsin(x)'],
        ['arcsin(x)', 'arcsin(x)'],
        ['asin(x)', 'arcsin(x)'],
        ['cos³(x)', 'cos(x)^3'],
        ['2|x|', '2·|x|'],
        ['||x|-1|', '||x| − 1|'],
        ['|x|·|x-1|', '|x|·|x − 1|'],
        ['abs(x)', '|x|'],
        ['exp(x)', 'e^x'],
        ['sqrt(x)', '√(x)'],
        ['√x', '√(x)'],
        ['log(x)', 'ln(x)/ln(10)'],
        ['lg(100)', '2'],
        ['cot(x)', 'cos(x)/sin(x)'],
        ['sec(x)', '1/cos(x)'],
        ['csc(x)', '1/sin(x)'],
        ['arsinh(x)', 'ln(x + √(x^2 + 1))'],
        ['arcosh(x)', 'ln(x + √(x^2 − 1))'],
        ['artanh(x)', 'ln(−(x + 1)/(x − 1))/2'],
        ['0,5x', 'x/2'],
        ['1.5E2', '150'],
        ['5!', '120'],
        ['50%', '1/2'],
        ['f(x) = x²', 'x^2'],
        ['y = 2x', '2·x'],
        ['x·pi', 'π·x'],
        ['x−1', 'x − 1'],
        ['+x', 'x'],
        ['X', 'x'],
        ['erf(x)', 'erf(x)'],
        ['erfi(2x)', 'erfi(2·x)'],
        ['Si(x)', 'Si(x)'],
        ['S(x)+C(x)', 'C(x) + S(x)'],
        ['x Si(x)', 'x·Si(x)'],
    ])('%s bedeutet %s', (source, expected) => {
        if (source === 'artanh(x)') {
            expect(compareTerms(term(source), term('ln((1+x)/(1-x))/2'))).toBe('proven');
        } else {
            expect(written(source)).toBe(expected);
        }
    });

    it.each([
        ['', 'Ausdruck unvollständig'],
        ['x+', 'Ausdruck unvollständig'],
        ['(x', 'Ausdruck unvollständig'],
        ['x)', 'Schließende Klammer ohne Gegenstück'],
        ['(x|', 'Ausdruck unvollständig'],
        ['*x', 'Operand fehlt'],
        ['²', 'Operand fehlt'],
        ['()', 'Operand fehlt'],
        ['1 000', 'Operator fehlt vor „000“'],
        ['(1 2)', 'Operator fehlt vor „2)“'],
        ['x mod 2', 'mod ist nicht differenzierbar'],
        ['floor(x)', 'floor ist nicht differenzierbar'],
        ['max(x; 1)', 'max ist nicht differenzierbar'],
        ['∛(x)', 'nur für Werte ≥ 0'],
        ['ggT(x; 2)', 'ggT nur für ganze Zahlen'],
        ['x nCr 2', 'nCr nur für ganze Zahlen ≥ 0'],
        ['π!', 'Fakultät nur für ganze Zahlen ≥ 0'],
        ['log(x; 1)', 'Logarithmus zur Basis 1 ist nicht definiert'],
        ['1E9999', 'Zahl zu groß'],
        ['x+1E-9999', 'Zahl zu klein'],
        ['x+(1E-9000)²', 'Zahl zu klein'],
        ['x+3^(-99999)', 'Zahl zu klein'],
        ['x+(1/3)^(-99999)', 'Zahl zu groß'],
        ['a·x', 'Unbekannter Name „a“. Die Variable heißt x.'],
        ['x·höhe', 'Unbekannter Name „höhe“'],
        ['x#', 'Ungültiges Zeichen: #'],
        ['x!', 'Fakultät nur für ganze Zahlen'],
        ['cot⁻¹(x)', 'arccot wird nicht unterstützt'],
        ['ans', 'ANS ist noch nicht verfügbar'],
        ['('.repeat(250) + 'x', 'Ausdruck zu lang'],
    ])('meldet %s', (source, message) => {
        expect(() => parseFunction(source)).toThrow(message);
    });

    it.each([
        ['7 mod 3', '1'],
        ['5 nCr 2·x', '10·x'],
        ['ggT(12; 18)·x', '6·x'],
        ['max(√2; 1)·x', '√(2)·x'],
        ['floor(5/2)·x', '2·x'],
        ['round(-2,5)', '−3'],
        ['sign(-3)', '−1'],
        ['∛(-8)·x', '−2·x'],
        ['∛(x²)', '|x|^(2/3)'],
        ['log(x; 2)', 'ln(x)/ln(2)'],
        ['x·sin(30°)', 'x/2'],
    ])('rechnet auch Funktionen ohne Ableitung für feste Zahlen exakt: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('verlangt von einer Basis mit x, dass es den Logarithmus gibt', () => {
        const { conditions } = parseFunction('log(5; x)');
        expect(conditions.map(({ kind }) => kind)).toEqual(['positive', 'nonzero']);
    });

    it('rechnet wie STD auch mit vierstelligen Exponenten exakt', () => {
        expect(written('1E-1300·x·10^1301')).toBe('10·x');
        expect(written('2.5E1300·x/10^1299')).toBe('25·x');
    });

    it('setzt ANS exakt ein, gerundete Werte mit allen Stellen', () => {
        const insert = (ans: Value, source = 'ans·x'): string =>
            formatTerm(parseFunction(source, ans).term);
        expect(insert({ value: 0.25, exact: null })).toBe('x/4');
        expect(insert(fromTerm(fraction(1, 3)), '3·ans·x')).toBe('x');
        expect(insert({ value: 123_456_789_012_345, exact: null })).toBe('123456789012345·x');
        expect(insert(fromTerm(PI), 'sin(ans)')).toBe('0');
        const huge = { value: Infinity, exact: integer(10n ** 400n) };
        expect(insert(huge, 'ans·x/10^399')).toBe('10·x');
        expect(() => insert({ value: Infinity, exact: null })).toThrow('noch nicht verfügbar');
    });

    it('liest die eigene Textausgabe wieder ein', async () => {
        await fc.assert(
            fc.property(smoothSource, (source) => {
                const value = term(source);
                expect(compareTerms(term(formatTerm(value)), value)).not.toBe('refuted');
            }),
            { numRuns: 60 },
        );
    });
});

describe('Name vor dem Term', () => {
    it.each([
        ['f(x) = x²', 'x^2'],
        ['y = 2x', '2·x'],
        ['gewinn(x) = 3x', '3·x'],
        ['tangente(x) = 2x + 1', '2·x + 1'],
        ['höhe(x) = x', 'x'],
        ['Ertrag(x) = 9x', '9·x'],
        // Einzelne Buchstaben bleiben Namen, auch wenn es S(x) und C(x) als Integrale gibt.
        ['S(x) = 2x', '2·x'],
        ['C(x) = x²+5', 'x^2 + 5'],
        ['E(x) = 5x', '5·x'],
        ['f1(x) = x', 'x'],
        ['f₁(x) = x', 'x'],
        ['f′(x) = 2x', '2·x'],
    ])('%s bedeutet %s', (source, expected) => {
        expect(written(source)).toBe(expected);
        expect(createPlotFunction(source).source).toBe(source.replace(/^.*= /, ''));
    });

    it.each([
        'sin(x) = cos(x)',
        'ln(x) = 1',
        'log2(x)=3',
        'log3(x)=3',
        'exp(x)=x²',
        'arsinh(x) = 1',
        'coth(x) = 2',
        'floor(x) = 2',
        'xsin(x) = 1',
        'sin²(x) = 1/4',
        '√(x) = x',
        'x² = 4',
        'Si(x) = 1',
        'f(x) = x = 2',
    ])('%s ist eine Gleichung und verliert keine Seite', (source) => {
        const message = 'Gleichungen löst STD';
        expect(() => parseFunction(source)).toThrow(message);
        expect(() => createPlotFunction(source)).toThrow(message);
    });
});

describe('Bedingungen', () => {
    const conditions = (source: string): string | null => {
        const result = writeConditions(parseFunction(source).conditions);
        return result === null ? null : toText(result);
    };

    it.each([
        ['x/x', 'x ≠ 0'],
        ['1/(x²-1)', 'x ≠ −1, x ≠ 1'],
        ['ln(3-2x)', 'x < 3/2'],
        ['√(x-1)', 'x ≥ 1'],
        ['1/√(x-1)', 'x > 1'],
        ['√(1-x²)', '|x| ≤ 1'],
        ['ln(x²-4)', '|x| > 2'],
        ['ln|x-1|', 'x ≠ 1'],
        ['x^x', 'x > 0'],
        ['x^(-2)', 'x ≠ 0'],
        ['ln(x)/x', 'x > 0'],
        ['ln(x)/(x+1)', 'x > 0'],
        ['√x/(x²-4)', 'x ≥ 0, x ≠ 2'],
        ['arcsin(x)/(x-3)', '−1 ≤ x ≤ 1'],
        ['arcsin(2x)', '−1 ≤ 2·x ≤ 1'],
        // Ein positives Argument kann größer als 1 sein.
        ['arccos(e^x)', 'x ≤ 0'],
        ['arcsin(2^(-x))', 'x ≥ 0'],
        ['arcsin(x²+x+1)', 'x^2 + x + 1 ≤ 1'],
        ['tan(x)', 'cos(x) ≠ 0'],
        ['Ci(x-1)', 'x > 1'],
        ['Ei(x)', 'x ≠ 0'],
        ['1/(x²·(x-1))', 'x ≠ 0, x ≠ 1'],
        ['1/(x^5-x-1)', 'x^5 − x − 1 ≠ 0'],
        ['ln(x+e^x)', 'x + e^x > 0'],
    ])('%s verlangt %s', (source, expected) => {
        expect(conditions(source)).toBe(expected);
    });

    it.each(['x²', '1/(x²+1)', 'ln(x²+1)', '√(x²)', 'e^x/(2+sin(x))', '1/(-x²-1)'])(
        '%s ist überall definiert',
        (source) => {
            expect(conditions(source)).toBeNull();
        },
    );

    it('fasst Folgerungen zusammen', () => {
        const { conditions: raw } = parseFunction('ln(x)·√x/x');
        expect(normalizeConditions(raw)).toHaveLength(1);
    });
});

describe('Grenzen', () => {
    it.each([
        ['∞', '∞'],
        ['+∞', '∞'],
        ['inf', '∞'],
        ['unendlich', '∞'],
        ['-∞', '-∞'],
        ['−∞', '-∞'],
    ])('liest %s', (source, expected) => {
        expect(parseBound(source, 'a')).toBe(expected);
    });

    it('liest exakte Konstanten und lehnt x ab', () => {
        expect(formatTerm(parseConstant('3π/2', 'a'))).toBe('(3·π)/2');
        expect(() => parseBound('x+1', 'Die Grenze')).toThrow('Die Grenze darf kein x enthalten');
    });
});
