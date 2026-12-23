import { absolute, type Rational } from '../exact/rational.ts';
import { INPUT_BASES, type InputBase } from './evaluate.ts';
import { digitOf, format as formatValue, groupDigits, groupSizeOf } from './positional.ts';
import {
    bitLength,
    countOnes,
    leadingZeros,
    smallestWidth,
    toBytes,
    toPattern,
    trailingZeros,
    WORD_WIDTHS,
    rangeOf,
    type WordFormat,
    type WordWidth,
} from './word.ts';

export interface RadixFact {
    readonly label: string;
    readonly text: string;
}

/** Bitmuster eines Werts samt der Breite, in der es gezeigt wird */
export interface BitPattern {
    readonly bits: bigint;
    readonly width: WordWidth;
    /** Deutung des höchstwertigen Bits */
    readonly isSigned: boolean;
}

/**
 * Bitmuster zum Wert. Ohne feste Breite gilt die kleinste passende; Brüche und Zahlen über
 * 128 Bit haben keines.
 */
export function patternOf(value: Rational, format: WordFormat): BitPattern | null {
    if (value.d !== 1n) return null;
    const isSigned = format.width === null ? value.n < 0n : format.isSigned;
    const width = format.width ?? smallestWidth(value.n, isSigned);
    return width === null ? null : { bits: toPattern(value.n, width), width, isSigned };
}

/** Kehrt ein Bit um und gibt den neuen Wert zurück. */
export function toggleBit({ bits, width, isSigned }: BitPattern, index: number): bigint {
    const next = bits ^ (1n << BigInt(index));
    return isSigned ? BigInt.asIntN(width, next) : next;
}

/**
 * Schreibt einen Wert in einer Basis. Feste Wortbreiten zeigen außer im Dezimalsystem das
 * Bitmuster, negative Zahlen also im Zweierkomplement.
 */
export function formatInBase(
    value: Rational,
    base: InputBase,
    format: WordFormat,
    isGrouped = false,
): string {
    const { radix } = INPUT_BASES[base];
    const groupSize = isGrouped ? groupSizeOf(radix) : 0;
    if (format.width === null || radix === 10) return formatValue(value, radix, groupSize);
    const digits = digitOf(toPattern(value.n, format.width), radix);
    const full = isGrouped && radix !== 8 ? digits.padStart(paddingOf(digits, radix), '0') : digits;
    return groupSize > 0 ? groupDigits(full, groupSize) : full;
}

/** Binäre Zahlen werden auf ganze Halbbytes aufgefüllt. */
function paddingOf(digits: string, radix: number): number {
    return radix === 2 ? Math.ceil(digits.length / 4) * 4 : digits.length;
}

const hexByte = (byte: number): string => digitOf(byte, 16).padStart(2, '0');

/** Kleinste gängige Datentypen, die den Wert aufnehmen */
function typesOf(value: bigint): string {
    const names = [false, true].flatMap((isSigned) => {
        const width = WORD_WIDTHS.find((candidate) => {
            const { min, max } = rangeOf(candidate, isSigned);
            return value >= min && value <= max;
        });
        return width === undefined ? [] : [`${isSigned ? 'int' : 'uint'}${width}`];
    });
    return names.length === 0 ? 'mehr als 128 Bit' : names.join(' · ');
}

function characterOf(code: bigint): string | null {
    if (code < 0x20n || code > 0x10ffffn || (code >= 0xd800n && code <= 0xdfffn)) return null;
    const character = String.fromCodePoint(Number(code));
    // Steuerzeichen, Leerraum und nicht vergebene Stellen haben kein Bild.
    if (/[\p{C}\p{Z}\p{M}]/u.test(character)) return null;
    return `${character} (U+${digitOf(code, 16).padStart(4, '0')})`;
}

const plural = (count: number, one: string, many: string): string =>
    `${count} ${count === 1 ? one : many}`;

/** Kennwerte einer ganzen Zahl und ihres Bitmusters */
export function describeInteger(value: bigint, pattern: BitPattern | null): RadixFact[] {
    const length = bitLength(value);
    const facts: RadixFact[] = [{ label: 'Kleinster Typ', text: typesOf(value) }];
    if (pattern === null) {
        return [...facts, { label: 'Länge', text: plural(length, 'Binärstelle', 'Binärstellen') }];
    }
    const { bits, width, isSigned } = pattern;
    const other = isSigned ? bits : BigInt.asIntN(width, bits);
    if (other !== value) {
        facts.push({
            label: isSigned ? 'Ohne Vorzeichen' : 'Mit Vorzeichen',
            text: `${other < 0n ? '−' : ''}${groupDigits(String(absolute(other)), 3)}`,
        });
    }
    const ones = countOnes(bits);
    const zeros = trailingZeros(bits, width);
    facts.push(
        {
            label: 'Gesetzte Bits',
            text: `${ones} von ${width}, Parität ${ones % 2 === 0 ? 'gerade' : 'ungerade'}`,
        },
        {
            label: 'Nullen',
            text: `${leadingZeros(bits, width)} führende, ${zeros} folgende`,
        },
    );
    if (width > 8) {
        const bytes = toBytes(bits, width).map(hexByte);
        facts.push(
            { label: 'Big Endian', text: bytes.join(' ') },
            { label: 'Little Endian', text: bytes.toReversed().join(' ') },
        );
    }
    const character = characterOf(bits);
    if (character !== null) facts.push({ label: 'Zeichen', text: character });
    return facts;
}
