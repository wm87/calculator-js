import { boundsOf } from '../exact/bounds.ts';
import { rational, toNumber } from '../exact/rational.ts';
import { isFar, isInRange, ScaledJets } from './scaled-jets.ts';
import { toExtendedFunction } from './numeric.ts';
import { enclosureOf } from './precise.ts';
import {
    buildJet,
    contains,
    exponentOf,
    intersectJets,
    irrationalExponentOf,
    pointRange,
    powerRange,
    type Exponent,
    type Range,
} from './range.ts';
import {
    constantValue,
    isInteger,
    isNumber,
    number,
    subtermsOf,
    type FunctionName,
    type NumberTerm,
    type Term,
} from './term.ts';

/**
 * Bewiesene Einschließung bestimmter Integrale. Auf jedem Teilintervall wird der Integrand in eine
 * Taylorreihe mit Intervallkoeffizienten entwickelt; das Restglied ist dabei streng abgeschätzt.
 * Alle Rundungen gehen nach außen. Vorausgesetzt wird nur, dass die Grundfunktionen des Browsers
 * auf wenige Einheiten der letzten Stelle genau sind.
 */

export type { Range };

/** Ordnung des Restglieds; gerade, damit (x − m)ᴺ das Vorzeichen nicht wechselt */
const ORDER = 18;
/** Obergrenze für Abschnitte mal Teilterme; das sind höchstens einige Zehntelsekunden. */
const MAX_WORK = 16_000;
/** Angestrebte Breite der Einschließung, relativ zur Summe der Beträge */
const TARGET_WIDTH = 2e-14;
/** Für eine Aussage, die ohnehin nur die Größenordnung nennt */
const COARSE_PANELS = 64;
/** Bei mehr Abschnitten genügt eine entsprechend gröbere Vorgabe. */
const FINE_PANELS = 100;
/** Genügt, wenn das Integral selbst null ist und die relative Vorgabe nicht erreichbar wäre */
const SMALLEST_WIDTH = 1e-290;
/** Darunter bestimmen Rundungsfehler die Breite, und Halbieren hilft nicht mehr. */
const ROUNDING_WIDTH = 1e-12;
/** Zuschlag für Grundfunktionen, in Einheiten der letzten Stelle */
const FUNCTION_ULPS = 8;
const UNIT_ROUNDOFF = 2 ** -52;

/** Der Term ist auf dem Intervall unbeschränkt, nur teilweise definiert oder nicht glatt. */
class NotEnclosable extends Error {}
/** Ein Teilterm ist auf dem ganzen Intervall nicht reell. */
class NowhereDefined extends Error {}
/** Wie `NowhereDefined`, mit dem Intervall, auf dem das bewiesen ist */
class UndefinedOver extends Error {
    readonly range: Range;

    constructor(range: Range) {
        super();
        this.range = range;
    }
}

const downBy = (value: number, ulps: number): number =>
    value - Math.abs(value) * UNIT_ROUNDOFF * ulps - Number.MIN_VALUE;
const upBy = (value: number, ulps: number): number =>
    value + Math.abs(value) * UNIT_ROUNDOFF * ulps + Number.MIN_VALUE;

const lowerBound = (value: number, ulps: number): number => {
    if (Object.is(value, 0)) return 0;
    return value === Infinity ? Number.MAX_VALUE : downBy(value, ulps);
};
const upperBound = (value: number, ulps: number): number => {
    if (Object.is(value, -0)) return 0;
    return value === -Infinity ? -Number.MAX_VALUE : upBy(value, ulps);
};

/**
 * Baut ein Intervall und rundet beide Enden nach außen. Eine positive Null kann nur aus einem Wert
 * ≥ 0 entstanden sein und ist deshalb schon eine untere Schranke, die negative eine obere. Bei
 * Überlauf ist das Intervall einseitig unendlich; 1/cosh(x) bleibt so auch für große x beschränkt.
 */
