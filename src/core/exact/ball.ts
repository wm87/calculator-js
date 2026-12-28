import { absolute, bitLength, integerRoot, type Rational } from './rational.ts';

/**
 * Reelle Zahl mit bewiesener Fehlerschranke: Der wahre Wert liegt zwischen (m − r)·2ᵉ und
 * (m + r)·2ᵉ. Jede Rechnung vergrößert `r` um alles, was sie weglässt.
 */
export interface Ball {
    readonly m: bigint;
    readonly r: bigint;
    readonly e: number;
}

/** Mit mehr Genauigkeit lässt sich die Rechnung vielleicht entscheiden, etwa 1/(π − 3,14159…). */
export class Imprecise extends Error {}
/** Der Ausdruck hat beweisbar keinen reellen Wert. */
export class Undefined extends Error {}
/** Der Wert ist für diese Darstellung zu groß; mehr Genauigkeit ändert daran nichts. */
export class Unreachable extends Error {}

export const ZERO_BALL: Ball = { m: 0n, r: 0n, e: 0 };
export const ONE_BALL: Ball = { m: 1n, r: 0n, e: 0 };

/** Zusätzliche Bits der Festkommareihen; sie fangen die Rundungen aller Glieder auf. */
const GUARD_BITS = 16;
/** Mehr Bits einer Fehlerschranke sagen nichts aus und kosten nur Zeit. */
const RADIUS_BITS = 30;
/** Exponenten bleiben damit als Gleitkommazahlen exakt. */
export const MAX_EXPONENT = 2 ** 50;
/** Für sin(x) wird π auf so viele Stellen gebraucht, wie x vor dem Komma hat. */
const MAX_ANGLE_BITS = 25_000;
/** Bis zu diesem Argument werden die Potenzreihen der Integralfunktionen summiert. */
const MAX_SERIES_ARGUMENT = 1000;
const BITS_PER_E = Math.LOG2E;
/** So viele Bits verrechnet ein Glied einer Reihe in etwa einer Mikrosekunde. */
const STEP_BITS = 500;
/** Größere Argumente von Ei haben keinen Wert mehr, der sich von null trennen ließe. */
const MAX_DISTANT_BITS = 64;

const isZero = ({ m, r }: Ball): boolean => m === 0n && r === 0n;
const isOne = ({ m, r, e }: Ball): boolean => r === 0n && e <= 0 && m === 1n << BigInt(-e);

/** |Wert| < 2^top */
export function topOf(ball: Ball): number {
    return isZero(ball) ? -Infinity : ball.e + bitLength(absolute(ball.m) + ball.r);
}

/** Bewiesenes Vorzeichen; `null`, solange die Fehlerschranke die Null einschließt */
export function signOf({ m, r }: Ball): -1 | 0 | 1 | null {
    if (m > r) return 1;
    if (-m > r) return -1;
    return m === 0n && r === 0n ? 0 : null;
}

/** Sichere Bits der Mantisse; Infinity für exakte Werte */
export function certainBits({ m, r }: Ball): number {
    return r === 0n ? Infinity : bitLength(absolute(m)) - bitLength(r) - 1;
}

export function negateBall({ m, r, e }: Ball): Ball {
    return { m: -m, r, e };
}

/** Verschiebt nach links oder rundet nach unten; der Fehler bleibt unter einer Einheit. */
const shiftBy = (value: bigint, bits: number): bigint =>
    bits >= 0 ? value << BigInt(bits) : value >> BigInt(-bits);

/** Nächste Gleitkommazahl zu m·2ᵉ; ±Infinity außerhalb ihres Bereichs */
export function toDouble(m: bigint, e: number): number {
    if (m === 0n) return 0;
    const excess = Math.max(0, bitLength(m) - 1000);
    const scale = e + excess;
    // In zwei Schritten, damit die Zweierpotenz nicht vor dem Produkt über- oder unterläuft
    const half = Math.trunc(scale / 2);
    return Number(shiftBy(m, -excess)) * 2 ** half * 2 ** (scale - half);
}

/** Wert und Fehler in Einheiten von 2^−w */
function toFixed({ m, r, e }: Ball, w: number): readonly [value: bigint, error: bigint] {
    const shift = e + w;
    return [shiftBy(m, shift), shiftBy(r, shift) + (shift < 0 ? 2n : 0n)];
}

function floorDivide(a: bigint, b: bigint): bigint {
    const quotient = a / b;
    return a % b !== 0n && a < 0n !== b < 0n ? quotient - 1n : quotient;
}

