import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { toLimit, toTightBounds } from '../../../src/core/calculus/definite/value-bounds.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { term } from './arbitrary.ts';

const limitOf = (source: string, from: number, to: number): number =>
    toLimit(toTightBounds(term(source)))(from, to) ?? Infinity;

describe('Schranken für die Werte eines Integranden', () => {
    // Zähler und Nenner laufen hier jeder für sich über Hunderte von Größenordnungen.
    it.each([
        ['x^1000/(1+x^1000)', 1.1, 1.9, 1],
        ['x^1000/(1+x^1000)·erf(x)', 1.1, 1.9, 1],
        ['(1-x^1000)/(1+x^1000)', 1.1, 1.9, 2],
        ['(1-(x/2)^1001)/(1+(x/2)^1001)', 2.2, 3.9, 2],
        ['x^999/(1+x^1000)', 1.5, 1.9, 1 / 1.5],
        ['x^1000/√(1+x^2000)', 1.1, 1.9, 1],
        ['(1-x^1000)/(1+x^1000)/√x', 4, 9, 1],
        ['(x/(x+1))^250', 1000, 9000, (9 / 9.001) ** 250],
        ['|x^1000/(1+x^1000)|', 1.1, 1.9, 1],
        // Der hohe Quotient steckt hier in einem Produkt mit einem zweiten Nenner.
        ['(2-x^3)/(1+x^2)·(1+x^1000/(1+x^1000))', 1.1, 1.2, 1],
    ])('|%s| bleibt auf [%d; %d] unter %d', (source, from, to, most) => {
        expect(limitOf(source, from, to)).toBeLessThan(1.001 * most);
    });

    // Ungekürzt wäre die Schranke fast so groß wie x selbst.
    it.each([
        ['1-x/√(x²+3)', 900, 1100, 1.9e-6],
        ['1+x/√(x²+3)', -1100, -900, 1.9e-6],
        ['1-x³/(x²+1)^(3/2)', 900, 1100, 1.9e-6],
    ])('|%s| bleibt auch bei x von %d bis %d unter %d', (source, from, to, most) => {
        expect(limitOf(source, from, to)).toBeLessThan(most);
    });

    it('macht verschachtelte Quotienten nicht mit jeder Ebene viermal so lang', () => {
        const nested = Array.from({ length: 9 }).reduce<string>(
            (inner) => `((x+x²)·(${inner}+x)/(1+x²)·(1+x)/(2+x))`,
            'x',
        );
        const before = spentSteps();
        expect(limitOf(nested, 1, 2)).toBeLessThan(Infinity);
        expect(spentSteps() - before).toBeLessThan(100_000);
    });

    it('multipliziert Produkte aus vielen Summen nicht aus', () => {
        const factors = Array.from({ length: 18 }, (_, index) => `(x+${index + 1})`).join('·');
        expect(limitOf(`${factors}/√(1+x²)`, 0, 1)).toBeLessThan(Infinity);
    });

    // Links der Null ist x/√(1 + x²) negativ, 1/√(1/x² + 1) dagegen nicht.
    it.each([
        ['(1+2x)/√(3+2x^5)', -1.0416, -0.0987],
        ['(-1+x)/(1+x²)^0.5', -0.0189, 0],
        ['(2-x³)/(1+x²)^1.5', -3, -1],
    ])('die Schranken von %s auf [%d; %d] enthalten seine Werte', (source, from, to) => {
        const f = toFunction(term(source));
        const range = toTightBounds(term(source))(from, to);
        for (const x of [from, 0.5 * (from + to), to]) {
            expect(range?.low).toBeLessThanOrEqual(f(x) + 1e-12);
            expect(range?.high).toBeGreaterThanOrEqual(f(x) - 1e-12);
        }
    });

    it('lässt 1 ± erf(u) so schnell abklingen wie e^(−u²)', () => {
        for (const source of ['(1-erf(x))·√(1+x)', '(erf(3-x)+1)·x²', '|x·(1-erf(x))|']) {
            expect(limitOf(source, 20, 1000), source).toBeLessThan(1e-100);
        }
        expect(limitOf('(1-erf(x))²', 5, 6)).toBeLessThan(5e-21);
        // Auf der anderen Seite ist 1 − erf(u) fast 2.
        expect(limitOf('1-erf(x)', -9, -5)).toBeGreaterThan(1.999_999);
    });

    it('enthält jeden Wert, auch für negative x und gebrochene Exponenten', async () => {
        const small = fc.integer({ min: -3, max: 3 });
        const degree = fc.integer({ min: 1, max: 6 });
        const between = (min: number, max: number): fc.Arbitrary<number> =>
            fc.double({ min, max, noNaN: true });
        await fc.assert(
            fc.property(
                fc.tuple(small, small, degree),
                fc.tuple(fc.integer({ min: 1, max: 3 }), small, degree),
                fc.constantFrom(0.5, 1, 1.5, 2, 3),
                fc.tuple(between(-3, 3), between(0, 2), between(0, 1)),
                ([a, b, p], [c, d, q], r, [from, width, share]) => {
                    fc.pre(b !== 0 && d !== 0);
                    const source = `(${a}+(${b})·x^${p})/(${c}+(${d})·x^${q})^(${r})`;
                    const x = from + share * width;
                    const value = (a + b * x ** p) / (c + d * x ** q) ** r;
                    fc.pre(Number.isFinite(value));
                    const range = toTightBounds(term(source))(from, from + width);
                    const margin = 1e-9 * (1 + Math.abs(value));
                    expect(range?.low ?? -Infinity, source).toBeLessThanOrEqual(value + margin);
                    expect(range?.high ?? Infinity, source).toBeGreaterThanOrEqual(value - margin);
                },
            ),
            { numRuns: 500 },
        );
    });
});
