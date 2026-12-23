import { absolute, rational, type Rational } from '../exact/rational.ts';

/** Ziffern einer Zahl in einem Stellenwertsystem */
export interface Expansion {
    readonly isNegative: boolean;
    readonly whole: string;
    /** Nachkommastellen vor der Periode */
    readonly fraction: string;
    /** Sich endlos wiederholende Ziffern; leer bei endlichen Brüchen */
    readonly period: string;
    /** Die Periode ist länger, als sie sich darstellen lässt. */
    readonly isTruncated: boolean;
}

export const MIN_RADIX = 2;
export const MAX_RADIX = 36;
/** Längere Perioden werden abgeschnitten und so gekennzeichnet. */
const MAX_FRACTION_DIGITS = 200;

export function digitOf(value: bigint | number, radix: number): string {
    return value.toString(radix).toUpperCase();
}

/**
 * Exakte Entwicklung durch schriftliche Division. Kehrt ein Rest wieder, wiederholen sich ab dort
 * auch die Ziffern: 1/10 ist im Zweiersystem 0,0 mit der Periode 0011.
 */
export function expand(value: Rational, radix: number): Expansion {
    const base = BigInt(radix);
    const n = absolute(value.n);
    const digits: string[] = [];
    const positions = new Map<bigint, number>();
    let rest = n % value.d;
    while (rest !== 0n && !positions.has(rest) && digits.length < MAX_FRACTION_DIGITS) {
        positions.set(rest, digits.length);
        const next = rest * base;
        digits.push(digitOf(next / value.d, radix));
        rest = next % value.d;
    }
    const start = positions.get(rest);
    const isPeriodic = rest !== 0n && start !== undefined;
    return {
        isNegative: value.n < 0n,
        whole: digitOf(n / value.d, radix),
        fraction: digits.slice(0, isPeriodic ? start : undefined).join(''),
        period: isPeriodic ? digits.slice(start).join('') : '',
        isTruncated: rest !== 0n && !isPeriodic,
    };
}

/** Fasst Ziffern von rechts zu Gruppen zusammen: 1011 0110 */
export function groupDigits(digits: string, size: number, separator = ' '): string {
    const first = digits.length % size;
    const groups = digits.slice(first).match(new RegExp(`.{${size}}`, 'g')) ?? [];
    return [...(first > 0 ? [digits.slice(0, first)] : []), ...groups].join(separator);
}

/** Übliche Gruppen: Halbbytes, Dreiergruppen, 16-Bit-Blöcke */
export function groupSizeOf(radix: number): number {
    if (radix === 2 || radix === 16) return 4;
    return radix === 8 || radix === 10 ? 3 : 5;
}

/** Schreibt eine Entwicklung einzeilig; die Periode steht in Klammern. */
export function formatExpansion(expansion: Expansion, groupSize = 0): string {
    const { isNegative, whole, fraction, period, isTruncated } = expansion;
    const head = groupSize > 0 ? groupDigits(whole, groupSize) : whole;
    const hasFraction = fraction !== '' || period !== '';
    const tail = hasFraction
        ? `.${fraction}${period === '' ? '' : `(${period})`}${isTruncated ? '…' : ''}`
        : '';
    return `${isNegative ? '-' : ''}${head}${tail}`;
}

export function format(value: Rational, radix: number, groupSize = 0): string {
    return formatExpansion(expand(value, radix), groupSize);
}

/** Liest geprüfte Ziffern mit höchstens einem Punkt, zum Beispiel `1010.01` zur Basis 2. */
export function parseDigits(digits: string, radix: number): Rational {
    const [whole = '', fraction = ''] = digits.split('.');
    const base = BigInt(radix);
    let n = 0n;
    for (const digit of whole + fraction) n = n * base + BigInt(Number.parseInt(digit, radix));
    return rational(n, base ** BigInt(fraction.length));
}
