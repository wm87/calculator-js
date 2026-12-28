/** Exakter Bruch in gekürzter Form; der Nenner ist immer positiv. */
export interface Rational {
    readonly n: bigint;
    readonly d: bigint;
}

export const ZERO: Rational = { n: 0n, d: 1n };
export const ONE: Rational = { n: 1n, d: 1n };

const DECIMAL_PATTERN = /^([+-]?)(\d*)[.,]?(\d*)(?:e([+-]?\d{1,3}))?$/i;
/** Aufbau einer Gleitkommazahl: Nachkommabits und Grenzen des Zweierexponenten */
const FRACTION_BITS = 52;
const MIN_EXPONENT = -1022;
const MAX_EXPONENT = 1023;

export function absolute(value: bigint): bigint {
    return value < 0n ? -value : value;
}

/** Stellen im Zweiersystem, ohne Vorzeichen; 0 hat keine. */
export function bitLength(value: bigint): number {
    const digits = absolute(value).toString(16);
    return digits.length * 4 - Math.clz32(Number.parseInt(digits.charAt(0), 16)) + 28;
}

/** Zweierlogarithmus einer positiven ganzen Zahl, auch einer beliebig langen */
export function bitsOf(value: bigint): number {
    const excess = bitLength(value) - 1000;
    return excess <= 0
        ? Math.log2(Number(value))
        : Math.log2(Number(value >> BigInt(excess))) + excess;
}

/** Rundung nach unten */
export function floorOf({ n, d }: Rational): bigint {
    const whole = n / d;
    return n < 0n && n % d !== 0n ? whole - 1n : whole;
}

/** So viele führende Bits rechnen Gleitkommazahlen auch nach einer Addition noch exakt. */
const LEADING_BITS = 50;

/**
 * Euklidischer Algorithmus. Bei langen Zahlen bestimmen nach Lehmer schon die führenden Stellen
 * viele Schritte im Voraus; ohne das dauert das Kürzen von 3^20000/7^11000 spürbar.
 */
export function greatestCommonDivisor(a: bigint, b: bigint): bigint {
    let [x, y] = [absolute(a), absolute(b)];
    if (x < y) [x, y] = [y, x];
    while (y >> 64n !== 0n) {
        const [p, q, r, s] = leadingSteps(x, y);
        [x, y] = q === 0 ? [y, x % y] : [combine(p, x, q, y), combine(r, x, s, y)];
    }
    while (y !== 0n) [x, y] = [y, x % y];
    return x;
}

const combine = (p: number, x: bigint, q: number, y: bigint): bigint =>
    BigInt(p) * x + BigInt(q) * y;

/**
 * Faktoren p, q, r, s, mit denen (x, y) nach mehreren Schritten zu (p·x + q·y, r·x + s·y) wird.
 * Ein Schritt gilt nur, wenn sein Quotient für alle möglichen hinteren Stellen derselbe ist.
 */
function leadingSteps(x: bigint, y: bigint): readonly [number, number, number, number] {
    const shift = BigInt(bitLength(x) - LEADING_BITS);
    let [high, low] = [Number(x >> shift), Number(y >> shift)];
    let [p, q, r, s] = [1, 0, 0, 1];
    while (low + r !== 0 && low + s !== 0) {
        const quotient = Math.floor((high + p) / (low + r));
        if (quotient !== Math.floor((high + q) / (low + s))) break;
        [p, r] = [r, p - quotient * r];
        [q, s] = [s, q - quotient * s];
        [high, low] = [low, high - quotient * low];
    }
    return [p, q, r, s];
}

export function leastCommonMultiple(a: bigint, b: bigint): bigint {
    return (a / greatestCommonDivisor(a, b)) * b;
}

export function rational(n: bigint, d = 1n): Rational {
    if (d === 0n) throw new RangeError('Nenner darf nicht null sein');
    if (d === 1n) return { n, d };
    const divisor = greatestCommonDivisor(n, d) * (d < 0n ? -1n : 1n);
    return { n: n / divisor, d: d / divisor };
}

