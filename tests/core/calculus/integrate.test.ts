import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { differentiate } from '../../../src/core/calculus/differentiate.ts';
import { compareTerms, isProvablyZero } from '../../../src/core/calculus/identity.ts';
import {
    findAntiderivative,
    type IntegrationResult,
} from '../../../src/core/calculus/integrate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { simplify } from '../../../src/core/calculus/simplify.ts';
import { subtract } from '../../../src/core/calculus/term.ts';
import { term } from './arbitrary.ts';
import { TABLE } from './integral-table.ts';

function integrate(source: string) {
    const result = findAntiderivative(term(source));
    if (result.type !== 'found') throw new Error(`Keine Stammfunktion zu ${source}`);
    return result.antiderivative;
}

const LARGE_LOGARITHM =
    'x^4/4 − (1000·x^3)/3 + 500000·x^2 − 1000000000·x + 1000000000000·ln|x + 1000|';

const X_MINUS_ONE_X_PLUS_TWO = 'x^7/7 + x^6/2 − (3·x^5)/5 − (11·x^4)/4 + 2·x^3 + 6·x^2 − 8·x';

describe('Schreibweise der Ergebnisse', () => {
    it.each([
        ['5', '5·x'],
        ['x³-2x+1', 'x^4/4 − x^2 + x'],
        ['x²+√x-1/x', 'x^3/3 + (2·x^(3/2))/3 − ln|x|'],
        ['(3x-2)^7', '(3·x − 2)^8/24'],
        ['(1+x/365)^365', '(365·(x/365 + 1)^366)/366'],
        ['x·(1+x²/100)^100', '(50·(x^2/100 + 1)^101)/101'],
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
        ['x^4/(x+1000)', LARGE_LOGARITHM],
        // Veränderliche Basis und veränderlicher Exponent: x^ln(x) = e^(ln(x)²)
        ['x^ln(x)', '(√(π)·erfi(ln(x) + 1/2))/(2·e^(1/4))'],
        // Ausmultipliziert hätten diese Polynome bis zu 21 Glieder.
        ['x·(x²+1)^20', '(x^2 + 1)^21/42'],
        ['x³·(x^4+1)^9', '(x^4 + 1)^10/40'],
        ['x·(x+1)^20', '((21·x − 1)·(x + 1)^21)/462'],
        ['x³·(x²+1)^5', '((6·x^2 − 1)·(x^2 + 1)^6)/84'],
        // Steht im Zähler die Ableitung des Nenners, bleibt er unzerlegt.
        ['x/(x²-1)', 'ln|x^2 − 1|/2'],
        ['(2x-5)/(x²-5x+6)', 'ln|x^2 − 5·x + 6|'],
        ['x²/(x³+1)', 'ln|x^3 + 1|/3'],
        ['x/(3x²+2)', 'ln(3·x^2 + 2)/6'],
        ['x³/(x²-1)', 'x^2/2 + ln|x^2 − 1|/2'],
        // Ausmultipliziert kommen Summen von Winkelfunktionen ohne halbe Winkel aus.
        ['(1+cos(x))²', '(3·x)/2 + 2·sin(x) + sin(2·x)/4'],
        ['(1-sin(x))²', '(3·x)/2 + 2·cos(x) − sin(2·x)/4'],
        ['(3+sin(2x))²', '(19·x)/2 − 3·cos(2·x) − sin(4·x)/8'],
        ['(1+cos(x))·(1-sin(x))', 'x + cos(x)^2/2 + cos(x) + sin(x)'],
        ['(2x+1)·(x²+x)^3', '(x^2 + x)^4/4'],
        // Steuern die übrigen Faktoren viele Potenzen bei, ist die ausmultiplizierte Form kürzer.
        ['(x-1)³·(x+2)³', X_MINUS_ONE_X_PLUS_TWO],
        ['(x+1)³·(x²+1)', 'x^6/6 + (3·x^5)/5 + x^4 + (4·x^3)/3 + (3·x^2)/2 + x'],
        ['x·(x+1)²', '1/12·x^2·(3·x^2 + 8·x + 6)'],
        // Nach u = x + 1 bleibt nur ein Logarithmus.
        ['(x+1)·ln(x+1)', '((2·ln(x + 1) − 1)·(x + 1)^2)/4'],
        ['|x+1|·ln(x+1)', '((2·ln(x + 1) − 1)·(x + 1)^2)/4'],
        ['|x+1|·ln(-2x-2)', '((1 − 2·ln(−2·x − 2))·(x + 1)^2)/4'],
        ['ln(x+1)²', '2·x + (x + 1)·ln(x + 1)^2 − 2·(x + 1)·ln(x + 1)'],
        ['ln(x+1)/√(x+1)', '2·(ln(x + 1) − 2)·√(x + 1)'],
        // Neben ln(x + 1) steht kein ln|x + 1|, und beide sind zusammengefasst.
        ['x·ln(x+1)', '((x^2 − 1)·ln(x + 1))/2 − x^2/4 + x/2'],
        ['(2x-1)·ln(x-3)', '(x^2 − x − 6)·ln(x − 3) − x^2/2 − 2·x'],
        [
            'x·ln(x+1)²',
            '((x^2 − 1)·ln(x + 1)^2)/2 − 1/2·(x^2 − 2·x − 3)·ln(x + 1) + (x + 1)^2/4 − 2·x',
        ],
        ['ln(ln(x+1))/(x+1)', 'ln(x + 1)·ln(ln(x + 1)) − ln(x + 1)'],
        // Der Knick darf auch irrational sein: F ist dort ohne Zusatz definiert.
        ['x·|x-π|', '((x − π)·(2·x + π)·|x − π|)/6'],
        ['x·|x-√2|', '((x − √(2))·(2·x + √(2))·|x − √(2)|)/6'],
        ['x·|x-e|³', '((x − e)·(4·x + e)·|x − e|^3)/20'],
        ['tanh(x)²', 'x − tanh(x)'],
        ['tanh(x)³', 'ln(cosh(x)) − tanh(x)^2/2'],
        ['tanh(x)^4', 'x − tanh(x)^3/3 − tanh(x)'],
        ['tanh(x)^5', 'ln(cosh(x)) − tanh(x)^2/2 − tanh(x)^4/4'],
        ['tanh(2x+1)²', 'x − tanh(2·x + 1)/2'],
        ['x·tanh(x)²', 'x^2/2 − x·tanh(x) + ln(cosh(x))'],
        ['1/tanh(x)²', 'x − 1/tanh(x)'],
        ['sinh(x)²/cosh(x)²', 'x − sinh(x)/cosh(x)'],
        ['1/cos(x)³', 'sin(x)/(2·cos(x)^2) + ln((sin(x) + 1)/|cos(x)|)/2'],
        ['1/cosh(x)³', 'sinh(x)/(2·cosh(x)^2) + arctan(e^x)'],
        ['|x|+x/|x|', '((x + 2)·|x|)/2'],
        ['(x²+x)/|x|', '((x + 2)·|x|)/2'],
        ['(x²-1)/|x-1|', '((x + 3)·|x − 1|)/2'],
        ['(x+1)/|x|', '(x·(x + ln|x|))/|x|'],
        ['√x/|x|', '2·√(x)'],
        ['√(3x-1)·|x|', '(2·(9·x + 2)·(3·x − 1)^(3/2))/135'],
        ['√(1-x)·|x-2|', '(2·(3·x − 8)·(1 − x)^(3/2))/15'],
        [
            'x^4·e^(-x/1000)',
            '−1000·(x^4 + 4000·x^3 + 12000000·x^2 + 24000000000·x + 24000000000000)·e^(−x/1000)',
        ],
    ])('∫ %s dx = %s', (source, expected) => {
        expect(formatTerm(integrate(source).term)).toBe(expected);
    });

    it.each(['(x+1)^20·e^x', '(x²+x+1)^10·e^x'])(
        'klammert bei ∫ %s dx die Exponentialfunktion aus',
        (source) => {
            const { term: antiderivative, proof } = integrate(source);
            expect(antiderivative.type).toBe('product');
            expect(proof).toBe('proven');
        },
    );
});

