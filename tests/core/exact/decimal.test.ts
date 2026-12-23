import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { displayRational, formatRational, isExactWith } from '../../../src/core/exact/decimal.ts';
import { fromNumber, parseRational, rational } from '../../../src/core/exact/rational.ts';
import { formatNumber } from '../../../src/core/number-format.ts';

describe('Dezimaldarstellung von Brüchen', () => {
    it.each([
        [rational(0n), '0'],
        [rational(1n, 3n), '0.333333333333'],
        [rational(-2n, 3n), '-0.666666666667'],
        [rational(12_345n), '12345'],
        [rational(1n, 1_000_000n), '0.000001'],
        [rational(1n, 10_000_000n), '1E-7'],
        [rational(10n ** 20n), '100000000000000000000'],
        [rational(15n * 10n ** 20n), '1.5E+21'],
        [rational(9_999_999_999_999n, 10n ** 13n), '1'],
        [rational(99_999_999_999_999n), '100000000000000'],
    ])('%o → %s', (value, expected) => {
        expect(formatRational(value)).toBe(expected);
    });

    it('schreibt große und kleine Beträge lesbar', () => {
        expect(displayRational(rational(-15n, 10n ** 8n))).toBe('−1.5·10⁻⁷');
        expect(displayRational(rational(6n * 10n ** 23n))).toBe('6·10²³');
    });

    it('erkennt, ob gerundet wurde', () => {
        expect(isExactWith(rational(1n, 8n))).toBe(true);
        expect(isExactWith(rational(1n, 3n))).toBe(false);
        expect(isExactWith(rational(123_456n), 3)).toBe(false);
    });

    it('stimmt mit der Ausgabe von Gleitkommazahlen überein und lässt sich zurücklesen', async () => {
        await fc.assert(
            fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (value) => {
                const exact = fromNumber(value);
                const written = formatRational(exact, 17);
                expect(Number(written)).toBe(value === 0 ? 0 : value);
                expect(parseRational(written)).not.toBeNull();
                if (isExactWith(exact)) expect(formatRational(exact)).toBe(formatNumber(value));
            }),
        );
    });
});
