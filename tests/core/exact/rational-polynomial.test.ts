import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import {
    addPolynomials,
    commonDivisor,
    dividePolynomials,
    factorPolynomial,
    multiplyPolynomials,
    powerOfPolynomial,
    toMonic,
    trim,
    type RationalPolynomial,
} from '../../../src/core/exact/rational-polynomial.ts';
import { rational, type Rational } from '../../../src/core/exact/rational.ts';

const of = (...coefficients: readonly number[]): RationalPolynomial =>
    trim(coefficients.map((value) => rational(BigInt(value))));

const coefficient: fc.Arbitrary<Rational> = fc
    .tuple(fc.bigInt({ min: -30n, max: 30n }), fc.bigInt({ min: 1n, max: 6n }))
    .map(([n, d]) => rational(n, d));
const polynomial = fc.array(coefficient, { maxLength: 7 }).map(trim);
const nonzero = polynomial.filter((value) => value.length > 0);

/** Euklidischer Algorithmus über den Brüchen, langsam, aber unabhängig von der Modulrechnung */
function euclid(a: RationalPolynomial, b: RationalPolynomial): RationalPolynomial {
    let [x, y] = [a, b];
    while (y.length > 0) [x, y] = [y, dividePolynomials(x, y).rest];
    return toMonic(x);
}

describe('dividePolynomials', () => {
    it('erfüllt Dividend = Quotient · Divisor + Rest mit kleinerem Rest', async () => {
        await fc.assert(
            fc.property(polynomial, nonzero, (dividend, divisor) => {
                const { quotient, rest } = dividePolynomials(dividend, divisor);
                const product = multiplyPolynomials(trim(quotient), divisor);
                expect(addPolynomials(product, rest)).toEqual(dividend);
                expect(rest.length).toBeLessThan(divisor.length);
            }),
        );
    });
});

describe('powerOfPolynomial', () => {
    it('stimmt mit wiederholtem Multiplizieren überein', async () => {
        await fc.assert(
            fc.property(polynomial, fc.integer({ min: 0, max: 6 }), (base, exponent) => {
                const factors = Array.from({ length: exponent }, () => base);
                expect(powerOfPolynomial(base, exponent)).toEqual(
                    factors.reduce(multiplyPolynomials, of(1)),
                );
            }),
        );
    });

    it('zählt für die hohe Potenz eines einzelnen Glieds nur wenige Schritte', () => {
        const before = spentSteps();
        const power = powerOfPolynomial(of(0, 0, 2), 1000);
        expect(power.length).toBe(2001);
        expect(power.at(-1)?.n).toBe(2n ** 1000n);
        expect(spentSteps() - before).toBeLessThan(5000);
    });
});

describe('commonDivisor', () => {
    it('stimmt mit dem euklidischen Algorithmus überein', async () => {
        await fc.assert(
            fc.property(nonzero, nonzero, nonzero, (a, b, shared) => {
                const [x, y] = [multiplyPolynomials(a, shared), multiplyPolynomials(b, shared)];
                const divisor = commonDivisor(x, y);
                expect(divisor).toEqual(euclid(x, y));
                expect(dividePolynomials(divisor, shared).rest).toEqual([]);
            }),
        );
    });

    it('behandelt das Nullpolynom wie die Zahl null', () => {
        expect(commonDivisor([], [])).toEqual([]);
        expect(commonDivisor([], of(2, 4))).toEqual([rational(1n, 2n), rational(1n)]);
        expect(commonDivisor(of(2, 4), [])).toEqual([rational(1n, 2n), rational(1n)]);
    });

    it('setzt große Koeffizienten aus mehreren Primzahlen zusammen', () => {
        const shared = powerOfPolynomial(of(2, 0, 1), 40);
        const a = multiplyPolynomials(shared, powerOfPolynomial(of(1, 1), 20));
        const b = multiplyPolynomials(shared, powerOfPolynomial(of(-3, 7), 20));
        expect(commonDivisor(a, b)).toEqual(shared);
        expect(commonDivisor(a, of(5, 1))).toEqual(of(1));
    });

    it('findet auch einen Teiler mit Tausenden von Ziffern', () => {
        const shared: RationalPolynomial = [rational(-(10n ** 4000n) - 7n), ...of(3, 1)];
        const a = multiplyPolynomials(shared, of(5, 1));
        const b = multiplyPolynomials(shared, [rational(10n ** 300n), ...of(0, 1)]);
        expect(commonDivisor(a, b)).toEqual(shared);
    });
});

describe('factorPolynomial', () => {
    it('trennt mehrfache Faktoren', () => {
        const value = multiplyPolynomials(powerOfPolynomial(of(-1, 1), 3), of(1, 0, 1));
        expect(factorPolynomial(value)).toEqual([
            { factor: of(1, 0, 1), multiplicity: 1 },
            { factor: of(-1, 1), multiplicity: 3 },
        ]);
    });

    it.each([
        ['10^200', 10n ** 200n, 3],
        ['10^300', 10n ** 300n, 2],
        ['10^400', 10n ** 400n, 2],
    ])('bricht bei Nullstellen um %s nicht ab', (_, size, count) => {
        // x·(x + s)·(x − s)·… ohne den Faktor x: Die Koeffizienten laufen in Gleitkomma über.
        const roots = [-size, size, 2n * size].slice(0, count);
        const value = roots
            .map((root) => [rational(-root), rational(1n)])
            .reduce<RationalPolynomial>(multiplyPolynomials, of(1));
        const factors = factorPolynomial(value) ?? [];
        const product = factors
            .map(({ factor, multiplicity }) => powerOfPolynomial(factor, multiplicity))
            .reduce<RationalPolynomial>(multiplyPolynomials, of(1));
        expect(product).toEqual(value);
    });
});
