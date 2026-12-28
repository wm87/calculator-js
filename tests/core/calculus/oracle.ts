/**
 * Zahlen mit rund zweihundert Dezimalstellen als unabhängiges Orakel für alles, was der Rechenkern als
 * bewiesen ausgibt. Nichts davon stammt aus `src/`, und die Verfahren sind andere: π aus dem
 * arithmetisch-geometrischen Mittel, ln und arctan nach Newton, die Integralfunktionen aus ihren
 * Potenzreihen.
 */
export interface Big {
    /** Der Wert ist m·2ᵉ. */
    readonly m: bigint;
    readonly e: number;
}

/** Bits der Mantisse; Rechnungen mit Auslöschung bekommen vorübergehend mehr. */
let bits = 448;

const lengthOf = (value: bigint): number =>
    value === 0n ? 0 : (value < 0n ? -value : value).toString(2).length;

function round(m: bigint, e: number): Big {
    const excess = lengthOf(m) - bits;
    if (excess <= 0) return { m, e: m === 0n ? 0 : e };
    return { m: (m + (1n << BigInt(excess - 1))) >> BigInt(excess), e: e + excess };
}

export const NOTHING: Big = { m: 0n, e: 0 };
const ONE: Big = { m: 1n, e: 0 };
const TWO: Big = { m: 2n, e: 0 };

/** n/d */
export function big(n: bigint | number, d: bigint | number = 1n): Big {
    return divide({ m: BigInt(n), e: 0 }, { m: BigInt(d), e: 0 }) ?? NOTHING;
}

/** Der genaue Wert einer Gleitkommazahl */
export function fromDouble(value: number): Big {
    let [m, e] = [value, 0];
    while (!Number.isInteger(m)) [m, e] = [m * 2, e - 1];
    return { m: BigInt(m), e };
}

/** Nächste Gleitkommazahl, auch im Bereich der kleinsten */
export function toDouble({ m, e }: Big): number {
    if (lengthOf(m) + e > 1024) return m > 0n ? Infinity : -Infinity;
    if (lengthOf(m) + e < -1074) return 0;
    const shift = Math.max(lengthOf(m) - 53, -1074 - e);
    if (shift <= 0) return Number(m) * 2 ** Math.trunc(e / 2) * 2 ** (e - Math.trunc(e / 2));
    const quotient = m >> BigInt(shift);
    const twice = (m - (quotient << BigInt(shift))) * 2n;
    const whole = 1n << BigInt(shift);
    const isUp = twice > whole || (twice === whole && (quotient & 1n) === 1n);
    const exponent = e + shift;
    const half = Math.trunc(exponent / 2);
    return Number(isUp ? quotient + 1n : quotient) * 2 ** half * 2 ** (exponent - half);
}

/** |Wert| < 2^top */
export const topOf = ({ m, e }: Big): number => (m === 0n ? -Infinity : lengthOf(m) + e);
export const signOf = ({ m }: Big): -1 | 0 | 1 => (m > 0n ? 1 : m < 0n ? -1 : 0);

export const negate = ({ m, e }: Big): Big => ({ m: -m, e });
const absolute = (a: Big): Big => (a.m < 0n ? negate(a) : a);
/** a·2ᵏ */
export const scale = ({ m, e }: Big, k: number): Big => (m === 0n ? NOTHING : { m, e: e + k });

export function add(a: Big, b: Big): Big {
    if (a.m === 0n) return b;
    if (b.m === 0n) return a;
    const distance = topOf(a) - topOf(b);
    if (distance > bits + 8) return a;
    if (distance < -bits - 8) return b;
    const e = Math.min(a.e, b.e);
    return round((a.m << BigInt(a.e - e)) + (b.m << BigInt(b.e - e)), e);
}

export const subtract = (a: Big, b: Big): Big => add(a, negate(b));
export const multiply = (a: Big, b: Big): Big => round(a.m * b.m, a.e + b.e);

/** `null` steht überall für „nicht definiert“. */
export function divide(a: Big, b: Big): Big | null {
    if (b.m === 0n) return null;
    const shift = Math.max(0, bits + 4 + lengthOf(b.m) - lengthOf(a.m));
    return round((a.m << BigInt(shift)) / b.m, a.e - b.e - shift);
}

