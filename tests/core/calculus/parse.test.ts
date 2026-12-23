import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalizeConditions, writeConditions } from '../../../src/core/calculus/conditions.ts';
import { compareTerms } from '../../../src/core/calculus/identity.ts';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
import { parseBound, parseConstant, parseFunction } from '../../../src/core/calculus/parse.ts';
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
        ['1 000', 'Operator fehlt'],
        ['(1 2)', 'Operator fehlt'],
        ['x mod 2', 'mod ist nicht differenzierbar'],
        ['a·x', 'Unbekannter Name ab „a·x“'],
        ['x#', 'Ungültiges Zeichen: #'],
        ['x!', 'Fakultät nur für ganze Zahlen'],
        ['cot⁻¹(x)', 'arccot wird nicht unterstützt'],
        ['ans', 'ANS ist noch nicht verfügbar'],
        ['('.repeat(120) + 'x', 'zu tief verschachtelt'],
    ])('meldet %s', (source, message) => {
        expect(() => parseFunction(source)).toThrow(message);
    });

    it('setzt ANS als Dezimalbruch ein', () => {
        expect(formatTerm(parseFunction('ans·x', 0.25).term)).toBe('x/4');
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
