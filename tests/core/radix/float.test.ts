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
        for (let bits = 0n; bits < 0x1_0000n; bits += 1n) {
            const { value, kind } = decodeFloat(bits, half);
            if (value === null || (kind === 'zero' && bits !== 0n)) continue;
            if (encodeFloat(value, half).bits !== bits) expect.fail(`0x${bits.toString(16)}`);
        }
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
        expect(facts.get('Rundungsfehler')).toBe('5.55112·10⁻¹⁸');
        expect(facts.get('Abstand (ulp)')).toBe('2⁻⁵⁶ ≈ 1.38778·10⁻¹⁷');

        const smallest = describeFloat(decodeFloat(1n, double), rational(0n));
        expect(smallest.map(({ text }) => text)).toContain('0, gilt als −1022');
        const one = describeFloat(encodeFloat(rational(1n), double), rational(1n));
        expect(one.map(({ text }) => text)).toContain('keiner, der Wert ist exakt');
        expect(describeFloat(decodeFloat(0xfff0n << 48n, double), null)).toHaveLength(3);
    });
});