const over = (a: Big, b: Big | number): Big =>
    divide(a, typeof b === 'number' ? { m: BigInt(b), e: 0 } : b) ?? NOTHING;

function integerRoot(value: bigint): bigint {
    if (value < 2n) return value;
    let root = 1n << BigInt((lengthOf(value) + 1) >> 1);
    for (;;) {
        const next = (root + value / root) >> 1n;
        if (next >= root) return root;
        root = next;
    }
}

export function squareRoot(a: Big): Big | null {
    if (a.m < 0n) return null;
    const wanted = Math.max(0, 2 * bits + 4 - lengthOf(a.m));
    const shift = (a.e - wanted) % 2 === 0 ? wanted : wanted + 1;
    return round(integerRoot(a.m << BigInt(shift)), (a.e - shift) / 2);
}

/** Rechnet mit mehr Bits und rundet erst das Ergebnis. */
function withMoreBits<T extends Big | null>(extra: number, compute: () => T): T {
    const before = bits;
    bits += Math.ceil(extra);
    try {
        const result = compute();
        bits = before;
        return (result === null ? null : round(result.m, result.e)) as T;
    } finally {
        bits = before;
    }
}

// --- Konstanten ----------------------------------------------------------------------------------

const constants = new Map<string, { readonly bits: number; readonly value: Big }>();

function constant(name: string, compute: () => Big): Big {
    const known = constants.get(name);
    if (known !== undefined && known.bits >= bits) return round(known.value.m, known.value.e);
    const before = bits;
    bits = Math.max(1024, bits * 2);
    try {
        const value = compute();
        constants.set(name, { bits, value });
    } finally {
        bits = before;
    }
    return constant(name, compute);
}

/** Verfahren von Gauß und Legendre */
export const pi = (): Big =>
    constant('π', () => {
        const w = bits + 64;
        const one = 1n << BigInt(w);
        let [a, b, t, p] = [one, integerRoot((one * one) / 2n), one / 4n, 1n];
        for (let known = 1; known < 2 * w; known *= 2) {
            const mean = (a + b) / 2n;
            b = integerRoot(a * b);
            t -= (p * (a - mean) * (a - mean)) >> BigInt(w);
            [a, p] = [mean, 2n * p];
        }
        return { m: ((a + b) * (a + b)) / (4n * t), e: -w };
    });

const ln2 = (): Big =>
    constant('ln2', () => {
        const w = BigInt(bits + 32);
        let total = 0n;
        for (let k = 1n; k <= w; k += 1n) total += (1n << (w - k)) / k;
        return { m: total, e: -Number(w) };
    });

/** Eulersche Konstante nach Brent und McMillan in der Fassung mit Rekursion für den Zähler */
export const gamma = (): Big =>
    constant('γ', () => {
        const n = Math.ceil(bits * 0.18) + 5;
        const square = big(n * n);
        let b = ONE;
        let a = negate(logarithm(big(n)) ?? NOTHING);
        let [u, v] = [a, b];
        for (let k = 1; k <= n || topOf(b) > topOf(v) - bits - 10; k += 1) {
            b = over(multiply(b, square), k * k);
            a = over(add(over(multiply(a, square), k), b), k);
            [u, v] = [add(u, a), add(v, b)];
        }
        return over(u, v);
    });

// --- Elementare Funktionen -----------------------------------------------------------------------

/** Ganzzahliger Wert von a·2ʷ, nach unten gerundet */
const fixed = ({ m, e }: Big, w: number): bigint =>
    e + w >= 0 ? m << BigInt(e + w) : m >> BigInt(-e - w);

/** Größere Exponenten kämen in Prüfungen nur aus Versehen vor. */
const MAX_EXPONENT_TOP = 60;
const MAX_ANGLE_TOP = 1100;
/** Kürzere Mantissen stammen aus der Eingabe und sind genau. */
const MAX_EXACT_LENGTH = 200;
const MAX_ROUNDED_TOP = 100;

