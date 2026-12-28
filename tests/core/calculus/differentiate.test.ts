import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    derivativeOf,
    differentiate,
    explainDerivative,
} from '../../../src/core/calculus/differentiate.ts';
import { compareTerms, isProvablyZero } from '../../../src/core/calculus/identity.ts';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { call, subtract, X, type FunctionName } from '../../../src/core/calculus/term.ts';
import { smoothSource, term } from './arbitrary.ts';

describe('derivativeOf', () => {
    it.each([
        ['5', '0'],
        ['x', '1'],
        ['x³-3x', '3·x^2 − 3'],
        ['(2x+1)^5', '10·(2·x + 1)^4'],
        ['√x', '1/(2·√(x))'],
        ['1/x', '−1/x^2'],
        ['x/(x²+1)', '(1 − x^2)/(x^2 + 1)^2'],
        ['x²·sin(x)', 'x^2·cos(x) + 2·x·sin(x)'],
        ['x²·e^x', 'x·(x + 2)·e^x'],
        ['e^(-x²)', '−2·x·e^(−x^2)'],
        ['2^x', '2^x·ln(2)'],
        ['x^x', '(ln(x) + 1)·x^x'],
        ['x^sin(x)', '(cos(x)·ln(x) + sin(x)/x)·x^(sin(x))'],
        ['ln(x)/x', '(1 − ln(x))/x^2'],
        ['ln|cos(x)|', '−tan(x)'],
        ['tan(x)', '1/cos(x)^2'],
        ['arcsin(x/2)', '1/√(4 − x^2)'],
        ['arccos(x)', '−1/√(1 − x^2)'],
        ['arctan(x)', '1/(x^2 + 1)'],
        ['sinh(x)', 'cosh(x)'],
        ['cosh(x)', 'sinh(x)'],
        ['tanh(x)', '1/cosh(x)^2'],
        ['|x|', 'x/|x|'],
        ['x·|x|', '2·|x|'],
        ['sin²(x)+cos²(x)', '0'],
        ['ln(x+√(x²+1))', '1/√(x^2 + 1)'],
        ['log(x)', '1/(x·ln(10))'],
        // Das Quadrat des Arguments wäre zu groß, nötig ist es hier nicht.
        ['ln(10^5000·x)', '1/x'],
        ['ln(x/10^5000)', '1/x'],
    ])('(%s)′ = %s', (source, expected) => {
        const derivative = derivativeOf(term(source));
        expect(compareTerms(derivative, term(expected))).toBe('proven');
        expect(formatTerm(derivative)).toBe(expected);
    });

    it.each<[FunctionName, string]>([
        ['erf', '(2·e^(−x^2))/√(π)'],
        ['erfi', '(2·e^(x^2))/√(π)'],
        ['Si', 'sin(x)/x'],
        ['Ci', 'cos(x)/x'],
        ['Ei', 'e^x/x'],
        ['S', 'sin((π·x^2)/2)'],
        ['C', 'cos((π·x^2)/2)'],
    ])('leitet die Integralfunktion %s ab', (name, expected) => {
        expect(formatTerm(derivativeOf(call(name, X)))).toBe(expected);
    });

    it('stimmt mit dem Differenzenquotienten überein', async () => {
        await fc.assert(
            fc.property(smoothSource, fc.double({ min: -2, max: 2, noNaN: true }), (source, x) => {
                const value = term(source);
                const f = toFunction(value);
                const slope = (h: number): number =>
                    (8 * (f(x + h) - f(x - h)) - (f(x + 2 * h) - f(x - 2 * h))) / (12 * h);
                const numeric = slope(1e-4);
                const exact = toFunction(derivativeOf(value))(x);
                const tolerance = 1e-4 * Math.max(1, Math.abs(exact));
                // An Knicken und bei sehr steilem Verlauf hängt der Quotient von der Schrittweite ab.
                const isReliable = [3e-4, 2e-5].every(
                    (h) => Math.abs(slope(h) - numeric) < 0.1 * tolerance,
                );
                // Ein Knick verfälscht den Quotienten um höchstens die Hälfte dieses Werts.
                const bend = Math.abs(f(x + 2e-5) - 2 * f(x) + f(x - 2e-5)) / 2e-5;
                fc.pre(Number.isFinite(exact) && isReliable && bend < tolerance);
                expect(Math.abs(numeric - exact)).toBeLessThan(tolerance);
            }),
            { numRuns: 150 },
        );
    });

    it('ändert beim Vereinfachen nichts am Wert', async () => {
        await fc.assert(
            fc.property(smoothSource, (source) => {
                const value = term(source);
                expect(compareTerms(differentiate(value), derivativeOf(value))).not.toBe('refuted');
            }),
            { numRuns: 60 },
        );
    });
});

