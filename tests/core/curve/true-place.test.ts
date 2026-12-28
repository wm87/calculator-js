import { beforeEach, describe, expect, it, vi } from 'vitest';
import { preciseDecimal } from '../../../src/core/calculus/precise.ts';
import { intersect } from '../../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import {
    differentiable,
    truePlaceOf,
    valueAtPlace,
    type TruePlace,
} from '../../../src/core/curve/true-place.ts';
import { toNumber } from '../../../src/core/exact/rational.ts';
import { term } from '../calculus/arbitrary.ts';

const calls = vi.hoisted(() => ({ digits: [] as number[] }));
vi.mock('../../../src/core/calculus/precise.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/core/calculus/precise.ts')>();
    const preciseDecimal: typeof actual.preciseDecimal = (formula, digits, x) => {
        calls.digits.push(digits);
        return actual.preciseDecimal(formula, digits, x);
    };
    return { ...actual, preciseDecimal };
});
beforeEach(() => {
    calls.digits = [];
});

/** Nullstelle von x³ − x − 1 */
const ROOT = 1.324_717_957_244_746;

const solve = (source: string, x: number): TruePlace | null =>
    truePlaceOf(term(source), x, differentiable(term(source)));
/** Wie weit ein Term an der gefundenen Stelle noch von null entfernt ist */
const residueOf = (source: string, place: TruePlace | null): number => {
    const value = place === null ? null : preciseDecimal(term(source), 10, place.at);
    return value === null ? NaN : Math.abs(toNumber(value));
};

describe('Wahre Stelle neben einer gerundeten', () => {
    it.each([
        ['x³-x-1', ROOT],
        ['e^x-x^9', 30.867_266_602_430_945],
        ['2^x-x^8', 43.559_260_436_881_66],
        ['e^x-x^150', 1_042.390_834_9],
    ])('ist bei %s so genau, dass auch der Funktionswert verschwindet', (source, x) => {
        const zeros = intersect(createPlotFunction(source), createPlotFunction('0'), {
            from: x - 0.5,
            to: x + 0.5,
        });
        const [rounded = NaN] = (zeros ?? []).map((zero) => zero.x.value);
        const place = solve(source, rounded);
        expect(residueOf(source, place)).toBeLessThan(1e-36);
        expect(place === null ? NaN : toNumber(place.at.value)).toBeCloseTo(rounded, 10);
    });

    // Einfache Newton-Schritte nähern sich einer mehrfachen Nullstelle nur langsam.
    it.each(['(x³-x-1)²', '(x³-x-1)³', 'sin(x³-x-1)-(x³-x-1)', '(x³-x-1)²·(x-7)'])(
        'ist auch bei der mehrfachen Nullstelle von %s bekannt',
        (source) => {
            expect(residueOf('x³-x-1', solve(source, ROOT))).toBeLessThan(1e-45);
        },
    );

    it('gibt es nicht, wo die Gleichung keine Lösung hat', () => {
        expect(solve('(x³-x-1)²+1', ROOT)).toBeNull();
        expect(solve('x³-x-1', 1.3)).toBeNull();
        expect(solve('abs(x³-x-1)+5', ROOT)).toBeNull();
    });

    it('ist ohne Gleichung die Nullstelle des nächsten inneren Teils', () => {
        const whole = term('abs(x³-x-1)+√(x+7)');
        const place = truePlaceOf(whole, ROOT, null);
        expect(residueOf('x³-x-1', place)).toBeLessThan(1e-45);
        if (place === null) throw new Error('Keine Stelle');
        expect(valueAtPlace(whole, place, ROOT)?.value).toBeCloseTo(Math.sqrt(ROOT + 7), 14);
        expect(valueAtPlace(term('abs(x³-x-1)+5'), place, ROOT)?.exact?.key).toBe(term('5').key);
        expect(valueAtPlace(term('1/(x³-x-1)'), place, ROOT)).toBeNull();
    });

    // Mit fünfhundert Ziffern je Schnittpunkt dauerte eine Kurvendiskussion zu lange.
    it.each([
        ['sin(10x)+x/90', '2·(sin(10x)+x/90)', 40],
        // An der gemeinsamen Spitze führt keine Steigung zur Lösung.
        ['√(abs(sin(3x)-x/90))', 'abs(sin(3x)-x/90)^(1/3)', 60],
    ])('kostet bei %s und %s wenig Ziffern', (first, second, limit) => {
        const [f, g] = [createPlotFunction(first), createPlotFunction(second)];
        const points = intersect(f, g, { from: 0, to: 20 }) ?? [];
        expect(points.length).toBeGreaterThan(30);
        expect(Math.max(...calls.digits)).toBeLessThan(80);
        expect(calls.digits.length).toBeLessThan(limit * points.length);
    });
});