export function exponential(a: Big): Big {
    if (topOf(a) > MAX_EXPONENT_TOP) throw new RangeError('Exponent zu groß für das Orakel');
    const k = Math.round(toDouble(a) / Math.LN2);
    return withMoreBits(96, () => {
        const rest = subtract(a, multiply(big(k), ln2()));
        const w = bits;
        const x = fixed(rest, w) >> 8n;
        let [total, part] = [1n << BigInt(w), 1n << BigInt(w)];
        for (let n = 1n; part !== 0n && part !== -1n; n += 1n) {
            part = ((part * x) >> BigInt(w)) / n;
            total += part;
        }
        for (let step = 0; step < 8; step += 1) total = (total * total) >> BigInt(w);
        return round(total, k - w);
    });
}

/** Newton-Verfahren dritter Ordnung für eʸ = a */
export function logarithm(a: Big): Big | null {
    if (a.m <= 0n) return null;
    return withMoreBits(32, () => {
        // Mit einer Mantisse zwischen 0,7 und 1,4 löscht sich nahe a = 1 nichts aus.
        const isLow = toDouble(scale(a, -topOf(a))) < Math.SQRT1_2;
        const exponent = isLow ? topOf(a) - 1 : topOf(a);
        const mantissa = scale(a, -exponent);
        let y = fromDouble(Math.log(toDouble(mantissa)));
        for (let known = 45; known < 3 * bits; known *= 3) {
            const power = exponential(y);
            y = add(y, over(scale(subtract(mantissa, power), 1), add(mantissa, power)));
        }
        return add(y, multiply(big(exponent), ln2()));
    });
}

export function wave(a: Big): { readonly sine: Big; readonly cosine: Big } {
    // Von einem gerundeten Winkel müssen hinter den Vielfachen von π noch Stellen übrig sein.
    const isRounded = lengthOf(a.m) > MAX_EXACT_LENGTH;
    if (topOf(a) > (isRounded ? MAX_ROUNDED_TOP : MAX_ANGLE_TOP)) {
        throw new RangeError('Winkel zu groß für das Orakel');
    }
    const before = bits;
    bits += Math.max(0, topOf(a)) + 64;
    try {
        const turn = over(pi(), 2);
        const quarters = (fixed(over(a, turn), 1) + 1n) >> 1n;
        const rest = subtract(a, multiply({ m: quarters, e: 0 }, turn));
        const square = multiply(rest, rest);
        const series = (first: Big, start: number): Big => {
            let [total, part] = [first, first];
            for (let n = start; topOf(part) > topOf(total) - bits; n += 2) {
                part = negate(over(multiply(part, square), n * (n + 1)));
                total = add(total, part);
            }
            return total;
        };
        const [s, c] = [series(rest, 2), series(ONE, 1)];
        const table = [
            [s, c],
            [c, negate(s)],
            [negate(s), negate(c)],
            [negate(c), s],
        ] as const;
        const [sine, cosine] = table[Number(((quarters % 4n) + 4n) % 4n)] ?? table[0];
        bits = before;
        return { sine: round(sine.m, sine.e), cosine: round(cosine.m, cosine.e) };
    } finally {
        bits = before;
    }
}

export const sine = (a: Big): Big => wave(a).sine;
export const cosine = (a: Big): Big => wave(a).cosine;
export const tangent = (a: Big): Big | null => divide(sine(a), cosine(a));

/** Newton-Verfahren für tan y = a, für große Werte über den Kehrwert */
export function arctangent(a: Big): Big {
    if (topOf(a) > 2) {
        const quarter = scale(pi(), -1);
        return subtract(signOf(a) > 0 ? quarter : negate(quarter), arctangent(over(ONE, a)));
    }
    return withMoreBits(32, () => {
        // Nahe null zählt der relative Fehler: arctan a = a − a³/3 + …
        let y = topOf(a) < -200 ? a : fromDouble(Math.atan(toDouble(a)));
        for (let known = 45; known < 2 * bits; known *= 2) {
            const { sine: s, cosine: c } = wave(y);
            y = subtract(y, over(subtract(s, multiply(a, c)), add(c, multiply(a, s))));
        }
        return y;
    });
}

function arcsine(a: Big): Big | null {
    const rest = subtract(ONE, multiply(a, a));
    if (rest.m < 0n) return null;
    if (rest.m === 0n) return multiply(scale(pi(), -1), a);
    return arctangent(over(a, squareRoot(rest) ?? ONE));
}

