/**
 * Festkommazahlen beliebiger Tiefe. Eine Koordinate ist eine ganze Zahl, gemeint ist sie geteilt
 * durch 2^FRACTION_BITS. Das reicht für jede Vergrößerung, die der Viewer zulässt.
 */
export type Fixed = bigint;

export const FRACTION_BITS = 1088;
const SCALE = 1n << BigInt(FRACTION_BITS);
/** Etwas mehr als die 53 Bit einer Gleitkommazahl, damit ein ungenauer Logarithmus nichts kostet */
const DOUBLE_BITS = 55;
/** Größere Zahlen als 10⁶⁰ verließen nach zwei Schritten einer Bahn den Bereich der Gleitkommazahlen. */
const MAX_POWER = 60;
const LARGEST_FIXED = 10n ** BigInt(MAX_POWER) * SCALE;
/** So viele Nachkommastellen unterscheiden zwei beliebige Festkommazahlen. */
const MAX_DECIMALS = Math.ceil(FRACTION_BITS * Math.log10(2));
const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i;

/** Wandelt eine Gleitkommazahl ohne Rundung um, solange sie nicht unter 2^−1088 reicht. */
export function toFixed(value: number): Fixed {
    if (value === 0 || !Number.isFinite(value)) return 0n;
    const exponent = Math.max(-1022, Math.floor(Math.log2(Math.abs(value))));
    // Zwei Schritte, weil 2^(52 − Exponent) für sehr kleine Zahlen nicht darstellbar ist.
    const shift = DOUBLE_BITS - exponent;
    const half = Math.trunc(shift / 2);
    const mantissa = BigInt(Math.trunc(value * 2 ** half * 2 ** (shift - half)));
    const move = FRACTION_BITS - shift;
    return move >= 0 ? mantissa << BigInt(move) : mantissa >> BigInt(-move);
}

/** Nächste Gleitkommazahl zu `value / 2^bits` */
export function toDouble(value: bigint, bits = FRACTION_BITS): number {
    const magnitude = value < 0n ? -value : value;
    if (magnitude === 0n) return 0;
    const surplus = Math.max(0, bitLength(magnitude) - 64);
    const result = scaleByPowerOfTwo(Number(magnitude >> BigInt(surplus)), surplus - bits);
    return value < 0n ? -result : result;
}

export function bitLength(value: bigint): number {
    const digits = value.toString(16);
    return digits.length * 4 - Math.clz32(Number.parseInt(digits[0] ?? '0', 16)) + 28;
}

export function scaleByPowerOfTwo(value: number, exponent: number): number {
    const half = Math.trunc(exponent / 2);
    return value * 2 ** half * 2 ** (exponent - half);
}

/** Getippte Zahl ohne Leerzeichen, mit Punkt und dem Minus der Tastatur */
const normalizeDecimal = (source: string): string =>
    source.replace(/\s+/g, '').replaceAll('−', '-').replace(',', '.');

/** Ganze Zahl aus allen Ziffern und die Zehnerpotenz dazu; `null`, wenn es keine Dezimalzahl ist */
function splitDecimal(source: string): {
    readonly isNegative: boolean;
    readonly digits: string;
    readonly exponent: number;
} | null {
    const match = DECIMAL.exec(normalizeDecimal(source));
    const [, sign, whole = '', fraction = '', power = '0'] = match ?? [];
    const digits = whole + fraction;
    if (match === null || digits === '') return null;
    return { isNegative: sign === '-', digits, exponent: Number(power) - fraction.length };
}

/** Liest eine Dezimalzahl beliebiger Größe als nächste Gleitkommazahl. */
export const parseDecimal = (source: string): number | null =>
    splitDecimal(source) === null ? null : Number(normalizeDecimal(source));

/** Liest eine Dezimalzahl bis 10⁶⁰ mit allen Stellen, etwa `-0.7436438870371587`. */
export function parseFixed(source: string): Fixed | null {
    const parts = splitDecimal(source);
    if (parts === null) return null;
    const { isNegative, exponent } = parts;
    const digits = BigInt(parts.digits);
    // Riesige Potenzen sind entschieden, bevor jemand sie ausrechnet.
    if (digits === 0n || parts.digits.length + exponent < -MAX_DECIMALS) return 0n;
    if (exponent > MAX_POWER) return null;
    const value =
        exponent >= 0
            ? digits * 10n ** BigInt(exponent) * SCALE
            : divideRounded(digits * SCALE, 10n ** BigInt(-exponent));
    if (value > LARGEST_FIXED) return null;
    return isNegative ? -value : value;
}

const divideRounded = (a: bigint, b: bigint): bigint => (2n * a + b) / (2n * b);

/** `value`·10^decimals, auf eine ganze Zahl gerundet */
export function toDecimal(value: Fixed, decimals: number): bigint {
    const scaled = divideRounded((value < 0n ? -value : value) * 10n ** BigInt(decimals), SCALE);
    return value < 0n ? -scaled : scaled;
}

/** Zahl der Nachkommastellen der kürzesten Dezimalzahl, die genau diese Festkommazahl ergibt */
export function exactDecimals(value: Fixed): number {
    const magnitude = value < 0n ? -value : value;
    let [low, high] = [0, MAX_DECIMALS];
    while (low < high) {
        const middle = (low + high) >> 1;
        const power = 10n ** BigInt(middle);
        if (divideRounded(toDecimal(magnitude, middle) * SCALE, power) === magnitude) high = middle;
        else low = middle + 1;
    }
    return low;
}

/** Schreibt höchstens `decimals` Nachkommastellen, ohne Nullen am Ende. */
export function formatFixed(value: Fixed, decimals: number): string {
    const scaled = toDecimal(value < 0n ? -value : value, decimals);
    const padded = scaled.toString().padStart(decimals + 1, '0');
    const whole = padded.slice(0, padded.length - decimals);
    const fraction = padded.slice(padded.length - decimals).replace(/0+$/, '');
    const isZero = /^0*$/.test(whole + fraction);
    return `${value < 0n && !isZero ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;
}
