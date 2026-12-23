import { toNumber } from '../exact/rational.ts';
import { constantValue, isInteger, isNumber, type FunctionName, type Term } from './term.ts';

/**
 * Bewiesene Einschließung bestimmter Integrale. Auf jedem Teilintervall wird der Integrand in eine
 * Taylorreihe mit Intervallkoeffizienten entwickelt; das Restglied ist dabei streng abgeschätzt.
 * Alle Rundungen gehen nach außen. Vorausgesetzt wird nur, dass die Grundfunktionen des Browsers
 * auf wenige Einheiten der letzten Stelle genau sind.
 */

export interface Range {
    readonly low: number;
    readonly high: number;
}

/** Ordnung des Restglieds; gerade, damit (x − m)ᴺ das Vorzeichen nicht wechselt */
const ORDER = 18;
const MAX_PANELS = 1200;
/** Angestrebte Breite der Einschließung, relativ zur Summe der Beträge */
const TARGET_WIDTH = 2e-14;
/** Genügt, wenn das Integral selbst null ist und die relative Vorgabe nicht erreichbar wäre */
const SMALLEST_WIDTH = 1e-290;
/** Darunter bestimmen Rundungsfehler die Breite, und Halbieren hilft nicht mehr. */
const ROUNDING_WIDTH = 1e-12;
/** So weit darf ein Radikand durch Rundung scheinbar negativ werden. */
const DOMAIN_MARGIN = 1e-12;
/** Zuschlag für Grundfunktionen, in Einheiten der letzten Stelle */
const FUNCTION_ULPS = 8;
const UNIT_ROUNDOFF = 2 ** -52;

/** Der Term ist auf dem Intervall unbeschränkt, nur teilweise definiert oder nicht glatt. */
class NotEnclosable extends Error {}
/** Der Term ist auf dem ganzen Intervall nicht reell. */
class NowhereDefined extends Error {}

const downBy = (value: number, ulps: number): number =>
    value - Math.abs(value) * UNIT_ROUNDOFF * ulps - Number.MIN_VALUE;
const upBy = (value: number, ulps: number): number =>
    value + Math.abs(value) * UNIT_ROUNDOFF * ulps + Number.MIN_VALUE;

/** Baut ein Intervall und rundet beide Enden nach außen. */
function outward(low: number, high: number, ulps = 1): Range {
    if (!(Number.isFinite(low) && Number.isFinite(high))) throw new NotEnclosable();
    return { low: downBy(low, ulps), high: upBy(high, ulps) };
}

const point = (value: number): Range => ({ low: value, high: value });
const ZERO_RANGE = point(0);
const ONE_RANGE = point(1);

const add = (a: Range, b: Range): Range =>
    a === ZERO_RANGE ? b : b === ZERO_RANGE ? a : outward(a.low + b.low, a.high + b.high);
const negate = ({ low, high }: Range): Range => ({ low: -high, high: -low });
const subtract = (a: Range, b: Range): Range => add(a, negate(b));

function multiply(a: Range, b: Range): Range {
    if (a === ZERO_RANGE || b === ZERO_RANGE) return ZERO_RANGE;
    const [p, q, r, s] = [a.low * b.low, a.low * b.high, a.high * b.low, a.high * b.high];
    return outward(Math.min(p, q, r, s), Math.max(p, q, r, s));
}

const contains = ({ low, high }: Range, value: number): boolean => low <= value && value <= high;

function divide(a: Range, b: Range): Range {
    if (contains(b, 0)) throw new NotEnclosable();
    return multiply(a, outward(1 / b.high, 1 / b.low));
}

const widthOf = ({ low, high }: Range): number => high - low;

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

function build(length: number, compute: (index: number, previous: readonly Range[]) => Range): Jet {
    const result: Range[] = [];
    for (let index = 0; index < length; index += 1) result.push(compute(index, result));
    return result;
}

const constantJet = (value: Range, length: number): Jet =>
    build(length, (index) => (index === 0 ? value : ZERO_RANGE));