function arccosine(a: Big): Big | null {
    const angle = arcsine(a);
    return angle === null ? null : subtract(scale(pi(), -1), angle);
}

export function hyperbolic(a: Big): { readonly sinh: Big; readonly cosh: Big } {
    const extra = Math.min(2000, Math.max(0, -2 * topOf(a)) || 0);
    const half = (sign: Big): Big =>
        withMoreBits(extra, () => {
            const rising = exponential(a);
            return scale(add(rising, multiply(sign, over(ONE, rising))), -1);
        });
    return { sinh: half({ m: -1n, e: 0 }), cosh: half(ONE) };
}

// --- Potenzen ------------------------------------------------------------------------------------

function integerPower(base: Big, exponent: bigint): Big {
    return withMoreBits(2 * lengthOf(exponent) + 8, () => {
        let [result, square] = [ONE, base];
        for (let rest = exponent; rest > 0n; rest >>= 1n) {
            if ((rest & 1n) === 1n) result = multiply(result, square);
            if (rest > 1n) square = multiply(square, square);
        }
        return result;
    });
}

/** Bei längeren ganzen Exponenten ersetzt der Logarithmus das fortgesetzte Quadrieren. */
const MAX_EXPONENT_LENGTH = 40;

/** Basis hoch fester Bruch n/d in gekürzter Form */
export function rationalPower(base: Big, n: bigint, d: bigint): Big | null {
    if (base.m === 0n) return n > 0n ? NOTHING : null;
    if (d === 1n && lengthOf(n) > MAX_EXPONENT_LENGTH) {
        return withMoreBits(lengthOf(n), () => {
            const size = exponential(multiply(big(n), logarithm(absolute(base)) ?? NOTHING));
            return base.m < 0n && (n & 1n) === 1n ? negate(size) : size;
        });
    }
    if (d === 1n) {
        const power = integerPower(base, n < 0n ? -n : n);
        return n < 0n ? divide(ONE, power) : power;
    }
    const ln = logarithm(base);
    return ln === null ? null : exponential(multiply(big(n, d), ln));
}

// --- Integralfunktionen --------------------------------------------------------------------------

/** Darüber bräuchten die Potenzreihen zu viele Glieder. */
const MAX_SERIES = 400;

/** Σ tₙ mit tₙ₊₁ = step(tₙ, n), jedes Glied durch `divisor(n)` geteilt */
function series(
    size: number,
    first: Big,
    step: (part: Big, n: number) => Big,
    divisor: (n: number) => number,
): Big {
    if (size > MAX_SERIES) throw new RangeError('Argument zu groß für das Orakel');
    if (first.m === 0n) return NOTHING;
    let [part, total] = [first, over(first, divisor(0))];
    for (let n = 1; ; n += 1) {
        part = step(part, n);
        const next = over(part, divisor(n));
        total = add(total, next);
        if (n > size && topOf(next) < topOf(first) - bits - 8) return total;
    }
}

const sizeOf = (a: Big): number => Math.abs(toDouble(a));
/** Zusatzbits gegen die Auslöschung großer Glieder: Sie wachsen höchstens bis eˢ. */
const guardFor = (size: number): number => 3 * Math.min(size, MAX_SERIES) + 32;

/** 2/√π·∫₀ˣ e^(σt²) dt */
function errorFunction(x: Big, sign: -1 | 1): Big {
    if (sign === -1 && sizeOf(x) > 20) {
        // 1 − erf x < e^(−x²) < 2^(−1,4·x²); so viele Bits kann die Mantisse nicht mehr zeigen.
        if (1.4 * sizeOf(x) ** 2 > bits) return signOf(x) > 0 ? ONE : negate(ONE);
    }
    const square = multiply(x, multiply(x, big(sign)));
    const size = sizeOf(square);
    return withMoreBits(guardFor(size), () => {
        const total = series(
            size,
            x,
            (part, n) => over(multiply(part, square), n),
            (n) => 2 * n + 1,
        );
        return over(multiply(TWO, total), squareRoot(pi()) ?? ONE);
    });
}