const nearestQuotient = (a: bigint, b: bigint): bigint => floorDivide(2n * a + b, 2n * b);

// --- Reihen in Festkomma -------------------------------------------------------------------------

/** Σ sᵏ/((2k + 1)·q^(2k + 1)), also artanh(1/q) für s = 1 und arctan(1/q) für s = −1 */
function inverseSeries(q: bigint, sign: 1n | -1n, w: number): bigint {
    const square = q * q * sign;
    let power = (1n << BigInt(w)) / q;
    let total = 0n;
    for (let k = 1n; power !== 0n; k += 2n) {
        total += power / k;
        power /= square;
    }
    return total;
}

/**
 * Σ tⁿ/(n!·dₙ) für |t| als Festkommazahl; dₙ = 0 lässt ein Glied aus. Jedes Glied erbt die
 * Rundungsfehler der vorigen mit dem Faktor |t|/n, zusammen höchstens das e^|t|-fache.
 */
function factorialSeries(
    t: bigint,
    w: number,
    divisorOf: (n: number) => number,
): readonly [total: bigint, error: bigint, count: number] {
    const shift = BigInt(w);
    let term = 1n << shift;
    let total = 0n;
    let n = 0;
    while (term !== 0n) {
        const divisor = divisorOf(n);
        if (divisor !== 0) total += term / BigInt(divisor);
        n += 1;
        term = ((term * t) >> shift) / BigInt(n);
    }
    return [total, BigInt(3 * (n + 2)) * growthOf(t, w), n];
}

/** Zweierpotenz über e^(|t| + 1) */
function growthOf(t: bigint, w: number): bigint {
    const size = Number(absolute(t) >> BigInt(w)) + 2;
    return 1n << BigInt(Math.ceil(size * BITS_PER_E));
}

// --- Konstanten ----------------------------------------------------------------------------------

type ConstantName = 'ln2' | 'γ' | 'π';

/** Formeln von Machin für π und ln 2; `w` enthält genug Bits für die Rundungen der Reihen. */
const FORMULAS: Readonly<Record<ConstantName, (w: number) => bigint>> = {
    π: (w) => 16n * inverseSeries(5n, -1n, w) - 4n * inverseSeries(239n, -1n, w),
    ln2: (w) =>
        18n * inverseSeries(26n, 1n, w) -
        2n * inverseSeries(4801n, 1n, w) +
        8n * inverseSeries(8749n, 1n, w),
    γ: computeGamma,
};

/**
 * Eulersche Konstante nach Brent und McMillan: Mit bₖ = (nᵏ/k!)² und Hₖ = 1 + ½ + … + 1/k ist
 * γ = Σ bₖ·Hₖ / Σ bₖ − ln n bis auf weniger als π·e^(−4n).
 */
function computeGamma(w: number): bigint {
    const n = Math.ceil((w * Math.LN2) / 4) + 2;
    const square = BigInt(n) ** 2n;
    let b = 1n << BigInt(w);
    let weighted = 0n;
    let [numerator, denominator] = [0n, b];
    for (let k = 1n; b !== 0n; k += 1n) {
        b = (b * square) / (k * k);
        weighted = ((weighted * square) / k + b) / k;
        numerator += weighted;
        denominator += b;
    }
    const [logarithm] = toFixed(new BallArithmetic(w).ln({ m: BigInt(n), r: 0n, e: 0 }), w);
    return (numerator << BigInt(w)) / denominator - logarithm;
}

const CONSTANT_GUARD = 40;
const knownConstants = new Map<ConstantName, { readonly bits: number; readonly value: bigint }>();

/** Konstante mit w Nachkommabits und einem Fehler unter zwei Einheiten */
function fixedConstant(name: ConstantName, w: number): bigint {
    let known = knownConstants.get(name);
    if (known === undefined || known.bits < w) {
        // Auf Vorrat, damit nicht jede etwas höhere Genauigkeit neu rechnet
        const bits = Math.ceil(w * 1.25) + 64;
        const value = FORMULAS[name](bits + CONSTANT_GUARD) >> BigInt(CONSTANT_GUARD);
        known = { bits, value };
        knownConstants.set(name, known);
    }
    return known.value >> BigInt(known.bits - w);
}

// --- Rechnen -------------------------------------------------------------------------------------

/** Zu klein für jede Darstellung, aber sicher zwischen null und 2^(1 − MAX_EXPONENT) */
const SMALLEST_BALL: Ball = { m: 1n, r: 1n, e: -MAX_EXPONENT };

