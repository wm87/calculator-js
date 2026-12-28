import { boundsOf } from '../exact/bounds.ts';
import {
    add as addRationals,
    multiply as multiplyRationals,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { isFar, isInRange, ORDINARY_BITS, ScaledJets } from './scaled-jets.ts';
import { certainSign, enclosureOf } from './precise.ts';
import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from './special-functions.ts';
import {
    childrenOf,
    contentOf,
    isExponential,
    isFunction,
    isInteger,
    isNumber,
    negate as negateTerm,
    number,
    power,
    quotient,
    splitCoefficient,
    splitPower,
    type FunctionName,
    type FunctionTerm,
    type ProductTerm,
    type Term,
} from './term.ts';

/**
 * Wertebereiche eines Terms und seiner Ableitungen auf ganzen Intervallen, auch auf unbeschränkten
 * und über Lücken des Definitionsbereichs hinweg. Alle Rundungen gehen nach außen: Was hier nicht
 * vorkommt, nimmt der Term auf dem Intervall nirgends an. Vorausgesetzt wird nur, dass die
 * Grundfunktionen des Browsers auf wenige Einheiten der letzten Stelle genau sind.
 */
export interface Range {
    readonly low: number;
    readonly high: number;
}

/** Taylorkoeffizienten f, f′, f″/2, … für alle Entwicklungspunkte des Intervalls zugleich */
type Jet = readonly Range[];

const ULP = 2 ** -52;
/** Darunter sind Produkte nicht mehr auf eine Einheit der letzten Stelle genau. */
const SUBNORMAL = 2 ** -ORDINARY_BITS;
/** Zuschlag für Grundfunktionen, in Einheiten der letzten Stelle */
const FUNCTION_ULPS = 8;
/** Die Integralfunktionen sind Reihen und Kettenbrüche mit etwas größerem Fehler. */
const SPECIAL_ULPS = 2 ** 14;

/** Ordnung des Restglieds bei der Entwicklung um die Mitte */
const EXPANSION_ORDER = 6;

/** Steht dieses Objekt für einen Koeffizienten, ist er überall null und nicht nur an einer Stelle. */
const ZERO: Range = { low: 0, high: 0 };
const ONE: Range = { low: 1, high: 1 };
const WHOLE: Range = { low: -Infinity, high: Infinity };
const POSITIVE: Range = { low: 0, high: Infinity };
const UNIT: Range = { low: -1, high: 1 };

// --- Rechnen mit Bereichen -----------------------------------------------------------------------

const slack = (value: number, ulps: number): number =>
    Math.abs(value) * ULP * ulps +
    (Math.abs(value) < SUBNORMAL ? Number.MIN_VALUE * Math.ceil(ulps) : 0);

/**
 * Eine Untergrenze ist nie +∞: Dort hat nur die Gleitkommarechnung den Bereich verlassen. Eine 0
 * bleibt stehen; wer sie durch Unterlauf erhalten kann, muss vorher auf die kleinste Zahl ausweichen.
 */
function lower(value: number, ulps: number): number {
    if (value === 0) return 0;
    if (Number.isNaN(value) || value === -Infinity) return -Infinity;
    return value === Infinity ? Number.MAX_VALUE : value - slack(value, ulps);
}

function upper(value: number, ulps: number): number {
    if (value === 0) return 0;
    if (Number.isNaN(value) || value === Infinity) return Infinity;
    return value === -Infinity ? -Number.MAX_VALUE : value + slack(value, ulps);
}

const outward = (low: number, high: number, ulps = 1): Range => ({
    low: lower(low, ulps),
    high: upper(high, ulps),
});

export const pointRange = (value: number): Range => ({ low: value, high: value });
const isPoint = ({ low, high }: Range, value: number): boolean => low === value && high === value;
export const contains = ({ low, high }: Range, value: number): boolean =>
    low <= value && value <= high;

/** Gemeinsamer Teil zweier Einschließungen desselben Werts */
function intersect(a: Range, b: Range): Range {
    const [low, high] = [Math.max(a.low, b.low), Math.min(a.high, b.high)];
    return low <= high ? { low, high } : a;
}

/** Dasselbe für jeden Koeffizienten; was überall null ist, bleibt als solches zu erkennen. */
export const intersectJets = (a: Jet, b: Jet): Jet =>
    a.map((range, k) => (range === b[k] ? range : intersect(range, at(b, k))));

const negate = (range: Range): Range =>
    range === ZERO ? ZERO : { low: 0 - range.high, high: 0 - range.low };

function add(a: Range, b: Range): Range {
    if (b === ZERO) return a;
    if (isPoint(a, 0)) return b;
    if (isPoint(b, 0)) return a;
    return outward(a.low + b.low, a.high + b.high);
}

/** 0·∞ ist hier 0, denn ∞ steht für beliebig große, aber endliche Werte. */
function times(a: number, b: number): number {
    if (a === 0 || b === 0) return 0;
    return a * b || (a > 0 === b > 0 ? Number.MIN_VALUE : -Number.MIN_VALUE);
}

function multiply(a: Range, b: Range): Range {
    if (a === ZERO || b === ZERO) return ZERO;
    if (isPoint(a, 0) || isPoint(b, 0)) return pointRange(0);
    if (isPoint(a, 1)) return b;
    if (isPoint(b, 1)) return a;
    if (isPoint(a, -1)) return negate(b);
    if (isPoint(b, -1)) return negate(a);
    const [p, q] = [times(a.low, b.low), times(a.low, b.high)];
    const [r, s] = [times(a.high, b.low), times(a.high, b.high)];
    return outward(Math.min(p, q, r, s), Math.max(p, q, r, s));
}

const isUnbounded = ({ low, high }: Range): boolean => low === -Infinity || high === Infinity;

/**
 * Produkt in einer Ableitung. Ist an einer Stelle ein Faktor null und der andere unendlich, hat f dort
 * keine Ableitung, und dicht daneben kann das Produkt jeden Wert haben: √(1 − cos x) hat bei 0 die
 * Steigungen ±1/√2 und nicht 0.
 */
function multiplyInDerivative(a: Range, b: Range): Range {
    const isOpen = (zero: Range, other: Range): boolean =>
        zero !== ZERO && isPoint(zero, 0) && isUnbounded(other);
    return isOpen(a, b) || isOpen(b, a) ? WHOLE : multiply(a, b);
}

/** 1/b ohne die Stelle b = 0 */
function reciprocal({ low, high }: Range): Range {
    if (low < 0 && high > 0) return WHOLE;
    if (low === 0 && high === 0) return WHOLE;
    return outward(high === 0 ? -Infinity : 1 / high, low === 0 ? Infinity : 1 / low);
}

const magnitudeOf = ({ low, high }: Range): Range => {
    if (low >= 0) return { low, high };
    if (high <= 0) return { low: 0 - high, high: 0 - low };
    return { low: 0, high: Math.max(-low, high) };
};

const squareOf = (range: Range): Range => {
    const { low, high } = magnitudeOf(range);
    return outward(times(low, low), times(high, high));
};

// --- Monotone Funktionen -------------------------------------------------------------------------

type RealFunction = (x: number) => number;

/** Ein Ergebnis 0 ist nur an bekannten Stellen genau, sonst ist es ein Unterlauf. */
const awayFromZero = (
    value: number,
    round: (value: number, ulps: number) => number,
    ulps: number,
): number =>
    value === 0 ? (round === lower ? -Number.MIN_VALUE : Number.MIN_VALUE) : round(value, ulps);

const boundAt = (
    f: RealFunction,
    x: number,
    isExact: (x: number) => boolean,
    round: (value: number, ulps: number) => number,
    ulps: number,
): number => {
    const value = f(x);
    // Grenzwerte wie 0, ±1 und ±∞ sind genau, π/2 ist gerundet.
    const isExactLimit = !Number.isFinite(x) && (Number.isInteger(value) || isInfinite(value));
    return isExact(x) || isExactLimit ? round(value, 0) : awayFromZero(value, round, ulps);
};

const isInfinite = (value: number): boolean => Math.abs(value) === Infinity;
const isZeroPoint = (x: number): boolean => x === 0;
const isOnePoint = (x: number): boolean => x === 1;

const rising = (
    f: RealFunction,
    { low, high }: Range,
    isExact: (x: number) => boolean = isZeroPoint,
    ulps = FUNCTION_ULPS,
): Range => ({
    low: boundAt(f, low, isExact, lower, ulps),
    high: boundAt(f, high, isExact, upper, ulps),
});

const falling = (
    f: RealFunction,
    { low, high }: Range,
    isExact: (x: number) => boolean = isZeroPoint,
    ulps = FUNCTION_ULPS,
): Range => ({
    low: boundAt(f, high, isExact, lower, ulps),
    high: boundAt(f, low, isExact, upper, ulps),
});

const exponential = (range: Range): Range => intersect(rising(Math.exp, range), POSITIVE);
const hyperbolicCosine = (range: Range): Range => rising(Math.cosh, magnitudeOf(range));

/** Sinus oder Kosinus: Randwerte und die Extremstellen dazwischen */
function wave(f: RealFunction, peak: number, { low, high }: Range): Range {
    if (!(high - low < 2 * Math.PI)) return UNIT;
    // Der Zuschlag stellt sicher, dass kein Extremum am Rand übersehen wird.
    const margin = 1e-12 * Math.max(1, Math.abs(low), Math.abs(high));
    const hits = (offset: number): boolean => {
        const k = Math.ceil((low - margin - offset) / (2 * Math.PI));
        return offset + 2 * Math.PI * k <= high + margin;
    };
    const [a, b] = [low, high].map(f);
    if (a === undefined || b === undefined) return UNIT;
    const isExact = low === 0 && high === 0;
    const ends = outward(Math.min(a, b), Math.max(a, b), isExact ? 0 : FUNCTION_ULPS);
    // Auch cos 0 = 1 ist als Randwert genau.
    const bottom = hits(peak + Math.PI) ? -1 : low === 0 && a <= b ? a : ends.low;
    const top = hits(peak) ? 1 : ends.high;
    return { low: Math.max(-1, bottom), high: Math.min(1, Math.max(top, bottom)) };
}

const sine = (range: Range): Range => {
    // Nahe null zählt jede Stelle, deshalb gilt dort die Monotonie statt des Zuschlags.
    if (range.low >= -1 && range.high <= 1) return rising(Math.sin, range);
    return wave(Math.sin, Math.PI / 2, range);
};
const cosine = (range: Range): Range => {
    const size = magnitudeOf(range);
    if (size.high <= 1) return falling(Math.cos, size);
    return wave(Math.cos, 0, range);
};

/** Ob zwischen den Enden (oder dicht daneben) ein Pol des Tangens liegt */
function hasPole({ low, high }: Range): boolean {
    if (!(high - low < Math.PI)) return true;
    const margin = 1e-12 * Math.max(1, Math.abs(low), Math.abs(high));
    const [first, last] = [low - margin, high + margin].map((x) => Math.floor(x / Math.PI + 0.5));
    return first !== last;
}

// --- Potenzen ------------------------------------------------------------------------------------

/** Fester Exponent mit allem, worauf es beim Einschließen einer Potenz ankommt */
export interface Exponent {
    /** Schranken des Werts; ⅓ ist keine Gleitkommazahl. */
    readonly bounds: Range;
    /** Bewiesenes Vorzeichen; `null`, wenn es offen ist */
    readonly sign: -1 | 0 | 1 | null;
    /** Ob ein ganzer Exponent gerade ist; ab 2⁵³ sieht man es der Gleitkommazahl nicht mehr an. */
    readonly isEven: boolean | null;
}

const signOfRational = ({ n }: Rational): -1 | 0 | 1 => (n > 0n ? 1 : n < 0n ? -1 : 0);
const signOfRange = ({ low, high }: Range): -1 | 0 | 1 | null =>
    low > 0 ? 1 : high < 0 ? -1 : low === 0 && high === 0 ? 0 : null;

export const exponentOf = (value: Rational): Exponent => ({
    bounds: boundsOf(value),
    sign: signOfRational(value),
    isEven: value.d === 1n ? value.n % 2n === 0n : null,
});

/** Ein irrationaler Exponent ist nur in Schranken bekannt. */
export const irrationalExponentOf = (term: Term): Exponent => ({
    bounds: enclosureOf(term) ?? WHOLE,
    sign: certainSign(term),
    isEven: null,
});

/** Untere oder obere Schranke von xʳ für x ≥ 0 */
function powerAt(
    x: number,
    { bounds: { low, high }, sign }: Exponent,
    round: (value: number, ulps: number) => number,
): number {
    if (x === 1) return 1;
    if (x === 0 || x === Infinity) {
        if (sign === null) return round === lower ? 0 : Infinity;
        return round((x === 0) === sign > 0 ? 0 : Infinity, 0);
    }
    // xʳ ist in r monoton, die äußersten Werte gehören also zu den Schranken von r.
    const [a, b] = [x ** low, low === high ? x ** low : x ** high];
    return awayFromZero(round === lower ? Math.min(a, b) : Math.max(a, b), round, FUNCTION_ULPS);
}

/** uʳ auf dem Teil des Bereichs, auf dem die Potenz erklärt ist */
export function powerRange(range: Range, exponent: Exponent): Range {
    const { bounds, sign, isEven } = exponent;
    if (sign === 0) return ONE;
    if (isPoint(bounds, 1)) return range;
    const onPositive = ({ low, high }: Range): Range => {
        const from = sign === null ? [low, high] : [sign > 0 ? low : high];
        const to = sign === null ? [low, high] : [sign > 0 ? high : low];
        return {
            low: Math.max(0, Math.min(...from.map((x) => powerAt(x, exponent, lower)))),
            high: Math.max(...to.map((x) => powerAt(x, exponent, upper))),
        };
    };
    if (isEven === null) {
        return onPositive({ low: Math.max(0, range.low), high: Math.max(0, range.high) });
    }
    if (isEven) return onPositive(magnitudeOf(range));
    if (range.low >= 0) return onPositive(range);
    if (range.high <= 0) return negate(onPositive(negate(range)));
    if (sign === -1) return WHOLE;
    return {
        low: 0 - onPositive({ low: 0, high: 0 - range.low }).high,
        high: onPositive({ low: 0, high: range.high }).high,
    };
}

/** Der Koeffizient C(r, k)·u^(r − k) von uʳ */
interface PowerCoefficient {
    readonly binomial: Range;
    readonly exponent: Exponent;
}
type PowerRule = (k: number) => PowerCoefficient;

/** Merkt sich, was für alle Entwicklungsstellen dasselbe ist. */
function rememberRule(next: (k: number, last: PowerCoefficient) => PowerCoefficient): PowerRule {
    const known: PowerCoefficient[] = [];
    return (k) => {
        for (let index = known.length; index <= k; index += 1) {
            known.push(next(index, known[index - 1] ?? NO_COEFFICIENT));
        }
        return known[k] ?? NO_COEFFICIENT;
    };
}
const NO_COEFFICIENT: PowerCoefficient = {
    binomial: ONE,
    exponent: { bounds: ZERO, sign: 0, isEven: true },
};

/** Ein Bruch als Exponent: r − k und C(r, k) werden genau gerechnet, auch wenn r fast ganz ist. */
function rationalRule(exponent: Rational): PowerRule {
    let binomial = rational(1n);
    const lowered = (k: number): Rational => addRationals(exponent, rational(BigInt(-k)));
    return rememberRule((k) => {
        if (k > 0) {
            const factor = multiplyRationals(lowered(k - 1), rational(1n, BigInt(k)));
            binomial = multiplyRationals(binomial, factor);
        }
        return {
            binomial: binomial.n === 0n ? ZERO : boundsOf(binomial),
            exponent: exponentOf(lowered(k)),
        };
    });
}

function irrationalRule(term: Term): PowerRule {
    const exponent = irrationalExponentOf(term);
    return rememberRule((k, last) => {
        if (k === 0) return { binomial: ONE, exponent };
        const bounds = add(exponent.bounds, pointRange(-k));
        return {
            binomial: dividedBy(multiply(last.binomial, last.exponent.bounds), k),
            exponent: { bounds, sign: signOfRange(bounds), isEven: null },
        };
    });
}

const RECIPROCAL = rationalRule(rational(-1n));
const RECIPROCAL_ROOT = rationalRule(rational(-1n, 2n));

// --- Taylorkoeffizienten der Funktionen ----------------------------------------------------------

/** Koeffizienten der Reihe nach; `known` sind die schon berechneten. */
export function buildJet(
    length: number,
    compute: (index: number, known: readonly Range[]) => Range,
): Jet {
    const result: Range[] = [];
    for (let index = 0; index < length; index += 1) result.push(compute(index, result));
    return result;
}

const at = (jet: Jet, index: number): Range => jet[index] ?? ZERO;

const constantJet = (value: Range, length: number): Jet =>
    buildJet(length, (index) => (index === 0 ? value : ZERO));

/** Σ aⱼ·b_(k−j) für j von `from` bis `to` */
function convolve(a: Jet, b: Jet, k: number, from = 0, to = k): Range {
    const times = k === 0 ? multiply : multiplyInDerivative;
    let total = ZERO;
    for (let j = from; j <= to; j += 1) total = add(total, times(at(a, j), at(b, k - j)));
    return total;
}

const multiplyJets = (a: Jet, b: Jet): Jet => buildJet(a.length, (k) => convolve(a, b, k));

function dividedBy(range: Range, divisor: number): Range {
    if (range === ZERO || divisor === 1) return range;
    // Ein Unterlauf ist keine genaue Null.
    const divide = (value: number): number =>
        value / divisor || Math.sign(value) * Number.MIN_VALUE;
    return outward(divide(range.low), divide(range.high));
}

/** g(u): `outer` enthält g, g′, g″/2, … auf dem Wertebereich von u. */
function compose(outer: Jet, inner: Jet): Jet {
    const { length } = inner;
    const result = Array.from({ length }, () => ZERO);
    result[0] = at(outer, 0);
    const steps: Jet = inner.with(0, ZERO);
    let power = steps;
    for (let j = 1; j < length; j += 1) {
        for (let k = j; k < length; k += 1) {
            const summand = multiplyInDerivative(at(outer, j), at(power, k));
            result[k] = add(result[k] ?? ZERO, summand);
        }
        if (j + 1 < length) power = multiplyJets(power, steps);
    }
    return result;
}

/** Stammfunktion: ihr Wertebereich und die Koeffizienten ihrer Ableitung */
const primitive = (value: Range, derivative: Jet): Jet =>
    buildJet(derivative.length, (k) => (k === 0 ? value : dividedBy(at(derivative, k - 1), k)));

function exponentialJet(u: Range, length: number): Jet {
    const value = exponential(u);
    let factorial = 1;
    return buildJet(length, (k) => dividedBy(value, (factorial *= Math.max(1, k))));
}

/** Koeffizienten aus zwei Bereichen, die sich beim Ableiten abwechseln: sin und cos, sinh und cosh */
function alternatingJet(cycle: readonly Range[], length: number): Jet {
    let factorial = 1;
    return buildJet(length, (k) =>
        dividedBy(cycle[k % cycle.length] ?? ZERO, (factorial *= Math.max(1, k))),
    );
}

/** Reihe von uʳ um jede Stelle u des Bereichs */
const powerJet = (u: Range, rule: PowerRule, length: number): Jet =>
    buildJet(length, (k) => {
        const { binomial, exponent } = rule(k);
        return multiply(binomial, powerRange(u, exponent));
    });

function logarithmJet(u: Range, length: number): Jet {
    const positive = { low: Math.max(0, u.low), high: u.high };
    return primitive(logarithmOf(positive), powerJet(positive, RECIPROCAL, length));
}

/** Reihe von (1 + b·t²)ʳ um jede Stelle t des Bereichs */
function quadraticJet(t: Range, b: -1 | 1, rule: PowerRule, length: number): Jet {
    const value = add(ONE, multiply(pointRange(b), squareOf(t)));
    const inner = buildJet(length, (k) => {
        if (k === 0) return value;
        if (k === 1) return multiply(pointRange(2 * b), t);
        return k === 2 ? pointRange(b) : ZERO;
    });
    return compose(powerJet(value, rule, length), inner);
}

const logarithmOf = (range: Range): Range =>
    rising((x) => (x === 0 ? -Infinity : Math.log(x)), range, isOnePoint);

/** Bei kleineren Exponenten liegt der Tiefpunkt von uᵖ·ln u zu nah an null, um ihn zu treffen. */
const SMALLEST_DAMPING = 2 ** -9;

/** Bereich von uᵖ·ln u für p > 0: fällt bis zu −1/(e·p) an der Stelle u = e^(−1/p) und steigt dann */
function dampedLogarithm(range: Range, exponent: Exponent): Range {
    const degree = exponent.bounds.low;
    if (!(degree >= SMALLEST_DAMPING)) return WHOLE;
    const [low, high] = [Math.max(0, range.low), Math.max(0, range.high)];
    const [first, last] = [low, high].map((x) => {
        const end = pointRange(x);
        return x === 0 ? end : multiply(powerRange(end, exponent), logarithmOf(end));
    });
    if (first === undefined || last === undefined) return WHOLE;
    const turning = Math.exp(-1 / degree);
    const isTurning = low <= turning * (1 + 1e-9) && high >= turning * (1 - 1e-9);
    const lowest = isTurning ? lower(-1 / (Math.E * degree), 4) : Infinity;
    return {
        low: Math.min(first.low, last.low, lowest),
        high: Math.max(first.high, last.high),
    };
}

function tangentJet(u: Range, length: number): Jet {
    const value = hasPole(u) ? WHOLE : rising(Math.tan, u);
    // y′ = 1 + y²
    return buildJet(length, (k, y) =>
        k === 0 ? value : k === 1 ? add(ONE, squareOf(value)) : dividedBy(convolve(y, y, k - 1), k),
    );
}

function hyperbolicTangentJet(u: Range, length: number): Jet {
    // tanh′ = 1/cosh² bleibt auch dort sicher positiv, wo 1 − tanh² nur noch Rundung wäre.
    const slope = reciprocal(squareOf(hyperbolicCosine(u)));
    return buildJet(length, (k, y) =>
        k === 0
            ? intersect(rising(Math.tanh, u), UNIT)
            : k === 1
              ? slope
              : dividedBy(negate(convolve(y, y, k - 1)), k),
    );
}

/** e^(c·t²)·f, die Ableitung von erf und erfi */
function gaussianJet(t: Range, sign: -1 | 1, length: number): Jet {
    const square = multiply(pointRange(sign), squareOf(t));
    const inner = buildJet(length, (k) => {
        if (k === 0) return square;
        if (k === 1) return multiply(pointRange(2 * sign), t);
        return k === 2 ? pointRange(sign) : ZERO;
    });
    const scale = 2 / Math.sqrt(Math.PI);
    const factor = constantJet(outward(scale, scale, 2), length);
    return multiplyJets(factor, compose(exponentialJet(square, length), inner));
}

/** cos(πt²/2) oder sin(πt²/2), die Ableitung der Fresnel-Integrale */
function fresnelJet(t: Range, name: 'C' | 'S', length: number): Jet {
    const quarter = outward(Math.PI / 2, Math.PI / 2);
    const angle = multiply(quarter, squareOf(t));
    const inner = buildJet(length, (k) => {
        if (k === 0) return angle;
        if (k === 1) return multiply(multiply(pointRange(2), quarter), t);
        return k === 2 ? quarter : ZERO;
    });
    const [s, c] = [sine(angle), cosine(angle)];
    const cycle = name === 'C' ? [c, negate(s), negate(c), s] : [s, c, negate(s), negate(c)];
    return compose(alternatingJet(cycle, length), inner);
}

/** g(t)/t auf einem Bereich, der die Null höchstens als Rand enthält */
const overArgument = (g: Jet, t: Range): Jet => multiplyJets(g, powerJet(t, RECIPROCAL, g.length));

function sincJet(t: Range, length: number): Jet {
    // sinc⁽ᵏ⁾(t) = ∫₀¹ sᵏ·cos(st + kπ/2) ds ist höchstens 1/(k + 1).
    let factorial = 1;
    const bounds = buildJet(length, (k) => {
        const size = 1 / ((k + 1) * (factorial *= Math.max(1, k)));
        return outward(k === 0 ? -0.2173 : -size, size);
    });
    if (contains(t, 0)) return bounds;
    const [s, c] = [sine(t), cosine(t)];
    const quotient = overArgument(alternatingJet([s, c, negate(s), negate(c)], length), t);
    return bounds.map((bound, k) => intersect(bound, at(quotient, k)));
}

/**
 * Si, Ci, C und S nähern sich für x → ∞ ihrem Grenzwert g: Aus der Darstellung als Laplace-Integral
 * folgt |f(x) − g| ≤ s/x, bei Si und Ci mit s = 1, bei C und S mit s = 1/π.
 */
function approaching(limit: number, share: number, u: Range, bound: Range): Range {
    if (u.high < 0) return negate(approaching(limit, share, negate(u), negate(bound)));
    if (!(u.low > 0)) return bound;
    const reach = upper(share / u.low, 4);
    return intersect(bound, outward(limit - reach, limit + reach, 4));
}

/** Von ±1 ist erf(u) höchstens e^(−u²) entfernt; ab |u| = 6 ist das weniger als der Zuschlag der Reihe. */
function errorFunction(u: Range): Range {
    const gapAt = (x: number): number => upper(Math.exp(-(x ** 2)), SPECIAL_ULPS);
    return intersect(rising(erf, u, isZeroPoint, SPECIAL_ULPS), {
        low: u.low > 0 ? lower(1 - gapAt(u.low), 1) : -1,
        high: u.high < 0 ? upper(gapAt(u.high) - 1, 1) : 1,
    });
}

const CiFromZero = (x: number): number => (x === 0 ? -Infinity : Ci(x));

/** Nahe ihrer Nullstelle sind Ei und Ci nur bis auf den Rundungsfehler ihrer Summanden genau. */
const withRounding = (range: Range): Range => add(range, outward(-1e-14, 1e-14));

/** Wert in der Mitte plus größtmögliche Änderung, begrenzt durch den ganzen Wertebereich */
function centered(f: RealFunction, u: Range, slope: Range, bound: Range): Range {
    if (!Number.isFinite(u.high - u.low)) return bound;
    const middle = u.low + 0.5 * (u.high - u.low);
    const value = f(middle);
    const change = multiply(slope, outward(u.low - middle, u.high - middle, 2));
    const around = withRounding(outward(value, value, SPECIAL_ULPS));
    return intersect(bound, add(around, change));
}

function absoluteJet(u: Range, length: number): Jet {
    // Genau am Knick gehören beide Steigungen dazu: Das Stück kann auf jeder seiner Seiten liegen.
    if (isPoint(u, 0)) return buildJet(length, (k) => (k === 0 ? u : k === 1 ? UNIT : ZERO));
    if (u.low >= 0) return buildJet(length, (k) => (k === 0 ? u : k === 1 ? ONE : ZERO));
    if (u.high <= 0) {
        return buildJet(length, (k) => (k === 0 ? negate(u) : k === 1 ? pointRange(-1) : ZERO));
    }
    return buildJet(length, (k) => (k === 0 ? magnitudeOf(u) : k === 1 ? UNIT : WHOLE));
}

/** Teil des Definitionsbereichs, in dem das Argument liegen muss, damit die Funktion erklärt ist */
const DOMAINS: Partial<Readonly<Record<FunctionName, Range>>> = {
    Ci: POSITIVE,
    acos: UNIT,
    asin: UNIT,
    ln: POSITIVE,
};
/** An diesen Rändern ihres Definitionsbereichs ist die Funktion selbst nicht erklärt. */
const isOpenDomain = (name: FunctionName): boolean => name === 'ln' || name === 'Ci';

function functionJet(name: FunctionName, u: Range, length: number): Jet {
    switch (name) {
        case 'abs':
            return absoluteJet(u, length);
        case 'ln':
            return logarithmJet(u, length);
        case 'sin': {
            const [s, c] = [sine(u), cosine(u)];
            return alternatingJet([s, c, negate(s), negate(c)], length);
        }
        case 'cos': {
            const [s, c] = [sine(u), cosine(u)];
            return alternatingJet([c, negate(s), negate(c), s], length);
        }
        case 'tan':
            return tangentJet(u, length);
        case 'sinh':
            return alternatingJet([rising(Math.sinh, u), hyperbolicCosine(u)], length);
        case 'cosh':
            return alternatingJet([hyperbolicCosine(u), rising(Math.sinh, u)], length);
        case 'tanh':
            return hyperbolicTangentJet(u, length);
        case 'atan':
            return primitive(rising(Math.atan, u), quadraticJet(u, 1, RECIPROCAL, length));
        case 'asin':
            return primitive(rising(Math.asin, u), quadraticJet(u, -1, RECIPROCAL_ROOT, length));
        case 'acos':
            return primitive(
                falling(Math.acos, u, isOnePoint),
                quadraticJet(u, -1, RECIPROCAL_ROOT, length).map(negate),
            );
        case 'erf':
            return primitive(errorFunction(u), gaussianJet(u, -1, length));
        case 'erfi':
            return primitive(rising(erfi, u, isZeroPoint, SPECIAL_ULPS), gaussianJet(u, 1, length));
        case 'Si': {
            const slope = sincJet(u, length);
            const bound = approaching(Math.PI / 2, 1, u, { low: -1.852, high: 1.852 });
            return primitive(centered(Si, u, at(slope, 0), bound), slope);
        }
        case 'C':
        case 'S': {
            const slope = fresnelJet(u, name, length);
            const f = name === 'C' ? fresnelC : fresnelS;
            const bound = approaching(0.5, 1 / Math.PI, u, { low: -0.78, high: 0.78 });
            return primitive(centered(f, u, at(slope, 0), bound), slope);
        }
        case 'Ci': {
            const [s, c] = [sine(u), cosine(u)];
            const wave = alternatingJet([c, negate(s), negate(c), s], length);
            const slope = overArgument(wave, u);
            // Bis zum Hochpunkt bei π/2 steigt Ci von −∞ an.
            const least = u.high <= 1.5 ? withRounding(rising(CiFromZero, u)) : WHOLE;
            const highest = { low: -Infinity, high: 0.473 };
            const bound = intersect(least, approaching(0, 1, u, highest));
            return primitive(centered(Ci, u, at(slope, 0), bound), slope);
        }
        case 'Ei': {
            const slope = overArgument(exponentialJet(u, length), u);
            const isMonotone = u.low >= 0 || u.high <= 0;
            const f = (x: number): number =>
                x === 0 ? -Infinity : x === -Infinity ? 0 : x === Infinity ? Infinity : Ei(x);
            const monotone = u.low >= 0 ? rising : falling;
            const value = isMonotone ? monotone(f, u, isZeroPoint, SPECIAL_ULPS) : WHOLE;
            return primitive(u.low >= 0 ? withRounding(value) : value, slope);
        }
    }
}

// --- Auswertung eines Terms ----------------------------------------------------------------------

/** Binomialkoeffizient für kleine Zahlen; alle Zwischenergebnisse sind ganz. */
function binomialOf(n: number, k: number): number {
    let result = 1;
    for (let index = 1; index <= k; index += 1) result = (result * (n - index + 1)) / index;
    return result;
}

/** Der Term ist auf dem ganzen Intervall nicht erklärt. */
class NowhereDefined extends Error {}

type Step = (known: readonly Jet[], x: Range, length: number) => Jet;

/** Übersetzter Term; gleiche Teile werden je Auswertung nur einmal berechnet. */
export class RangeProgram {
    readonly #steps: Step[] = [];
    readonly #indices = new Map<string, number>();
    readonly #rules = new Map<string, PowerRule>();
    /** Zweite Rechnung für Teile außerhalb des Zahlenbereichs, für jede Auswertung neu */
    #scaled: ScaledJets | null = null;
    #isTotal = true;

    constructor(term: Term) {
        this.#compile(term);
    }

    /** Ob der Term bei der letzten Auswertung auf dem ganzen Intervall sicher erklärt war */
    get isTotal(): boolean {
        return this.#isTotal;
    }

    /** Koeffizienten bis zur angegebenen Ordnung; `null`, wo der Term nirgends erklärt ist */
    evaluate(x: Range, order: number): Jet | null {
        this.#isTotal = true;
        this.#scaled = null;
        const known: Jet[] = [];
        try {
            for (const step of this.#steps) known.push(step(known, x, order + 1));
        } catch (error) {
            if (!(error instanceof NowhereDefined)) throw error;
            this.#isTotal = false;
            return null;
        }
        return known.at(-1) ?? null;
    }

    /**
     * Engere Bereiche für f, f′ und f″/2 auf einem kurzen Intervall: Statt jeden Teilterm für sich
     * abzuschätzen, wird f um die Mitte entwickelt. Dabei hebt sich auf, was sich in f aufhebt, und
     * nur das Restglied braucht den Bereich über das ganze Intervall. `null`, wo f nicht überall
     * erklärt ist.
     */
    expand(x: Range): readonly [Range, Range, Range] | null {
        if (!Number.isFinite(x.high - x.low)) return null;
        const middle = x.low + (x.high - x.low) / 2;
        const center = this.evaluate(pointRange(middle), EXPANSION_ORDER - 1);
        const whole = this.evaluate(x, EXPANSION_ORDER);
        if (center === null || whole === null || !this.#isTotal) return null;
        const step = outward(x.low - middle, x.high - middle);
        const derivative = (order: number): Range => {
            // Koeffizienten der Ableitung: C(k, order)·c_k
            let binomial = binomialOf(EXPANSION_ORDER, order);
            let total = multiply(pointRange(binomial), at(whole, EXPANSION_ORDER));
            for (let k = EXPANSION_ORDER - 1; k >= order; k -= 1) {
                binomial = binomialOf(k, order);
                const coefficient = multiply(pointRange(binomial), at(center, k));
                total = add(multiply(total, step), coefficient);
            }
            return intersect(at(whole, order), total);
        };
        return [derivative(0), derivative(1), derivative(2)];
    }

    #compile(term: Term): number {
        const present = this.#indices.get(term.key);
        if (present !== undefined) return present;
        const step = isFar(term) ? this.#farStepOf(term) : this.#stepOf(term);
        this.#steps.push(step);
        const index = this.#steps.length - 1;
        this.#indices.set(term.key, index);
        return index;
    }

    #stepOf(term: Term): Step {
        if (term.isConstant) {
            const value = enclosureOf(term);
            return (_, __, length) => {
                // Ohne bekannten Wert ist auch offen, ob es einen gibt.
                if (value === null) this.#isTotal = false;
                return constantJet(value ?? WHOLE, length);
            };
        }
        if (term.type === 'power') return this.#power(term.base, term.exponent, term);
        const parts = childrenOf(term).map((part) => this.#compile(part));
        const jets = (known: readonly Jet[]): Jet[] => parts.map((index) => known[index] ?? []);
        switch (term.type) {
            case 'sum':
                return (known, _, length) =>
                    jets(known).reduce((a, b) => buildJet(length, (k) => add(at(a, k), at(b, k))));
            case 'product': {
                const bounds = term.factors.flatMap((factor) =>
                    isFunction(factor, 'ln') ? this.#dampedLogarithm(term, factor) : [],
                );
                return (known) => {
                    const [value = ZERO, ...others] = jets(known).reduce(multiplyJets);
                    const narrow = bounds.reduce((range, of) => intersect(range, of(known)), value);
                    return [narrow, ...others];
                };
            }
            case 'function':
                return (known, _, length) => {
                    const [inner = []] = jets(known);
                    const u = this.#restrict(term.name, at(inner, 0));
                    return compose(functionJet(term.name, u, length), inner);
                };
            case 'variable':
            case 'number':
            case 'constant':
                return (_, x, length) =>
                    buildJet(length, (k) => (k === 0 ? x : k === 1 ? ONE : ZERO));
        }
    }

    /** Rechnet noch einmal mit eigenen Zweierexponenten, wo etwas den Zahlenbereich verlässt. */
    #farStepOf(term: Term): Step {
        const step = this.#stepOf(term);
        return (known, x, length) => {
            const jet = step(known, x, length);
            const second = (this.#scaled ??= this.#scaledJets(known, length));
            if (isInRange(jet) && second.isSafe(term)) return jet;
            return [second.evaluate(term), second.evaluateLeast(term)]
                .filter((scaled) => scaled !== null)
                .reduce(intersectJets, jet);
        };
    }

    #scaledJets(known: readonly Jet[], length: number): ScaledJets {
        return new ScaledJets({
            add: (a, b) => buildJet(length, (k) => add(at(a, k), at(b, k))),
            constant: (value) => constantJet(value, length),
            evaluate: (term) =>
                known[this.#indices.get(term.key) ?? -1] ?? constantJet(WHOLE, length),
            multiply: multiplyJets,
            raise: (u, exponent) => {
                // Ob die Potenz überall erklärt ist, hat schon die erste Rechnung geprüft. War die
                // Basis dort untergelaufen, zeigt sich aber erst hier, dass sie negativ ist.
                if (exponent.d !== 1n && at(u, 0).high < 0) throw new NowhereDefined();
                return compose(powerJet(at(u, 0), this.#ruleOf(exponent), length), u);
            },
        });
    }

    #ruleOf(exponent: Rational): PowerRule {
        const key = `${exponent.n}/${exponent.d}`;
        const rule = this.#rules.get(key) ?? rationalRule(exponent);
        this.#rules.set(key, rule);
        return rule;
    }

    /**
     * uᵖ·ln u geht mit u gegen 0, obwohl der Logarithmus allein unbeschränkt ist. Das übersieht das
     * Produkt der einzelnen Bereiche; hier wird es für alle Faktoren zugleich abgeschätzt. In
     * (x − 1)·ln(3x − 3) steht vor dem Logarithmus nur ein Teil seines Arguments: Mit v = c·u ist
     * uᵖ·ln v = c⁻ᵖ·vᵖ·ln v.
     */
    #dampedLogarithm(
        term: ProductTerm,
        logarithm: FunctionTerm,
    ): readonly ((known: readonly Jet[]) => Range)[] {
        const { argument } = logarithm;
        const content =
            argument.type === 'sum' ? contentOf(argument) : splitCoefficient(argument)[0];
        const primitive = quotient(argument, number(content));
        const damping = term.factors.find((factor) => {
            const [base, exponent] = splitPower(factor);
            if (!isNumber(exponent) || exponent.value.n <= 0n) return false;
            const isScaled = base.key === primitive.key && (content.n > 0n || isInteger(exponent));
            return isScaled || base.key === argument.key;
        });
        if (damping === undefined) return [];
        const [base, exponent] = splitPower(damping);
        const v = this.#compile(argument);
        if (!isNumber(exponent)) return [];
        const degree = exponentOf(exponent.value);
        const isWhole = base.key === argument.key;
        const scale = isWhole ? [] : [power(number(content), negateTerm(exponent))];
        const others = [
            ...term.factors.filter((factor) => factor !== damping && factor !== logarithm),
            ...scale,
        ].map((factor) => this.#compile(factor));
        return [
            (known) =>
                others
                    .map((index) => at(known[index] ?? [], 0))
                    .reduce(multiply, dampedLogarithm(at(known[v] ?? [], 0), degree)),
        ];
    }

    #power(base: Term, exponent: Term, term: Term): Step {
        if (isExponential(term)) {
            const inner = this.#compile(exponent);
            return (known, _, length) => {
                const u = known[inner] ?? [];
                return compose(exponentialJet(at(u, 0), length), u);
            };
        }
        if (exponent.isConstant) {
            const inner = this.#compile(base);
            const rule = isNumber(exponent)
                ? rationalRule(exponent.value)
                : irrationalRule(exponent);
            return (known, _, length) => {
                const jet = known[inner] ?? [];
                const u = this.#restrictBase(at(jet, 0), rule(0).exponent);
                return compose(powerJet(u, rule, length), jet);
            };
        }
        // uᵛ = e^(v·ln u) ist nur für positive u erklärt.
        const [u, v] = [this.#compile(base), this.#compile(exponent)];
        return (known, _, length) => {
            const [inner, factor] = [known[u] ?? [], known[v] ?? []];
            const positive = this.#restrict('ln', at(inner, 0));
            const jet = multiplyJets(factor, compose(logarithmJet(positive, length), inner));
            return compose(exponentialJet(at(jet, 0), length), jet);
        };
    }

    /** Schränkt das Argument auf den Definitionsbereich der Funktion ein. */
    #restrict(name: FunctionName, u: Range): Range {
        if (name === 'tan' && hasPole(u)) this.#isTotal = false;
        if (name === 'Ei' && contains(u, 0)) {
            if (isPoint(u, 0)) throw new NowhereDefined();
            this.#isTotal = false;
        }
        const domain = DOMAINS[name];
        if (domain === undefined) return u;
        const isOpen = isOpenDomain(name);
        if (u.high < domain.low || u.low > domain.high || (isOpen && u.high <= 0)) {
            throw new NowhereDefined();
        }
        if (u.low < domain.low || u.high > domain.high || (isOpen && u.low <= 0)) {
            this.#isTotal = false;
        }
        return { low: Math.max(domain.low, u.low), high: Math.min(domain.high, u.high) };
    }

    #restrictBase(u: Range, { sign, isEven }: Exponent): Range {
        if (sign === -1 && isPoint(u, 0)) throw new NowhereDefined();
        if ((sign === -1 || sign === null) && contains(u, 0)) this.#isTotal = false;
        if (isEven !== null) return u;
        if (u.high < 0 || (sign === -1 && u.high <= 0)) throw new NowhereDefined();
        if (u.low < 0) this.#isTotal = false;
        return { low: Math.max(0, u.low), high: u.high };
    }
}

/** Wertebereich auf dem Intervall, in Teilen berechnet und damit enger als in einem Zug */
export function rangeOver(term: Term, { from, to }: { from: number; to: number }): Range {
    const program = new RangeProgram(term);
    const parts = Number.isFinite(to - from) ? 64 : 1;
    let result: Range | null = null;
    for (let index = 0; index < parts; index += 1) {
        const x =
            parts === 1
                ? { low: from, high: to }
                : {
                      low: from + ((to - from) * index) / parts,
                      high: index + 1 === parts ? to : from + ((to - from) * (index + 1)) / parts,
                  };
        const value = program.evaluate(x, 0)?.[0];
        if (value === undefined) continue;
        result =
            result === null
                ? value
                : {
                      low: Math.min(result.low, value.low),
                      high: Math.max(result.high, value.high),
                  };
    }
    return result ?? ZERO;
}