function sineIntegral(x: Big): Big {
    const square = negate(multiply(x, x));
    return withMoreBits(guardFor(sizeOf(x)), () =>
        series(
            sizeOf(x),
            x,
            (part, n) => over(multiply(part, square), 2 * n * (2 * n + 1)),
            (n) => 2 * n + 1,
        ),
    );
}

function cosineIntegral(x: Big): Big | null {
    if (x.m <= 0n) return null;
    const square = negate(multiply(x, x));
    return withMoreBits(guardFor(sizeOf(x)), () => {
        const total = series(
            sizeOf(x),
            over(square, 2),
            (part, n) => over(multiply(part, square), (2 * n + 1) * (2 * n + 2)),
            (n) => 2 * n + 2,
        );
        return add(add(gamma(), logarithm(x) ?? NOTHING), total);
    });
}

function exponentialIntegral(x: Big): Big | null {
    if (x.m === 0n) return null;
    return withMoreBits(guardFor(sizeOf(x)), () => {
        const total = series(
            sizeOf(x),
            x,
            (part, n) => over(multiply(part, x), n + 1),
            (n) => n + 1,
        );
        return add(add(gamma(), logarithm(absolute(x)) ?? NOTHING), total);
    });
}

/** ∫₀ˣ cos(πt²/2) dt und ∫₀ˣ sin(πt²/2) dt */
export function fresnel(x: Big, name: 'C' | 'S'): Big {
    const angle = (): Big => scale(multiply(pi(), multiply(x, x)), -1);
    const size = sizeOf(angle());
    const offset = name === 'C' ? 0 : 1;
    return withMoreBits(guardFor(size), () => {
        const square = negate(multiply(angle(), angle()));
        const total = series(
            size,
            name === 'C' ? ONE : angle(),
            (part, n) => over(multiply(part, square), (2 * n - 1 + offset) * (2 * n + offset)),
            (n) => 4 * n + 1 + 2 * offset,
        );
        return multiply(x, total);
    });
}

// --- Rechnen mit Fehlerschranke ------------------------------------------------------------------

/**
 * Näherung, von der der wahre Wert um weniger als 2^errorTop abweicht; bei −∞ ist sie genau. Ohne die
 * Schranke sähe der Rest einer Auslöschung wie ein Wert aus: cos(arcsin 1) wäre nicht null, sondern
 * eine winzige Zahl mit zufälligem Vorzeichen und tan(arcsin 1) damit erklärt.
 */
export interface Estimate {
    readonly value: Big;
    readonly errorTop: number;
}

/** So viele der letzten Bits kann eine einzelne Rechnung höchstens verlieren. */
const LOST_BITS = 40;
/** Abstand zur Fehlerschranke, ab dem Größe und Vorzeichen eines Werts feststehen */
const CLEAR_BITS = 8;

export const exact = (value: Big): Estimate => ({ value, errorTop: -Infinity });

/** Gerundetes Ergebnis; `inherited` ist, was der Fehler der Argumente darin ausmacht. */
const rounded = (value: Big, inherited = -Infinity): Estimate => ({
    value,
    errorTop: Math.max(inherited, topOf(value) - bits + LOST_BITS) + 1,
});

const isExact = ({ errorTop }: Estimate): boolean => errorTop === -Infinity;
const isNothing = (a: Estimate): boolean => isExact(a) && a.value.m === 0n;

/** Dieselbe Zahl mit ungerader Mantisse */
function trimmed({ m, e }: Big): Big {
    if (m === 0n) return NOTHING;
    const zeros = lengthOf(m & -m) - 1;
    return { m: m >> BigInt(zeros), e: e + zeros };
}

function isSame(a: Big, b: Big): boolean {
    const [p, q] = [trimmed(a), trimmed(b)];
    return p.m === q.m && p.e === q.e;
}

/** Vorzeichen; wirft, wenn die Näherung nicht von null zu unterscheiden ist. */
export function certainSignOf(a: Estimate): -1 | 0 | 1 {
    if (isNothing(a)) return 0;
    if (topOf(a.value) > a.errorTop + CLEAR_BITS) return signOf(a.value);
    throw new RangeError('Auslöschung im Orakel');
}

