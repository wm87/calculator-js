import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { displayRational } from '../../../src/core/exact/decimal.ts';
import {
    absolute,
    add,
    multiply,
    rational,
    ZERO,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import {
    abbreviate,
    abbreviateExpression,
    convertDigits,
    equate,
    expand,
    format,
    groupDigits,
    groupSizeOf,
    parseDigits,
    roundTo,
    writeDecimal,
} from '../../../src/core/radix/positional.ts';
import { readDecimal } from './decimal.ts';

describe('Stellenwertsysteme', () => {
    it.each([
        [rational(182n), 2, '10110110'],
        [rational(-255n), 16, '-FF'],
        [rational(1n, 10n), 2, '0.0(0011)'],
        [rational(1n, 3n), 10, '0.(3)'],
        [rational(1n, 6n), 10, '0.1(6)'],
        [rational(5n, 8n), 2, '0.101'],
        [rational(35n), 36, 'Z'],
        [rational(1n, 7n), 10, '0.(142857)'],
    ])('schreibt %o zur Basis %d als %s', (value, radix, expected) => {
        expect(format(value, radix)).toBe(expected);
    });

    it('kürzt überlange Perioden sichtbar ab', () => {
        expect(expand(rational(1n, 983n), 10)).toMatchObject({ period: '', isTruncated: true });
        expect(format(rational(1n, 983n), 10)).toMatch(/…$/);
    });

    it('gruppiert von rechts', () => {
        expect(groupDigits('1234567', 3)).toBe('1 234 567');
        expect(groupDigits('123', 3)).toBe('123');
        expect(groupDigits('', 4)).toBe('');
        expect([2, 8, 10, 16, 36].map(groupSizeOf)).toEqual([4, 3, 3, 4, 5]);
        expect(format(rational(-1_234_567n, 2n), 10, 3)).toBe('-617 283.5');
    });

    it.each<readonly [value: Rational, expected: string]>([
        [rational(1n << 40n), '1099511627776'],
        [rational(2n, 3n), '0.(6)'],
        [rational(-5n, 2n), '−2.5'],
        [rational((1n << 256n) - 1n), String((1n << 256n) - 1n)],
        [rational(1n << 15_000n), '≈ 2.81796087963·10⁴⁵¹⁵'],
        [rational(1n, 9973n), '≈ 0.000100270730974'],
        [rational(10n ** 80n), '1·10⁸⁰'],
        [rational(-15n * 10n ** 90n), '−1.5·10⁹¹'],
        [rational(1n, 10n ** 300n), '1·10⁻³⁰⁰'],
        [rational(10n ** 80n + 1n), '≈ 1·10⁸⁰'],
    ])('schreibt Zahlen in einem Satz genau oder mit ≈: %o', (value, expected) => {
        expect(writeDecimal(value)).toBe(expected);
    });

    it('setzt vor genaue Zahlen ein Gleichheitszeichen und vor gerundete keines', async () => {
        expect(equate('5')).toBe('= 5');
        expect(equate('≈ 5')).toBe('≈ 5');
        const factor = fc.bigInt({ min: -9999n, max: 9999n });
        const integer = fc.oneof(
            fc.bigInt({ min: -(1n << 400n), max: 1n << 400n }),
            fc.tuple(factor, fc.nat({ max: 200 })).map(([n, zeros]) => n * 10n ** BigInt(zeros)),
        );
        const divisor = fc.oneof(
            fc.bigInt({ min: 1n, max: 2000n }),
            fc.nat({ max: 250 }).map((zeros) => 10n ** BigInt(zeros)),
        );
        await fc.assert(
            fc.property(integer, divisor, (n, d) => {
                const value = rational(n, d);
                const text = writeDecimal(value);
                const shown = readDecimal(text.replace('≈ ', ''));
                if (text.startsWith('≈')) expect(shown).not.toEqual(value);
                else expect(shown).toEqual(value);
            }),
        );
    });

    it.each([
        [rational(2n, 3n), 3, 10, '0.667'],
        [rational(-5n, 2n), 1, 10, '-3'],
        [rational(9996n, 10n), 3, 10, '1000'],
        [rational(123_456n), 2, 10, '120000'],
        [rational(1n, 3000n), 2, 10, '0.00033'],
        [rational(7n), 12, 10, '7'],
        [rational(0n), 12, 10, '0'],
        [rational(1n, 3n), 10, 16, `0.${'5'.repeat(10)}`],
        [rational(2n, 3n), 40, 2, `0.${'10'.repeat(19)}11`],
    ])('rundet %o auf %i Ziffern zur Basis %i', (value, digits, radix, expected) => {
        expect(format(roundTo(value, digits, radix), radix)).toBe(expected);
    });

    it.each([
        [12, 10, 12],
        [12, 16, 10],
        [12, 8, 13],
        [12, 2, 40],
        [1, 16, 1],
    ])('entspricht %i Dezimalziffern zur Basis %i mit %i Ziffern', (digits, radix, expected) => {
        expect(convertDigits(digits, radix)).toBe(expected);
    });

    it('rundet wie die Dezimalanzeige und nie um mehr als eine halbe letzte Stelle', async () => {
        const fraction = fc
            .tuple(fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }), fc.bigInt(1n, 10n ** 25n))
            .map(([n, d]) => rational(n, d));
        await fc.assert(
            fc.property(fraction, fc.integer({ min: 1, max: 20 }), (value, digits) => {
                expect(displayRational(roundTo(value, digits), 60)).toBe(
                    displayRational(value, digits),
                );
            }),
        );
        await fc.assert(
            fc.property(fraction, fc.constantFrom(2, 8, 16), (value, radix) => {
                const { n, d } = roundTo(value, 10, radix);
                const [error, size] = [n * value.d - value.n * d, value.n * d].map(absolute);
                // Eine halbe Einheit der zehnten Ziffer ist höchstens b⁻⁹/2 des Werts.
                const reach = 2n * BigInt(radix) ** 9n;
                expect((error ?? 0n) * reach).toBeLessThanOrEqual(size ?? 0n);
            }),
        );
    });

    it('kürzt überlange Rechnungen zwischen zwei Zahlen', () => {
        const sum = (count: number): string =>
            Array.from({ length: count }, (_, index) => String(index)).join(' + ');
        expect(abbreviateExpression(sum(60))).toBe(sum(60));
        const text = abbreviateExpression(sum(600));
        expect(text).toMatch(/^0 \+ 1 \+ 2 \+ .* …\s.* \+ 598 \+ 599$/);
        expect(text.length).toBeLessThan(310);
        const numbers = new Set(sum(600).split(' + '));
        const shown = text.split(/ \+ |…/).map((part) => part.replaceAll(/[\s+]/g, ''));
        for (const number of shown) expect(numbers.has(number) || number === '').toBe(true);
    });

    it('lässt nur bei überlangen Ziffernfolgen die Mitte aus', () => {
        const pattern = '10'.repeat(64);
        expect(abbreviate(pattern)).toBe(pattern);
        const longest = `${'1'.repeat(70)}${'2'.repeat(70)}`;
        expect(abbreviate(longest)).toBe(longest);
        expect(abbreviate(`${longest}2`)).toBe(`${'1'.repeat(40)}…${'2'.repeat(40)}`);
        expect(abbreviate(`${'1'.repeat(100)}${'2'.repeat(100)}`)).toBe(
            `${'1'.repeat(40)}…${'2'.repeat(40)}`,
        );
    });

    it('liest jede endliche und periodische Darstellung verlustfrei zurück', async () => {
        await fc.assert(
            fc.property(
                fc.bigInt({ min: 0n, max: 10n ** 20n }),
                fc.bigInt({ min: 1n, max: 150n }),
                fc.integer({ min: 2, max: 36 }),
                (n, d, radix) => {
                    const value = rational(n, d);
                    const { whole, fraction, period } = expand(value, radix);
                    const head = parseDigits(`${whole}.${fraction}`, radix);
                    const base = BigInt(radix);
                    // Die Periode P ist eine geometrische Reihe: P / (bᵏ − 1), um die Vorperiode verschoben.
                    const repeated =
                        period === ''
                            ? ZERO
                            : rational(
                                  parseDigits(period, radix).n,
                                  base ** BigInt(period.length) - 1n,
                              );
                    const shift = rational(1n, base ** BigInt(fraction.length));
                    expect(add(head, multiply(repeated, shift))).toEqual(value);
                },
            ),
        );
    });
});
