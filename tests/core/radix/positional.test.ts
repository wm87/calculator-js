import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { add, multiply, rational, ZERO } from '../../../src/core/exact/rational.ts';
import {
    expand,
    format,
    groupDigits,
    groupSizeOf,
    MAX_RADIX,
    MIN_RADIX,
    parseDigits,
} from '../../../src/core/radix/positional.ts';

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

    it('liest jede endliche und periodische Darstellung verlustfrei zurück', async () => {
        await fc.assert(
            fc.property(
                fc.bigInt({ min: 0n, max: 10n ** 20n }),
                fc.bigInt({ min: 1n, max: 150n }),
                fc.integer({ min: MIN_RADIX, max: MAX_RADIX }),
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
