import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    bitLength,
    bitsOf,
    floorOf,
    fromNumber,
    greatestCommonDivisor,
    integerRootOf,
    parseRational,
    rational,
    toNumber,
    type Rational,
} from '../../../src/core/exact/rational.ts';

/** Euklid ohne Abkürzung */
function euclid(a: bigint, b: bigint): bigint {
    let [x, y] = [a < 0n ? -a : a, b < 0n ? -b : b];
    while (y !== 0n) [x, y] = [y, x % y];
    return x;
}

describe('Größter gemeinsamer Teiler', () => {
    it('stimmt auch für lange Zahlen mit dem einfachen Verfahren überein', async () => {
        const long = fc.bigInt({ min: -(2n ** 900n), max: 2n ** 900n });
        await fc.assert(
            fc.property(long, long, long, (a, b, common) => {
                expect(greatestCommonDivisor(a * common, b * common)).toBe(
                    euclid(a * common, b * common),
                );
            }),
        );
    });

    it('findet den Teiler auch bei lauter kleinen Quotienten', () => {
        let [a, b] = [1n, 1n];
        for (let index = 0; index < 2000; index += 1) [a, b] = [b, a + b];
        expect(greatestCommonDivisor(a, b)).toBe(1n);
        expect(greatestCommonDivisor(a * 7n ** 40n, b * 7n ** 41n)).toBe(7n ** 40n);
        expect(greatestCommonDivisor(0n, -12n)).toBe(12n);
        expect(greatestCommonDivisor(0n, 0n)).toBe(0n);
    });

    it.each([
        [0n, 0],
        [1n, 1],
        [-255n, 8],
        [256n, 9],
        [2n ** 1000n, 1001],
    ])('zählt die Bits von %d', (value, expected) => {
        expect(bitLength(value)).toBe(expected);
    });
});

const powerOfTwo = (exponent: number): Rational =>
    exponent < 0 ? rational(1n, 1n << BigInt(-exponent)) : rational(1n << BigInt(exponent));

describe('Ganzzahlige Wurzel', () => {
    it('ist die größte Zahl, deren Potenz nicht zu groß ist', async () => {
        await fc.assert(
            fc.property(
                fc.bigInt({ min: 0n, max: 10n ** 200n }),
                fc.integer({ min: 1, max: 40 }),
                (value, degree) => {
                    const root = integerRootOf(value, degree);
                    expect(root ** BigInt(degree) <= value).toBe(true);
                    expect((root + 1n) ** BigInt(degree) > value).toBe(true);
                    expect(integerRootOf(root ** BigInt(degree), degree)).toBe(root);
                },
            ),
        );
    });
});

describe('Zweierlogarithmus und Abrunden', () => {
    it('kennt die Länge beliebig langer Zahlen auch hinter dem Komma', () => {
        expect(bitsOf(1n)).toBe(0);
        expect(bitsOf(10n)).toBeCloseTo(Math.log2(10), 12);
        expect(bitsOf(7n ** 3000n)).toBeCloseTo(3000 * Math.log2(7), 8);
        expect(bitsOf(1n << 5000n)).toBe(5000);
    });

    it.each([
        [7n, 2n, 3n],
        [-7n, 2n, -4n],
        [-8n, 2n, -4n],
        [0n, 5n, 0n],
        [-1n, 3n, -1n],
    ])('rundet %s/%s ab auf %s', (n, d, expected) => {
        expect(floorOf({ n, d })).toBe(expected);
    });
});

describe('Umwandlung in eine Gleitkommazahl', () => {
    it.each([-1074, -1070, -1023, -1022, -1020, -1010, -1, 0, 64, 1023])(
        'trifft 2^%i genau',
        (exponent) => {
            expect(toNumber(powerOfTwo(exponent))).toBe(2 ** exponent);
        },
    );

    it.each([
        ['unter der halben kleinsten Zahl', powerOfTwo(-1075), 0],
        ['knapp darüber', rational((1n << 60n) + 1n, 1n << 1135n), 2 ** -1074],
        ['größte Zahl', fromNumber(Number.MAX_VALUE), Number.MAX_VALUE],
        ['zu groß', powerOfTwo(1024), Infinity],
        ['zu klein', rational(-(1n << 1024n)), -Infinity],
        ['beim Runden zu groß', rational((1n << 1024n) - 1n), Infinity],
        ['Gleichstand zur geraden Zahl', rational((1n << 53n) + 1n), 2 ** 53],
        ['doppelt gerundet falsch', rational(957_989n, 578_423n), 957_989 / 578_423],
        ['null', rational(0n), 0],
    ])('rundet richtig: %s', (_, value, expected) => {
        expect(toNumber(value)).toBe(expected);
    });

    it('rundet Brüche wie die Division des Prozessors', async () => {
        const whole = fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER });
        await fc.assert(
            fc.property(whole, whole, fc.integer({ min: 0, max: 80 }), (n, d, shift) => {
                // Der gemeinsame Faktor bleibt stehen und erzwingt die Rechnung mit großen Zahlen.
                const factor = 3n ** BigInt(shift + 40);
                expect(toNumber({ n: BigInt(n) * factor, d: BigInt(d) * factor })).toBe(n / d);
            }),
        );
    });

    it('rundet Dezimalzahlen wie der Zahlenleser von JavaScript, auch subnormale', async () => {
        const digits = fc.bigInt({ min: 1n, max: 10n ** 25n });
        await fc.assert(
            fc.property(digits, fc.integer({ min: -345, max: 290 }), (mantissa, exponent) => {
                const source = `${mantissa}e${exponent}`;
                const value = parseRational(source);
                expect(value === null ? null : toNumber(value)).toBe(Number(source));
            }),
            { numRuns: 1000 },
        );
    });
});