function outward(low: number, high: number, ulps = 1): Range {
    if (Number.isNaN(low) || Number.isNaN(high)) throw new NotEnclosable();
    return { low: lowerBound(low, ulps), high: upperBound(high, ulps) };
}

const ZERO_RANGE = pointRange(0);
const ONE_RANGE = pointRange(1);

const add = (a: Range, b: Range): Range =>
    a === ZERO_RANGE ? b : b === ZERO_RANGE ? a : outward(a.low + b.low, a.high + b.high);
const negate = ({ low, high }: Range): Range => ({ low: -high, high: -low });
const subtract = (a: Range, b: Range): Range => add(a, negate(b));

/** Unendliche Schranken sind selbst keine Werte, deshalb ist 0·∞ hier null. */
function times(a: number, b: number): number {
    const result = a * b;
    return Number.isNaN(result) ? Math.sign(a) * Math.sign(b) : result;
}

function multiply(a: Range, b: Range): Range {
    if (a === ZERO_RANGE || b === ZERO_RANGE) return ZERO_RANGE;
    const [p, q, r, s] = [
        times(a.low, b.low),
        times(a.low, b.high),
        times(a.high, b.low),
        times(a.high, b.high),
    ];
    return outward(Math.min(p, q, r, s), Math.max(p, q, r, s));
}

function divide(a: Range, b: Range): Range {
    if (contains(b, 0)) throw new NotEnclosable();
    return multiply(a, outward(1 / b.high, 1 / b.low));
}

const widthOf = ({ low, high }: Range): number => high - low;
const isBounded = (range: Range): boolean => Number.isFinite(widthOf(range));

/** Monotone Funktion auf einem Intervall */
const monotone = (f: (x: number) => number, { low, high }: Range): Range =>
    outward(f(low), f(high), FUNCTION_ULPS);

/** Sinus und Kosinus: Randwerte und die Extremstellen dazwischen */
function wave(f: (x: number) => number, peak: number, range: Range): Range {
    const { low, high } = range;
    if (high - low >= 2 * Math.PI) return { low: -1, high: 1 };
    const ends = [f(low), f(high)];
    // Ein kleiner Zuschlag stellt sicher, dass kein Extremum am Rand übersehen wird.
    const margin = 1e-12 * Math.max(1, Math.abs(low), Math.abs(high));
    const hits = (offset: number): boolean => {
        const k = Math.ceil((low - margin - offset) / (2 * Math.PI));
        return offset + 2 * Math.PI * k <= high + margin;
    };
    const top = hits(peak) ? 1 : Math.max(...ends);
    const bottom = hits(peak + Math.PI) ? -1 : Math.min(...ends);
    const { low: lower, high: upper } = outward(bottom, top, FUNCTION_ULPS);
    return { low: Math.max(-1, lower), high: Math.min(1, upper) };
}

// --- Taylorreihen mit Intervallkoeffizienten -----------------------------------------------------

/** Koeffizienten c₀ … c_N um den Mittelpunkt; `length` bestimmt die Ordnung. */
type Jet = readonly Range[];

const at = (jet: Jet, index: number): Range => jet[index] ?? ZERO_RANGE;

const constantJet = (value: Range, length: number): Jet =>
    buildJet(length, (index) => (index === 0 ? value : ZERO_RANGE));

/** Σ aⱼ·b_(k−j) für j von `from` bis `to` */
function convolve(a: Jet, b: Jet, k: number, from = 0, to = k): Range {
    let total = ZERO_RANGE;
    for (let j = from; j <= to; j += 1) total = add(total, multiply(at(a, j), at(b, k - j)));
    return total;
}

const multiplyJets = (a: Jet, b: Jet): Jet => buildJet(a.length, (k) => convolve(a, b, k));

function divideJets(a: Jet, b: Jet): Jet {
    return buildJet(a.length, (k, c) =>
        divide(subtract(at(a, k), convolve(c, b, k, 0, k - 1)), at(b, 0)),
    );
}

