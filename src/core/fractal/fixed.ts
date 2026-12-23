/**
 * Festkommazahlen beliebiger Tiefe. Eine Koordinate ist eine ganze Zahl, gemeint ist sie geteilt
 * durch 2^FRACTION_BITS. Das reicht für jede Vergrößerung, die der Viewer zulässt.
 */
export type Fixed = bigint;

export const FRACTION_BITS = 1088;
const SCALE = 1n << BigInt(FRACTION_BITS);
/** Etwas mehr als die 53 Bit einer Gleitkommazahl, damit ein ungenauer Logarithmus nichts kostet */
const DOUBLE_BITS = 55;
const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,4}))?$/i;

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

function scaleByPowerOfTwo(value: number, exponent: number): number {
    const half = Math.trunc(exponent / 2);
    return value * 2 ** half * 2 ** (exponent - half);
}

/** Liest eine Dezimalzahl mit allen Stellen, etwa `-0.7436438870371587`. */
export function parseFixed(source: string): Fixed | null {
    const normalized = source.replace(/\s+/g, '').replaceAll('−', '-').replace(',', '.');
    const match = DECIMAL.exec(normalized);
    const [, sign, whole = '', fraction = '', power = '0'] = match ?? [];
    if (match === null || whole + fraction === '') return null;
    const digits = BigInt(whole + fraction);
    const exponent = Number(power) - fraction.length;
    const value =
        exponent >= 0
            ? digits * 10n ** BigInt(exponent) * SCALE
            : divideRounded(digits * SCALE, 10n ** BigInt(-exponent));
    return sign === '-' ? -value : value;
}

const divideRounded = (a: bigint, b: bigint): bigint => (2n * a + b) / (2n * b);

/** Schreibt höchstens `decimals` Nachkommastellen, ohne Nullen am Ende. */
export function formatFixed(value: Fixed, decimals: number): string {
    const magnitude = value < 0n ? -value : value;
    const scaled = divideRounded(magnitude * 10n ** BigInt(decimals), SCALE).toString();
    const padded = scaled.padStart(decimals + 1, '0');
    const whole = padded.slice(0, padded.length - decimals);
    const fraction = padded.slice(padded.length - decimals).replace(/0+$/, '');
    const isZero = /^0*$/.test(whole + fraction);
    return `${value < 0n && !isZero ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;
}
