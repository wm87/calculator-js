import { absolute, bitLength, type Rational } from './rational.ts';

/** Zwei Gleitkommazahlen, zwischen denen ein genauer Wert sicher liegt */
export interface Bounds {
    readonly low: number;
    readonly high: number;
}

/** Bits der Mantisse und kleinster Exponent einer Gleitkommazahl */
const MANTISSA_BITS = 53;
const SMALLEST_EXPONENT = -1074;
/** Ab diesem Exponenten der höchsten Stelle beginnt der Überlauf. */
const TOP_LIMIT = 1024;

/** value·2ᵉ für höchstens 53 Bits; in zwei Schritten, damit die Zweierpotenz nicht überläuft */
function scaleBy(value: number, e: number): number {
    const half = Math.trunc(e / 2);
    return value * 2 ** half * 2 ** (e - half);
}

/** Größte Gleitkommazahl ≤ m·2ᵉ, mit `isUp` die kleinste ≥ m·2ᵉ */
export function roundToward(m: bigint, e: number, isUp: boolean): number {
    if (m === 0n) return 0;
    if (m < 0n) return 0 - roundToward(-m, e, !isUp);
    const length = bitLength(m);
    if (length + e > TOP_LIMIT) return isUp ? Infinity : Number.MAX_VALUE;
    const lowest = Math.max(length + e - MANTISSA_BITS, SMALLEST_EXPONENT);
    if (lowest <= e) return scaleBy(Number(m), e);
    if (length + e < SMALLEST_EXPONENT) return isUp ? Number.MIN_VALUE : 0;
    const shift = BigInt(lowest - e);
    const quotient = m >> shift;
    const isExact = quotient << shift === m;
    return scaleBy(Number(isUp && !isExact ? quotient + 1n : quotient), lowest);
}

/** Engste Schranken eines Bruchs; für genau darstellbare Zahlen sind beide gleich. */
export function boundsOf({ n, d }: Rational): Bounds {
    if (d === 1n) return { low: roundToward(n, 0, false), high: roundToward(n, 0, true) };
    // Zwei Bits mehr als die Mantisse; in das letzte fließt ein, ob die Division aufging.
    const shift = MANTISSA_BITS + 2 + bitLength(d) - bitLength(n);
    const size = absolute(n);
    const [dividend, divisor] =
        shift >= 0 ? [size << BigInt(shift), d] : [size, d << BigInt(-shift)];
    const quotient = 2n * (dividend / divisor) + (dividend % divisor === 0n ? 0n : 1n);
    const m = n < 0n ? -quotient : quotient;
    return {
        low: roundToward(m, -shift - 1, false),
        high: roundToward(m, -shift - 1, true),
    };
}