/** Σ aⱼ·b_(k−j) für j von `from` bis `to` */
function convolve(a: Jet, b: Jet, k: number, from = 0, to = k): Range {
    let total = ZERO_RANGE;
    for (let j = from; j <= to; j += 1) total = add(total, multiply(at(a, j), at(b, k - j)));
    return total;
}

const multiplyJets = (a: Jet, b: Jet): Jet => build(a.length, (k) => convolve(a, b, k));

function divideJets(a: Jet, b: Jet): Jet {
    return build(a.length, (k, c) =>
        divide(subtract(at(a, k), convolve(c, b, k, 0, k - 1)), at(b, 0)),
    );
}

/** (1/k)·Σ j·uⱼ·v_(k−j), der gemeinsame Baustein der Rekursionen für e^u, sin u und cos u */
function chain(u: Jet, v: Jet, k: number): Range {
    let total = ZERO_RANGE;
    for (let j = 1; j <= k; j += 1) {
        total = add(total, multiply(point(j), multiply(at(u, j), at(v, k - j))));
    }
    return divide(total, point(k));
}

const exponentialJet = (u: Jet): Jet =>
    build(u.length, (k, e) => (k === 0 ? monotone(Math.exp, at(u, 0)) : chain(u, e, k)));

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
    return build(u.length, (k) => (k === 0 ? start : chain(u, derivative, k)));
}

function logarithmJet(u: Jet): Jet {
    const { low, high } = at(u, 0);
    if (high <= 0) throw new NowhereDefined();
    if (low <= 0) throw new NotEnclosable();
    const reciprocal = divideJets(constantJet(ONE_RANGE, u.length), u);
    return integrateJet(monotone(Math.log, { low, high }), u, reciprocal);
}