export function plus(a: Estimate, b: Estimate): Estimate {
    if (isNothing(a)) return b;
    if (isNothing(b)) return a;
    const value = add(a.value, b.value);
    const isNear = Math.abs(topOf(a.value) - topOf(b.value)) <= bits;
    if (isExact(a) && isExact(b) && isNear && lengthOf(value.m) < bits) return exact(value);
    return rounded(value, Math.max(a.errorTop, b.errorTop) + 1);
}

export const opposite = ({ value, errorTop }: Estimate): Estimate => ({
    value: negate(value),
    errorTop,
});
export const minus = (a: Estimate, b: Estimate): Estimate => plus(a, opposite(b));
export const magnitude = ({ value, errorTop }: Estimate): Estimate => ({
    value: absolute(value),
    errorTop,
});

export function times(a: Estimate, b: Estimate): Estimate {
    if (isNothing(a) || isNothing(b)) return exact(NOTHING);
    const value = multiply(a.value, b.value);
    if (isExact(a) && isExact(b) && lengthOf(value.m) < bits) return exact(value);
    const errors = [
        topOf(a.value) + b.errorTop,
        topOf(b.value) + a.errorTop,
        a.errorTop + b.errorTop,
    ];
    return rounded(value, Math.max(...errors) + 2);
}

export function ratio(a: Estimate, b: Estimate): Estimate | null {
    if (certainSignOf(b) === 0) return null;
    if (isNothing(a)) return a;
    const value = over(a.value, b.value);
    const product = { m: value.m * b.value.m, e: value.e + b.value.e };
    if (isExact(a) && isExact(b) && isSame(product, a.value)) return exact(trimmed(value));
    const inherited = Math.max(a.errorTop, topOf(value) + b.errorTop) - topOf(b.value) + 3;
    return rounded(value, inherited);
}

function rootOf(u: Estimate): Estimate | null {
    const sign = certainSignOf(u);
    if (sign !== 1) return sign === 0 ? u : null;
    const value = squareRoot(u.value) ?? NOTHING;
    if (isExact(u) && isSame({ m: value.m ** 2n, e: 2 * value.e }, u.value)) {
        return exact(trimmed(value));
    }
    return rounded(value, u.errorTop - topOf(value) + 1);
}

const UNIT = exact(ONE);

/** uⁿ für ganzes n > 0 */
function wholePower(u: Estimate, n: bigint): Estimate {
    if (isNothing(u)) return u;
    const { m, e } = trimmed(u.value);
    const [count, length] = [Math.min(Number(n), 1e300), lengthOf(m)];
    if (isExact(u) && length === 1 && Number.isSafeInteger(e * count)) {
        return exact({ m: n % 2n === 0n ? 1n : m, e: e * count });
    }
    // Eine Basis, die null sein könnte, hat auch hoch n höchstens diese Größe.
    const spread = topOf(u.value) - u.errorTop;
    if (spread <= CLEAR_BITS + lengthOf(n)) {
        const top = count * (Math.max(topOf(u.value), u.errorTop) + 1);
        return { value: NOTHING, errorTop: Math.max(top, -Number.MAX_VALUE) };
    }
    const value = rationalPower(u.value, n, 1n) ?? NOTHING;
    if (isExact(u) && length * count < bits) return exact(value);
    return rounded(value, topOf(value) + lengthOf(n) - spread + 3);
}

/** u hoch fester Bruch n/d in gekürzter Form */
export function fixedPower(u: Estimate, n: bigint, d: bigint): Estimate | null {
    if (n === 0n) return UNIT;
    if (n < 0n) {
        const power = fixedPower(u, -n, d);
        return power === null ? null : ratio(UNIT, power);
    }
    if (d === 1n) return wholePower(u, n);
    const sign = certainSignOf(u);
    if (sign !== 1) return sign === 0 ? u : null;
    if (d === 2n) {
        const root = rootOf(u);
        return root === null ? null : wholePower(root, n);
    }
    if (isExact(u) && isSame(u.value, ONE)) return u;
    const value = rationalPower(u.value, n, d) ?? NOTHING;
    const steepness = Math.max(0, lengthOf(n) - lengthOf(d) + 1);
    return rounded(value, topOf(value) + steepness + u.errorTop - topOf(u.value) + 3);
}

type Unary = (u: Big) => Big | null;

