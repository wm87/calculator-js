import { describe, expect, it } from 'vitest';
import {
    call,
    contentOf,
    expand,
    fraction,
    integer,
    isNonNegative,
    isPositive,
    power,
    product,
    reciprocal,
    replace,
    squareRoot,
    sum,
    variableOf,
    X,
    type SumTerm,
} from '../../../src/core/calculus/term.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { constant, term, written } from './arbitrary.ts';

describe('kanonische Form', () => {
    it.each([
        ['x+x', '2·x'],
        ['x·x·x', 'x^3'],
        ['2(x+1)', '2·x + 2'],
        ['(2x+2)·x', '2·x·(x + 1)'],
        ['x-x', '0'],
        ['x/x', '1'],
        ['√(x²)', '|x|'],
        ['√x·√x', 'x'],
        ['(√x)^2', 'x'],
        ['(x³)^(1/3)', 'x'],
        ['x²/|x|', '|x|'],
        ['x³/|x|', 'x·|x|'],
        ['|x|²', 'x^2'],
        ['|-2x|', '2·|x|'],
        ['|x²+x+1|', 'x^2 + x + 1'],
        ['|x·sin(x)|', '|x·sin(x)|'],
        ['|e^x·x|', 'e^x·|x|'],
        ['√(4x)', '2·√(x)'],
        ['√(8x+8)', '2·√(2·x + 2)'],
        ['√(x·e^x)', 'e^(x/2)·√(x)'],
        ['√(-x)', '√(−x)'],
        ['e^(ln(x))', 'x'],
        ['e^(2ln(x)+1)', 'e·x^2'],
        ['e^x·e^x', 'e^(2·x)'],
        ['2^x·2', '2·2^x'],
        ['1^x', '1'],
        ['ln(x²)', '2·ln|x|'],
        ['ln(1/x)', '−ln(x)'],
        ['ln(2^x)', 'x·ln(2)'],
        ['ln(e)', '1'],
        ['ln(8)', '3·ln(2)'],
        ['ln(1/9)', '−2·ln(3)'],
        ['sin(-x)', '−sin(x)'],
        ['cos(-x)', 'cos(x)'],
        ['sin(x+π/2)', 'cos(x)'],
        ['sin(x-π)', '−sin(x)'],
        ['cos(x+3π/2)', 'sin(x)'],
        ['cos(2x+4π)', 'cos(2·x)'],
        ['tan(x+π)', 'tan(x)'],
        ['tan(π/2-x)', 'cos(x)/sin(x)'],
        ['sin(x+π/3)', 'sin(x + π/3)'],
        ['cos|x|', 'cos(x)'],
        ['arccos(-x)', 'π − arccos(x)'],
        ['sin(arcsin(x))', 'x'],
        ['cos(arcsin(x))', '√(1 − x^2)'],
        ['sin(arccos(x))', '√(1 − x^2)'],
        ['sin(arctan(x))', 'x/√(x^2 + 1)'],
        ['cos(arctan(x))', '1/√(x^2 + 1)'],
        ['1/(1-x)', '1/(1 − x)'],
    ])('%s = %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('zählt gleiche Potenzen des Betrags nicht doppelt', () => {
        expect(formatTerm(product(call('abs', X), power(X, integer(-2))))).toBe('1/|x|');
    });
});

