import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { preciseDecimal, type Formula } from '../../../src/core/calculus/precise.ts';
import { separationOf } from '../../../src/core/calculus/separation.ts';
import { call, E, fraction, integer, PI } from '../../../src/core/calculus/term.ts';
import { toNumber } from '../../../src/core/exact/rational.ts';

const root = (radicand: Formula, index: number): Formula => ({
    type: 'power',
    base: radicand,
    exponent: fraction(1, index),
});
const sum = (...terms: readonly Formula[]): Formula => ({ type: 'sum', terms });
const times = (...factors: readonly Formula[]): Formula => ({ type: 'product', factors });
const wave = (name: 'cos' | 'sin' | 'tan', p: number, q: number): Formula => ({
    type: 'function',
    name,
    argument: times(fraction(p, q), PI),
});

/** Zweierlogarithmus des Betrags, auch weit unter den Gleitkommazahlen */
function sizeOf(formula: Formula): number {
    const value = preciseDecimal(formula, 12);
    if (value === null) return NaN;
    const shift = value.d.toString(2).length - value.n.toString(2).length;
    const scaled = shift > 0 ? { n: value.n << BigInt(shift), d: value.d } : value;
    return Math.log2(Math.abs(toNumber(scaled))) - Math.max(0, shift);
}

describe('Abstand algebraischer Zahlen von null', () => {
    it.each([
        // (√2 − 1)ⁿ kommt der Null so nahe, wie es bei Grad 2 geht.
        [
            '(√2 − 1)^40',
            { type: 'power', base: sum(root(integer(2), 2), integer(-1)), exponent: integer(40) },
        ],
        // Beste Näherungsbrüche: 1855077841/1311738121 für √2
        ['√2 − 1855077841/1311738121', sum(root(integer(2), 2), fraction(-1855077841, 1311738121))],
        ['cos(π/7) − 9009688679/10¹⁰', sum(wave('cos', 1, 7), fraction(-9009688679, 10 ** 10))],
        ['√(10⁶ + 1) − 1000', sum(root(integer(1_000_001), 2), integer(-1000))],
    ] satisfies [string, Formula][])('unterschreitet %s nicht', (_, formula) => {
        const size = sizeOf(formula);
        expect(size).toBeLessThan(-10);
        expect(separationOf(formula)).toBeLessThanOrEqual(size);
        expect(separationOf(formula)).toBeGreaterThan(-600);
    });

    it('gilt für zufällige Summen aus Wurzeln und Winkelfunktionen', async () => {
        const small = fc.integer({ min: 1, max: 12 });
        const part: fc.Arbitrary<Formula> = fc.oneof(
            fc.tuple(small, fc.constantFrom(2, 3)).map(([n, index]) => root(integer(n), index)),
            fc.tuple(small, small).map(([p, q]) => wave('cos', p, q)),
            fc.tuple(small, small).map(([p, q]) => wave('sin', p, q)),
            fc.tuple(small, small).map(([p, q]) => fraction(p, q)),
        );
        const factor = fc.integer({ min: -9, max: 9 }).map(integer);
        const summand = fc.tuple(factor, part, part).map((factors) => times(...factors));
        await fc.assert(
            fc.property(summand, summand, summand, (a, b, c) => {
                const formula = sum(a, b, c);
                const size = sizeOf(formula);
                // Was genau null ist, hat keine Ziffern und darf beliebig klein wirken.
                fc.pre(!Number.isNaN(size) && size > -Infinity);
                expect(separationOf(formula)).toBeLessThanOrEqual(size);
            }),
        );
    });

    it('sagt nichts über Zahlen, die nicht algebraisch sein müssen', () => {
        expect(separationOf(PI)).toBe(-Infinity);
        expect(separationOf(E)).toBe(-Infinity);
        expect(separationOf(call('ln', integer(2)))).toBe(-Infinity);
        expect(separationOf(call('sin', integer(1)))).toBe(-Infinity);
        const power: Formula = {
            type: 'power',
            base: integer(2),
            exponent: root(integer(2), 2),
        };
        expect(separationOf(power)).toBe(-Infinity);
    });
});