/** Grundrechenarten und elementare Funktionen mit einer Mantisse von `bits` Bits */
export class BallArithmetic {
    readonly #bits: number;
    /** Nachkommabits der Festkommareihen */
    readonly #fixed: number;
    #seriesSteps = 0;

    constructor(bits: number) {
        this.#bits = bits;
        this.#fixed = bits + GUARD_BITS;
    }

    get bits(): number {
        return this.#bits;
    }

    /** Bisheriger Aufwand der Integralfunktionen; bei großem Argument haben sie sehr viele Glieder. */
    get seriesSteps(): number {
        return this.#seriesSteps;
    }

    #round(m: bigint, r: bigint, e: number): Ball {
        if (Math.abs(e) > MAX_EXPONENT) throw new Unreachable();
        const excess = Math.max(bitLength(m) - this.#bits, bitLength(r) - RADIUS_BITS);
        if (excess <= 0) return { m, r, e };
        const shorter = shiftBy(m, -excess);
        const isExact = r === 0n && shiftBy(shorter, excess) === m;
        return { m: shorter, r: isExact ? 0n : shiftBy(r, -excess) + 2n, e: e + excess };
    }

    fromRational({ n, d }: Rational): Ball {
        if (d === 1n) return this.#round(n, 0n, 0);
        const shift = this.#bits + bitLength(d) - bitLength(n) + 1;
        const [above, below] = shift >= 0 ? [n << BigInt(shift), d] : [n, d << BigInt(-shift)];
        const quotient = above / below;
        // 1/8 ist genau darstellbar; nur so kommt bei |x| − x auch wirklich 0 heraus.
        return this.#round(quotient, quotient * below === above ? 0n : 1n, -shift);
    }

