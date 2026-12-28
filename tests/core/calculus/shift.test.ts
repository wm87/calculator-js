import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { writtenForValues } from '../../../src/core/calculus/definite/shift.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { term } from './arbitrary.ts';

const valueOf = (source: string, x: number): number =>
    toFunction(writtenForValues(term(source)))(x);

describe('Schreibweise für Zahlenwerte', () => {
    // 1 − tanh u = 2/(1 + e^(2u)); als Summe bliebe davon nur eine gerundete 0.
    it.each([
        ['1-tanh(x)', 30, 2 * Math.exp(-60)],
        ['1+tanh(5(x-20))', 10, 2 * Math.exp(-100)],
        ['3tanh(x)-3', 40, -6 * Math.exp(-80)],
        ['-1/2-tanh(x)/2', -40, -Math.exp(-80)],
        ['√(1-tanh(x))·x', 50, 50 * Math.SQRT2 * Math.exp(-50)],
    ])('%s hat bei %d alle Ziffern', (source, x, expected) => {
        expect(valueOf(source, x) / expected).toBeCloseTo(1, 12);
    });

    it('ändert keinen Wert', async () => {
        const factor = fc.integer({ min: -3, max: 3 });
        await fc.assert(
            fc.property(
                fc.tuple(factor, factor, factor, factor),
                fc.double({ min: -3, max: 3, noNaN: true }),
                ([a, b, c, d], x) => {
                    const source = `(${a}+(${b})·tanh(${c}x+1)+(${d})·x)·cos(x+7)`;
                    const expected = (a + b * Math.tanh(c * x + 1) + d * x) * Math.cos(x + 7);
                    expect(valueOf(source, x), source).toBeCloseTo(expected, 12);
                },
            ),
            { numRuns: 300 },
        );
    });
});