describe('Potenzen von Polynomen', () => {
    /** Um 40 endet das Ausmultiplizieren, vorher stieg der Aufwand der Suche stark an. */
    const EXPONENTS = [2, 5, 12, 20, 25, 29, 30, 35, 40, 41, 60];

    it.each<[source: string, target: string, factor: number]>([
        ['x·(x²+1)', 'x^2 + 1', 2],
        ['x·(3x²+2)', '3·x^2 + 2', 6],
        ['x·(x²-3)', 'x^2 − 3', 2],
        ['x²·(x³+1)', 'x^3 + 1', 3],
        ['x³·(x^4+1)', 'x^4 + 1', 4],
        ['(x+1)·(x²+2x+3)', 'x^2 + 2·x + 3', 2],
        ['(3x²+1)·(x³+x)', 'x^3 + x', 1],
    ])('∫ %s^n dx mit u = %s', (source, target, factor) => {
        for (const n of EXPONENTS) {
            const start = spentSteps();
            const { term: antiderivative } = integrate(`${source}^${n}`);
            expect(formatTerm(antiderivative)).toBe(`(${target})^${n + 1}/${factor * (n + 1)}`);
            expect(spentSteps() - start).toBeLessThan(10_000);
        }
    });

    it.each([
        '(x+1)³·(x²+1)',
        '(x+1)²·(x²+1)',
        '(x+2)³·(x²-3)',
        '(x+2)³·(x+1)',
        'x·(x²+3)³·(x²+1)',
        'x³·(x²+1)',
        'x·(x²+π)',
        '(x²-3)',
    ])('beweist auch ∫ %s^n dx mit wenig Aufwand', (source) => {
        for (const n of EXPONENTS.filter((exponent) => exponent <= 40)) {
            const start = spentSteps();
            expect(integrate(`${source}^${n}`).proof).toBe('proven');
            expect(spentSteps() - start).toBeLessThan(60_000);
        }
    });
});