    #constant(name: ConstantName): Ball {
        return { m: fixedConstant(name, this.#fixed), r: 2n, e: -this.#fixed };
    }

    get pi(): Ball {
        return this.#constant('π');
    }

    get gamma(): Ball {
        return this.#constant('γ');
    }

    add(a: Ball, b: Ball): Ball {
        if (isZero(a)) return b;
        if (isZero(b)) return a;
        // Was weit unter der Mantisse des größeren Summanden liegt, zählt nur noch als Fehler.
        const lowest = Math.max(topOf(a), topOf(b)) - this.#bits - 4;
        const e = Math.max(Math.min(a.e, b.e), lowest);
        const [x, errorX] = toFixed(a, -e);
        const [y, errorY] = toFixed(b, -e);
        return this.#round(x + y, errorX + errorY, e);
    }

    subtract(a: Ball, b: Ball): Ball {
        return this.add(a, negateBall(b));
    }

    multiply(a: Ball, b: Ball): Ball {
        const error = absolute(a.m) * b.r + absolute(b.m) * a.r + a.r * b.r;
        return this.#round(a.m * b.m, error, a.e + b.e);
    }

    divide(a: Ball, b: Ball): Ball {
        const least = absolute(b.m) - b.r;
        if (isZero(b)) throw new Undefined();
        if (least <= 0n) throw new Imprecise();
        if (isZero(a)) return a;
        const shift = Math.max(0, this.#bits + bitLength(b.m) - bitLength(a.m) + 2);
        const numerator = a.m << BigInt(shift);
        const quotient = numerator / b.m;
        const e = a.e - b.e - shift;
        const isExact = a.r === 0n && b.r === 0n && quotient * b.m === numerator;
        if (isExact) return this.#round(quotient, 0n, e);
        const spread = (a.r << BigInt(shift)) + (absolute(quotient) + 1n) * b.r;
        return this.#round(quotient, spread / least + 2n, e);
    }

    squareRoot(a: Ball): Ball {
        if (isZero(a)) return a;
        if (a.m + a.r < 0n) throw new Undefined();
        if (a.m < a.r) throw new Imprecise();
        const wanted = Math.max(0, 2 * this.#bits - bitLength(a.m));
        const shift = (a.e - wanted) % 2 === 0 ? wanted : wanted + 1;
        const radicand = a.m << BigInt(shift);
        const root = integerRoot(radicand);
        const e = (a.e - shift) / 2;
        if (a.r === 0n && root * root === radicand) return this.#round(root, 0n, e);
        return this.#round(root, (a.r << BigInt(shift)) / root + 2n, e);
    }

    /** Ganzzahlige Potenz durch fortgesetztes Quadrieren */
    integerPower(base: Ball, exponent: bigint): Ball {
        if (exponent < 0n) return this.divide(ONE_BALL, this.integerPower(base, -exponent));
        if (bitLength(exponent) > this.#bits) throw new Imprecise();
        let result = ONE_BALL;
        let square = base;
        for (let rest = exponent; rest > 0n; rest >>= 1n) {
            if (rest % 2n === 1n) result = this.multiply(result, square);
            if (rest > 1n) square = this.multiply(square, square);
        }
        return result;
    }

    absolute(a: Ball): Ball {
        const sign = signOf(a);
        if (sign === 1 || sign === 0) return a;
        if (sign === -1) return negateBall(a);
        const half = (absolute(a.m) + a.r + 1n) / 2n;
        return { m: half, r: half, e: a.e };
    }

    exp(a: Ball): Ball {
        if (isZero(a)) return ONE_BALL;
        if (topOf(a) > Math.log2(MAX_EXPONENT)) {
            const sign = signOf(a);
            const nearest: Ball = { m: a.m - BigInt(sign ?? 0) * a.r, r: 0n, e: a.e };
            // Vielleicht ist nur die Fehlerschranke so weit; dann helfen mehr Stellen.
            const isFar = sign !== null && topOf(nearest) > Math.log2(MAX_EXPONENT);
            if (!isFar) throw new Imprecise();
            if (sign === 1) throw new Unreachable();
            return SMALLEST_BALL;
        }
        const w = this.#fixed;
        const [x, error] = toFixed(a, w);
        if (error >> BigInt(w - 1) !== 0n) throw new Imprecise();
        // x = k·ln 2 + t mit |t| ≤ ln 2/2; die 64 Zusatzbits tragen das Vielfache.
        const ln2 = fixedConstant('ln2', w + 64);
        const k = nearestQuotient(x << 64n, ln2);
        if (k < -MAX_EXPONENT) return SMALLEST_BALL;
        const t = x - ((k * ln2) >> 64n);
        const [total, rounding] = factorialSeries(t, w, () => 1);
        return this.#round(total, rounding + 5n * (error + 3n), Number(k) - w);
    }

    ln(a: Ball): Ball {
        if (a.m + a.r <= 0n) throw new Undefined();
        if (a.m <= a.r) throw new Imprecise();
        if (isOne(a)) return ZERO_BALL;
        const w = this.#fixed;
        const one = 1n << BigInt(w);
        const length = bitLength(a.m);
        // a = y·2^exponent mit y zwischen 1/√2 und √2
        let y = shiftBy(a.m, w - length);
        let exponent = a.e + length;
        if (2n * y * y < one * one) {
            y *= 2n;
            exponent -= 1;
        }
        // ln y = 2·artanh z
        const z = ((y - one) << BigInt(w)) / (y + one);
        const square = (z * z) >> BigInt(w);
        let power = z;
        let total = 0n;
        let k = 1n;
        for (; power !== 0n && power !== -1n; k += 2n) {
            total += power / k;
            power = (power * square) >> BigInt(w);
        }
        const multiple = (BigInt(exponent) * fixedConstant('ln2', w + 64)) >> 64n;
        const spread = (a.r << BigInt(w)) / (a.m - a.r) + 1n;
        return this.#round(2n * total + multiple, spread + 3n * k + 16n, -w);
    }

    /** Sinus und Kosinus; das Argument wird mit genügend Stellen von π auf ±π/4 reduziert. */
    wave(a: Ball): { readonly sine: Ball; readonly cosine: Ball } {
        if (isZero(a)) return { sine: ZERO_BALL, cosine: ONE_BALL };
        const w = this.#fixed;
        const top = Math.max(0, topOf(a));
        if (top > MAX_ANGLE_BITS) throw new Unreachable();
        // Ist schon der Winkel nicht bis auf eine halbe Umdrehung bekannt, lohnt das Reduzieren nicht.
        if (a.r !== 0n && a.e + bitLength(a.r) > 2) throw new Imprecise();
        const [x, spread] = toFixed(a, w + top + 4);
        const pi = fixedConstant('π', w + top + 4);
        const quarters = nearestQuotient(2n * x, pi);
        const down = BigInt(top + 4);
        const t = (x - ((quarters * pi) >> 1n)) >> down;
        const error = ((spread + absolute(quarters) + 1n) >> down) + 2n;
        if (error >> BigInt(w) !== 0n) throw new Imprecise();
        const [sine, sineError] = factorialSeries(t, w, (n) => [0, 1, 0, -1][n % 4] ?? 0);
        const [cosine, cosineError] = factorialSeries(t, w, (n) => [1, 0, -1, 0][n % 4] ?? 0);
        const s = this.#round(sine, sineError + error, -w);
        const c = this.#round(cosine, cosineError + error, -w);
        switch (((quarters % 4n) + 4n) % 4n) {
            case 0n:
                return { sine: s, cosine: c };
            case 1n:
                return { sine: c, cosine: negateBall(s) };
            case 2n:
                return { sine: negateBall(s), cosine: negateBall(c) };
            default:
                return { sine: negateBall(c), cosine: s };
        }
    }

    atan(a: Ball): Ball {
        if (isZero(a)) return a;
        if (a.m < 0n) return negateBall(this.atan(negateBall(a)));
        if (topOf(a) > 1) {
            const quarterTurn = { ...this.pi, e: this.pi.e - 1 };
            return this.subtract(quarterTurn, this.atan(this.divide(ONE_BALL, a)));
        }
        const w = this.#fixed;
        const one = 1n << BigInt(w);
        const [value, error] = toFixed(a, w);
        // arctan x = 2·arctan(x/(1 + √(1 + x²))) verkleinert das Argument auf unter 1/7.
        let x = value;
        for (let step = 0; step < 3; step += 1) {
            x = (x << BigInt(w)) / (one + integerRoot(one * one + x * x));
        }
        const square = (x * x) >> BigInt(w);
        let power = x;
        let total = 0n;
        let k = 1n;
        for (; power !== 0n && power !== -1n; k += 2n) {
            total += power / k;
            power = -((power * square) >> BigInt(w));
        }
        return this.#round(8n * total, error + 12n * k + 64n, -w);
    }

    asin(a: Ball): Ball {
        const cosine = this.squareRoot(this.subtract(ONE_BALL, this.multiply(a, a)));
        const half = this.atan(this.divide(a, this.add(ONE_BALL, cosine)));
        return { ...half, e: half.e + 1 };
    }

    acos(a: Ball): Ball {
        return this.subtract({ ...this.pi, e: this.pi.e - 1 }, this.asin(a));
    }

    /** (eᵃ ± e⁻ᵃ)/2 */
    hyperbolic(a: Ball, sign: -1 | 1): Ball {
        const rising = this.exp(a);
        const falling = this.divide(ONE_BALL, rising);
        const twice = this.add(rising, sign === 1 ? falling : negateBall(falling));
        return { ...twice, e: twice.e - 1 };
    }

    tanh(a: Ball): Ball {
        if (isZero(a)) return a;
        if (a.m < 0n) return negateBall(this.tanh(negateBall(a)));
        const decay = this.exp({ m: -a.m, r: a.r, e: a.e + 1 });
        return this.divide(this.subtract(ONE_BALL, decay), this.add(ONE_BALL, decay));
    }

    /** ln(a + √(a² + 1)); für negative Zahlen höben sich die Summanden fast auf. */
    asinh(a: Ball): Ball {
        if (isZero(a)) return a;
        if (a.m < 0n) return negateBall(this.asinh(negateBall(a)));
        return this.ln(this.add(a, this.squareRoot(this.add(this.multiply(a, a), ONE_BALL))));
    }

    /** ln(a + √(a² − 1)) */
    acosh(a: Ball): Ball {
        if (signOf(a) === -1) throw new Undefined();
        const root = this.squareRoot(this.subtract(this.multiply(a, a), ONE_BALL));
        return this.ln(this.add(a, root));
    }

    /** ln((1 + a)/(1 − a))/2 */
    atanh(a: Ball): Ball {
        if (isZero(a)) return a;
        const ratio = this.divide(this.add(ONE_BALL, a), this.subtract(ONE_BALL, a));
        const twice = this.ln(ratio);
        return { ...twice, e: twice.e - 1 };
    }

    // --- Integralfunktionen ---

    #countSeries(count: number, w: number): void {
        this.#seriesSteps += Math.ceil(count * (0.5 + w / STEP_BITS));
    }

    /**
     * Σ tⁿ/(n!·dₙ) mit so vielen Zusatzbits, wie sich große Glieder gegenseitig auslöschen. Sind alle
     * positiv, wächst die Summe mit ihnen, und es genügen einige für die Zahl der Glieder.
     */
    #integralSeries(t: Ball, divisorOf: (n: number) => number, isRising = false): Ball {
        const top = topOf(t);
        if (top > Math.ceil(Math.log2(MAX_SERIES_ARGUMENT))) throw new Unreachable();
        const [size] = toFixed(t, 0);
        const cancelled = isRising
            ? 2 * Math.max(0, top)
            : (Number(absolute(size)) + 2) * BITS_PER_E;
        const w = this.#fixed + Math.ceil(cancelled);
        const [x, error] = toFixed(t, w);
        if (error >> BigInt(w) !== 0n) throw new Imprecise();
        const [total, rounding, count] = factorialSeries(x, w, divisorOf);
        this.#countSeries(count, w);
        return this.#round(total, rounding + error * growthOf(x, w), -w);
    }

    /** 2/√π·∫₀ᵃ e^(∓t²) dt */
    errorFunction(a: Ball, sign: -1 | 1): Ball {
        const square = this.multiply(a, a);
        // Zweierlogarithmus von e^(x²), nach unten gerundet
        const size = toDouble(square.m - square.r, square.e) * BITS_PER_E;
        if (sign === -1 && size > this.#bits + 2) {
            // 1 − erf(x) ≤ e^(−x²)
            const limit = { m: 1n << BigInt(this.#bits), r: 1n, e: -this.#bits };
            return a.m > 0n ? limit : negateBall(limit);
        }
        const argument = sign === -1 ? negateBall(square) : square;
        const series = this.#integralSeries(argument, (n) => 2 * n + 1, sign === 1);
        const scaled = this.divide(this.multiply(a, series), this.squareRoot(this.pi));
        return { ...scaled, e: scaled.e + 1 };
    }

    /**
     * t·eᵗ·|Ei(−t)| = Σ (−1)ⁿ·n!/tⁿ für großes t. Die Reihe divergiert, aber der Fehler ist immer
     * kleiner als das erste ausgelassene Glied, und bis n ≈ t werden die Glieder kleiner.
     */
    #distantEi(t: Ball): Ball {
        const w = this.#fixed;
        const shift = BigInt(w);
        const [x, spread] = toFixed(t, w);
        let term = 1n << shift;
        let total = 0n;
        let n = 0n;
        while (term !== 0n && (n + 1n) << shift < x) {
            total += n % 2n === 0n ? term : -term;
            n += 1n;
            term = (term * (n << shift)) / x;
        }
        this.#countSeries(Number(n), w);
        // Jedes Glied erbt höchstens n Rundungen; nach t abgeleitet ist die Summe kleiner als 1/t².
        return this.#round(total, term + (n + 1n) ** 2n + spread, -w);
    }

    /** γ + ln|a| + ∫₀ᵃ (e^t − 1)/t dt */
    Ei(a: Ball): Ball {
        if (isZero(a)) throw new Undefined();
        const top = topOf(a);
        if (signOf(a) === -1 && top <= MAX_DISTANT_BITS) {
            const least = toDouble(-a.m - a.r, a.e);
            // Das kleinste Glied der divergenten Reihe ist rund e^(−t).
            if (least * BITS_PER_E > this.#fixed || least > MAX_SERIES_ARGUMENT) {
                const scale = this.divide(this.exp(a), a);
                return this.multiply(scale, this.#distantEi(negateBall(a)));
            }
        }
        const series = this.#integralSeries(a, (n) => n, a.m > 0n);
        return this.add(this.add(this.gamma, this.ln(this.absolute(a))), series);
    }

    Ci(a: Ball): Ball {
        const logarithm = this.ln(a);
        const series = this.#integralSeries(a, (n) => [n, 0, -n, 0][n % 4] ?? 0);
        return this.add(this.add(this.gamma, logarithm), series);
    }

    Si(a: Ball): Ball {
        return this.#integralSeries(a, (n) => [0, n, 0, -n][n % 4] ?? 0);
    }

    /** ∫₀ᵃ cos(πt²/2) dt und ∫₀ᵃ sin(πt²/2) dt */
    fresnel(a: Ball, name: 'C' | 'S'): Ball {
        const twice = this.multiply(this.pi, this.multiply(a, a));
        const signs = name === 'C' ? [1, 0, -1, 0] : [0, 1, 0, -1];
        const series = this.#integralSeries(
            { ...twice, e: twice.e - 1 },
            (n) => (signs[n % 4] ?? 0) * (2 * n + 1),
        );
        return this.multiply(a, series);
    }
}
