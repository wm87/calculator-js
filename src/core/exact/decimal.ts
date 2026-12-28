import { shorten, syntaxError } from '../errors.ts';
import { absolute, rational, type Rational } from './rational.ts';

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

/** Zehnerexponent der ersten Ziffer, ohne zu runden */
function leadingExponent({ n, d }: Rational): number {
    const magnitude = absolute(n);
    const exponent = String(magnitude).length - String(d).length;
    const isBelow =
        exponent >= 0
            ? magnitude < d * 10n ** BigInt(exponent)
            : magnitude * 10n ** BigInt(-exponent) < d;
    return isBelow ? exponent - 1 : exponent;
}

function toDecimal(value: Rational, count: number): Decimal {
    const { n, d } = value;
    if (n === 0n) return { isNegative: false, digits: '0', exponent: 0, isExact: true };
    const magnitude = absolute(n);
    const exponent = leadingExponent(value);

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

/** Zehnerexponent der ersten Ziffer nach dem Runden; 999.96 hat mit drei Ziffern den Exponenten 3. */
export function decimalExponent(value: Rational, digits = DEFAULT_DIGITS): number {
    return toDecimal(value, digits).exponent;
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

/**
 * Nächste Dezimalzahl mit so vielen Ziffern in dieser Richtung. Eine Schranke, die zur nächsten
 * Ziffer gerundet ist, wäre keine mehr.
 */
export function roundToward(value: Rational, digits: number, direction: -1 | 1): Rational {
    if (value.n === 0n) return value;
    const shift = digits - 1 - leadingExponent(value);
    const size = 10n ** BigInt(Math.abs(shift));
    const [n, d] = shift >= 0 ? [value.n * size, value.d] : [value.n, value.d * size];
    const remainder = ((n % d) + d) % d;
    const below = (n - remainder) / d;
    const whole = direction > 0 && remainder !== 0n ? below + 1n : below;
    return shift >= 0 ? rational(whole, size) : rational(whole * size);
}

/**
 * 0.(3) ist die Schreibweise von BIN für ⅓. Als Produkt gelesen, wäre es stillschweigend null; 2.5(3)
 * bleibt dagegen eines.
 */
export function rejectPeriod(whole: string, period: string): never {
    const repeated = 10n ** BigInt(period.length) - 1n;
    const { n, d } = rational(BigInt(whole) * repeated + BigInt(period), repeated);
    const [number, fraction] = [`${whole}.(${period})`, d === 1n ? `${n}` : `${n}/${d}`];
    const hint = `Periode als Bruch schreiben: ${shorten(fraction)} statt ${shorten(number)}`;
    throw syntaxError(hint);
}
