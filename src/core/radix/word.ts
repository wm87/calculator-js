import { bitLength } from '../exact/rational.ts';

/** Feste Wortbreiten in Bit */
export const WORD_WIDTHS = [8, 16, 32, 64, 128] as const;
export type WordWidth = (typeof WORD_WIDTHS)[number];

/** Zahlenformat eines Maschinenworts; ohne Breite wird exakt und unbegrenzt gerechnet. */
export interface WordFormat {
    readonly width: WordWidth | null;
    readonly isSigned: boolean;
}

/** `int8`, `uint64` oder `unbegrenzt` */
export const nameOf = ({ width, isSigned }: WordFormat): string =>
    width === null ? 'unbegrenzt' : `${isSigned ? 'int' : 'uint'}${width}`;

export interface WordRange {
    readonly min: bigint;
    readonly max: bigint;
}

export function rangeOf(width: number, isSigned: boolean): WordRange {
    const size = 1n << BigInt(width);
    return isSigned ? { min: -size / 2n, max: size / 2n - 1n } : { min: 0n, max: size - 1n };
}

/** Schneidet auf die Wortbreite ab; mit Vorzeichen gilt das Zweierkomplement. */
export function wrap(value: bigint, { width, isSigned }: WordFormat): bigint {
    if (width === null) return value;
    return isSigned ? BigInt.asIntN(width, value) : BigInt.asUintN(width, value);
}

/** Bitmuster als Zahl ohne Vorzeichen */
export function toPattern(value: bigint, width: number): bigint {
    return BigInt.asUintN(width, value);
}

/** Kleinste feste Breite, in die der Wert passt, oder `null` */
export function smallestWidth(value: bigint, isSigned: boolean): WordWidth | null {
    const fits = (width: WordWidth): boolean => {
        const { min, max } = rangeOf(width, isSigned || value < 0n);
        return value >= min && value <= max;
    };
    return WORD_WIDTHS.find(fits) ?? null;
}

/** Zahl der gesetzten Bits in einem Muster ohne Vorzeichen */
export function countOnes(pattern: bigint): number {
    return pattern.toString(2).replaceAll('0', '').length;
}

export function leadingZeros(pattern: bigint, width: number): number {
    return width - bitLength(pattern);
}

export function trailingZeros(pattern: bigint, width: number): number {
    if (pattern === 0n) return width;
    return bitLength(pattern & -pattern) - 1;
}

/** Bytes vom höchstwertigen zum niederwertigsten */
export function toBytes(pattern: bigint, width: number): number[] {
    return Array.from({ length: width / 8 }, (_, index) =>
        Number((pattern >> BigInt(width - 8 * (index + 1))) & 0xffn),
    );
}

export function swapBytes(pattern: bigint, width: number): bigint {
    return toBytes(pattern, width).reduceRight((total, byte) => (total << 8n) | BigInt(byte), 0n);
}

export function reverseBits(pattern: bigint, width: number): bigint {
    const digits = pattern.toString(2).padStart(width, '0');
    return BigInt(`0b${Array.from(digits).reverse().join('')}`);
}

export function rotateLeft(pattern: bigint, width: number, count: bigint): bigint {
    const size = BigInt(width);
    const shift = ((count % size) + size) % size;
    return BigInt.asUintN(width, (pattern << shift) | (pattern >> (size - shift)));
}

/** Gray-Code: Benachbarte Zahlen unterscheiden sich in genau einem Bit. */
export function toGray(pattern: bigint): bigint {
    return pattern ^ (pattern >> 1n);
}

/** Jedes Bit ist die Parität aller Gray-Bits ab seiner Stelle; der Abstand verdoppelt sich je Schritt. */
export function fromGray(gray: bigint): bigint {
    let value = gray;
    for (let shift = 1n; value >> shift > 0n; shift *= 2n) value ^= value >> shift;
    return value;
}
