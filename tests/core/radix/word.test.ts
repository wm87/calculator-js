import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    countOnes,
    fromGray,
    leadingZeros,
    rangeOf,
    reverseBits,
    rotateLeft,
    smallestWidth,
    swapBytes,
    toBytes,
    toGray,
    trailingZeros,
    wrap,
} from '../../../src/core/radix/word.ts';

const word32 = fc.bigInt({ min: 0n, max: 0xffff_ffffn });

describe('Maschinenwörter', () => {
    it('kennt Wertebereiche und schneidet im Zweierkomplement ab', () => {
        expect(rangeOf(8, true)).toEqual({ min: -128n, max: 127n });
        expect(rangeOf(64, false).max).toBe(18_446_744_073_709_551_615n);
        expect(wrap(200n, { width: 8, isSigned: true })).toBe(-56n);
        expect(wrap(-1n, { width: 16, isSigned: false })).toBe(65_535n);
        expect(wrap(10n ** 50n, { width: null, isSigned: true })).toBe(10n ** 50n);
    });

    it('findet die kleinste Breite', () => {
        expect(smallestWidth(255n, false)).toBe(8);
        expect(smallestWidth(255n, true)).toBe(16);
        expect(smallestWidth(-128n, true)).toBe(8);
        expect(smallestWidth(-129n, false)).toBe(16);
        expect(smallestWidth(1n << 128n, false)).toBeNull();
    });

    it('zählt Einsen und Nullen', () => {
        expect(countOnes(0b1011_0110n)).toBe(5);
        expect(leadingZeros(1n, 32)).toBe(31);
        expect(trailingZeros(0b1000n, 32)).toBe(3);
        expect(trailingZeros(0n, 32)).toBe(32);
    });

    it('stimmt mit den 32-Bit-Operationen der Plattform überein', async () => {
        await fc.assert(
            fc.property(word32, fc.integer({ min: 0, max: 31 }), (value, count) => {
                const number = Number(value);
                expect(leadingZeros(value, 32)).toBe(Math.clz32(number));
                const rotated = ((number << count) | (number >>> ((32 - count) % 32))) >>> 0;
                expect(rotateLeft(value, 32, BigInt(count))).toBe(BigInt(rotated));
                const view = new DataView(new ArrayBuffer(4));
                view.setUint32(0, number);
                expect(toBytes(value, 32)).toEqual([...new Uint8Array(view.buffer)]);
                expect(swapBytes(value, 32)).toBe(BigInt(view.getUint32(0, true)));
            }),
        );
    });

    it('liest Gray-Code jeder Länge', async () => {
        const gray = fc.oneof(
            fc.bigInt({ min: 0n, max: 300n }),
            fc.bigInt({ min: 0n, max: 1n << 500n }),
        );
        await fc.assert(
            fc.property(gray, (code) => {
                // Von links gelesen wechselt der Wert bei jeder Eins zwischen 0 und 1.
                let bit = '0';
                const digits = Array.from(code.toString(2), (digit) => {
                    if (digit === '1') bit = bit === '1' ? '0' : '1';
                    return bit;
                });
                expect(fromGray(code)).toBe(BigInt(`0b${digits.join('')}`));
            }),
        );
        expect(fromGray(1n << 20_000n)).toBe((1n << 20_001n) - 1n);
    });

    it('macht Umkehrungen rückgängig', async () => {
        await fc.assert(
            fc.property(word32, fc.bigInt({ min: -100n, max: 100n }), (value, count) => {
                expect(reverseBits(reverseBits(value, 32), 32)).toBe(value);
                expect(rotateLeft(rotateLeft(value, 32, count), 32, -count)).toBe(value);
                expect(fromGray(toGray(value))).toBe(value);
                expect(countOnes(toGray(value) ^ toGray(value + 1n))).toBe(1);
            }),
        );
    });
});
