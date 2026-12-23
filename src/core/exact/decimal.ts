import { absolute, type Rational } from './rational.ts';

/** Gerundete Dezimaldarstellung eines Bruchs, ohne Umweg über Gleitkommazahlen */
interface Decimal {
    readonly isNegative: boolean;
    /** Geltende Ziffern ohne Nullen am Ende; 0 hat die Ziffer 0. */
    readonly digits: string;
    /** Zehnerexponent der ersten Ziffer */
    readonly exponent: number;
    readonly isExact: boolean;
}

const DEFAULT_DIGITS = 12;
/** Außerhalb dieser Größenordnungen steht eine Zehnerpotenz; wie bei JavaScript-Zahlen. */
const MIN_PLAIN_EXPONENT = -6;
const MAX_PLAIN_EXPONENT = 20;

function toDecimal({ n, d }: Rational, count: number): Decimal {
    if (n === 0n) return { isNegative: false, digits: '0', exponent: 0, isExact: true };
    const magnitude = absolute(n);
    let exponent = String(magnitude).length - String(d).length;
    const isBelow = (power: number): boolean =>
        power >= 0 ? magnitude < d * 10n ** BigInt(power) : magnitude * 10n ** BigInt(-power) < d;
    if (isBelow(exponent)) exponent -= 1;

    const shift = count - 1 - exponent;
    const numerator = shift >= 0 ? magnitude * 10n ** BigInt(shift) : magnitude;
    const denominator = shift >= 0 ? d : d * 10n ** BigInt(-shift);
    const digits = String((2n * numerator + denominator) / (2n * denominator));
    return {
        isNegative: n < 0n,
        digits: digits.replace(/0+$/, ''),
        // Aus 9,99… kann beim Runden 10,0 werden.
        exponent: exponent + digits.length - count,
        isExact: numerator % denominator === 0n,
    };
}

function place(digits: string, exponent: number): string {
    if (exponent < 0) return `0.${'0'.repeat(-exponent - 1)}${digits}`;
    const whole = digits.slice(0, exponent + 1).padEnd(exponent + 1, '0');
    const fraction = digits.slice(exponent + 1);
    return fraction === '' ? whole : `${whole}.${fraction}`;
}

function write(value: Rational, count: number, scale: (exponent: number) => string): string {
    const { isNegative, digits, exponent } = toDecimal(value, count);
    const isPlain = exponent >= MIN_PLAIN_EXPONENT && exponent <= MAX_PLAIN_EXPONENT;
    const text = isPlain ? place(digits, exponent) : `${place(digits, 0)}${scale(exponent)}`;
    return isNegative ? `-${text}` : text;
}

export function toSuperscript(value: number): string {
    return String(value).replace(/[-\d]/g, (character) =>
        character === '-' ? '⁻' : ('⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(character)] ?? ''),
    );
}

/** Zum Weiterrechnen: `1.5E-7` */
export function formatRational(value: Rational, digits = DEFAULT_DIGITS): string {
    return write(value, digits, (exponent) => `E${exponent > 0 ? '+' : ''}${exponent}`);
}

/** Zum Lesen: `1.5·10⁻⁷` mit typografischem Minus */
export function displayRational(value: Rational, digits = DEFAULT_DIGITS): string {
    return write(value, digits, (exponent) => `·10${toSuperscript(exponent)}`).replace('-', '−');
}

/** Lässt sich der Wert mit so vielen Ziffern ohne Rundung schreiben? */
export function isExactWith(value: Rational, digits = DEFAULT_DIGITS): boolean {
    return toDecimal(value, digits).isExact;
}
