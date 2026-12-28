import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { valueAt } from '../../../src/core/calculus/precise.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import { boundsOf, boundsWithin } from '../../../src/core/curve/roundoff.ts';

const exactOf = (source: string) => {
    const { exact } = createPlotFunction(source);
    if (exact === null) throw new Error('Kein exakter Term');
    return exact;
};

/** Stellen jeder Größenordnung, auch dicht neben null */
const places = fc
    .tuple(
        fc.double({ min: 1, max: 10, noNaN: true }),
        fc.integer({ min: -30, max: 3 }),
        fc.boolean(),
    )
    .map(([digits, exponent, isNegative]) => (isNegative ? -1 : 1) * digits * 10 ** exponent);

describe('Grenzen des Rundungsfehlers', () => {
    it.each([
        '(e^x-e^(-x)-2x)/(x-sin(x))',
        '(x-sin(x))/(x-tan(x))',
        '(1-cos(x))/x²',
        '√(1+x)-√(1-x)',
        'x^x-ln(x)·arctan(x)',
        '(1+x)^(1/x)',
        'arcsin(x/3)·arccos(x/3)-|x|^(1/3)',
        'sinh(x)·tanh(x)-cosh(x)',
        '(Si(x)-x)/x³+erf(x)/x',
        'Ei(x)·Ci(x)-C(x)+S(x)',
    ])(
        'schließen bei %s und den Ableitungen den wahren und den schnellen Wert ein',
        async (source) => {
            const { term, first, second, conditions } = exactOf(source);
            const curves = [term, first, second].map((part) => ({
                part,
                evaluate: toFunction(part),
                bounds: boundsWithin(part, conditions),
            }));
            await fc.assert(
                fc.property(places, (x) => {
                    for (const { part, evaluate, bounds } of curves) {
                        const { low, high } = bounds(x, x);
                        const truth = valueAt(part, x, 'full') ?? NaN;
                        for (const value of [truth, evaluate(x)].filter(Number.isFinite)) {
                            // Außerhalb der Bedingungen gibt es keine Grenzen, aber der Term hat dort oft Werte.
                            if (Number.isNaN(low)) continue;
                            expect(low, `${x}`).toBeLessThanOrEqual(value);
                            expect(high, `${x}`).toBeGreaterThanOrEqual(value);
                        }
                    }
                }),
                { numRuns: 60 },
            );
        },
    );

    it('sind fern von Auslöschung eng', () => {
        const { term } = exactOf('sin(x)·e^x/(x²+1)');
        for (const x of [-3, 0.7, 2, 11]) {
            const { low, high } = boundsOf(term)(x, x);
            expect(high - low).toBeLessThan(1e-13 * Math.abs(toFunction(term)(x)));
        }
    });

    it('gibt es nirgends, wo die Funktion keinen Wert hat, und nur dort', () => {
        const at = (source: string, x: number) => {
            const { term, conditions } = exactOf(source);
            return boundsWithin(term, conditions)(x, x);
        };
        for (const [source, x] of [
            ['√x', -1],
            ['ln(x)', 0],
            ['arcsin(x)', 1.5],
            ['1/x', 0],
        ] as const) {
            expect(at(source, x).low, source).toBeNaN();
        }
        // f′ = 1 + x/|x| hat bei 0 keinen Wert, obwohl der Zähler dort null ist.
        const { first } = exactOf('|x|+x');
        expect(boundsOf(first)(0, 0)).toEqual({ low: -Infinity, high: Infinity });
        // Ob 1 − cos x hier null ist, verdeckt die Rundung.
        expect(at('1/(1-cos(x))', 1e-9)).toEqual({ low: -Infinity, high: Infinity });
        expect(at('√(1-x²)', 1).low).toBeCloseTo(0, 7);
    });

    it.each([
        ['200!·x', 0.5, Infinity],
        ['x/200!', 0.5, 0],
        ['x^200!', 0.5, 0],
        ['x^200!', 1, 1],
        ['x^200!', -2, Infinity],
        ['x^(200!+1)', -1, -1],
        ['x^(200!+1)', -2, -Infinity],
        ['1/x^(1E309)', 2, 0],
        ['x^(2^60+1)', -1.5, -Infinity],
        ['x^π', 0, 0],
        ['x^(1E-400)', 0, 0],
        // Zwischendurch wird das Produkt zu klein oder zu groß, das Ergebnis ist gewöhnlich.
        ['e^(-x²)·2^(-x²)·cosh(x²)·cosh(x²·ln(2))', 25, 0.25],
        ['cosh(x)·cosh(2x)/cosh(3x)', 300, 0.5],
        ['1/(cosh(x)·cosh(2x))·cosh(3x)', -300, 2],
    ])(
        'schließen bei %s an der Stelle %d auch Werte außerhalb des Zahlenbereichs ein',
        (source, x, value) => {
            const { term, conditions } = exactOf(source);
            const { low, high } = boundsWithin(term, conditions)(x, x);
            expect(low).toBeLessThanOrEqual(value);
            expect(high).toBeGreaterThanOrEqual(value);
        },
    );

    it.each([
        ['e^(e^x)', 100, 1],
        ['-e^(e^x)', 100, -1],
        ['x-e^(e^x)', 100, -1],
        ['e^(e^x)·(x+1)', 100, 1],
    ])('lassen bei %s an der Stelle %d nur zu große Werte zu', (source, x, sign) => {
        const { low, high } = boundsOf(exactOf(source).term)(x, x);
        expect(sign > 0 ? low : -high).toBeGreaterThan(1e307);
        expect(sign > 0 ? high : -low).toBe(Infinity);
    });
});