export const FUNCTIONS: Readonly<Record<string, Unary>> = {
    sin: sine,
    cos: cosine,
    tan: tangent,
    arcsin: arcsine,
    arccos: arccosine,
    arctan: arctangent,
    sinh: (u) => hyperbolic(u).sinh,
    cosh: (u) => hyperbolic(u).cosh,
    tanh: (u) => divide(hyperbolic(u).sinh, hyperbolic(u).cosh),
    ln: logarithm,
    exp: exponential,
    abs: absolute,
    erf: (u) => errorFunction(u, -1),
    erfi: (u) => errorFunction(u, 1),
    Si: sineIntegral,
    Ci: cosineIntegral,
    Ei: exponentialIntegral,
    C: (u) => fresnel(u, 'C'),
    S: (u) => fresnel(u, 'S'),
    '√': squareRoot,
};

/** Zweierlogarithmus von e^|t|, etwas zu groß */
const growthOf = (t: number): number => 1.45 * Math.abs(t) + 1;

/** Schranke für den Zweierlogarithmus von |f′(u)|; `top` gehört zu f(u). */
const STEEPNESS: Readonly<Record<string, (u: Big, top: number) => number>> = {
    sin: () => 0,
    cos: () => 0,
    arctan: () => 0,
    sinh: (u) => growthOf(toDouble(u)),
    cosh: (u) => growthOf(toDouble(u)),
    ln: (u) => 1 - topOf(u),
    exp: (_, top) => top,
    erf: () => 1,
    erfi: (u) => growthOf(toDouble(u) ** 2) + 1,
    Si: () => 0,
    Ci: (u) => 1 - topOf(u),
    Ei: (u) => (signOf(u) > 0 ? growthOf(toDouble(u)) : 0) + 1 - topOf(u),
    C: () => 0,
    S: () => 0,
};
const NEEDS_SIGN: ReadonlySet<string> = new Set(['ln', 'Ci', 'Ei']);
const ONE_AT_ZERO: ReadonlySet<string> = new Set(['cos', 'cosh', 'exp']);

function arcsineOf(u: Estimate): Estimate | null {
    const rest = minus(UNIT, times(u, u));
    const sign = certainSignOf(rest);
    if (sign === -1) return null;
    if (sign === 0) return times(rounded(scale(pi(), -1)), u);
    const root = rootOf(rest);
    const slope = root === null ? null : ratio(u, root);
    return slope === null ? null : apply('arctan', slope);
}

/** Wert einer Funktion mit Fehlerschranke; `null`, wo sie sicher nicht erklärt ist */
export function apply(name: string, u: Estimate): Estimate | null {
    const quotient = (over: string, under: string): Estimate | null => {
        const [a, b] = [apply(over, u), apply(under, u)];
        return a === null || b === null ? null : ratio(a, b);
    };
    switch (name) {
        case 'abs':
            return magnitude(u);
        case '√':
            return rootOf(u);
        case 'tan':
            return quotient('sin', 'cos');
        case 'tanh':
            return quotient('sinh', 'cosh');
        case 'arcsin':
            return arcsineOf(u);
        case 'arccos': {
            if (isExact(u) && isSame(u.value, ONE)) return exact(NOTHING);
            const angle = arcsineOf(u);
            return angle === null ? null : minus(rounded(scale(pi(), -1)), angle);
        }
    }
    if (NEEDS_SIGN.has(name)) {
        const sign = certainSignOf(u);
        if (sign === 0 || (sign === -1 && name !== 'Ei')) return null;
    }
    if (isNothing(u) && ONE_AT_ZERO.has(name)) return UNIT;
    // Ein größerer Fehler im Argument ließe sich mit der Steigung an einer Stelle nicht abschätzen.
    if (u.errorTop > Math.min(0, -topOf(u.value))) throw new RangeError('Argument zu ungenau');
    const value = FUNCTIONS[name]?.(u.value) ?? null;
    const steepness = STEEPNESS[name]?.(u.value, topOf(value ?? NOTHING)) ?? Infinity;
    return value === null ? null : rounded(value, u.errorTop + steepness + 3);
}

/** uᵛ = e^(v·ln u) für u > 0 */
export function openPower(u: Estimate, v: Estimate): Estimate | null {
    const ln = apply('ln', u);
    return ln === null ? null : apply('exp', times(v, ln));
}