/** (1/k)·Σ j·uⱼ·v_(k−j), der gemeinsame Baustein der Rekursionen für e^u, sin u und cos u */
function chain(u: Jet, v: Jet, k: number): Range {
    let total = ZERO_RANGE;
    for (let j = 1; j <= k; j += 1) {
        total = add(total, multiply(pointRange(j), multiply(at(u, j), at(v, k - j))));
    }
    return divide(total, pointRange(k));
}

const exponentialJet = (u: Jet): Jet =>
    buildJet(u.length, (k, e) => (k === 0 ? monotone(Math.exp, at(u, 0)) : chain(u, e, k)));

function waveJets(u: Jet): { readonly sine: Jet; readonly cosine: Jet } {
    const sine: Range[] = [];
    const cosine: Range[] = [];
    for (let k = 0; k < u.length; k += 1) {
        if (k === 0) {
            sine.push(wave(Math.sin, Math.PI / 2, at(u, 0)));
            cosine.push(wave(Math.cos, 0, at(u, 0)));
            continue;
        }
        const [s, c] = [chain(u, cosine, k), negate(chain(u, sine, k))];
        sine.push(s);
        cosine.push(c);
    }
    return { sine, cosine };
}

/** Reihe von g(u) aus ihrem Anfangswert und der Reihe von g′(u) */
function integrateJet(start: Range, u: Jet, derivative: Jet): Jet {
    return buildJet(u.length, (k) => (k === 0 ? start : chain(u, derivative, k)));
}

/** 1/cosh² fällt zu beiden Seiten der Null und unterschreitet 0 nie, auch wo cosh überläuft. */
function squaredSecant({ low, high }: Range): Range {
    const [near, far] = [Math.max(0, low, -high), Math.max(-low, high)];
    const value = outward(Math.cosh(far) ** -2, Math.cosh(near) ** -2, 4 * FUNCTION_ULPS);
    return { low: Math.max(0, value.low), high: Math.min(1, value.high) };
}

/**
 * tanh′ = 1 − tanh². Als sinh/cosh ginge verloren, dass tanh steigt und zwischen −1 und 1 bleibt:
 * Auf [100; 1000] hätte 1 − tanh x keine untere Schranke.
 */
function hyperbolicTangentJet(u: Jet): Jet {
    const { low, high } = monotone(Math.tanh, at(u, 0));
    const tangent: Range[] = [{ low: Math.max(-1, low), high: Math.min(1, high) }];
    const slope: Range[] = [squaredSecant(at(u, 0))];
    for (let k = 1; k < u.length; k += 1) {
        tangent.push(chain(u, slope, k));
        slope.push(negate(convolve(tangent, tangent, k)));
    }
    return tangent;
}

function logarithmJet(u: Jet): Jet {
    const { low, high } = at(u, 0);
    if (high <= 0) throw new NowhereDefined();
    if (low <= 0) throw new NotEnclosable();
    const reciprocal = divideJets(constantJet(ONE_RANGE, u.length), u);
    return integrateJet(monotone(Math.log, { low, high }), u, reciprocal);
}

/** Ob die Werte bis auf wenige Stellen gleich sind, wie bei der Entwicklung um einen Punkt */
const isNarrow = ({ low, high }: Range): boolean =>
    high - low <= 1e-6 * Math.min(Math.abs(low), Math.abs(high));

function integerPowerJet(u: Jet, exponent: number): Jet {
    if (exponent < 0) {
        const one = constantJet(ONE_RANGE, u.length);
        // 1/uⁿ rundet am wenigsten. Reicht uⁿ aber weit, schaukelt sich die Division auf.
        return isNarrow(at(u, 0))
            ? divideJets(one, integerPowerJet(u, -exponent))
            : integerPowerJet(divideJets(one, u), -exponent);
    }
    let result = constantJet(ONE_RANGE, u.length);
    let square = u;
    for (let rest = exponent; rest > 0; rest = Math.floor(rest / 2)) {
        if (rest % 2 === 1) result = multiplyJets(result, square);
        if (rest > 1) square = multiplyJets(square, square);
    }
    if (exponent % 2 !== 0 || result.length === 0) return result;
    // Gerade Potenzen sind nicht negativ; das nutzt die Intervallrechnung sonst nicht aus.
    const [first = ZERO_RANGE, ...others] = result;
    return [{ low: Math.max(0, first.low), high: first.high }, ...others];
}

