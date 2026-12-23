import { describe, expect, it } from 'vitest';
import { differentiate } from '../../../src/core/calculus/differentiate.ts';
import { compareTerms } from '../../../src/core/calculus/identity.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { term } from './arbitrary.ts';

function integrate(source: string) {
    const result = findAntiderivative(term(source));
    if (result.type !== 'found') throw new Error(`Keine Stammfunktion zu ${source}`);
    return result.antiderivative;
}

describe('Schreibweise der Ergebnisse', () => {
    it.each([
        ['5', '5·x'],
        ['x³-2x+1', 'x^4/4 − x^2 + x'],
        ['(3x-2)^7', '(3·x − 2)^8/24'],
        ['1/x', 'ln|x|'],
        ['ln(x)', 'x·ln(x) − x'],
        ['ln|x|', 'x·ln|x| − x'],
        ['|x|', '(x·|x|)/2'],
        ['tan²(x)', 'tan(x) − x'],
        ['1/(x²+2)', 'arctan(x/√(2))/√(2)'],
        ['1/(x²-1)', 'ln|(x − 1)/(x + 1)|/2'],
        ['(x²-1)/(x-1)', 'x^2/2 + x'],
        ['x·e^x', '(x − 1)·e^x'],
        ['e^x·sin(x)', '((sin(x) − cos(x))·e^x)/2'],
        ['x·cosh(x)', 'x·sinh(x) − cosh(x)'],
        ['sinh²(x)', 'sinh(2·x)/4 − x/2'],
        ['sin³(x)', 'cos(x)^3/3 − cos(x)'],
        ['1/(2+cos(x))', '(x − 2·arctan(sin(x)/(cos(x) + √(3) + 2)))/√(3)'],
        ['1/(1+tan(x))', 'x/2 + ln|cos(x) + sin(x)|/2'],
        ['√(1-x²)', '(x·√(1 − x^2))/2 + arcsin(x)/2'],
        ['1/√(x²+1)', 'ln(x + √(x^2 + 1))'],
        ['x^x·(1+ln(x))', 'x^x'],
        ['e^(-x²)', '(√(π)·erf(x))/2'],
        ['1/ln(x)', 'Ei(ln(x))'],
        ['e^x·(1/x-1/x²)', 'e^x/x'],
    ])('∫ %s dx = %s', (source, expected) => {
        expect(formatTerm(integrate(source).term)).toBe(expected);
    });
});

/** Integraltafel: Jede Stammfunktion muss beim Ableiten nachweislich den Integranden ergeben. */
const TABLE: Readonly<Record<string, readonly string[]>> = {
    Grundintegrale: [
        '√x',
        'x^(-3)',
        '2^x',
        'e^(3x)',
        'sin(2x)',
        'tan(x)',
        '1/cos²(x)',
        '1/sin²(x)',
        '1/sin(x)',
        '1/cos(x)',
        '1/cosh(x)',
        '1/sinh(x)',
        '1/cosh²(x)',
        '1/sinh²(x)',
        'sinh(x)',
        'tanh(x)',
        'arctan(x)',
        'arcsin(x)',
        'arccos(2x)',
        'x^π',
        '√(2x+3)',
        'log(x)',
        '1/√(4-9x²)',
    ],
    'Gebrochen rational': [
        '1/(x²+1)',
        '1/(x²-2)',
        'x/(x²+1)',
        '(x³+1)/(x²-1)',
        '1/(x³+1)',
        '1/(x⁴+1)'.replace('⁴', '^4'),
        '1/(x^4-1)',
        '1/(x²+1)²',
        '1/(x²+x+1)',
        '1/(x²+x+1)³',
        '(2x+3)/(x²+2x+5)',
        '1/(x³+2)',
        'x²/(x^4+x²+1)',
        '1/(x^6+1)',
        '1/(x^5+1)',
        'x³/(x^5-1)',
        '1/(x(x+1)²)',
        '1/(x^4-10x²+1)',
        '(x³+x)/(x^4+3x²+1)',
        'x^7/(x^4+1)',
        '1/(x²+π)',
        'x/(x²+√2)²',
        '1/(x²+2x+1)',
        '1/(πx²-2)',
        '(x+1)/(x²+πx+1)',
        '1/(2x+1)³',
        '1/(4x²+4x+π)',
    ],
    'Exponential- und Winkelfunktionen': [
        'x²·e^(-x)',
        'x·sin(x)',
        'x²·cos(3x)',
        'x·e^(2x)·cos(x)',
        'x·2^x',
        'e^√x',
        '√(e^x-1)',
        '1/(1+e^x)',
        'e^x/(1+e^(2x))',
        '1/(e^x+e^(-x))',
        '1/(x·ln(x))',
        'sin(ln(x))',
        'x³·e^(x²)',
        'e^(2x)·√(1+e^x)',
        'x·sinh(2x)',
        'sinh(x)·sin(x)',
        'e^x·sinh(x)',
        'tanh²(x)',
        'cosh³(x)',
    ],
    Winkelfunktionen: [
        'sin²(x)',
        'cos³(x)',
        'sin²(x)·cos²(x)',
        'sin(x)^5',
        'tan³(x)',
        'sin(2x)·cos(3x)',
        'sin(x)·sin(2x)',
        'cos(x)·cos(2x)',
        '1/(1+sin(x))',
        'sin(x)/(1+cos²(x))',
        'cos(x)/(1+sin²(x))',
        '1/(sin(x)+cos(x))',
        '1/cos³(x)',
        'cot(x)',
        'x·sin²(x)',
        'e^x·sin²(x)',
        'cos(2x)/cos(x)',
        '1/(sin(x)·cos(x))',
        'x/cos²(x)',
        '1/(3+5sin(x))',
        '1/(5+3sin(x))',
        '1/(5-4cos(x))',
        'sin(x)·e^(cos(x))',
        '1/(1+sin²(x))',
        '1/(2+tan(x))',
        'sin(3x+1)²',
        '1/(2-cos(2x))',
        '1/(3+cos(x))²',
    ],
    Wurzeln: [
        '√(x²+1)',
        '√(x²-4)',
        '1/√(x²-1)',
        'x·√(x+1)',
        'x²·√(1-x²)',
        'x³·√(x²+1)',
        '1/(x·√(x²+1))',
        '1/(x²·√(x²-1))',
        '1/(x·√(x²-1))',
        '1/(1+√x)',
        '√(x²+x+1)',
        '1/(x²+1)^(3/2)',
        'x²/(1-x²)^(3/2)',
        '(x+1)/(x²+1)^(5/2)',
        '√x/(1+x)',
        '1/(√x+x^(1/3))',
        '1/√(x-x²)',
        'x/√(1-x^4)',
        '√(x²+1)/x',
        '1/((x-1)·√(x²+1))',
        '1/((x-1)²·√(x²+1))',
        '√(x²+x+2)/x³',
        '1/(x·√(1-x²))',
        'x^5/√(x³+1)',
        '1/(x^2·(1+x^4)^(3/4))',
        '(1+x³)^(1/3)/x^2'.replace('x^2', 'x^5'),
        '√(x²+π)',
    ],
    'Funktionen des Tangens': ['√(tan(x))', '1/√(tan(2x))', 'tan(x)^(3/2)'],
    Beträge: ['e^(-|x|)', '1/√|x|', 'sin|x|', 'ln|2x+1|²', '1/(1+|x-1|)', 'e^(-2|3x|)'],
    'Partielle Integration': [
        'x·ln(x)',
        'ln²(x)',
        'ln(x)/x²',
        'x·arctan(x)',
        'x²·arctan(x)',
        'arctan(x)/x²',
        'x·arcsin(x)',
        'ln(x²+1)',
        'x·ln(x+1)',
        'ln(x)/√x',
        'x²·ln²(x)',
        'arctan(√x)',
        'ln(x+√(x²+1))',
        'arcsin²(x)',
        'ln(x)/(1+x)²',
        'x·e^x·sin(x)',
        'arsinh(x)',
        'ln(x)³',
    ],
    'Integralfunktionen als Integrand': [
        'erf(x)',
        'erfi(2x)',
        'Si(x)',
        'Ci(x)',
        'Ei(x)',
        'S(x)',
        'C(x)',
        'x·erf(x)',
        'erf(x)·e^(-x²)',
    ],
    Integralfunktionen: [
        'x²·e^(-x²)',
        'e^(x²)',
        'e^(-x²+2x)',
        'e^x/x',
        'e^x/x²',
        'sin(x)/x',
        'cos(x)/x²',
        'sin(x)/x³',
        'sin(x²)',
        'cos(x²+x)',
        'x/ln(x)',
        'e^x/(x²-1)',
        'sin(3x+1)/(x-2)',
        'ln(ln(x))',
        'e^x·ln(x)',
        '(x²+1)·e^x/x',
        'x·cos(x)/(x+1)',
        'e^(-x)/√x',
        'cos(x)·ln(x)',
        'x²·e^(x²)',
    ],
};

