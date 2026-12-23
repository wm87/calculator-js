/** Exakter Bruch in gekürzter Form; der Nenner ist immer positiv. */
export interface Rational {
    readonly n: bigint;
    readonly d: bigint;
}

export const ZERO: Rational = { n: 0n, d: 1n };
export const ONE: Rational = { n: 1n, d: 1n };

const DECIMAL_PATTERN = /^([+-]?)(\d*)[.,]?(\d*)(?:e([+-]?\d{1,3}))?$/i;
/** So viele Bits bleiben bei der Umwandlung in eine Gleitkommazahl mindestens erhalten. */
const CONVERSION_BITS = 64;

export function absolute(value: bigint): bigint {
    return value < 0n ? -value : value;
}

export function greatestCommonDivisor(a: bigint, b: bigint): bigint {
    let x = absolute(a);
    let y = absolute(b);
    while (y !== 0n) [x, y] = [y, x % y];
    return x;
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

export function multiply(a: Rational, b: Rational): Rational {
    return rational(a.n * b.n, a.d * b.d);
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

export function toNumber({ n, d }: Rational): number {
    const shift = CONVERSION_BITS - (n.toString(2).length - d.toString(2).length);
    const scaled = shift >= 0 ? (n << BigInt(shift)) / d : n / (d << BigInt(-shift));
    return Number(scaled) * 2 ** -shift;
}
