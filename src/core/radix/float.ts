import {
    absolute,
    add,
    bitLength,
    multiply,
    negate,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { displayRational, isExactWith, toSuperscript } from '../exact/decimal.ts';
import type { RadixFact } from './inspect.ts';
import { digitOf } from './positional.ts';

/** Die Mantisse einer quad-Zahl hat 112 Nachkommabits, also höchstens 113 geltende Ziffern. */
const MANTISSA_DIGITS = 113;
/** Genug für jede quad-Zahl üblicher Größe in voller Länge; die längste hätte 11 563 Ziffern. */
const STORED_DIGITS = 160;
/** So viele Ziffern legen auch eine quad-Zahl eindeutig fest. */
const ROUNDED_DIGITS = 40;
const ERROR_DIGITS = 6;

/** Binäres Gleitkommaformat nach IEEE 754 */
export interface FloatFormat {
    readonly id: string;
    readonly label: string;
    readonly exponentBits: number;
    readonly fractionBits: number;
}

export const FLOAT_FORMATS: readonly FloatFormat[] = [
    { id: 'binary16', label: 'half (16 Bit)', exponentBits: 5, fractionBits: 10 },
    { id: 'bfloat16', label: 'bfloat16 (16 Bit)', exponentBits: 8, fractionBits: 7 },
    { id: 'binary32', label: 'float (32 Bit)', exponentBits: 8, fractionBits: 23 },
    { id: 'binary64', label: 'double (64 Bit)', exponentBits: 11, fractionBits: 52 },
    { id: 'binary128', label: 'quad (128 Bit)', exponentBits: 15, fractionBits: 112 },
];

export type FloatKind = 'infinity' | 'nan' | 'normal' | 'subnormal' | 'zero';

export interface FloatNumber {
    readonly format: FloatFormat;
    readonly bits: bigint;
    readonly isNegative: boolean;
    /** Gespeicherter Exponent einschließlich Bias */
    readonly exponentField: bigint;
    readonly fractionField: bigint;
    readonly kind: FloatKind;
    /** Tatsächlicher Exponent zur Basis 2 */
    readonly exponent: number;
    /** Exakter Wert; `null` für ∞ und NaN */
    readonly value: Rational | null;
}

export function widthOf({ exponentBits, fractionBits }: FloatFormat): number {
    return 1 + exponentBits + fractionBits;
}

export function biasOf({ exponentBits }: FloatFormat): number {
    return 2 ** (exponentBits - 1) - 1;
}

const powerOfTwo = (exponent: number): Rational =>
    exponent >= 0 ? rational(1n << BigInt(exponent)) : rational(1n, 1n << BigInt(-exponent));

/** Zerlegt ein Bitmuster in Vorzeichen, Exponent und Mantisse. */
export function decodeFloat(bits: bigint, format: FloatFormat): FloatNumber {
    const { exponentBits, fractionBits } = format;
    const fractionField = BigInt.asUintN(fractionBits, bits);
    const exponentField = BigInt.asUintN(exponentBits, bits >> BigInt(fractionBits));
    const isNegative = ((bits >> BigInt(exponentBits + fractionBits)) & 1n) === 1n;
    const base = { format, bits, isNegative, exponentField, fractionField };
    const bias = biasOf(format);

    if (exponentField === (1n << BigInt(exponentBits)) - 1n) {
        const kind = fractionField === 0n ? 'infinity' : 'nan';
        return { ...base, kind, exponent: bias + 1, value: null };
    }
    const isNormal = exponentField !== 0n;
    // Subnormale Zahlen haben keine führende Eins und den kleinsten Exponenten.
    const exponent = isNormal ? Number(exponentField) - bias : 1 - bias;
    const significand = fractionField + (isNormal ? 1n << BigInt(fractionBits) : 0n);
    const magnitude = multiply(rational(significand), powerOfTwo(exponent - fractionBits));
    const kind = isNormal ? 'normal' : significand === 0n ? 'zero' : 'subnormal';
    return { ...base, kind, exponent, value: isNegative ? negate(magnitude) : magnitude };
}

/** Größter Exponent e mit 2ᵉ ≤ n/d */
function floorLog2({ n, d }: Rational): number {
    const estimate = bitLength(n) - bitLength(d);
    const power = powerOfTwo(estimate);
    return n * power.d >= power.n * d ? estimate : estimate - 1;
}

/**
 * Rundet n/d · 2ᵉ zur nächsten ganzen Zahl, genau in der Mitte zur geraden. Der Bruch bleibt dabei
 * ungekürzt, denn Kürzen kostet bei Tausenden Stellen weit mehr als das Runden.
 */
function roundScaled({ n, d }: Rational, exponent: number): bigint {
    const shift = BigInt(Math.abs(exponent));
    const [dividend, divisor] = exponent >= 0 ? [n << shift, d] : [n, d << shift];
    const whole = dividend / divisor;
    const twice = 2n * (dividend % divisor);
    const isUp = twice > divisor || (twice === divisor && whole % 2n === 1n);
    return isUp ? whole + 1n : whole;
}

/** Nächstgelegene Gleitkommazahl; bei Gleichstand gewinnt wie üblich die gerade Mantisse. */
export function encodeFloat(value: Rational, format: FloatFormat): FloatNumber {
    const { exponentBits, fractionBits } = format;
    const signBit = value.n < 0n ? 1n << BigInt(exponentBits + fractionBits) : 0n;
    if (value.n === 0n) return decodeFloat(0n, format);
    const magnitude = { n: absolute(value.n), d: value.d };
    const bias = biasOf(format);
    const exponent = Math.max(floorLog2(magnitude), 1 - bias);
    const significand = roundScaled(magnitude, fractionBits - exponent);
    // Die führende Eins und ein Übertrag beim Runden erhöhen den Exponenten von selbst.
    const field = BigInt(exponent + bias - 1) << BigInt(fractionBits);
    const infinity = ((1n << BigInt(exponentBits)) - 1n) << BigInt(fractionBits);
    const bits = field + significand;
    return decodeFloat(signBit | (bits > infinity ? infinity : bits), format);
}

/** Abweichung der gespeicherten Zahl vom gewünschten Wert */
export function roundingError(stored: FloatNumber, wanted: Rational): Rational | null {
    return stored.value === null ? null : add(stored.value, negate(wanted));
}

/** Abstand zur betragsmäßig nächstgrößeren darstellbaren Zahl (ulp) */
export function spacingOf({ kind, exponent, format }: FloatNumber): Rational | null {
    if (kind === 'infinity' || kind === 'nan') return null;
    return powerOfTwo(exponent - format.fractionBits);
}

/** Dezimalzahl mit `≈`, sobald Ziffern fehlen */
function writeRounded(value: Rational, digits: number): string {
    return `${isExactWith(value, digits) ? '' : '≈ '}${displayRational(value, digits)}`;
}

/** Jede endliche Gleitkommazahl außer 0 ist eine ungerade Zahl mal einer Zweierpotenz: −3·2⁵ */
function writeOddMultiple({ n, d }: Rational): string {
    // Bei einem Bruch ist der Zähler schon ungerade.
    const power = d === 1n ? n & -n : 1n;
    const exponent = d === 1n ? bitLength(power) - 1 : 1 - bitLength(d);
    return `${n / power}·2${toSuperscript(exponent)}`.replace('-', '−').replace(/^(−?)1·/, '$1');
}

const KIND_LABELS: Readonly<Record<FloatKind, string>> = {
    infinity: 'Unendlich: Exponent nur Einsen, Mantisse 0',
    nan: 'NaN (keine Zahl): Exponent nur Einsen, Mantisse nicht 0',
    normal: 'Normalisiert, mit führender Eins',
    subnormal: 'Subnormal, ohne führende Eins',
    zero: 'Null',
};

/** Liest die Felder einer Gleitkommazahl vor; `wanted` ist der Wert vor dem Runden. */
export function describeFloat(stored: FloatNumber, wanted: Rational | null): RadixFact[] {
    const { format, bits, isNegative, exponentField, fractionField, kind, exponent, value } =
        stored;
    const facts: RadixFact[] = [
        { label: 'Art', text: KIND_LABELS[kind] },
        { label: 'Muster', text: `0x${digitOf(bits, 16).padStart(widthOf(format) / 4, '0')}` },
        { label: 'Vorzeichen', text: isNegative ? '1, negativ' : '0, positiv' },
    ];
    if (value === null) return facts;
    const power = String(exponent).replace('-', '−');
    const leading = kind === 'normal' ? 1n << BigInt(format.fractionBits) : 0n;
    const significand = rational(leading + fractionField, 1n << BigInt(format.fractionBits));
    facts.push(
        {
            label: 'Exponent',
            text:
                kind === 'normal'
                    ? `${exponentField} − ${biasOf(format)} = ${power}`
                    : `0, gilt als ${power}`,
        },
        { label: 'Mantisse', text: displayRational(significand, MANTISSA_DIGITS) },
        {
            label: 'Gespeichert',
            text: isExactWith(value, STORED_DIGITS)
                ? displayRational(value, STORED_DIGITS)
                : writeRounded(value, ROUNDED_DIGITS),
        },
    );
    if (value.n !== 0n) facts.push({ label: 'Exakt', text: writeOddMultiple(value) });
    const error = wanted === null ? null : roundingError(stored, wanted);
    if (error !== null) {
        const text =
            error.n === 0n ? 'keiner, der Wert ist exakt' : writeRounded(error, ERROR_DIGITS);
        facts.push({ label: 'Rundungsfehler', text });
    }
    const spacing = spacingOf(stored);
    if (spacing !== null) {
        const size = toSuperscript(exponent - format.fractionBits);
        const sign = isExactWith(spacing, ERROR_DIGITS) ? '=' : '≈';
        facts.push({
            label: 'Abstand (ulp)',
            text: `2${size} ${sign} ${displayRational(spacing, ERROR_DIGITS)}`,
        });
    }
    return facts;
}