export function add(a: Rational, b: Rational): Rational {
    return a.d === b.d ? rational(a.n + b.n, a.d) : rational(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function negate({ n, d }: Rational): Rational {
    return { n: -n, d };
}

const isLong = (value: bigint): boolean => value >> 64n !== 0n && value >> 64n !== -1n;

export function multiply(a: Rational, b: Rational): Rational {
    const [n, d] = [a.n * b.n, a.d * b.d];
    if (!isLong(n) || !isLong(d)) return rational(n, d);
    // Beide Brüche sind gekürzt. Über Kreuz sind die Zahlen kürzer, oft ist eine davon winzig.
    const [p, q] = [greatestCommonDivisor(a.n, b.d), greatestCommonDivisor(b.n, a.d)];
    return p === 1n && q === 1n ? { n, d } : { n: n / (p * q), d: d / (p * q) };
}

export function divide(a: Rational, b: Rational): Rational {
    return rational(a.n * b.d, a.d * b.n);
}

/** Rundet auf die nächste ganze Zahl. */
export function round({ n, d }: Rational): bigint {
    return (n < 0n ? 2n * n - d : 2n * n + d) / (2n * d);
}

/** Größte ganze Zahl, deren Quadrat `value` nicht übersteigt (Heron-Verfahren). */
export function integerRoot(value: bigint): bigint {
    if (value < 2n) return value;
    let current = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
    for (;;) {
        const next = (current + value / current) >> 1n;
        if (next >= current) return current;
        current = next;
    }
}

export function compareRationals(a: Rational, b: Rational): -1 | 0 | 1 {
    const difference = a.n * b.d - b.n * a.d;
    return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export const isLess = (a: Rational, b: Rational): boolean => a.n * b.d < b.n * a.d;

/** Größte ganze Zahl r ≥ 0 mit rⁿ ≤ value */
export function integerRootOf(value: bigint, degree: number): bigint {
    if (value < 2n || degree === 1) return value;
    const n = BigInt(degree);
    let root = 1n << BigInt(Math.ceil(bitLength(value) / degree));
    for (;;) {
        const next = ((n - 1n) * root + value / root ** (n - 1n)) / n;
        if (next >= root) return root;
        root = next;
    }
}

/** Exakte Quadratwurzel oder `null`, wenn sie irrational ist. */
export function squareRoot({ n, d }: Rational): Rational | null {
    if (n < 0n) return null;
    const rootN = integerRoot(n);
    const rootD = integerRoot(d);
    return rootN * rootN === n && rootD * rootD === d ? { n: rootN, d: rootD } : null;
}

/** Liest eine Dezimalzahl ohne Rundung; `0,1` wird also zu 1/10. */
export function parseRational(source: string): Rational | null {
    const match = DECIMAL_PATTERN.exec(source.trim());
    if (match === null) return null;
    const [, sign, whole = '', fraction = '', exponent = '0'] = match;
    if (whole === '' && fraction === '') return null;
    const digits = BigInt(whole + fraction) * (sign === '-' ? -1n : 1n);
    const scale = Number(exponent) - fraction.length;
    return scale >= 0
        ? rational(digits * 10n ** BigInt(scale))
        : rational(digits, 10n ** BigInt(-scale));
}

/** Jede endliche Gleitkommazahl ist ein Bruch mit einer Zweierpotenz als Nenner. */
export function fromNumber(value: number): Rational {
    if (!Number.isFinite(value)) throw new RangeError('Nur endliche Zahlen sind Brüche');
    let numerator = value;
    let exponent = 0;
    while (!Number.isInteger(numerator)) {
        numerator *= 2;
        exponent += 1;
    }
    return rational(BigInt(numerator), 1n << BigInt(exponent));
}

/** Der gemeinte Dezimalwert: 0.1 wird zu 1/10 und nicht zum nächstgelegenen Binärbruch. */
export function fromDecimal(value: number): Rational {
    return parseRational(String(value)) ?? fromNumber(value);
}

/** Größter Exponent e mit 2ᵉ ≤ n/d */
function binaryExponent(n: bigint, d: bigint): number {
    const estimate = n.toString(2).length - d.toString(2).length;
    const isReached = estimate >= 0 ? n >= d << BigInt(estimate) : n << BigInt(-estimate) >= d;
    return isReached ? estimate : estimate - 1;
}

/** Kleinste Gleitkommazahl mit vollen 53 Bits; darunter gehen ihr nach und nach die Ziffern aus. */
export const SMALLEST_NORMAL = 2 ** -1022;

/**
 * Nächstgelegene Gleitkommazahl, bei Gleichstand die gerade; zu große Beträge werden zu ±∞.
 * Gerundet wird nur einmal, und zwar an der letzten Stelle, die das Ergebnis haben kann.
 */
export function toNumber({ n, d }: Rational): number {
    const [numerator, denominator] = [Number(n), Number(d)];
    if (Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator)) {
        return numerator / denominator;
    }
    const sign = n < 0n ? -1 : 1;
    const magnitude = absolute(n);
    const exponent = binaryExponent(magnitude, d);
    if (exponent > MAX_EXPONENT) return sign * Infinity;
    const lowest = Math.max(exponent, MIN_EXPONENT) - FRACTION_BITS;
    const dividend = lowest < 0 ? magnitude << BigInt(-lowest) : magnitude;
    const divisor = lowest < 0 ? d : d << BigInt(lowest);
    const quotient = dividend / divisor;
    const twiceRest = 2n * (dividend % divisor);
    const isRoundedUp = twiceRest > divisor || (twiceRest === divisor && (quotient & 1n) === 1n);
    return sign * Number(isRoundedUp ? quotient + 1n : quotient) * 2 ** lowest;
}