export const PI = (): Estimate => rounded(pi());
export const EULER = (): Estimate => rounded(exponential(ONE));
export const GAMMA = (): Estimate => rounded(gamma());
export const fractionOf = (n: bigint | number, d: bigint | number = 1n): Estimate =>
    ratio(exact({ m: BigInt(n), e: 0 }), exact({ m: BigInt(d), e: 0 })) ?? UNIT;

/** Rechnet mit so vielen Bits. */
export function withBits<T>(count: number, compute: () => T): T {
    const before = bits;
    bits = count;
    try {
        return compute();
    } finally {
        bits = before;
    }
}

// --- Funktionen mit Quelltext --------------------------------------------------------------------

/** Dieselbe Funktion als Eingabe für den Rechner und im Orakel */
export interface Known {
    readonly source: string;
    /** `null`, wo sie nicht erklärt ist; wirft einen `RangeError`, wo das Orakel es nicht weiß. */
    readonly at: (x: Big) => Estimate | null;
}

const both =
    (f: Known, g: Known, combine: (a: Estimate, b: Estimate) => Estimate | null): Known['at'] =>
    (x) => {
        const [a, b] = [f.at(x), g.at(x)];
        return a === null || b === null ? null : combine(a, b);
    };

export const known = {
    x: { source: 'x', at: exact } satisfies Known,
    pi: { source: 'π', at: PI } satisfies Known,
    e: { source: 'e', at: EULER } satisfies Known,
    number: (n: bigint | number, d: bigint | number = 1n): Known => ({
        source: BigInt(d) === 1n ? `(${n})` : `(${n}/${d})`,
        at: () => fractionOf(n, d),
    }),
    sum: (f: Known, g: Known): Known => ({
        source: `(${f.source}+${g.source})`,
        at: both(f, g, plus),
    }),
    difference: (f: Known, g: Known): Known => ({
        source: `(${f.source}-${g.source})`,
        at: both(f, g, minus),
    }),
    product: (f: Known, g: Known): Known => ({
        source: `(${f.source}*${g.source})`,
        at: both(f, g, times),
    }),
    quotient: (f: Known, g: Known): Known => ({
        source: `(${f.source}/${g.source})`,
        at: both(f, g, ratio),
    }),
    /** Fester Exponent n/d, gekürzt */
    power: (f: Known, n: bigint | number, d: bigint | number = 1n): Known => ({
        source: `(${f.source})^(${n}/${d})`,
        at: (x) => {
            const u = f.at(x);
            return u === null ? null : fixedPower(u, BigInt(n), BigInt(d));
        },
    }),
    call: (name: string, f: Known): Known => ({
        source: `${name}(${f.source})`,
        at: (x) => {
            const u = f.at(x);
            return u === null ? null : apply(name, u);
        },
    }),
};

// --- Ableitungen ---------------------------------------------------------------------------------

/** Schrittweite der Differenzenquotienten, relativ zur Stelle */
const STEP = -150;

/** f, f′ und f″/2 aus Differenzen; `null`, wo f auf einer der beiden Seiten nicht erklärt ist */
export function taylorAt({ at }: Known, x: Big): readonly [Estimate, Estimate, Estimate] | null {
    const place = x.m === 0n ? 0 : topOf(x);
    const step = Math.min(STEP, place + STEP);
    const h: Big = { m: 1n, e: step };
    // Neben einer winzigen Stelle ändert sich f erst weit hinter dem Komma.
    return withBits(bits + Math.max(0, -3 * place), () => {
        const [left, middle, right] = [at(subtract(x, h)), at(x), at(add(x, h))];
        if (left === null || middle === null || right === null) return null;
        const noise = Math.max(...[left, middle, right].map(({ errorTop }) => errorTop)) + 2;
        const estimate = (value: Big, order: number): Estimate => ({
            value,
            errorTop: Math.max(noise - order * step, topOf(value) - 80),
        });
        const bend = subtract(add(left.value, right.value), scale(middle.value, 1));
        return [
            middle,
            estimate(scale(subtract(right.value, left.value), -1 - step), 1),
            estimate(scale(bend, -1 - 2 * step), 2),
        ];
    });
}