function integerPowerJet(u: Jet, exponent: number): Jet {
    if (exponent < 0) {
        return divideJets(constantJet(ONE_RANGE, u.length), integerPowerJet(u, -exponent));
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

/** u^r für gebrochenes r über die Differentialgleichung u·v′ = r·u′·v */
function realPowerJet(u: Jet, exponent: number): Jet {
    const { low, high } = at(u, 0);
    if (high < 0 || (high <= DOMAIN_MARGIN && low < -DOMAIN_MARGIN)) throw new NowhereDefined();
    const isOnlyValue = u.length === 1 && exponent > 0;
    if (low <= 0 && !isOnlyValue) throw new NotEnclosable();
    const f = (x: number): number =>
        exponent === 0.5 ? Math.sqrt(Math.max(0, x)) : Math.max(0, x) ** exponent;
    const start =
        exponent > 0 ? monotone(f, { low, high }) : outward(f(high), f(low), FUNCTION_ULPS);
    return build(u.length, (k, v) => {
        if (k === 0) return start;
        let total = ZERO_RANGE;
        for (let j = 1; j <= k; j += 1) {
            const factor = outward(j * exponent - (k - j), j * exponent - (k - j), 2);
            total = add(total, multiply(factor, multiply(at(u, j), at(v, k - j))));
        }
        return divide(total, multiply(point(k), at(u, 0)));
    });
}

function absoluteJet(u: Jet): Jet {
    const { low, high } = at(u, 0);
    if (low >= 0) return u;
    if (high <= 0) return u.map(negate);
    if (u.length > 1) throw new NotEnclosable();
    return [{ low: 0, high: Math.max(-low, high) }];
}

class JetEvaluator {
    readonly #x: Range;
    readonly #length: number;
    readonly #known = new Map<string, Jet>();

    constructor(x: Range, order: number) {
        this.#x = x;
        this.#length = order + 1;
    }

    evaluate(term: Term): Jet {
        const known = this.#known.get(term.key);
        if (known !== undefined) return known;
        const jet = this.#compute(term);
        this.#known.set(term.key, jet);
        return jet;
    }

    #compute(term: Term): Jet {
        switch (term.type) {
            case 'number': {
                const value = toNumber(term.value);
                const isExact = isInteger(term) && Number.isSafeInteger(value);
                return constantJet(isExact ? point(value) : outward(value, value), this.#length);
            }
            case 'constant': {
                const value = constantValue(term);
                return constantJet(outward(value, value), this.#length);
            }
            case 'variable':
                return build(this.#length, (index) =>
                    index === 0 ? this.#x : index === 1 ? ONE_RANGE : ZERO_RANGE,
                );
            case 'sum':
                return term.terms
                    .map((part) => this.evaluate(part))
                    .reduce((a, b) => build(this.#length, (k) => add(at(a, k), at(b, k))));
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
        if (isNumber(exponent)) {
            const value = toNumber(exponent.value);
            return isInteger(exponent) ? integerPowerJet(u, value) : realPowerJet(u, value);
        }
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
            case 'sinh':
            case 'cosh':
            case 'tanh': {
                const rising = exponentialJet(u);
                const falling = exponentialJet(u.map(negate));
                const combine = (sign: Range): Jet =>
                    build(this.#length, (k) =>
                        multiply(point(0.5), add(at(rising, k), multiply(sign, at(falling, k)))),
                    );
                const [sinh, cosh] = [combine(point(-1)), combine(ONE_RANGE)];
                if (name === 'sinh') return sinh;
                return name === 'cosh' ? cosh : divideJets(sinh, cosh);
            }
            case 'atan': {
                const square = integerPowerJet(u, 2);
                const slope = divideJets(
                    one,
                    build(this.#length, (k) => add(at(one, k), at(square, k))),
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
                const inside = build(this.#length, (k) => subtract(at(one, k), at(square, k)));
                const slope = realPowerJet(inside, -0.5);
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

/** Wertebereich des Terms auf dem Intervall */
function rangeOver(term: Term, x: Range): Range {
    return at(new JetEvaluator(x, 0).evaluate(term), 0);
}

/** Einschließung eines konstanten Terms */
export function encloseConstant(term: Term): Range | null {
    try {
        return rangeOver(term, ZERO_RANGE);
    } catch (error) {
        if (error instanceof NotEnclosable || error instanceof NowhereDefined) return null;
        throw error;
    }
}

interface Panel {
    readonly from: number;
    readonly to: number;
    /** `null`, solange keine Einschließung gelingt */
    readonly value: Range | null;
}

/** Integral über [from, to] aus der Taylorreihe um den Mittelpunkt mit Restglied */
function integrateSmoothPanel(term: Term, from: number, to: number): Range {
    const middle = from + 0.5 * (to - from);
    const radius = Math.max(upBy(to - middle, 1), upBy(middle - from, 1));
    const lower = Math.min(downBy(to - middle, 1), downBy(middle - from, 1));
    const h: Range = { low: Math.max(0, lower), high: radius };
    const center = new JetEvaluator(point(middle), ORDER - 1).evaluate(term);
    const whole = new JetEvaluator({ low: from, high: to }, ORDER).evaluate(term);
    let total = ZERO_RANGE;
    let power = h;
    for (let k = 0; k <= ORDER; k += 1) {
        if (k % 2 === 0) {
            const coefficient = k === ORDER ? at(whole, k) : at(center, k);
            total = add(
                total,
                multiply(multiply(point(2), power), divide(coefficient, point(k + 1))),
            );
        }
        power = multiply(power, h);
    }
    return total;
}

function integratePanel(term: Term, from: number, to: number): Panel {
    const width = outward(to - from, to - from);
    let coarse: Range | null = null;
    try {
        coarse = multiply(width, rangeOver(term, { low: from, high: to }));
        const smooth = integrateSmoothPanel(term, from, to);
        const isBetter = widthOf(smooth) < widthOf(coarse);
        return { from, to, value: isBetter ? smooth : coarse };
    } catch (error) {
        if (!(error instanceof NotEnclosable)) throw error;
        return { from, to, value: coarse };
    }
}

export type EnclosureResult =
    | { readonly type: 'enclosed'; readonly range: Range; readonly panels: number }
    /** Auf dem Teilintervall ist der Integrand nicht reell. */
    | { readonly type: 'undefined'; readonly from: number; readonly to: number }
    /** Nahe dieser Stelle gelingt keine Einschließung. */
    | { readonly type: 'failed'; readonly at: number };

const widthOfPanel = ({ value }: Panel): number => (value === null ? Infinity : widthOf(value));

/** Entnimmt den Abschnitt mit der breitesten Einschließung. */
function takeWidest(panels: Panel[]): Panel | undefined {
    let widest = 0;
    panels.forEach((panel, index) => {
        const current = panels[widest];
        if (current !== undefined && widthOfPanel(panel) > widthOfPanel(current)) widest = index;
    });
    return panels.splice(widest, 1)[0];
}

/**
 * Schließt ∫ f dx von a bis b (a < b) ein. Der Integrand muss zwischen den Grenzen überall reell
 * sein; das stellt die Untersuchung seiner Randpunkte vorher sicher. Der jeweils ungenaueste Abschnitt wird halbiert, bis die
 * Einschließung so schmal ist, wie es die Gleitkommarechnung zulässt.
 */
export function encloseIntegral(term: Term, a: Term, b: Term): EnclosureResult {
    const [start, end] = [encloseConstant(a), encloseConstant(b)];
    if (start === null || end === null || !(start.high < end.low)) {
        return { type: 'failed', at: constantValue(a) };
    }
    try {
        // Schmale Streifen, falls sich die Grenzen nicht genau darstellen lassen, etwa π
        const edges = [start, end]
            .filter((edge) => edge.low < edge.high)
            .map((edge) =>
                multiply({ low: 0, high: upBy(widthOf(edge), 1) }, rangeOver(term, edge)),
            );
        const open: Panel[] = [integratePanel(term, start.high, end.low)];
        const finished: Panel[] = [];
        const total = end.low - start.high;
        while (open.length + finished.length < MAX_PANELS) {
            const size = [...open, ...finished].reduce(
                (sum, { value }) => sum + (value === null ? 0 : Math.max(-value.low, value.high)),
                0,
            );
            const width = open.reduce((sum, panel) => sum + widthOfPanel(panel), 0);
            if (width <= TARGET_WIDTH * size + SMALLEST_WIDTH) break;
            const panel = takeWidest(open);
            if (panel === undefined) break;
            const middle = panel.from + 0.5 * (panel.to - panel.from);
            if (panel.to - panel.from < 1e-13 * Math.max(total, Math.abs(middle))) {
                if (panel.value === null) return { type: 'failed', at: middle };
                finished.push(panel);
                continue;
            }
            const halves = [
                integratePanel(term, panel.from, middle),
                integratePanel(term, middle, panel.to),
            ];
            const gained = halves.reduce((sum, half) => sum + widthOfPanel(half), 0);
            const isRounding =
                panel.value !== null &&
                widthOf(panel.value) <= ROUNDING_WIDTH * Math.max(size, Number.MIN_VALUE);
            if (isRounding && gained > 0.8 * widthOfPanel(panel)) finished.push(panel);
            else open.push(...halves);
        }
        const unknown = open.find(({ value }) => value === null);
        if (unknown !== undefined) return { type: 'failed', at: unknown.from };
        const range = [
            ...edges,
            ...[...open, ...finished].map(({ value }) => value ?? ZERO_RANGE),
        ].reduce(add, ZERO_RANGE);
        return { type: 'enclosed', range, panels: open.length + finished.length };
    } catch (error) {
        if (error instanceof NowhereDefined) {
            return { type: 'undefined', from: start.high, to: end.low };
        }
        if (error instanceof NotEnclosable) return { type: 'failed', at: start.high };
        throw error;
    }
}
