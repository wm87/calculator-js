import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rational, toNumber, type Rational } from '../../../src/core/exact/rational.ts';
import {
    exactPolynomial,
    isolateRoots,
    isSettledDouble,
    refineRoot,
    signOfPolynomial,
} from '../../../src/core/exact/real-roots.ts';

const multiply = (a: readonly bigint[], b: readonly bigint[]): bigint[] => {
    const result = Array.from({ length: a.length + b.length - 1 }, () => 0n);
    for (const [i, x] of a.entries()) {
        for (const [j, y] of b.entries()) result[i + j] = (result[i + j] ?? 0n) + x * y;
    }
    return result;
};
/** Polynom mit den Nullstellen n/d */
const fromRoots = (roots: readonly Rational[]): bigint[] =>
    roots.reduce<bigint[]>((product, { n, d }) => multiply(product, [-n, d]), [1n]);
const rootsOf = (values: readonly bigint[], errors?: readonly bigint[]): number[] => {
    const polynomial = errors === undefined ? exactPolynomial(values) : { values, errors };
    return isolateRoots(polynomial).map((root) =>
        toNumber(refineRoot(polynomial, root, isSettledDouble).low),
    );
};

describe('isolateRoots', () => {
    it('findet genau die Nullstellen, aus denen das Polynom gebaut ist', async () => {
        const root = fc
            .tuple(fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n }), fc.bigInt(1n, 10n ** 6n))
            .filter(([n]) => n !== 0n)
            .map(([n, d]) => rational(n, d));
        await fc.assert(
            fc.property(
                fc.uniqueArray(root, {
                    minLength: 1,
                    maxLength: 9,
                    selector: ({ n, d }) => `${n}/${d}`,
                }),
                (roots) => {
                    // x² + x + 1 hat keine reelle Nullstelle und darf nichts hinzufügen.
                    const polynomial = multiply(fromRoots(roots), [1n, 1n, 1n]);
                    expect(rootsOf(polynomial)).toEqual(
                        roots.map(toNumber).toSorted((a, b) => a - b),
                    );
                },
            ),
            { numRuns: 60 },
        );
    });

    it('trennt die empfindlichen Nullstellen von (x − 1)·…·(x − 20)', () => {
        const values = Array.from({ length: 20 }, (_, index) => index + 1);
        expect(rootsOf(fromRoots(values.map((n) => rational(BigInt(n)))))).toEqual(values);
    });

    it('trennt zwei Nullstellen im Abstand 10⁻⁴⁰', () => {
        const scale = 10n ** 40n;
        const enclosures = isolateRoots(
            exactPolynomial(fromRoots([rational(1n), rational(scale + 1n, scale)])),
        );
        expect(enclosures.map(({ isIsolated }) => isIsolated)).toEqual([true, true]);
    });

    it.each<[string, readonly bigint[]]>([
        ['x² + 1', [1n, 0n, 1n]],
        ['x⁴ + x + 1', [1n, 1n, 0n, 0n, 1n]],
        ['7', [7n]],
    ])('%s hat keine reelle Nullstelle', (_, values) => {
        expect(rootsOf(values)).toEqual([]);
    });

    it('kommt mit Fehlerschranken zu demselben Ergebnis', () => {
        // (x − 1/4)·(x − 3)·(x + 2), alle Koeffizienten mit 2²⁰⁰ erweitert und leicht verschoben
        const scale = 1n << 200n;
        const values = [6n, -23n, -5n, 4n].map((value) => value * scale + 3n);
        const roots = rootsOf(
            values,
            values.map(() => 8n),
        );
        // −1/4 liegt genau auf einer Teilungsstelle; dort steht kein Vorzeichen fest.
        expect(roots).toEqual([-2, 0.25, 3]);
    });

    it('meldet eine doppelte Nullstelle mit unsicheren Koeffizienten als offen', () => {
        const scale = 1n << 200n;
        const values = [9n, -6n, 1n].map((value) => value * scale);
        const enclosures = isolateRoots({ values, errors: values.map(() => 1n) });
        expect(enclosures.length).toBeGreaterThan(0);
        expect(enclosures.length).toBeLessThan(200);
        for (const { low, high, isIsolated } of enclosures) {
            expect(isIsolated).toBe(false);
            expect(toNumber(low)).toBeCloseTo(3, 9);
            expect(toNumber(high)).toBeCloseTo(3, 9);
        }
    });

    it('verdoppelt mit fast jedem Schritt die Zahl der sicheren Stellen', () => {
        const factorial = Array.from({ length: 1000 }, (_, k) => BigInt(k + 1)).reduce(
            (product, k) => product * k,
        );
        const polynomial = exactPolynomial([-1n, -1n, 0n, factorial]);
        const [root, ...others] = isolateRoots(polynomial);
        expect(others).toEqual([]);
        let steps = 0;
        const isEnough = (low: Rational, high: Rational): boolean => {
            steps += 1;
            return (high.n * low.d - low.n * high.d) * 10n ** 40n < low.n * high.d;
        };
        const refined = root && refineRoot(polynomial, root, isEnough);
        expect(steps).toBeLessThan(60);
        expect(refined && signOfPolynomial(polynomial, refined.low)).toBe(-1);
        expect(refined && signOfPolynomial(polynomial, refined.high)).toBe(1);
    });

    it('nennt nur Vorzeichen, die trotz der Fehlerschranken feststehen', () => {
        const polynomial = { values: [-100n, 100n], errors: [1n, 1n] };
        expect(signOfPolynomial(polynomial, rational(2n))).toBe(1);
        expect(signOfPolynomial(polynomial, rational(0n))).toBe(-1);
        expect(signOfPolynomial(polynomial, rational(1n))).toBeNull();
        expect(signOfPolynomial(exactPolynomial([-1n, 1n]), rational(1n))).toBe(0);
    });
});