/** u^r für nicht ganzes r über die Differentialgleichung u·v′ = r·u′·v */
function realPowerJet(u: Jet, exponent: Exponent): Jet {
    const base = at(u, 0);
    // Auch das ganze Intervall ist nur eine Einschließung: Enthält sie die Null, ist nichts bewiesen.
    if (base.high < 0 || (base.high === 0 && exponent.sign === -1)) throw new NowhereDefined();
    const isOnlyValue = u.length === 1 && exponent.sign === 1;
    if (base.low <= 0 && !isOnlyValue) throw new NotEnclosable();
    return buildJet(u.length, (k, v) => {
        if (k === 0) return powerRange(base, exponent);
        let total = ZERO_RANGE;
        for (let j = 1; j <= k; j += 1) {
            const factor = add(multiply(pointRange(j), exponent.bounds), pointRange(j - k));
            total = add(total, multiply(factor, multiply(at(u, j), at(v, k - j))));
        }
        return divide(total, multiply(pointRange(k), base));
    });
}

const RECIPROCAL_ROOT = exponentOf(rational(-1n, 2n));

function numberPowerJet(u: Jet, { value }: NumberTerm): Jet {
    const degree = toNumber(value);
    if (value.d !== 1n) return realPowerJet(u, exponentOf(value));
    // Gerundet wäre ungewiss, ob der Exponent gerade ist, und das Quadrieren fände ab 2¹⁰²⁴ kein Ende.
    if (!Number.isSafeInteger(degree)) throw new NotEnclosable();
    return integerPowerJet(u, degree);
}

function absoluteJet(u: Jet): Jet {
    const { low, high } = at(u, 0);
    if (low >= 0) return u;
    if (high <= 0) return u.map(negate);
    if (u.length > 1) throw new NotEnclosable();
    return [{ low: 0, high: Math.max(-low, high) }];
}

/** Ergebnis der Rechnung; `null`, wo sie versagt */
function attempt(compute: () => Jet | null): Jet | null {
    try {
        return compute();
    } catch (error) {
        if (error instanceof NotEnclosable) return null;
        throw error;
    }
}

class JetEvaluator {
    readonly #x: Range;
    readonly #step: Range;
    readonly #length: number;
    readonly #known = new Map<string, Jet>();
    /** Zweite Rechnung für Teile außerhalb des Zahlenbereichs */
    #scaled: ScaledJets | null = null;

    constructor(x: Range, order: number, step: Range = ONE_RANGE) {
        this.#x = x;
        this.#step = step;
        this.#length = order + 1;
    }

    evaluate(term: Term): Jet {
        const known = this.#known.get(term.key);
        if (known !== undefined) return known;
        const jet = isFar(term) ? this.#computeFar(term) : this.#compute(term);
        this.#known.set(term.key, jet);
        return jet;
    }

