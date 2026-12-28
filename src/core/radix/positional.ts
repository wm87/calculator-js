import { displayRational, isExactWith } from '../exact/decimal.ts';
import { absolute, rational, round, type Rational } from '../exact/rational.ts';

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

/** Längere Perioden werden abgeschnitten und so gekennzeichnet. */
const MAX_FRACTION_DIGITS = 200;

export function digitOf(value: bigint | number, radix: number): string {
    return value.toString(radix).toUpperCase();
}

/** Stellenwert zur Basis: 16⁻² = 1/256 */
export const powerOf = (radix: number, exponent: number): Rational =>
    exponent >= 0
        ? rational(BigInt(radix) ** BigInt(exponent))
        : rational(1n, BigInt(radix) ** BigInt(-exponent));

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
function formatExpansion(expansion: Expansion, groupSize = 0): string {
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

/** Längere Zahlen stehen mit Zehnerpotenz da; das Produkt zweier 128-Bit-Zahlen hat 78 Stellen. */
const MAX_DECIMAL_LENGTH = 80;

/** Dezimalzahl für einen Satz: genau, auch mit Periode oder Zehnerpotenz, sonst gerundet mit `≈`. */
export function writeDecimal(value: Rational): string {
    const expansion = expand(value, 10);
    const text = formatExpansion(expansion).replace('-', '−');
    if (!expansion.isTruncated && text.length <= MAX_DECIMAL_LENGTH) return text;
    return `${isExactWith(value) ? '' : '≈ '}${displayRational(value)}`;
}

/** Rechte Seite einer Gleichung; vor einer gerundeten Zahl steht kein `=`. */
export const equate = (text: string): string => (text.startsWith('≈') ? text : `= ${text}`);

/** Ein ausgeschriebenes 128-Bit-Muster passt noch ganz in die Anzeige. */
const MAX_SHOWN_LENGTH = 140;
const SHOWN_EDGE = 40;

/** Lässt bei überlangen Ziffernfolgen die Mitte sichtbar aus. */
export function abbreviate(digits: string): string {
    if (digits.length <= MAX_SHOWN_LENGTH) return digits;
    return `${digits.slice(0, SHOWN_EDGE)}…${digits.slice(-SHOWN_EDGE)}`;
}

/** Darüber hinaus zeigt auch eine sehr lange Rechnung nur noch Anfang und Ende. */
const MAX_EXPRESSION_LENGTH = 400;
const EXPRESSION_EDGE = 150;

/** Lässt in einem überlangen Ausdruck die Mitte aus, ohne eine Zahl zu zerschneiden. */
export function abbreviateExpression(text: string): string {
    if (text.length <= MAX_EXPRESSION_LENGTH) return text;
    const start = text.slice(0, EXPRESSION_EDGE).replace(/\S*$/, '');
    const end = text.slice(-EXPRESSION_EDGE).replace(/^\S*/, '');
    return `${start}…${end}`;
}

/** Zahl der Ziffern zur Basis, die etwa so viel aussagen wie `digits` Dezimalziffern */
export const convertDigits = (digits: number, radix: number): number =>
    Math.max(1, Math.round((digits * Math.log(10)) / Math.log(radix)));

/** Rundet auf so viele geltende Ziffern zur Basis. */
export function roundTo(value: Rational, digits: number, radix = 10): Rational {
    const [n, d] = [absolute(value.n), value.d];
    if (n === 0n) return value;
    // Die Längen beider Zahlen bestimmen den Stellenwert der ersten Ziffer bis auf eine Stelle.
    const estimate = digitOf(n, radix).length - digitOf(d, radix).length;
    const first = powerOf(radix, estimate);
    const exponent = n * first.d < first.n * d ? estimate - 1 : estimate;
    const unit = powerOf(radix, exponent + 1 - digits);
    return rational(round({ n: value.n * unit.d, d: d * unit.n }) * unit.n, unit.d);
}

/** Liest geprüfte Ziffern mit höchstens einem Punkt, zum Beispiel `1010.01` zur Basis 2. */
export function parseDigits(digits: string, radix: number): Rational {
    const [whole = '', fraction = ''] = digits.split('.');
    const base = BigInt(radix);
    let n = 0n;
    for (const digit of whole + fraction) n = n * base + BigInt(Number.parseInt(digit, radix));
    return rational(n, base ** BigInt(fraction.length));
}