describe('explainDerivative', () => {
    const rules = (source: string): string[] =>
        explainDerivative(term(source)).map(({ rule }) => rule);

    it.each([
        ['x²', ['Potenzregel']],
        ['3x²+x', ['Potenzregel']],
        ['2sin(x)', ['Faktorregel', 'Grundableitung', 'Zusammenfassen']],
        ['sin(x)-e^x+1', ['Summenregel', 'Grundableitung', 'Grundableitung', 'Zusammenfassen']],
        ['x·e^x', ['Produktregel', 'Grundableitung', 'Zusammenfassen']],
        ['ln(x)/x', ['Quotientenregel', 'Grundableitung', 'Zusammenfassen']],
        ['1/ln(x)', ['Reziprokenregel', 'Grundableitung', 'Zusammenfassen']],
        ['sin(x²)', ['Kettenregel', 'Potenzregel', 'Zusammenfassen']],
        ['3^x', ['Exponentialregel']],
        ['x^x', ['Logarithmisches Ableiten', 'Produktregel', 'Grundableitung', 'Zusammenfassen']],
        ['5', ['Konstantenregel']],
        ['π', ['Konstantenregel']],
        ['x', ['Potenzregel']],
        ['x²/3-2x', ['Potenzregel']],
        // Die Potenzregel gilt für Summen von Potenzen, nicht für Produkte von Summen.
        ['x·(x+1)', ['Produktregel', 'Potenzregel', 'Zusammenfassen']],
        ['(x²+1)·(x³-2)', ['Produktregel', 'Potenzregel', 'Potenzregel', 'Zusammenfassen']],
        [
            '(x-1)²·(x+2)³',
            [
                'Produktregel',
                'Kettenregel',
                'Potenzregel',
                'Kettenregel',
                'Potenzregel',
                'Zusammenfassen',
            ],
        ],
    ])('begründet %s', (source, expected) => {
        expect(rules(source)).toEqual(expected);
    });

    it.each([
        ['(x²+1)²', '((x^2 + 1)^2)′ = 2·(x^2 + 1)·(x^2 + 1)′'],
        ['(3x-1)²', '((3·x − 1)^2)′ = 2·(3·x − 1)·(3·x − 1)′'],
        ['(x+1)^5', '((x + 1)^5)′ = 5·(x + 1)^4·(x + 1)′'],
    ])('schreibt bei %s die äußere Ableitung als Potenz', (source, expected) => {
        const [first] = explainDerivative(term(source));
        expect(first === undefined ? '' : toText(first.formula)).toBe(expected);
    });

    it('schreibt die Gleichungen aus', () => {
        const [first] = explainDerivative(term('x²·sin(x)'));
        expect(first === undefined ? '' : toText(first.formula)).toBe(
            '(x^2·sin(x))′ = (x^2)′·sin(x) + x^2·(sin(x))′',
        );
    });

    it('wiederholt gleiche Teilableitungen nicht', () => {
        const formulas = explainDerivative(term('sin(x²)·cos(x²)')).map(({ formula }) =>
            toText(formula),
        );
        expect(formulas.filter((formula) => formula.startsWith('(x^2)′'))).toHaveLength(1);
    });
});

describe('Beweis der Gleichheit', () => {
    it.each([
        ['sin(2x)', '2sin(x)cos(x)'],
        ['cos(3x)', '4cos³(x)-3cos(x)'],
        ['tan²(x)+1', '1/cos²(x)'],
        ['sin(x+π/3)', 'sin(x)/2+√3/2·cos(x)'],
        ['cosh²(x)-sinh²(x)', '1'],
        ['tanh(x)', '(e^(2x)-1)/(e^(2x)+1)'],
        ['(x³-1)/(x-1)', 'x²+x+1'],
        ['√(x+1)·√(x+1)', 'x+1'],
        ['1/(√x+1)', '(√x-1)/(x-1)'],
        ['|x|²', 'x²'],
        ['2^(x+1)', '2·2^x'],
        ['4^x', '(2^x)^2'],
        ['6^x', '2^x·3^x'],
        ['ln(6)', 'ln(2)+ln(3)'],
        ['ln|2x|', 'ln(2)+ln|x|'],
        ['ln(3x)', 'ln(3)+ln(x)'],
        ['arccos(x)', 'π/2-arcsin(x)'],
        ['x^x', 'e^(x·ln(x))'],
        ['e^(x/2)·e^(x/3)', 'e^(5x/6)'],
        ['√(x²+2x+1)', '√(1+2x+x²)'],
    ])('%s = %s', (left, right) => {
        expect(isProvablyZero(subtract(term(left), term(right)))).toBe(true);
    });

    it.each([
        ['sin(x)', 'cos(x)'],
        ['x²', 'x²+0.001'],
        ['e^x', '1+x'],
    ])('%s ≠ %s', (left, right) => {
        expect(compareTerms(term(left), term(right))).toBe('refuted');
    });

    it('bestätigt numerisch, was sich nicht symbolisch zeigen lässt', () => {
        expect(compareTerms(term('arctan(x)+arctan(1/x)'), term('π/2·|x|/x'))).toBe('numeric');
        expect(compareTerms(term('sin(40x)'), term('2sin(20x)·cos(20x)'))).toBe('proven');
        expect(compareTerms(term('sin(60x)²'), term('1-cos(60x)²'))).not.toBe('refuted');
    });
});