describe.each(Object.entries(TABLE))('%s', (_, sources) => {
    it.each(sources)('∫ %s dx ist bewiesen', (source) => {
        const { term: antiderivative, proof, steps } = integrate(source);
        expect(proof).toBe('proven');
        expect(compareTerms(differentiate(antiderivative), term(source))).toBe('proven');
        expect(steps.length).toBeGreaterThan(0);

        // Ein verlorenes Vorzeichen im Logarithmus fiele beim Ableiten nicht auf.
        const [f, F] = [toFunction(term(source)), toFunction(antiderivative)];
        const gaps = [-3.7, -2.6, -1.3, -0.43, 0.37, 0.88, 1.7, 2.9, 4.6].filter(
            (x) => !Number.isNaN(f(x)) && Number.isNaN(F(x)),
        );
        expect(gaps).toEqual([]);
    });
});

describe('Aussagen über unlösbare Fälle', () => {
    it.each([
        ['e^(x³)', 'liouville'],
        ['x·e^(x^4+x)', 'liouville'],
        ['√(1+x³)', 'chebyshev'],
        ['1/√(1-x^4)', 'chebyshev'],
        ['1/(x^5-x-1)', 'algebraic-roots'],
        ['x^x', null],
        ['sin(sin(x))', null],
        ['ln(1-x)/x', null],
    ])('%s: %s', (source, obstacle) => {
        expect(findAntiderivative(term(source))).toEqual({ type: 'unknown', obstacle });
    });

    it('unterscheidet Beweis und numerische Bestätigung', () => {
        expect(integrate('1/(x·√(2x-x²-1/2))').proof).toBe('numeric');
    });

    it('kennzeichnet nicht elementare Ergebnisse', () => {
        expect(integrate('e^(-x²)').isElementary).toBe(false);
        expect(integrate('x·e^(-x²)').isElementary).toBe(true);
    });
});

describe('Stetigkeit', () => {
    it.each([
        '1/(2+cos(x))',
        '1/(5+3sin(x))',
        '1/(5-4cos(x))',
        '1/(1+sin²(x))',
        'tan(x)²/(1+tan²(x))',
    ])('Stammfunktion von %s springt nicht', (source) => {
        const F = toFunction(integrate(source).term);
        for (let x = -9; x < 9; x += 0.05) {
            const difference = F(x + 0.05) - F(x);
            if (!Number.isNaN(difference)) expect(Math.abs(difference)).toBeLessThan(0.2);
        }
    });
});