/** Jede Stammfunktion der Tafel muss beim Ableiten nachweislich den Integranden ergeben. */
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
        ['1/(x³+x+1)', 'algebraic-roots'],
        ['1/(x³+x+1)²', 'algebraic-roots'],
        ['π/(x^5-x-1)', 'algebraic-roots'],
        ['(x+1)/(x³-6x-6)', 'algebraic-roots'],
        // Ob der Nenner unzerlegbar ist, hängt hier an gerundeten Nullstellen.
        ['1/(x³+10^8·x+1)', null],
        ['1/(x^15+1)', null],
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
        expect(integrate('e^(-x²)').isNonElementary).toBe(true);
        expect(integrate('x·e^(-x²)').isNonElementary).toBe(false);
    });

    it.each([
        ['sin(1,001x)/(2+cos(x))', 20_000],
        ['cos(x)·cos(1,001x)/(1+x²)', 20_000],
        ['sin(200x)/(2+cos(x))', 20_000],
        ['1/(2+cos(23x)+sin(24x))', 250_000],
    ])('gibt bei %s nach höchstens %i Schritten auf', (source, steps) => {
        const search = (): IntegrationResult => findAntiderivative(term(source));
        // Reicht das äußere Budget nicht, käme null heraus.
        expect(withBudget(steps, search, () => null)).toEqual({ type: 'unknown', obstacle: null });
    });
});