    /** Wie `#compute`, auch wenn dabei etwas den Zahlenbereich verlässt */
    #computeFar(term: Term): Jet {
        const second = (this.#scaled ??= this.#scaledJets());
        const isSafe = second.isSafe(term);
        const plain = isSafe ? attempt(() => this.#compute(term)) : null;
        if (plain !== null && isInRange(plain)) return plain;
        const scaled = attempt(() => second.evaluate(term));
        // Reicht ein Bereich über viele Größenordnungen, läuft sein Ende nahe 0 auch dort unter.
        if (scaled !== null && !contains(at(scaled, 0), 0)) return scaled;
        const jet = isSafe ? plain : attempt(() => this.#compute(term));
        if (jet !== null && scaled !== null) return intersectJets(jet, scaled);
        const result = jet ?? scaled;
        if (result === null) throw new NotEnclosable();
        return result;
    }

    #scaledJets(): ScaledJets {
        return new ScaledJets({
            add: (a, b) => this.#add(a, b),
            constant: (value) => constantJet(value, this.#length),
            evaluate: (term) => this.evaluate(term),
            multiply: multiplyJets,
            raise: (u, exponent) => numberPowerJet(u, number(exponent)),
        });
    }

    #add(a: Jet, b: Jet): Jet {
        return buildJet(this.#length, (k) => add(at(a, k), at(b, k)));
    }

    #compute(term: Term): Jet {
        const bounds = term.isConstant ? enclosureOf(term) : null;
        if (bounds !== null) return constantJet(bounds, this.#length);
        switch (term.type) {
            case 'number':
                return constantJet(boundsOf(term.value), this.#length);
            case 'constant': {
                const value = constantValue(term);
                return constantJet(outward(value, value), this.#length);
            }
            case 'variable':
                return buildJet(this.#length, (index) =>
                    index === 0 ? this.#x : index === 1 ? this.#step : ZERO_RANGE,
                );
            case 'sum':
                return term.terms
                    .map((part) => this.evaluate(part))
                    .reduce((a, b) => this.#add(a, b));
            case 'product':
                return term.factors.map((part) => this.evaluate(part)).reduce(multiplyJets);
            case 'power':
                return this.#power(term.base, term.exponent);
            case 'function':
                return this.#function(term.name, this.evaluate(term.argument));
        }
    }

    #power(base: Term, exponent: Term): Jet {
        if (base.type === 'constant' && base.name === 'e') {
            return exponentialJet(this.evaluate(exponent));
        }
        const u = this.evaluate(base);
        if (isNumber(exponent)) return numberPowerJet(u, exponent);
        if (exponent.isConstant) return realPowerJet(u, irrationalExponentOf(exponent));
        return exponentialJet(multiplyJets(this.evaluate(exponent), logarithmJet(u)));
    }

    #function(name: FunctionName, u: Jet): Jet {
        const one = constantJet(ONE_RANGE, this.#length);
        const range = at(u, 0);
        switch (name) {
            case 'abs':
                return absoluteJet(u);
            case 'ln':
                return logarithmJet(u);
            case 'sin':
                return waveJets(u).sine;
            case 'cos':
                return waveJets(u).cosine;
            case 'tan': {
                const { sine, cosine } = waveJets(u);
                return divideJets(sine, cosine);
            }
            case 'tanh':
                return hyperbolicTangentJet(u);
            case 'sinh':
            case 'cosh': {
                const rising = exponentialJet(u);
                const falling = exponentialJet(u.map(negate));
                const combine = (sign: Range): Jet =>
                    buildJet(this.#length, (k) =>
                        multiply(
                            pointRange(0.5),
                            add(at(rising, k), multiply(sign, at(falling, k))),
                        ),
                    );
                if (name === 'sinh') return combine(pointRange(-1));
                // Über null hinweg ginge in der Summe verloren, dass cosh nie unter 1 liegt.
                return combine(ONE_RANGE).map((range, k) =>
                    k === 0 ? { low: Math.max(1, range.low), high: range.high } : range,
                );
            }
            case 'atan': {
                const square = integerPowerJet(u, 2);
                const slope = divideJets(
                    one,
                    buildJet(this.#length, (k) => add(at(one, k), at(square, k))),
                );
                return integrateJet(monotone(Math.atan, range), u, slope);
            }
            case 'asin':
            case 'acos': {
                if (range.low > 1 || range.high < -1) throw new NowhereDefined();
                // Außerhalb von [−1, 1] ist die Funktion nicht erklärt, der Überstand entfällt.
                const [low, high] = [Math.max(-1, range.low), Math.min(1, range.high)];
                const start =
                    name === 'asin'
                        ? monotone(Math.asin, { low, high })
                        : outward(Math.acos(high), Math.acos(low), FUNCTION_ULPS);
                if (this.#length === 1) return [start];
                if (range.low <= -1 || range.high >= 1) throw new NotEnclosable();
                const square = integerPowerJet(u, 2);
                const inside = buildJet(this.#length, (k) => subtract(at(one, k), at(square, k)));
                const slope = realPowerJet(inside, RECIPROCAL_ROOT);
                return integrateJet(start, u, name === 'asin' ? slope : slope.map(negate));
            }
            case 'C':
            case 'Ci':
            case 'Ei':
            case 'S':
            case 'Si':
            case 'erf':
            case 'erfi':
                throw new NotEnclosable();
        }
    }
}

/** Entwickelt den Term in t um jede Stelle x + step·t des Intervalls. */
function expandOver(term: Term, x: Range, order: number, step?: Range): Jet {
    try {
        return new JetEvaluator(x, order, step).evaluate(term);
    } catch (error) {
        if (error instanceof NowhereDefined) throw new UndefinedOver(x);
        throw error;
    }
}

/** Wertebereich des Terms auf dem Intervall */
const rangeOver = (term: Term, x: Range): Range => at(expandOver(term, x, 0), 0);

/** Einschließung eines konstanten Terms */
export const encloseConstant = (term: Term): Range | null => encloseValues(term, 0, 0);

/** Einschließung aller Werte auf [from, to]; `null` an Polen und wo der Term nicht reell ist */
export function encloseValues(term: Term, from: number, to: number): Range | null {
    const range = boundsOver(term, { low: from, high: to });
    return range !== null && isBounded(range) ? range : null;
}

/** Schranken für alle Werte auf dem Intervall, auch unendliche; `null`, wo die Rechnung versagt */
export function boundsOver(term: Term, x: Range): Range | null {
    try {
        return rangeOver(term, x);
    } catch (error) {
        if (error instanceof NotEnclosable || error instanceof UndefinedOver) return null;
        throw error;
    }
}

interface Panel {
    readonly from: number;
    readonly to: number;
    /** `null`, solange keine Einschließung gelingt */
    readonly value: Range | null;
    /** Ob der Wert aus der Taylorreihe stammt; ihr Restglied schrumpft beim Halbieren schnell. */
    readonly isSmooth: boolean;
    /** Ob Halbieren nichts mehr bringt */
    readonly isFinished: boolean;
}

/**
 * Integral über [from, to] aus der Taylorreihe um den Mittelpunkt mit Restglied. Mit x = m + r·t
 * bleiben alle Koeffizienten auch dann im Zahlenbereich, wenn das Intervall winzig ist.
 */
function integrateSmoothPanel(term: Term, from: number, to: number): Range {
    const middle = from + 0.5 * (to - from);
    const [left, right] = [middle - from, to - middle];
    const radius = upBy(Math.max(left, right), 1);
    // Der gerundete Mittelpunkt liegt nicht genau in der Mitte: t reicht von −q bis 1 oder umgekehrt.
    const shorter = Math.max(0, downBy(downBy(Math.min(left, right), 1) / radius, 1));
    const reach: Range = { low: shorter, high: 1 };
    const center = expandOver(term, pointRange(middle), ORDER - 1, pointRange(radius));
    const whole = expandOver(term, { low: from, high: to }, ORDER, pointRange(radius));
    let total = ZERO_RANGE;
    let power = reach;
    for (let k = 0; k <= ORDER; k += 1) {
        const coefficient = divide(k === ORDER ? at(whole, k) : at(center, k), pointRange(k + 1));
        const rest = upBy(1 - power.low, 1);
        // Ungerade Potenzen von t heben sich bis auf diesen Rest auf.
        const weight = k % 2 === 0 ? multiply(pointRange(2), power) : { low: -rest, high: rest };
        total = add(total, multiply(weight, coefficient));
        power = multiply(power, reach);
    }
    return multiply(total, pointRange(radius));
}

function integratePanel(term: Term, from: number, to: number): Panel {
    const width = outward(to - from, to - from);
    let coarse: Range | null = null;
    try {
        const range = multiply(width, rangeOver(term, { low: from, high: to }));
        if (isBounded(range)) coarse = range;
        const smooth = integrateSmoothPanel(term, from, to);
        if (widthOf(smooth) < (coarse === null ? Infinity : widthOf(coarse))) {
            return { from, to, value: smooth, isSmooth: true, isFinished: false };
        }
    } catch (error) {
        if (!(error instanceof NotEnclosable)) throw error;
    }
    return { from, to, value: coarse, isSmooth: false, isFinished: false };
}

export type EnclosureResult =
    | {
          readonly type: 'enclosed';
          readonly range: Range;
          /** Obere Schranke für ∫ |f|, der Maßstab für die Breite */
          readonly size: number;
      }
    /** Auf dem Teilintervall ist der Integrand nicht reell. */
    | { readonly type: 'undefined'; readonly from: number; readonly to: number }
    /** Nahe dieser Stelle gelingt keine Einschließung. */
    | { readonly type: 'failed'; readonly at: number };

const widthOfPanel = ({ value }: Panel): number => (value === null ? Infinity : widthOf(value));
const sizeOfPanel = ({ value }: Panel): number =>
    value === null ? 0 : Math.max(-value.low, value.high);

const MAX_RATIO = 1000;

/** Ob ein Abschnitt neben einer Singularität über viele Größenordnungen reicht */
const isStretched = ({ from, to, isSmooth }: Panel): boolean =>
    !isSmooth && from * Math.sign(to) > 0 && Math.max(from / to, to / from) > MAX_RATIO;

/** Halbiert einen Abschnitt; `null`, wenn er sich auch winzig klein nicht einschließen lässt. */
function halvePanel(term: Term, panel: Panel, size: number, total: number): Panel[] | null {
    const { from, to, value } = panel;
    const middle = isStretched(panel)
        ? Math.sign(from) * Math.sqrt(Math.abs(from)) * Math.sqrt(Math.abs(to))
        : from + 0.5 * (to - from);
    // Neben einer Singularität zählt der Abstand zu ihr, nicht die Länge des ganzen Intervalls.
    const scale = value === null ? Math.max(total, Math.abs(middle)) : Math.abs(middle);
    if (to - from < 1e-13 * scale || middle <= from || middle >= to) {
        return value === null ? null : [{ ...panel, isFinished: true }];
    }
    const halves = [integratePanel(term, from, middle), integratePanel(term, middle, to)];
    const gained = halves.reduce((sum, half) => sum + widthOfPanel(half), 0);
    const isRounding =
        value !== null &&
        !isStretched(panel) &&
        (panel.isSmooth || widthOf(value) <= ROUNDING_WIDTH * Math.max(size, Number.MIN_VALUE));
    return isRounding && gained > 0.8 * widthOfPanel(panel)
        ? [{ ...panel, isFinished: true }]
        : halves;
}

/** Rechenaufwand des Terms: grob die Zahl der Produkte und Funktionsaufrufe */
export function complexityOf(term: Term): number {
    const parts = new Map(subtermsOf(term).map((part) => [part.key, part]));
    return [...parts.values()].reduce((total, part) => {
        switch (part.type) {
            case 'product':
                return total + part.factors.length - 1;
            case 'power': {
                const count = isInteger(part.exponent)
                    ? Math.abs(toNumber(part.exponent.value))
                    : 1;
                return total + 1 + (Number.isSafeInteger(count) ? 2 * Math.log2(count || 1) : 0);
            }
            case 'function':
                return total + 1;
            default:
                return total;
        }
    }, 1);
}

/** Ob ein Wert über 10³⁰⁸ liegt; dann hätte auch nach jedem Halbieren ein Abschnitt keine Schranke. */
function exceedsFloats(term: Term, from: number, to: number): boolean {
    const f = toExtendedFunction(term, 'quick');
    return [from, from + (to - from) / 2, to].some((x) => Math.abs(f(x)) === Infinity);
}

/**
 * Schließt ∫ f dx von a bis b (a < b) ein. Der Integrand muss zwischen den Grenzen überall reell
 * sein; das stellt die Untersuchung seiner Randpunkte vorher sicher. Die ungenauesten Abschnitte
 * werden halbiert, bis die Einschließung so schmal ist, wie es die Gleitkommarechnung zulässt.
 * `hints` sind Stellen, an denen sich ein Schnitt lohnt, etwa Knicke. `waves` ist die ungefähre Zahl
 * der Schwingungen; reicht der Aufwand nicht für jede einzelne, bleibt es bei einer groben Aussage.
 */
export function encloseIntegral(
    term: Term,
    a: Term,
    b: Term,
    { hints = [], waves = 0 }: { readonly hints?: readonly number[]; readonly waves?: number } = {},
): EnclosureResult {
    const [start, end] = [encloseConstant(a), encloseConstant(b)];
    if (start === null || end === null || !(start.high < end.low)) {
        return { type: 'failed', at: constantValue(a) };
    }
    if (exceedsFloats(term, start.high, end.low)) return { type: 'failed', at: start.high };
    try {
        // Schmale Streifen, falls sich die Grenzen nicht genau darstellen lassen, etwa π
        const edges = [start, end]
            .filter((edge) => edge.low < edge.high)
            .map((edge) =>
                multiply({ low: 0, high: upBy(widthOf(edge), 1) }, rangeOver(term, edge)),
            );
        const affordable = Math.ceil(MAX_WORK / complexityOf(term));
        const maxPanels = waves > affordable ? COARSE_PANELS : affordable;
        const inner = hints.filter((hint) => start.high < hint && hint < end.low);
        const cuts = [start.high, ...(inner.length < maxPanels / 2 ? inner : []), end.low];
        const panels = refinePanels(
            term,
            cuts.slice(1).map((to, index) => integratePanel(term, cuts[index] ?? to, to)),
            maxPanels,
        );
        const unknown = panels.find(({ value }) => value === null);
        if (unknown !== undefined) return { type: 'failed', at: unknown.from };
        const range = [...edges, ...panels.map(({ value }) => value ?? ZERO_RANGE)].reduce(
            add,
            ZERO_RANGE,
        );
        if (!isBounded(range)) return { type: 'failed', at: start.high };
        const size = panels.reduce((sum, panel) => sum + sizeOfPanel(panel), 0);
        return { type: 'enclosed', range, size };
    } catch (error) {
        if (error instanceof UndefinedOver) {
            return { type: 'undefined', from: error.range.low, to: error.range.high };
        }
        if (error instanceof NotEnclosable) return { type: 'failed', at: start.high };
        throw error;
    }
}

function refinePanels(term: Term, initial: readonly Panel[], maxPanels: number): readonly Panel[] {
    const total = (initial.at(-1)?.to ?? 0) - (initial[0]?.from ?? 0);
    let panels = initial;
    let remaining = maxPanels - initial.length;
    for (;;) {
        const size = panels.reduce((sum, panel) => sum + sizeOfPanel(panel), 0);
        const open = panels.filter(({ isFinished }) => !isFinished);
        const width = open.reduce((sum, panel) => sum + widthOfPanel(panel), 0);
        const target = TARGET_WIDTH * size * Math.max(1, panels.length / FINE_PANELS);
        if (width <= target + SMALLEST_WIDTH || remaining < 2) return panels;
        const widest = open.reduce((most, panel) => Math.max(most, widthOfPanel(panel)), 0);
        const share = Math.max(0.1 * widest, target / (2 * open.length));
        const next: Panel[] = [];
        for (const panel of panels) {
            if (panel.isFinished || widthOfPanel(panel) < share || remaining < 2) {
                next.push(panel);
                continue;
            }
            const halves = halvePanel(term, panel, size, total);
            if (halves === null) return [panel];
            remaining -= 2;
            next.push(...halves);
        }
        panels = next;
    }
}
