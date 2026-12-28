import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { factorize, factorizeLong, pullRoot } from '../../../src/core/exact/factorization.ts';
import { rational } from '../../../src/core/exact/rational.ts';

const written = (n: bigint, d = 1n): string =>
    [...factorize(rational(n, d))]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([prime, count]) => (count === 1n ? String(prime) : `${prime}^${count}`))
        .join(' · ');

/** Vollständige Probedivision als unabhängige Rechnung */
function isPrime(value: bigint): boolean {
    const size = Number(value);
    for (let divisor = 2; divisor * divisor <= size; divisor += 1) {
        if (size % divisor === 0) return false;
    }
    return size > 1;
}

describe('factorize', () => {
    it.each([
        [1n, ''],
        [360n, '2^3 · 3^2 · 5'],
        [9_973n ** 2n, '9973^2'],
        [100_160_063n, '10007 · 10009'],
        [10_007n ** 2n, '10007^2'],
        [10_007n * 99_991n, '10007 · 99991'],
        [999_983n * 1_000_003n, '999983 · 1000003'],
        [999_999_999_989n, '999999999989'],
        [12_345_678_987_654_321n, '3^4 · 37^2 · 333667^2'],
        [10_007n ** 3n, '10007^3'],
        [999_999_937n * 999_999_929n, '999999929 · 999999937'],
    ])('zerlegt %s in %s', (value, expected) => {
        expect(written(value)).toBe(expected);
    });

    it('erkennt reine Potenzen auch jenseits der vollständigen Zerlegung', () => {
        const base = 10n ** 40n + 1n;
        const factors = [...factorize(rational(base ** 6n))];
        expect(factors.every(([, count]) => count % 6n === 0n)).toBe(true);
    });

    it('gibt Primfaktoren des Nenners negative Vielfachheit', () => {
        expect(written(8n, 100_160_063n)).toBe('2^3 · 10007^-1 · 10009^-1');
    });

    it('findet bis 10¹² nur echte Primzahlen, deren Produkt die Zahl ergibt', async () => {
        await fc.assert(
            fc.property(fc.bigInt({ min: 1n, max: 10n ** 12n }), (value) => {
                const factors = [...factorize(rational(value))];
                expect(factors.every(([prime]) => isPrime(prime))).toBe(true);
                expect(factors.reduce((result, [p, count]) => result * p ** count, 1n)).toBe(value);
            }),
            { numRuns: 60 },
        );
    });
});

describe('factorizeLong', () => {
    it.each<[value: bigint, factors: readonly (readonly [bigint, number])[]]>([
        [1n, []],
        [
            2n ** 900n * 9_973n ** 40n,
            [
                [2n, 900],
                [9_973n, 40],
            ],
        ],
        // Primfaktoren über 10 000 findet nur die Wurzel aus dem Rest.
        [
            7n * 10_007n ** 365n,
            [
                [7n, 1],
                [10_007n, 365],
            ],
        ],
        [10_000_019n ** 365n, [[10_000_019n, 365]]],
        [10_007n * 10_009n, [[100_160_063n, 1]]],
    ])('%#: zerlegt so weit, wie es zum Schreiben reicht', (value, factors) => {
        expect([...factorizeLong(value)]).toEqual(factors);
    });

    it('gibt immer Faktoren an, deren Produkt die Zahl ergibt', async () => {
        const factor = fc.tuple(
            fc.bigInt({ min: 2n, max: 10n ** 7n }),
            fc.integer({ min: 1, max: 60 }),
        );
        await fc.assert(
            fc.property(fc.array(factor, { minLength: 1, maxLength: 3 }), (parts) => {
                const value = parts.reduce((all, [base, n]) => all * base ** BigInt(n), 1n);
                const product = [...factorizeLong(value)].reduce(
                    (all, [base, n]) => all * base ** BigInt(n),
                    1n,
                );
                expect(product).toBe(value);
            }),
        );
    });

    // Bei der zweiten Zahl kosten nicht die Primzahlen, sondern die vielen möglichen Exponenten.
    it.each([
        ['10007^2000', 10_007n ** 2_000n, 500],
        ['10007^2000 + 2', 10_007n ** 2_000n + 2n, 5_000],
    ])('zählt den Aufwand für %s', (_, value, least) => {
        const start = spentSteps();
        factorizeLong(value);
        expect(spentSteps() - start).toBeGreaterThan(least);
    });
});

describe('pullRoot', () => {
    it.each([
        ['8', rational(8n), rational(2n), 3n],
        ['1/8', rational(1n, 8n), rational(2n), -3n],
        ['4/9', rational(4n, 9n), rational(3n, 2n), -2n],
        ['10007⁴', rational(10_007n ** 4n), rational(10_007n), 4n],
        ['(10007·10009)³', rational(100_160_063n ** 3n), rational(100_160_063n), 3n],
        ['1', rational(1n), rational(1n), 1n],
    ])('schreibt %s als Potenz', (_, value, base, exponent) => {
        expect(pullRoot(value)).toEqual({ base, exponent });
    });
});