describe('exakte Werte', () => {
    it.each([
        ['√12', '2·√(3)'],
        ['1/√2', '√(2)/2'],
        ['√(2/3)', '√(6)/3'],
        ['8^(2/3)', '4'],
        ['√(5+2√6)', '√(2) + √(3)'],
        ['√(3-2√2)', '√(2) − 1'],
        ['sin(π/6)', '1/2'],
        ['sin(7π/6)', '−1/2'],
        ['cos(3π/4)', '−√(2)/2'],
        ['cos(π/5)', '√(5)/4 + 1/4'],
        ['sin(π/7)', 'sin(π/7)'],
        ['sin(8π/7)', '−sin(π/7)'],
        ['tan(π/3)', '√(3)'],
        ['tan(3π/4)', '−1'],
        ['tan(π)', '0'],
        ['tan(7π/12)', '−√(3) − 2'],
        ['tan(π/7)', 'tan(π/7)'],
        ['arcsin(√3/2)', 'π/3'],
        ['arccos(-1/2)', '(2·π)/3'],
        ['arctan(-√3)', '−π/3'],
        ['arccos(0)', 'π/2'],
        ['cosh(0)', '1'],
        ['tanh(0)', '0'],
    ])('%s = %s', (source, expected) => {
        expect(formatTerm(constant(source))).toBe(expected);
    });

    it.each([
        ['1/0', 'Division durch null'],
        ['0^0', '0⁰ ist nicht definiert'],
        ['0^(-1/2)', 'Division durch null'],
        ['√(-4)', 'Wurzel aus einer negativen Zahl'],
        ['√(1-√2)', 'Wurzel aus einer negativen Zahl'],
        ['(-2)^x', 'Basis muss positiv sein'],
        ['ln(0)', 'Logarithmus nur für Werte > 0'],
        ['ln(1-√2)', 'Logarithmus nur für Werte > 0'],
        ['tan(π/2)', 'Tangens nicht definiert'],
        ['arcsin(2)', 'Arkussinus nur für Werte von −1 bis 1'],
        ['9^(9^9)', 'Zahl zu groß'],
    ])('%s ist nicht definiert', (source, message) => {
        expect(() => term(source)).toThrow(message);
    });

    it('lehnt Integralfunktionen an ihren Polen ab', () => {
        expect(() => call('Ei', integer(0))).toThrow('nicht definiert');
        expect(() => call('Ci', integer(0))).toThrow('nicht definiert');
    });
});

describe('Vorzeichen', () => {
    it.each(['x²', '|x|', 'e^x', 'cosh(x)', 'x²+1', 'x²-2x+1', '√x', '2+cos(x)', 'x²+|x|'])(
        '%s ist nie negativ',
        (source) => {
            expect(isNonNegative(term(source))).toBe(true);
        },
    );

    it.each(['e^x', 'cosh(x)', 'x²+1', 'x²+x+1', '3+2sin(x)', 'x²-√2·x+1'])(
        '%s ist positiv',
        (source) => {
            expect(isPositive(term(source))).toBe(true);
        },
    );

    it.each(['x', 'x²', 'x²-2x+1', 'x²-1', 'sin(x)', '1+cos(x)', '1+x·sin(x)', 'x³+1', '1-x²'])(
        '%s ist nicht sicher positiv',
        (source) => {
            expect(isPositive(term(source))).toBe(false);
        },
    );
});

describe('Umbau', () => {
    it('multipliziert aus', () => {
        expect(formatTerm(expand(term('(x+1)³')))).toBe('x^3 + 3·x^2 + 3·x + 1');
        expect(formatTerm(expand(term('(x+1)(x-1)·e^x')))).toBe('x^2·e^x − e^x');
    });

    it('lässt sehr hohe Potenzen von Summen stehen', () => {
        expect(formatTerm(expand(term('(x+1)^50')))).toBe('(x + 1)^50');
    });

    it('ersetzt Teilterme und findet die Variable', () => {
        expect(formatTerm(replace(term('sin(x)+x²'), X, integer(0)))).toBe('0');
        expect(variableOf(constant('π')).key).toBe(X.key);
    });

    it('bestimmt den gemeinsamen Zahlenfaktor', () => {
        const value = sum(product(fraction(-2, 3), X), fraction(4, 9)) as SumTerm;
        expect(contentOf(value)).toEqual({ n: -2n, d: 9n });
        expect(formatTerm(reciprocal(value))).toBe('9/(2·(2 − 3·x))');
        expect(formatTerm(squareRoot(value))).toBe('√(4 − 6·x)/3');
    });
});
