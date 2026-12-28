import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    CURVATURE_BLUR,
    curvatureOf,
    SLOPE_BLUR,
    slopeOf,
} from '../../../src/core/curve/difference.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';

describe('Ableitungen aus Funktionswerten', () => {
    it.each<[string, number]>([
        ['floor(x)', 0],
        ['floor(x)', -7],
        ['sign(x)', 0],
        ['round(x)', 0.5],
        ['x mod 2', 0],
        ['max(x;-x)', 0],
        ['max(x;0)', 0],
        ['max(x²;x)', 1],
        ['min(x²;9)', 3],
        ['∛(x)', 0],
        ['max(√(x);-1)', 0],
        ['max(1/x;0)', 0],
        ['max(sin(x);sin(548))', 548],
    ])('%s hat bei %d keine', (source, x) => {
        const { slope, curvature } = createPlotFunction(source);
        expect(slope(x)).toBeNaN();
        expect(curvature(x)).toBeNaN();
    });

    it.each<[string, number, number, number]>([
        ['floor(x)', 0.5, 0, 0],
        ['floor(x)', 50000.3, 0, 0],
        ['max(x²;-1)', 0, 0, 2],
        ['max(x²;-1)', 1000, 2000, 2],
        ['max(e^x;0)', 10, Math.exp(10), Math.exp(10)],
        ['max(sin(x);-2)', 100_000, Math.cos(100_000), -Math.sin(100_000)],
        ['max(sin(1000x);-2)', 0.3, 1000 * Math.cos(300), -1e6 * Math.sin(300)],
        ['max(ln(x);-99)', 0.01, 100, -10_000],
        ['max(1E-9·x³;-1)', 2, 1.2e-8, 1.2e-8],
        ['∛(x)', 8, 1 / 12, -1 / 144],
        ['max(x;0)', 5, 1, 0],
        ['max(x;0)', 1.3, 1, 0],
        ['min(x;3)', 1, 1, 0],
        ['x mod 2', 1.5, 1, 0],
        ['x mod 1', 3055.2, 1, 0],
        ['floor(x)+x', 0.5, 1, 0],
        ['max(1000x+5;-1)', 3.3, 1000, 0],
        ['|floor(x)|+x/3', 1.4, 1 / 3, 0],
        ['max(sin(x)²+cos(x)²;0)', 1.7, 0, 0],
        // Dicht neben einer Nullstelle ist die Stelle ungenauer gerundet als der Wert.
        ['min(sin(5x);0.5)', 1.248, 5 * Math.cos(6.24), -25 * Math.sin(6.24)],
        ['max(sin(20x);0)', 9.426, 20 * Math.cos(188.52), -400 * Math.sin(188.52)],
        ['|sin(3x)|+floor(x/100)', 1.05, 3 * Math.cos(3.15) * -1, 9 * Math.sin(3.15)],
    ])('%s hat bei %d die Ableitungen %d und %d', (source, x, first, second) => {
        const { slope, curvature } = createPlotFunction(source);
        expect(Math.abs(slope(x) - first)).toBeLessThanOrEqual(1e-9 * Math.abs(first));
        expect(Math.abs(curvature(x) - second)).toBeLessThanOrEqual(1e-4 * Math.abs(second));
    });

    it.each<[string, readonly number[], number]>([
        ['min(sin(5x);0.5)', [Math.PI / 30, Math.PI / 6], (2 * Math.PI) / 5],
        ['max(sin(20x);0)', [0], Math.PI / 20],
        ['sin(10x) mod 1', [0], Math.PI / 20],
    ])('kennt die Steigung von %s überall neben den Knicken %j', (source, kinks, period) => {
        const { slope } = createPlotFunction(source);
        const isNearKink = (x: number): boolean =>
            kinks.some((kink) => {
                const turns = (x - kink) / period;
                return Math.abs(turns - Math.round(turns)) * period < 1e-4;
            });
        const places = Array.from({ length: 5000 }, (_, index) => (index + 0.5) / 500);
        expect(places.filter((x) => !isNearKink(x) && Number.isNaN(slope(x)))).toEqual([]);
    });

    it('verschmiert Stufen nicht weiter als angegeben', () => {
        for (const step of [1, 7, 1000]) {
            for (const side of [-1, 1]) {
                expect(slopeOf(Math.floor)(step + side * SLOPE_BLUR * step)).toBe(0);
                expect(curvatureOf(Math.floor)(step + side * CURVATURE_BLUR * step)).toBe(0);
            }
        }
    });

    it('kennt zwischen den Stufen auch bei großem x beide Ableitungen', async () => {
        const [floor, modulo] = ['floor(x)', 'x mod 1'].map((source) => createPlotFunction(source));
        const place = fc.tuple(
            fc.integer({ min: -100_000, max: 100_000 }),
            fc.double({ min: 0.05, max: 0.95, noNaN: true }),
        );
        await fc.assert(
            fc.property(place, ([whole, part]) => {
                const x = whole + part;
                expect(floor?.slope(x)).toBe(0);
                expect(floor?.curvature(x)).toBe(0);
                expect(Math.abs((modulo?.slope(x) ?? NaN) - 1)).toBeLessThan(1e-9);
                expect(modulo?.curvature(x)).toBe(0);
            }),
            { numRuns: 300 },
        );
    });

    it('trifft die Ableitung glatter Funktionen und meldet jeden Knick', async () => {
        const place = fc.double({ min: -50, max: 50, noNaN: true });
        await fc.assert(
            fc.property(place, fc.integer({ min: -12, max: 12 }), (x, exponent) => {
                const size = 10 ** exponent;
                const smooth = slopeOf((t) => size * Math.sin(t));
                expect(Math.abs(smooth(x) - size * Math.cos(x))).toBeLessThan(1e-8 * size);
                expect(slopeOf((t) => size * Math.abs(t - x))(x)).toBeNaN();
            }),
            { numRuns: 200 },
        );
    });
});