describe('Nullstellen des Nenners nur, wo sie nötig sind', () => {
    it.each([
        ['(1-2x³)/(x³+x+1)²', 'x/(x^3 + x + 1)'],
        ['(5x³+3x+2)/(x^4+x²+x)', '2·ln|x| + ln|x^3 + x + 1|'],
        ['x²/(x^6+x³+1)', '(2·arctan((2·x^3 + 1)/√(3)))/(3·√(3))'],
        // Beispiel von Bronstein: Mit drei Summanden ist F auf ganz ℝ stetig.
        [
            '(x^4-3x²+6)/(x^6-5x^4+5x²+4)',
            'arctan(x) + arctan(1/2·x·(x^4 − 3·x^2 + 1)) + arctan(x^3)',
        ],
    ])('∫ %s dx = %s', (source, expected) => {
        const { term: antiderivative, proof } = integrate(source);
        expect(formatTerm(antiderivative)).toBe(expected);
        expect(proof).toBe('proven');
    });

    it.each([
        '1/(1+x^7)²',
        '1/(x^4+x³+x²+x+1)',
        '(x^4+1)/(x^6+x³+1)²',
        'x^5/(x^12-3)',
        '1/((x-2)^5+7)²',
    ])('∫ %s dx kommt mit Einheitswurzeln aus', (source) => {
        const F = toFunction(integrate(source).term);
        const f = toFunction(term(source));
        for (const x of [-2.3, -0.4, 0.3, 0.8, 1.9]) {
            const h = 1e-4;
            const slope = (8 * (F(x + h) - F(x - h)) - F(x + 2 * h) + F(x - 2 * h)) / (12 * h);
            expect(Math.abs(slope - f(x))).toBeLessThan(1e-7 * Math.max(1, Math.abs(f(x))));
        }
    });

    it('findet zu jeder Ableitung eines Bruchs eine Stammfunktion', async () => {
        const coefficient = fc.integer({ min: -4, max: 4 });
        const polynomial = fc
            .tuple(coefficient, coefficient, coefficient)
            .map(([a, b, c]) => `(${a}x²+${b}x+${c})`.replace(/\+-/g, '-'));
        const denominator = fc.constantFrom('x³+x+1', 'x³-2', 'x^4+x+3', 'x^5-x-1', '2x³-x+4');
        await fc.assert(
            fc.property(polynomial, denominator, (p, v) => {
                const quotientTerm = term(`${p}/(${v})`);
                const result = findAntiderivative(simplify(differentiate(quotientTerm)));
                expect(result.type).toBe('found');
                if (result.type !== 'found') return;
                const difference = differentiate(
                    subtract(result.antiderivative.term, quotientTerm),
                );
                expect(isProvablyZero(difference)).toBe(true);
            }),
            { numRuns: 40 },
        );
    });
});

describe('Satz von Liouville mit versteckten Nullen', () => {
    it.each([
        ['(3x³+√2-1)·e^((√2+1)x³)', '(x·e^((√(2) + 1)·x^3))/(√(2) + 1)'],
        ['(6x³+√3-1)·e^((√3+1)x³)', '(2·x·e^((√(3) + 1)·x^3))/(√(3) + 1)'],
        ['(3x³+√3-√2)·e^((√3+√2)x³)', '(x·e^((√(2) + √(3))·x^3))/(√(2) + √(3))'],
    ])('∫ %s dx = %s', (source, expected) => {
        expect(formatTerm(integrate(source).term)).toBe(expected);
    });

    it('bleibt bei der Aussage, wenn wirklich ein Rest bleibt', () => {
        expect(findAntiderivative(term('(3x³+√2)·e^((√2+1)x³)'))).toEqual({
            type: 'unknown',
            obstacle: 'liouville',
        });
    });
});

