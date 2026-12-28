import { limitOf, type Location, type Side } from '../calculus/asymptotics.ts';
import { derivativeOf } from '../calculus/differentiate.ts';
import { preciseDecimal } from '../calculus/precise.ts';
import { contains, RangeProgram, type Range } from '../calculus/range.ts';
import { costOf, simplify } from '../calculus/simplify.ts';
import {
    childrenOf,
    factorsOf,
    fraction,
    HALF,
    integer,
    isFunction,
    isInteger,
    isNegative,
    isNumber,
    isZero,
    MINUS_ONE,
    numberAt,
    ONE,
    PI,
    product,
    replace,
    splitPower,
    subtermsOf,
    subtract,
    sum,
    variable,
    X,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import { fromTerm, substitute, type Value } from '../calculus/value.ts';
import { compareRationals, fromDecimal, toNumber } from '../exact/rational.ts';
import { SignProbe } from './signs.ts';

/** Verhalten einer Funktion auf einer Seite einer Stelle */
export type Edge =
    | { readonly type: 'finite'; readonly value: Value }
    | { readonly type: 'infinite'; readonly sign: -1 | 1 }
    /** Dort ist f nicht definiert. */
    | { readonly type: 'undefined' }
    /** Kein Grenzwert gefunden, etwa bei sin(1/x) */
    | { readonly type: 'unknown' };

type FiniteEdge = Extract<Edge, { readonly type: 'finite' }>;
export const isFinite = (edge: Edge): edge is FiniteEdge => edge.type === 'finite';
export const finite = (value: Value): Edge => ({ type: 'finite', value });
export const UNDEFINED: Edge = { type: 'undefined' };
export const UNKNOWN: Edge = { type: 'unknown' };

/** Längere exakte Werte sind als Dezimalzahl besser lesbar. */
const MAX_COST = 16;

const isLong = (exact: Term): boolean => costOf(exact) > MAX_COST;

/** Ob die Gleitkommazahl von dem Wert nichts übrig lässt, wie bei 0,9^9000 */
const isLost = (value: number, exact: Term): boolean =>
    value === 0 ? !isZero(exact) : !Number.isFinite(value);

/** Zahl, der man nicht ansieht, dass sie gerundet ist, wie 10 statt 10 + 10⁻¹⁷ */
interface Disguised extends Value {
    readonly isDisguised: true;
}
export const isDisguised = (value: Value): value is Disguised => 'isDisguised' in value;

/** Mehr Ziffern hat eine Zahl fast nur, wenn sie gerundet ist. */
const PLAIN_DIGITS = 12;

const isPlain = (value: number): boolean =>
    Number.isFinite(value) && Number(value.toPrecision(PLAIN_DIGITS)) === value;

/** Kennzeichnet einen Wert ohne Term, der gerundet ist und wie ein genauer aussieht. */
export const markRounded = (height: Value): Value | Disguised =>
    height.exact === null && isPlain(height.value) ? { ...height, isDisguised: true } : height;

/** Gerundeter Wert ohne Term */
export const approximation = (value: number): Value => markRounded({ value, exact: null });

/** Ob nur eine gerundete Zahl bekannt ist, auch wenn sie nicht glatt aussieht */
export const isApproximate = (height: Value): boolean =>
    height.exact === null && (isDisguised(height) || !isPlain(height.value));

/** Ob die Zahl, als Dezimalzahl gelesen, der Wert selbst ist */
const isHit = (value: number, exact: Term): boolean =>
    isNumber(exact) && compareRationals(fromDecimal(value), exact.value) === 0;

/** Zahl eines Werts, dessen Term zwar nicht gezeigt wird, aber bekannt ist */
interface Shortened extends Value {
    readonly source: Term;
}
const isShortened = (height: Value): height is Shortened => 'source' in height;

/** Ob vom Wert nur feststeht, dass er über 10³⁰⁸ oder unter −10³⁰⁸ liegt */
export const isBeyond = (height: Value): boolean =>
    Math.abs(height.value) === Infinity && sourceOf(height) === null;

/** Term eines Werts, auch wenn nur seine Zahl gezeigt wird; `null`, wenn er nie bekannt war */
export const sourceOf = (height: Value): Term | null =>
    isShortened(height) ? height.source : height.exact;

/** Nur die Zahl eines Werts; ob sie ihn genau trifft, bleibt ihr anzusehen. */
export function withoutTerm(height: Value): Value | Shortened {
    const { value, exact } = height;
    if (exact === null) return height;
    const shown = isHit(value, exact) ? { value, exact: null } : approximation(value);
    return { ...shown, source: exact };
}

/**
 * Exakter Wert, wenn er sich lesen lässt, sonst nur seine Zahl. Sagt sie nichts über ihn, bleibt der
 * lange Term dabei: Nur aus ihm lassen sich noch Ziffern gewinnen.
 */
export const toReadable = (height: Value): Value =>
    height.exact === null || !isLong(height.exact) || isLost(height.value, height.exact)
        ? height
        : withoutTerm(height);

/** Ob ein langer Term nur wegen seiner Ziffern dabei ist und selbst nicht gezeigt wird */
export const isDigitSource = ({ value, exact }: Value): boolean =>
    exact !== null && isLong(exact) && isLost(value, exact);

export const readable = (exact: Term): Value => toReadable(fromTerm(exact));

/** `null`, wenn sich der Grenzwert nicht bestimmen ließ */
export function toEdge(limit: ReturnType<typeof limitOf>): Edge | null {
    switch (limit.type) {
        case 'finite': {
            const value = readable(simplify(limit.value));
            return Number.isNaN(value.value) ? null : finite(value);
        }
        case 'infinite':
            return limit;
        case 'undefined':
            return UNDEFINED;
        case 'unknown':
            return null;
    }
}

// --- Verlauf aus Funktionswerten -----------------------------------------------------------------

/** So viele Unterschiede in Folge müssen zum selben Verhalten passen. */
const EVIDENCE = 4;
/** Langsamer kleiner werdende Unterschiede, etwa bei 1/ln x, sagen nichts über ihre Summe. */
const SHRINKING = 0.75;
/** Bei einem Logarithmus bleibt der Unterschied von Schritt zu Schritt gleich. */
const STEADY = 0.08;
const GROWING = 1.15;

interface Trend {
    readonly type: 'finite' | 'infinite' | 'unknown';
    readonly value: number;
    /** Wie weit der wahre Grenzwert daneben liegen kann */
    readonly error: number;
}

const NO_TREND: Trend = { type: 'unknown', value: NaN, error: NaN };

/**
 * Deutet Werte, die sich einer Stelle in gleichen Verhältnissen nähern. Potenzen c·hᵖ lassen die
 * Unterschiede in fester Folge schrumpfen oder wachsen, ein Logarithmus lässt sie gleich. `noise`
 * schätzt den Rundungsfehler jedes Werts.
 */
export function trendOf(values: readonly number[], noise: (index: number) => number): Trend {
    const last = values.at(-1) ?? NaN;
    if (Math.abs(last) === Infinity) return { type: 'infinite', value: last, error: 0 };
    const changes = values.slice(1).map((value, index) => value - (values[index] ?? NaN));
    // Wo sich die Werte nur noch um Rundungsfehler ändern, ist der Grenzwert erreicht.
    const settled = changes.findIndex((_, start) => {
        const rest = changes.slice(start);
        return (
            rest.length >= 2 &&
            rest.every((change, index) => Math.abs(change) <= noise(start + index + 1))
        );
    });
    if (settled >= 0) {
        const value = values[settled + 1] ?? last;
        return { type: 'finite', value, error: 2 * noise(settled + 1) };
    }
    const recent = changes.slice(-EVIDENCE);
    const [final = NaN] = recent.slice(-1);
    if (recent.length < EVIDENCE || !recent.every((change) => change * final > 0)) return NO_TREND;
    const ratios = recent.slice(1).map((change, index) => change / (recent[index] ?? NaN));
    const [smallest, largest] = [Math.min(...ratios), Math.max(...ratios)];
    if (smallest >= GROWING || (smallest >= 1 - STEADY && largest <= 1 + STEADY)) {
        return { type: 'infinite', value: Math.sign(final) * Infinity, error: 0 };
    }
    if (largest > SHRINKING || largest - smallest > 0.25) return NO_TREND;
    const ratio = ratios.at(-1) ?? 0;
    const rest = (final * ratio) / (1 - ratio);
    const value = Number.isFinite(last + rest) ? last + rest : last;
    return { type: 'finite', value, error: Math.abs(rest) / 4 + noise(values.length - 1) };
}

/** Abstände der Proben neben einer exakt bekannten Stelle, als Zweierexponenten */
const DISTANCES = Array.from({ length: 12 }, (_, index) => 10 + 6 * index);
const DIGITS = 17;

/** Grenzwert aus sehr genauen Werten, wenn die Reihenentwicklung keinen findet */
function extrapolate(term: Term, point: Term, scale: number, side: Side): Edge {
    const size = Math.max(-1000, Math.round(Math.log2(scale)));
    const values: number[] = [];
    for (const exponent of DISTANCES) {
        const shift = exponent - size;
        const distance =
            shift >= 0 ? fraction(1, 1n << BigInt(shift)) : integer(1n << BigInt(-shift));
        const place = sum(point, side === 'above' ? distance : product(MINUS_ONE, distance));
        const value = preciseDecimal(term, DIGITS, place);
        if (value === null) return UNKNOWN;
        values.push(toNumber(value));
    }
    const { type, value } = trendOf(values, (index) => 2 ** -48 * Math.abs(values[index] ?? 0));
    if (type === 'infinite') return { type, sign: value > 0 ? 1 : -1 };
    return type === 'finite' ? finite(approximation(value)) : UNKNOWN;
}

// --- Nur gerundet bekannte Stellen ---------------------------------------------------------------

/** Halbe Breite der Umgebung, in der eine berechnete Stelle sicher liegt, relativ zu ihrer Größe */
const SPREAD = 2 ** -44;
const T = variable('t');

/** Umgebung einer berechneten Stelle, in der die wahre liegt */
export const around = (x: number): Range => {
    const reach = Math.max(Number.MIN_VALUE, Math.abs(x) * SPREAD);
    return { low: x - reach, high: x + reach };
};

const rangeOf = (term: Term, box: Range): Range | null =>
    new RangeProgram(term).evaluate(box, 0)?.[0] ?? null;

const reaches = (term: Term, value: Term, box: Range): boolean => {
    const range = rangeOf(subtract(term, value), box);
    return range !== null && contains(range, 0);
};

/** Teil eines Terms, der an einer Stelle den Rand eines Definitionsbereichs erreicht */
interface Critical {
    readonly part: Term;
    readonly value: Term;
}

/** Der innerste Teil, der ein Produkt, eine Potenz oder einen Betrag verschwinden lässt */
function vanishingPart(term: Term, box: Range): Term {
    const factor = factorsOf(term).find(
        (candidate) => !candidate.isConstant && reaches(candidate, ZERO, box),
    );
    if (factor === undefined) return term;
    if (isFunction(factor, 'abs', 'asin', 'atan', 'sinh', 'tanh')) {
        return vanishingPart(factor.argument, box);
    }
    const [base] = splitPower(factor);
    return factor.type === 'power' && !base.isConstant ? vanishingPart(base, box) : factor;
}

/** Werte des Arguments, an denen eine Funktion nicht glatt oder nicht erklärt ist */
function criticalValues(term: Term, box: Range): readonly Critical[] {
    const zeroOf = (part: Term): readonly Critical[] =>
        reaches(part, ZERO, box) ? [{ part: vanishingPart(part, box), value: ZERO }] : [];
    if (term.type === 'power') {
        const { base, exponent } = term;
        const isSmooth = isInteger(exponent) && !isNegative(exponent);
        return base.isConstant || isSmooth ? [] : zeroOf(base);
    }
    if (isFunction(term, 'ln', 'abs', 'Ci', 'Ei')) return zeroOf(term.argument);
    if (isFunction(term, 'asin', 'acos')) {
        return [ONE, MINUS_ONE].flatMap((value) =>
            reaches(term.argument, value, box) ? [{ part: term.argument, value }] : [],
        );
    }
    if (!isFunction(term, 'tan')) return [];
    const angle = rangeOf(term.argument, box);
    if (angle === null || !(angle.high - angle.low < 1)) return [];
    const value = product(integer(2 * Math.floor(angle.low / Math.PI + 0.25) + 1), HALF, PI);
    const candidates = [value, sum(value, PI)];
    return candidates.flatMap((candidate) =>
        reaches(term.argument, candidate, box) ? [{ part: term.argument, value: candidate }] : [],
    );
}

const hasVariable = (term: Term, name: Term): boolean =>
    subtermsOf(term).some(({ key }) => key === name.key);

/** Kritische Teile, in denen nur noch x vorkommt */
const criticalParts = (term: Term, box: Range): Critical[] =>
    subtermsOf(term)
        .filter((part) => !part.isConstant && !hasVariable(part, T))
        .flatMap((part) => criticalValues(part, box));

/** Größte Teile, in denen nur x vorkommt */
function restOf(term: Term): readonly Term[] {
    if (term.isConstant) return [];
    return hasVariable(term, T) ? childrenOf(term).flatMap(restOf) : [term];
}

/** Richtung, in der ein Teil seinen kritischen Wert von dieser Seite aus erreicht */
function directionOf(part: Term, x: number, side: Side): -1 | 1 | null {
    const slope = new SignProbe(derivativeOf(part)).at(x);
    if (slope === null || slope === 0) return null;
    return side === 'above' ? slope : slope > 0 ? -1 : 1;
}

/**
 * Grenzwert an einer Stelle x₀, die nur gerundet bekannt ist, etwa der Nullstelle u(x₀) = 0 im
 * Radikanden von √u. Der verschwindende Teil wird durch eine neue Variable t → 0 ersetzt, überall
 * sonst genügt die gerundete Stelle. `null`, wenn dort noch etwas anderes verschwindet.
 */
function limitBeside(term: Term, x: number, side: Side): Edge | null {
    const box = around(x);
    const [critical] = criticalParts(term, box);
    if (critical === undefined) return null;
    const { part, value } = critical;
    const direction = directionOf(part, x, side);
    const replaced = replace(term, part, T);
    if (direction === null || criticalParts(replaced, box).length > 0) return null;
    const rest = restOf(replaced);
    if (rest.some((item) => reaches(item, ZERO, box))) return null;
    // In |x³ + x − 1|·√(x − 2) hat die Wurzel neben der Nullstelle des Betrags keinen Wert.
    const inserted = substitute(replaced, numberAt(x));
    if (inserted === null || inserted === 'open') return null;
    const inner = replace(inserted, T, X);
    const limit = limitOf(inner, {
        type: 'point',
        point: value,
        side: direction > 0 ? 'above' : 'below',
    });
    // Mit einer gerundeten Stelle ist auch der Grenzwert nur gerundet, außer er hängt nicht von ihr ab.
    const isIndependent = rest.length === 0 || (limit.type === 'finite' && isZero(limit.value));
    const edge = toEdge(limit);
    if (edge === null || !isFinite(edge) || isIndependent) return edge;
    return finite(approximation(edge.value.value));
}

// --- Exakte Terme --------------------------------------------------------------------------------

/**
 * Einseitiger Grenzwert an einer Stelle, neben der f auf dieser Seite einen Wert hat. Ohne
 * `hasSeries` wird er nur aus Werten neben der Stelle geschätzt.
 */
export function edgeOf(term: Term, x: Value, side: Side, hasSeries = true): Edge {
    if (x.exact === null) return limitBeside(term, x.value, side) ?? UNKNOWN;
    const location: Location = { type: 'point', point: x.exact, side };
    const edge = hasSeries ? toEdge(limitOf(term, location)) : null;
    if (edge !== null && edge.type !== 'undefined') return edge;
    return extrapolate(term, x.exact, Math.abs(x.value) || 1, side);
}

/** Wert an einer nur gerundet bekannten Stelle des Definitionsbereichs, an dessen Rand sie liegt */
export function valueBeside(term: Term, x: number): Value | null {
    const edges = (['below', 'above'] as const).map((side) => limitBeside(term, x, side));
    const edge = edges.find((candidate) => candidate?.type === 'finite');
    return edge?.type === 'finite' ? edge.value : null;
}
