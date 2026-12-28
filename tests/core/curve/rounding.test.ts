import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { number } from '../../../src/core/calculus/term.ts';
import { createPlotFunction, type PlotFunction } from '../../../src/core/curve/plot-function.ts';
import { lossOf } from '../../../src/core/curve/rounding.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { fromNumber } from '../../../src/core/exact/rational.ts';

/** Eine Konstante ohne Wert wie 1/(1 − 1) weist schon die Eingabe zurück. */
function plotOf(source: string): PlotFunction | null {
    try {
        return createPlotFunction(source);
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

const errorAt = (source: string, x: number): number => createPlotFunction(source).errorAt(x);

describe('Schranke für den Rundungsfehler', () => {
    const LEAVES = ['x', 'x', '3', '0,1', '(x-1)', '(2x)', 'x²', '(1/3)', '1E-9'];
    const UNARY = [
        ...['sin', 'cos', 'atan', 'exp', 'sinh', 'erf', 'abs', 'floor', 'ceil', 'cbrt', '√', 'ln'],
    ];
    const BINARY = ['+', '-', '·', '/', ' mod '];
    const { term } = fc.letrec<{ term: string; leaf: string }>((tie) => ({
        leaf: fc.constantFrom(...LEAVES),
        term: fc.oneof(
            { maxDepth: 3, withCrossShrink: true },
            tie('leaf'),
            fc.tuple(fc.constantFrom(...UNARY), tie('term')).map(([f, u]) => `${f}(${u})`),
            fc
                .tuple(tie('term'), fc.constantFrom(...BINARY), tie('term'))
                .map(([a, operator, b]) => `((${a})${operator}(${b}))`),
            fc.tuple(tie('term'), tie('term')).map(([a, b]) => `max(${a};${b})`),
        ),
    }));
    const place = fc.oneof(
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.integer({ min: -8, max: 8 }),
        fc.double({ min: -1e-7, max: 1e-7, noNaN: true }),
    );

    it('gilt gegenüber der Rechnung mit beliebig vielen Stellen', async () => {
        let count = 0;
        await fc.assert(
            fc.property(term, place, (source, x) => {
                const plot = plotOf(source);
                const error = plot?.errorAt(x) ?? NaN;
                if (plot === null || !(error < Infinity)) return;
                const value = plot.value(x);
                const precise = plot.valueAt({ value: x, exact: number(fromNumber(x)) }).value;
                if (Number.isNaN(value) || !Number.isFinite(precise)) {
                    expect(Number.isNaN(value)).toBe(!Number.isFinite(precise));
                    return;
                }
                count += 1;
                // Auch der genaue Wert ist am Ende auf eine Gleitkommazahl gerundet.
                const unit = Number.EPSILON * Math.abs(precise);
                expect(Math.abs(value - precise)).toBeLessThanOrEqual(error + unit);
            }),
            {
                numRuns: 600,
                // So nah an null oder bei so großen Werten geht der Gleitkommazahl der Bereich aus.
                examples: [
                    ['max(x;ln(x))', 5e-324],
                    ['exp((ln(x))/(x))', 3.9e-306],
                    ['exp((ln(x))/(x))', 1e-4],
                    ['((x)/((x)·(x)))', 1e-310],
                ],
            },
        );
        expect(count).toBeGreaterThan(200);
    });

    it.each<[string, number]>([
        ['floor(cos(x))', 1e-9],
        ['x mod 2', 2],
        ['sign(1-cos(x))', 1e-9],
        ['1/(sin(x)²+cos(x)²-1)', 1],
        ['√(cos(x)-1)', 1e-9],
        ['asin(x²+1)', 1e-9],
        ['x', 5e-324],
        ['1/x', -1e-310],
    ])('bleibt bei %s an der Stelle %d offen', (source, x) => {
        expect(errorAt(source, x)).toBe(Infinity);
    });

    it.each<[string, number]>([
        ['floor(x)', 0],
        ['floor(x)', 3],
        ['floor(cos(x))', 0.1],
        ['x mod 2', 1.5],
        ['max(x²;floor(x))', 0],
        ['√(cos(x)-2)', 1],
    ])('ist bei %s an der Stelle %d höchstens die letzte Stelle', (source, x) => {
        expect(errorAt(source, x)).toBeLessThan(1e-15);
    });

    // Der wahre Wert ist erfc(x), nach dem Kettenbruch mit 60 Stellen gerechnet.
    it.each<[number, number]>([
        [3, 2.209_049_699_858_544_1e-5],
        [5.7, 7.566_211_621_862_501e-16],
        [5.95729, 3.611_191_918_003_982e-17],
        [6.5, 3.842_148_327_120_647e-20],
        [40, 0],
    ])('umfasst bei 1 − erf(%d) den wahren Wert %d', (x, expected) => {
        const { value, errorAt: boundAt } = createPlotFunction('max(1-erf(x);-1)');
        expect(boundAt(x)).toBeGreaterThan(0);
        expect(Math.abs(value(x) - expected)).toBeLessThanOrEqual(boundAt(x));
        expect(boundAt(x)).toBeLessThan(1e-13);
    });

    it('unterscheidet einen zu großen Wert von einem unsicheren', () => {
        expect(errorAt('max(e^(x²);0)', 100)).toBeNaN();
        expect(errorAt('max(x;-e^(x²))', 100)).toBeNaN();
    });

    it('nennt Auslöschung, aber nicht die übliche Rundung', () => {
        const lossAt = (source: string, x: number): number => {
            const { value, errorAt: boundAt } = createPlotFunction(source);
            return lossOf(value, boundAt)(x);
        };
        expect(lossAt('max((1-cos(x))/x²;0)', 1e-7)).toBeGreaterThan(1e-4);
        expect(lossAt('max(sin(x);0)', 1)).toBe(0);
        expect(lossAt('floor(cos(x))', 1e-9)).toBe(0);
    });
});
