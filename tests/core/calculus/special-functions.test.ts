import { describe, expect, it } from 'vitest';
import {
    Ci,
    Ei,
    erf,
    erfi,
    fresnelC,
    fresnelS,
    Si,
} from '../../../src/core/calculus/special-functions.ts';
import {
    add,
    big,
    divide,
    fromDouble,
    multiply,
    NOTHING,
    pi,
    scale,
    subtract,
    toDouble,
    wave,
    type Big,
} from './oracle.ts';

const reciprocalOf = (value: Big): Big => divide(big(1), value) ?? NOTHING;

/** Tabellenwerte (Abramowitz/Stegun, DLMF) */
describe('Referenzwerte', () => {
    it.each([
        ['erf', erf, 0.5, 0.5204998778130465],
        ['erf', erf, 1, 0.8427007929497149],
        ['erf', erf, 3, 0.9999779095030014],
        ['erfi', erfi, 0.5, 0.614952094696511],
        ['erfi', erfi, 1, 1.650425758797543],
        ['Si', Si, 1, 0.946083070367183],
        ['Si', Si, 5, 1.549931244944674],
        ['Si', Si, 10, 1.658347594218874],
        ['Si', Si, Math.PI, 1.851937051982466],
        ['Ci', Ci, 1, 0.3374039229009681],
        ['Ci', Ci, 5, -0.1900297496566439],
        ['Ci', Ci, 10, -0.04545643300445537],
        ['Ei', Ei, 0.5, 0.4542199048631736],
        ['Ei', Ei, 1, 1.895117816355937],
        ['Ei', Ei, 10, 2492.228976241878],
        ['Ei', Ei, 50, 1.058563689713169e20],
        ['Ei', Ei, -1, -0.2193839343955203],
        ['Ei', Ei, -5, -0.001148295591275326],
        ['C', fresnelC, 0.5, 0.4923442258714464],
        ['C', fresnelC, 1, 0.7798934003768228],
        ['C', fresnelC, 2, 0.4882534060753408],
        ['S', fresnelS, 0.5, 0.06473243285999929],
        ['S', fresnelS, 1, 0.4382591473903548],
        ['S', fresnelS, 2, 0.3434156783636982],
    ])('%s an der Stelle %3$s', (_, f, x, expected) => {
        expect(Math.abs(f(x) / expected - 1)).toBeLessThan(2e-14);
    });
});

describe('Ränder und Symmetrie', () => {
    it.each([
        ['erf', erf],
        ['erfi', erfi],
        ['Si', Si],
        ['C', fresnelC],
        ['S', fresnelS],
    ])('%s ist ungerade und verschwindet bei 0', (_, f) => {
        expect(Math.abs(f(0))).toBe(0);
        for (const x of [0.3, 1.9, 4.2]) expect(f(-x)).toBe(-f(x));
    });

    it.each([1e19, 1.5e20, 1e77, 1e155, 1e200, 1e308])('kennt auch die Werte bei ±%d', (x) => {
        expect([Si(x), Si(-x)]).toEqual([Math.PI / 2, -Math.PI / 2]);
        // Ci(x) = sin(x)/x − cos(x)/x² + …
        expect(Math.abs(Ci(x) - Math.sin(x) / x)).toBeLessThanOrEqual(2 / x / x + 1e-15 / x);
        expect(Ci(x)).not.toBe(0);
    });

    it.each([1e16, 1e40, 1e153, 1e200, Number.MAX_VALUE])('kennt C und S bei ±%d', (x) => {
        expect([fresnelC(x), fresnelC(-x), fresnelS(x), fresnelS(-x)]).toEqual([
            0.5, -0.5, 0.5, -0.5,
        ]);
    });

    it.each([1e40, 9e49, 1.1e50, 1e160, 1e300])('kennt Si und Ci auch bei %s', (x) => {
        expect(Math.abs(Ci(x) / (Math.sin(x) / x) - 1)).toBeLessThan(1e-12);
        expect(Si(x)).toBeCloseTo(Math.PI / 2, 15);
    });

    it('nähert sich den Grenzwerten im Unendlichen', () => {
        expect(erf(7)).toBe(1);
        expect(erf(-Infinity)).toBe(-1);
        expect(Si(Infinity)).toBe(Math.PI / 2);
        expect(Si(-Infinity)).toBe(-Math.PI / 2);
        expect(Ci(Infinity)).toBe(0);
        expect(fresnelC(Infinity)).toBe(0.5);
        expect(fresnelS(-Infinity)).toBe(-0.5);
        expect(Ei(-800)).toBe(0);
    });

    it('schwingt auch weit außen richtig um den Grenzwert', () => {
        // C = ½ + f·sin − g·cos und S = ½ − f·cos − g·sin mit f ≈ (1 − 3r²)/(πx), g ≈ r/(πx), r = 1/(πx²)
        for (const x of [40.3, 1234.5, 98765.4321, 7.7e6, 3.3e9, 2 ** 40 + 0.5, 1e14 + 0.25]) {
            const exact = fromDouble(x);
            const square = multiply(exact, exact);
            const { sine, cosine } = wave(scale(multiply(pi(), square), -1));
            const r = reciprocalOf(multiply(pi(), square));
            const size = multiply(r, exact);
            const f = multiply(size, subtract(big(1), multiply(big(3), multiply(r, r))));
            const g = multiply(size, r);
            const half = big(1, 2);
            const [c, s] = [
                add(half, subtract(multiply(f, sine), multiply(g, cosine))),
                subtract(half, add(multiply(f, cosine), multiply(g, sine))),
            ].map(toDouble);
            const tolerance = Math.max(4 * Number.EPSILON, 20 / x ** 7);
            expect(Math.abs(fresnelC(x) - (c ?? NaN)), `C(${x})`).toBeLessThan(tolerance);
            expect(Math.abs(fresnelS(x) - (s ?? NaN)), `S(${x})`).toBeLessThan(tolerance);
        }
        for (const x of [1e16, 1e153, 1e200, Number.MAX_VALUE]) {
            expect([fresnelC(x), fresnelS(-x)]).toEqual([0.5, -0.5]);
        }
    });

    it('läuft erst über, wenn das Ergebnis selbst zu groß ist', () => {
        // Ei(x) = eˣ/x·(1 + 1/x + 2/x² + …) und erfi(x) = e^(x²)/(x·√π)·(1 + 1/(2x²) + …)
        expect(
            Ei(712) / ((Math.exp(700) / 712) * Math.exp(12) * (1 + 1 / 712 + 2 / 712 ** 2)),
        ).toBeCloseTo(1, 7);
        expect(Ei(717)).toBe(Infinity);
        const leading = Math.exp(26.68 ** 2 - 20) / 26.68 / Math.sqrt(Math.PI);
        expect(erfi(26.68) / (leading * (1 + 0.5 / 26.68 ** 2)) / Math.exp(20)).toBeCloseTo(1, 5);
        expect(erfi(27)).toBe(Infinity);
    });

    it('ist außerhalb des Definitionsbereichs nicht definiert', () => {
        expect(Ci(-1)).toBeNaN();
        expect(Ci(0)).toBeNaN();
        expect(Ei(0)).toBeNaN();
    });

    it('wechselt die Verfahren ohne Sprung', () => {
        for (const [f, x] of [
            [Si, 2],
            [Ci, 2],
            [Ei, -1],
            [Ei, 40],
            [fresnelC, 1.6],
            [fresnelS, 1.6],
        ] as const) {
            const step = 1e-9 * Math.abs(x);
            expect(Math.abs(f(x + step) / f(x - step) - 1)).toBeLessThan(1e-7);
        }
    });
});
