import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    fromNumber,
    parseRational,
    rational,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import {
    biasOf,
    decodeFloat,
    describeFloat,
    encodeFloat,
    FLOAT_FORMATS,
    roundingError,
    spacingOf,
    widthOf,
    type FloatFormat,
} from '../../../src/core/radix/float.ts';

const formatOf = (id: string): FloatFormat => {
    const format = FLOAT_FORMATS.find((candidate) => candidate.id === id);
    if (format === undefined) throw new Error(id);
    return format;
};
const half = formatOf('binary16');
const single = formatOf('binary32');
const double = formatOf('binary64');
const exact = (source: string): Rational => {
    const value = parseRational(source);
    if (value === null) throw new Error(source);
    return value;
};
const doubleBits = (value: number): bigint => {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value);
    return view.getBigUint64(0);
};
const singleBits = (value: number): bigint => {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value);
    return BigInt(view.getUint32(0));
};

describe('IEEE 754', () => {
    it('kennt Breite und Bias der Formate', () => {
        expect(FLOAT_FORMATS.map(widthOf)).toEqual([16, 16, 32, 64, 128]);
        expect(FLOAT_FORMATS.map(biasOf)).toEqual([15, 127, 127, 1023, 16_383]);
    });

    it.each([
        ['1', half, 0x3c00n],
        ['-2', half, 0xc000n],
        ['65504', half, 0x7bffn],
        ['65520', half, 0x7c00n],
        ['0.1', half, 0x2e66n],
        ['0.1', single, 0x3dcc_cccdn],
        ['0.1', double, 0x3fb9_9999_9999_999an],
        ['0', double, 0n],
        ['1', formatOf('bfloat16'), 0x3f80n],
        ['1', formatOf('binary128'), 0x3fffn << 112n],
        ['1e-400', double, 0n],
        ['-1e400', double, 0xfff0n << 48n],
        ['5e-324', double, 1n],
    ])('kodiert %s', (source, format, bits) => {
        expect(encodeFloat(exact(source), format).bits).toBe(bits);
    });

    it('rundet genau in der Mitte zur geraden Mantisse', () => {
        const power = 2n ** 24n;
        expect(encodeFloat(rational(power + 1n), single).value).toEqual(rational(power));
        expect(encodeFloat(rational(power + 3n), single).value).toEqual(rational(power + 4n));
    });

    it('unterscheidet die Arten', () => {
        const kindOf = (bits: bigint): string => decodeFloat(bits, single).kind;
        expect([0n, 1n, 0x3f80_0000n, 0x7f80_0000n, 0x7fc0_0000n].map(kindOf)).toEqual([
            'zero',
            'subnormal',
            'normal',
            'infinity',
            'nan',
        ]);
        expect(decodeFloat(0x7fc0_0000n, single).value).toBeNull();
        expect(roundingError(decodeFloat(0x7fc0_0000n, single), rational(1n))).toBeNull();
        expect(spacingOf(decodeFloat(0x7f80_0000n, single))).toBeNull();
    });

    it('stimmt für double und float mit der Plattform überein', async () => {
        await fc.assert(
            fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (value) => {
                // −0 hat als Bruch kein eigenes Vorzeichen.
                fc.pre(!Object.is(value, -0));
                expect(encodeFloat(fromNumber(value), double).bits).toBe(doubleBits(value));
                expect(encodeFloat(fromNumber(value), single).bits).toBe(singleBits(value));
            }),
        );
    });

    it('ist für jedes Bitmuster einer 16-Bit-Zahl umkehrbar', () => {
        const changed: string[] = [];
        for (let bits = 0n; bits < 0x1_0000n; bits += 1n) {
            const { value, kind } = decodeFloat(bits, half);
            if (value === null || (kind === 'zero' && bits !== 0n)) continue;
            if (encodeFloat(value, half).bits !== bits) changed.push(`0x${bits.toString(16)}`);
        }
        expect(changed).toEqual([]);
    });

    it('rundet in jedem Format auf die nächste Zahl', async () => {
        const value = fc
            .tuple(
                fc.bigInt({ min: 1n, max: 1n << 200n }),
                fc.bigInt({ min: 1n, max: 1n << 200n }),
                fc.integer({ min: -40, max: 40 }),
            )
            .map(([n, d, shift]) =>
                shift >= 0 ? rational(n << BigInt(shift), d) : rational(n, d << BigInt(-shift)),
            );
        await fc.assert(
            fc.property(value, fc.constantFrom(...FLOAT_FORMATS), (wanted, format) => {
                const stored = encodeFloat(wanted, format);
                const [error, spacing] = [roundingError(stored, wanted), spacingOf(stored)];
                if (error === null || spacing === null) return;
                // Höchstens ein halber Abstand, in ganzen Zahlen verglichen
                const magnitude = error.n < 0n ? -error.n : error.n;
                expect(2n * magnitude * spacing.d <= spacing.n * error.d).toBe(true);
            }),
        );
    });

    const describeBits = (bits: bigint, format: FloatFormat): Map<string, string> =>
        new Map(
            describeFloat(decodeFloat(bits, format), null).map(({ label, text }) => [label, text]),
        );
    /** Liest `−3·2⁻⁵` oder `1.5·10⁻⁷` zurück. */
    const readPower = (text: string): Rational => {
        const [, sign, factor = '1', base = '', exponent = '0'] =
            /^(−?)(?:([\d.]+)(?:·|$))?(?:(2|10)([⁻⁰¹²³⁴-⁹]+))?$/.exec(text) ?? [];
        const digits = exponent
            .replace('⁻', '-')
            .replace(/[⁰¹²³⁴-⁹]/g, (digit) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(digit)));
        const size = BigInt(base === '' ? 1 : base) ** BigInt(Math.abs(Number(digits)));
        const { n, d } = exact(factor);
        const signed = sign === '−' ? -n : n;
        return digits.startsWith('-') ? rational(signed, d * size) : rational(signed * size, d);
    };

    it('nennt zu jedem Bitmuster den genauen Wert und kennzeichnet Gerundetes', async () => {
        const pattern = fc
            .constantFrom(...FLOAT_FORMATS)
            .chain((format) =>
                fc.tuple(
                    fc.bigInt({ min: 0n, max: (1n << BigInt(widthOf(format))) - 1n }),
                    fc.constant(format),
                ),
            );
        await fc.assert(
            fc.property(pattern, ([bits, format]) => {
                const { value, exponent, isNegative } = decodeFloat(bits, format);
                const facts = describeBits(bits, format);
                if (value === null || value.n === 0n) {
                    expect(facts.has('Exakt')).toBe(false);
                    return;
                }
                expect(readPower(facts.get('Exakt') ?? '')).toEqual(value);
                const stored = facts.get('Gespeichert') ?? '';
                if (!stored.startsWith('≈')) expect(readPower(stored)).toEqual(value);
                const { n, d } = readPower(facts.get('Mantisse') ?? '');
                const power = 1n << BigInt(Math.abs(exponent));
                const magnitude = exponent >= 0 ? rational(n * power, d) : rational(n, d * power);
                expect(isNegative ? { ...magnitude, n: -magnitude.n } : magnitude).toEqual(value);
            }),
        );
    });

    it.each([
        ['2**300', double, rational(1n << 300n), String(1n << 300n), '2³⁰⁰'],
        ['5', half, rational(5n), '5', '5·2⁰'],
        ['−6', half, rational(-6n), '−6', '−3·2¹'],
        ['1', half, rational(1n), '1', '2⁰'],
    ])('schreibt %s vollständig', (_name, format, value, digits, power) => {
        const facts = describeBits(encodeFloat(value, format).bits, format);
        const stored = readPower(facts.get('Gespeichert') ?? '');
        expect(stored).toEqual(readPower(digits));
        expect(facts.get('Exakt')).toBe(power);
    });

    it('zeigt quad in voller Länge und nur die längsten Zahlen gerundet', () => {
        const quad = formatOf('binary128');
        const tenth = describeBits(encodeFloat(exact('0.1'), quad).bits, quad);
        expect(tenth.get('Exakt')).toBe('4153837486827862102824397063376077·2⁻¹¹⁵');
        expect(tenth.get('Gespeichert')?.replace(/^0\.0*/, '')).toHaveLength(115);
        expect(tenth.get('Mantisse')).toMatch(/^1\.60+77037\d+5$/);
        const smallest = describeBits(1n, quad);
        expect(smallest.get('Gespeichert')).toMatch(/^≈ 6\.4751751194380251\d+·10⁻⁴⁹⁶⁶$/);
        expect(smallest.get('Exakt')).toBe('2⁻¹⁶⁴⁹⁴');
    });

    it('setzt beim Abstand = nur vor genaue Werte', () => {
        const spacing = (value: bigint, format: FloatFormat): string | undefined =>
            describeBits(encodeFloat(rational(value), format).bits, format).get('Abstand (ulp)');
        expect(spacing(65_504n, half)).toBe('2⁵ = 32');
        expect(spacing(1n << 71n, double)).toBe('2¹⁹ = 524288');
        expect(spacing(1n, double)).toBe('2⁻⁵² ≈ 2.22045·10⁻¹⁶');
    });

    it('speichert auch riesige und winzige Brüche', () => {
        const huge = rational(9n ** 5000n);
        expect(encodeFloat(huge, double).kind).toBe('infinity');
        const quad = encodeFloat(huge, formatOf('binary128'));
        expect(quad.exponent).toBe(15_849);
        const tiny = encodeFloat(rational(2n ** 12_000n, 3n ** 12_600n), formatOf('binary128'));
        expect(tiny.kind).toBe('normal');
    });

    it('erklärt die Felder', () => {
        const wanted = exact('0.1');
        const facts = new Map(
            describeFloat(encodeFloat(wanted, double), wanted).map(({ label, text }) => [
                label,
                text,
            ]),
        );
        expect(facts.get('Muster')).toBe('0x3FB999999999999A');
        expect(facts.get('Exponent')).toBe('1019 − 1023 = −4');
        expect(facts.get('Mantisse')).toBe('1.600000000000000088817841970012523233890533447265625');
        expect(facts.get('Gespeichert')).toBe(
            '0.1000000000000000055511151231257827021181583404541015625',
        );
        expect(facts.get('Exakt')).toBe('3602879701896397·2⁻⁵⁵');
        expect(facts.get('Rundungsfehler')).toBe('≈ 5.55112·10⁻¹⁸');
        expect(facts.get('Abstand (ulp)')).toBe('2⁻⁵⁶ ≈ 1.38778·10⁻¹⁷');

        const smallest = describeFloat(decodeFloat(1n, double), rational(0n));
        expect(smallest.map(({ text }) => text)).toContain('0, gilt als −1022');
        const one = describeFloat(encodeFloat(rational(1n), double), rational(1n));
        expect(one.map(({ text }) => text)).toContain('keiner, der Wert ist exakt');
        expect(describeFloat(decodeFloat(0xfff0n << 48n, double), null)).toHaveLength(3);
    });
});