describe('Vorzeichen von Konstanten, die null oder winzig sind', () => {
    it.each([
        ['1/(x²+2(√2+√3)x+5+2√6)', '−1/(x + √(2) + √(3))'],
        ['1/(x²+2x+sin(1)²+cos(1)²)', '−1/(x + 1)'],
        ['1/(x²+ln(6)-ln(2)-ln(3))', '−1/x'],
        ['x^(ln(6)-ln(2)-ln(3)-1)', 'ln|x|'],
        ['1/√(x²+2√2·x+2)', '((x + √(2))·ln|x + √(2)|)/|x + √(2)|'],
    ])('∫ %s dx = %s', (source, expected) => {
        expect(formatTerm(integrate(source).term)).toBe(expected);
    });

    it.each([
        // Beim Ableiten von erfi(√0·x)/√0 oder sin(0·x + 1)/0 kürzt sich der Fehler heraus.
        'e^(-(ln(6)-ln(2)-ln(3))x²)',
        'cos((ln(6)-ln(2)-ln(3))x+1)',
        '1/((ln(6)-ln(2)-ln(3))x+2)',
    ])('teilt bei %s nicht durch eine Konstante, die null ist', (source) => {
        expect(findAntiderivative(term(source)).type).toBe('unknown');
    });

    it('erkennt das Vorzeichen auch weit unter der kleinsten Gleitkommazahl', () => {
        expect(formatTerm(integrate('1/(x²+1E-400)').term)).toBe('10^200·arctan(10^200·x)');
        expect(formatTerm(integrate('e^(-1E-400·x²)').term)).toContain('erf(');
    });
});

describe('Wurzeln aus Quadraten', () => {
    it.each([
        ['√(x²-4x+4)', '((x − 2)·|x − 2|)/2'],
        ['1/(x·√(x²-4x+4))', '((2 − x)·(ln|x| − ln|x − 2|))/(2·|x − 2|)'],
        ['1/(x²-4x+4)^(3/2)', '(2 − x)/(2·|x − 2|^3)'],
        ['x·√(4x²+4x+1)', '((2·x + 1)·(4·x − 1)·|2·x + 1|)/24'],
        ['1/(x²-4x+4)^(1/3)', '(3·(x − 2))/|x − 2|^(2/3)'],
        ['e^x·√(x²-4x+4)', '((x − 2)·(x·e^x − 3·e^x + e^2))/|x − 2|'],
    ])('∫ %s dx = %s', (source, expected) => {
        const { term: found, proof } = integrate(source);
        expect(formatTerm(found)).toBe(expected);
        expect(proof).toBe('proven');
    });

    it.each([
        '1/√(x²-4x+4)',
        '1/(x·√(x²-4x+4))',
        '√(x²-4x+4)/x²',
        'x/((x-3)·√(x²-4x+4))',
        '1/(x·√(3x²+6x+3))',
        '1/(x·√(2x²+2√2·x+1))',
        '√(e^(2x)-2e^x+1)',
    ])('die Stammfunktion von %s hat überall einen Wert, wo die Funktion einen hat', (source) => {
        const [F, f] = [toFunction(integrate(source).term), toFunction(term(source))];
        for (const x of [-7.3, -2.1, -0.4, 0.6, 1.7, 2.6, 5.9]) {
            const slope = (F(x + 1e-4) - F(x - 1e-4)) / 2e-4;
            expect(Math.abs(slope - f(x))).toBeLessThan(1e-6 * Math.max(1, Math.abs(f(x))));
        }
    });

    it('nennt lieber keine Stammfunktion als eine, die nur links der Nullstelle gilt', () => {
        expect(findAntiderivative(term('1/(x²·√(x²-2√3·x+3))')).type).toBe('unknown');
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
        const differences = Array.from({ length: 360 }, (_, index) => {
            const x = -9 + 0.05 * index;
            return F(x + 0.05) - F(x);
        }).filter((difference) => !Number.isNaN(difference));
        // An Polen der Formel fehlt F, sonst überall nicht.
        expect(differences.length).toBeGreaterThan(300);
        for (const difference of differences) expect(Math.abs(difference)).toBeLessThan(0.2);
    });
});
