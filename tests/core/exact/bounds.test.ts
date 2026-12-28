import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boundsOf, roundToward } from '../../../src/core/exact/bounds.ts';
import { fromNumber, rational, type Rational } from '../../../src/core/exact/rational.ts';

/** Vergleicht mit einer Gleitkommazahl, ganz in ganzen Zahlen. */
function compare({ n, d }: Rational, value: number): number {
    if (!Number.isFinite(value)) return -Math.sign(value);
    const other = fromNumber(value);
    const difference = n * other.d - other.n * d;
    return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

/** Nächste Gleitkommazahl über das Bitmuster */
function next(value: number, direction: 1 | -1): number {
    if (value === 0) return direction * Number.MIN_VALUE;
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value);
    view.setBigInt64(0, view.getBigInt64(0) + BigInt(value > 0 ? direction : -direction));
    return view.getFloat64(0) + 0;
}

describe('boundsOf', () => {
    const digits = fc.bigInt({ min: -(10n ** 40n), max: 10n ** 40n });
    const scale = fc.integer({ min: -360, max: 360 });

    it('nennt die engsten Schranken, auch am Rand des Zahlenbereichs', async () => {
        await fc.assert(
            fc.property(digits, fc.bigInt({ min: 1n, max: 10n ** 30n }), scale, (n, d, power) => {
                const factor = 10n ** BigInt(Math.abs(power));
                const value = power < 0 ? rational(n, d * factor) : rational(n * factor, d);
                const { low, high } = boundsOf(value);
                expect(compare(value, low)).toBeGreaterThanOrEqual(0);
                expect(compare(value, high)).toBeLessThanOrEqual(0);
                if (low === high) expect(compare(value, low)).toBe(0);
                else if (Number.isFinite(low)) expect(next(low, 1)).toBe(high);
            }),
            { numRuns: 500 },
        );
    });

    it('lässt Gleitkommazahlen unverändert', async () => {
        await fc.assert(
            fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (value) => {
                expect(boundsOf(fromNumber(value))).toEqual({ low: value + 0, high: value + 0 });
            }),
        );
    });

    it.each([
        [1n, 0, 1, 1],
        [1n, -1074, Number.MIN_VALUE, Number.MIN_VALUE],
        [1n, -1075, 0, Number.MIN_VALUE],
        [-1n, -5000, -Number.MIN_VALUE, 0],
        [1n, 1024, Number.MAX_VALUE, Infinity],
        [-1n, 5000, -Infinity, -Number.MAX_VALUE],
        [(1n << 53n) + 1n, 0, 2 ** 53, 2 ** 53 + 2],
        [(1n << 1100n) - 1n, -76, Number.MAX_VALUE, Infinity],
    ])('schließt %d·2^%d ein', (m, e, low, high) => {
        expect([roundToward(m, e, false), roundToward(m, e, true)]).toEqual([low, high]);
    });
});
