import { derivativeOf } from '../calculus/differentiate.ts';
import { certainSignNear, preciseDecimal, valueAt } from '../calculus/precise.ts';
import {
    number,
    product,
    quotient,
    replace,
    subtermsOf,
    X,
    ZERO,
    type NumberTerm,
    type Term,
} from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import {
    add,
    bitLength,
    divide,
    fromNumber,
    multiply,
    negate,
    ONE,
    rational,
    ZERO as NOTHING,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { approximation } from './edges.ts';

/** Um so viel liegt eine berechnete Stelle höchstens daneben, relativ zu ihrer Größe. */
export const PLACE_ERROR = 2 ** -46;

/** Ein Term mit seiner Ableitung */
export interface Differentiable {
    readonly term: Term;
    readonly first: Term;
}

const known = new WeakMap<Term, Differentiable>();

export function differentiable(term: Term): Differentiable {
    const own = known.get(term) ?? { term, first: derivativeOf(term) };
    known.set(term, own);
    return own;
}

/**
 * Was ein Term auf dem Weg von der gerundeten bis zur wahren Stelle höchstens zurücklegt, im
 * Verhältnis zu seinem Wert. Ab 1 kann dieser allein aus der Rundung stammen.
 */
export function doubtAt({ term, first }: Differentiable, x: number, value: number): number {
    if (value === 0) return Infinity;
    const change = x * (valueAt(first, x, 'quick') ?? NaN);
    if (Number.isFinite(value) && Number.isFinite(change)) {
        return PLACE_ERROR * Math.abs(change / value);
    }
    // eˣ − x¹⁵⁰ und seine Steigung überschreiten 10³⁰⁸, ihr Verhältnis nicht.
    const share = valueAt(quotient(term, product(X, first)), x, 'quick') ?? NaN;
    return PLACE_ERROR / Math.abs(share);
}

// --- Teile, die verschwinden können ----------------------------------------------------------------

const innerParts = new WeakMap<Term, readonly Differentiable[]>();

/** Basen von Potenzen und Argumente von Funktionen, die kürzesten und damit innersten zuerst */
function innerPartsOf(term: Term): readonly Differentiable[] {
    const parts = innerParts.get(term);
    if (parts !== undefined) return parts;
    const inner = subtermsOf(term)
        .flatMap((part) => {
            if (part.type === 'power') return [part.base];
            return part.type === 'function' ? [part.argument] : [];
        })
        .filter((part) => !part.isConstant && part.type !== 'variable')
        .toSorted((a, b) => a.key.length - b.key.length)
        .map(differentiable);
    innerParts.set(term, inner);
    return inner;
}

/** Innere Teile, die im Umkreis einer gerundeten Stelle null sein können */
const suspectsIn = (term: Term, x: number): readonly Differentiable[] =>
    innerPartsOf(term).filter(
        (part) => doubtAt(part, x, valueAt(part.term, x, 'quick') ?? NaN) >= 1,
    );

// --- Wahre Stelle ----------------------------------------------------------------------------------

/** Wahre Stelle neben einer gerundeten */
export interface TruePlace {
    readonly at: NumberTerm;
    /** Zweierlogarithmus ihres relativen Fehlers */
    readonly error: number;
}

const DIGITS = 17;
const MAX_STEPS = 12;
const BITS_PER_DIGIT = Math.log2(10);
/** Die wahre Stelle ist auf mindestens 54 Ziffern bekannt … */
const PLACE_BITS = 180;
/** … und so genau, dass sich steile Funktionen bis dorthin um weniger als 10⁻³⁹ ändern. */
const VALUE_BITS = 130;
/** Liegt ein Wert höchstens so weit über dem, was der Fehler der Stelle ausmacht, ist er dort null. */
const MARGIN_BITS = 33;
/** Schrumpfen Newton-Schritte langsamer, ist die Nullstelle mehrfach oder die Funktion stark gekrümmt. */
const SLOW = 1e-3;
/** Vielfaches aller Nenner bis 8, um eine Vielfachheit wie 3 oder 1/5 zu erkennen */
const COMMON = 840;

const HALF_WAY = rational(1n, 2n);

/** Größenordnung einer Zahl als Zweierexponent */
const sizeOf = ({ n, d }: Rational): number => bitLength(n) - bitLength(d);

/** Dieselbe Zahl mit so vielen Stellen im Zweiersystem, damit Brüche nicht immer länger werden */
function shortened(value: Rational, bits: number): Rational {
    const shift = BigInt(Math.max(0, Math.ceil(bits) - sizeOf(value)));
    return rational((value.n << shift) / value.d, 1n << shift);
}

const distanceTo = (x: number, place: Rational): number =>
    Math.abs(toNumber(add(place, negate(fromNumber(x)))));

/**
 * Vielfachheit p einer Nullstelle, wenn Schritte mit der angenommenen Vielfachheit im Verhältnis
 * `ratio` schrumpfen: Bei uᵖ ist es 1 − order/p. `null`, wenn sich keine erkennen lässt. Negativ ist sie
 * an der Spitze von ∛|u|, wo f′ ins Unendliche geht; auch dorthin führen die Schritte.
 */
function orderFrom(ratio: number, order: Rational): Rational | null {
    const found = toNumber(order) / (1 - ratio);
    const count = Math.round(found * COMMON);
    const isClear = Math.abs(found - count / COMMON) <= 1e-6 * Math.abs(found);
    return isClear ? rational(BigInt(count), BigInt(COMMON)) : null;
}

/** Wie `preciseDecimal`, aber auch mit einer bewiesenen 0 */
const valueOrZero = (term: Term, digits: number, at: NumberTerm): Rational | null =>
    preciseDecimal(term, digits, at) ?? (certainSignNear(term, at) === 0 ? NOTHING : null);

/**
 * Nullstelle des Terms neben der Gleitkommazahl x, auch eine mehrfache; `null`, wenn die Suche dort
 * keine findet. Sie beginnt bei `start`; jeder Schritt verdoppelt etwa die Zahl der richtigen Ziffern.
 */
function zeroNear(
    { term, first }: Differentiable,
    x: number,
    start = fromNumber(x),
): TruePlace | null {
    let place = start;
    let order = ONE;
    let digits = DIGITS;
    let last: Rational | null = null;
    for (let index = 0; index < MAX_STEPS; index += 1) {
        const at = number(place);
        const value = valueOrZero(term, digits, at);
        if (value === null) return null;
        if (value.n === 0n) return { at, error: -Infinity };
        const slope = preciseDecimal(first, digits, at);
        if (slope === null || slope.n === 0n) return null;
        const step = divide(value, slope);
        const ratio = last === null ? NaN : Math.abs(toNumber(divide(step, last)));
        if (last !== null && ratio > SLOW) {
            order = orderFrom(toNumber(divide(step, last)), order) ?? order;
        }
        last = step;
        const move = shortened(multiply(step, order), digits * BITS_PER_DIGIT);
        place = add(place, negate(move));
        if (!(distanceTo(x, place) <= PLACE_ERROR * Math.abs(x))) return null;
        const error = -Math.max(PLACE_BITS, VALUE_BITS + sizeOf(multiply(slope, place)));
        const gained = Math.max(2 * Math.log2(ratio), -digits * BITS_PER_DIGIT);
        if (sizeOf(move) - sizeOf(place) + gained <= error) return { at: number(place), error };
        // Solange die Schritte nur langsam schrumpfen, brächten mehr Ziffern nichts.
        if (ratio > SLOW) continue;
        digits = Math.min(2 * digits, DIGITS + Math.ceil(-error / BITS_PER_DIGIT));
    }
    return null;
}

/** Wert eines Terms an einer wahren Stelle: 0, wenn er dort verschwindet, `null` ohne Wert */
function decimalAt({ term, first }: Differentiable, { at, error }: TruePlace): Rational | null {
    const value = valueOrZero(term, DIGITS, at);
    const slope = preciseDecimal(first, DIGITS, at);
    if (value === null || slope === null || slope.n === 0n) return value;
    const share = sizeOf(value) - sizeOf(multiply(slope, at.value));
    return share <= error + MARGIN_BITS ? NOTHING : value;
}

/** Der Term mit 0 anstelle eines Teils; `null`, wo er dann wie 1/u keinen Wert hat */
function without(term: Term, part: Term): Term | null {
    try {
        return replace(term, part, ZERO);
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/**
 * Wert an einer wahren Stelle neben x; `null`, wenn es keinen gibt. Teile, die dort null sind, werden
 * auch so eingesetzt: √u hätte sonst je nach Rundung keinen Wert, und aus |u| + 5 wird genau 5.
 */
export function valueAtPlace(term: Term, place: TruePlace, x: number): Value | null {
    if (term.isConstant) return fromTerm(term);
    const vanishing = suspectsIn(term, x).find((part) => decimalAt(part, place)?.n === 0n);
    if (vanishing !== undefined) {
        const rest = without(term, vanishing.term);
        return rest === null ? null : valueAtPlace(rest, place, x);
    }
    const value = decimalAt(differentiable(term), place);
    if (value === null) return null;
    return value.n === 0n ? { value: 0, exact: null } : approximation(toNumber(value));
}

/** So weit neben x wird ein Vorzeichenwechsel gesucht, relativ zu x: vier Gleitkommazahlen */
const REACH = 2 ** -50;
/** Danach ist die Lösung auf ein Billionstel des Abstands zweier Gleitkommazahlen eingegrenzt. */
const BISECTIONS = 44;

/** Stelle dicht neben einem Vorzeichenwechsel um x; `null`, wenn es keinen gibt */
function signChangeNear(term: Term, x: number): Rational | null {
    let [low, high] = [fromNumber(x * (1 - REACH)), fromNumber(x * (1 + REACH))];
    const signAt = (place: Rational): number | null => certainSignNear(term, number(place));
    const [first, last] = [signAt(low), signAt(high)];
    if (!first || !last || first === last) return null;
    for (let index = 0; index < BISECTIONS; index += 1) {
        const middle = multiply(add(low, high), HALF_WAY);
        const sign = signAt(middle);
        if (sign === null) return null;
        if (sign === last) high = middle;
        else low = middle;
    }
    return high;
}

/** Ändert sich ein Teil von einer Gleitkommazahl zur nächsten weniger, liegt u = 0 allein bei x. */
const CALM = 2 ** -26;

interface PartZero {
    readonly place: TruePlace;
    /** Ob x die Gleitkommazahl neben dieser Nullstelle ist und für keine andere Stelle stehen kann */
    readonly isAlone: boolean;
}

/** Nullstellen der inneren Teile neben x, die nächste zuerst */
function partZerosNear(term: Term, x: number): readonly PartZero[] {
    const spacing = Number.EPSILON * Math.abs(x);
    return suspectsIn(term, x)
        .flatMap((part) => {
            const place = zeroNear(part, x);
            if (place === null) return [];
            const change = Math.abs(valueAt(part.first, x, 'quick') ?? NaN) * spacing;
            const distance = distanceTo(x, place.at.value);
            return [{ place, distance, isAlone: distance <= spacing && change < CALM }];
        })
        .toSorted((a, b) => a.distance - b.distance);
}

/**
 * Lösung der Gleichung, zu der ihre Steigung nicht hinführt: In arctan(u) mit u = xˣ − 10¹⁵ springt u
 * von einer Gleitkommazahl zur nächsten um 6, und der Wendepunkt liegt bei u ≈ 0.
 */
function beyondSlope(equation: Differentiable, x: number): TruePlace | null {
    const start = signChangeNear(equation.term, x);
    return start === null ? null : zeroNear(equation, x, start);
}

/**
 * Wahre Stelle, für die x steht: die Lösung der Gleichung, aus der x stammt, sonst die nächste
 * Nullstelle eines inneren Teils, denn an ihnen liegen Knicke, Spitzen und Ränder
 */
export function truePlaceOf(
    term: Term,
    x: number,
    equation: Differentiable | null,
): TruePlace | null {
    // Zuerst zählt die Gleichung selbst: Mit u = 10¹⁶·v schneiden sich 1/u und u weniger als eine
    // Gleitkommazahl neben v = 0.
    const direct = equation === null ? null : zeroNear(equation, x);
    if (direct !== null) return direct;
    const zeros = partZerosNear(term, x);
    const [nearest] = zeros;
    if (equation === null) return nearest?.place ?? null;
    const valueOn = ({ place }: PartZero): number | null =>
        valueAtPlace(equation.term, place, x)?.value ?? null;
    // Zur Spitze von √|u| − ∛|u| führt keine Steigung.
    if (nearest?.isAlone === true && !valueOn(nearest)) return nearest.place;
    // Bei √u − u hat die Gleichung auf einer Seite keinen Wert; ihre Lösung ist die von u = 0.
    return beyondSlope(equation, x) ?? zeros.find((zero) => valueOn(zero) === 0)?.place ?? null;
}
