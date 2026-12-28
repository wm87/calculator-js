import { compareRationals, type Rational } from '../exact/rational.ts';
import { narrow } from './bounds.ts';
import { isProvablyZero } from './identity.ts';
import { valueOf } from './numeric.ts';
import { certainSign, preciseValue } from './precise.ts';
import { equals, number, subtract, type Term } from './term.ts';

export interface Interval {
    readonly from: number;
    readonly to: number;
}

export interface Zero {
    /** ±Infinity, wenn der exakte Wert zu groß für eine Gleitkommazahl ist */
    readonly value: number;
    /** Exakter Wert oder `null`, wenn die Stelle nur numerisch bekannt ist */
    readonly exact: Term | null;
    /** Bewiesene Schranken einer gerundeten Stelle, oft enger als zwei Gleitkommazahlen */
    readonly enclosure?: Enclosure;
    /** Stetiger Term, der zwischen den Schranken das Vorzeichen wechselt; damit lassen sie sich verengen. */
    readonly source?: Term;
}

export interface Enclosure {
    readonly low: Rational;
    readonly high: Rational;
}

export interface ZeroSearch {
    readonly zeros: readonly Zero[];
    /** Es ist bewiesen, dass es im Intervall keine weiteren gibt. */
    readonly isComplete: boolean;
    /** Der Term ist bewiesen auf einem ganzen Abschnitt null; dessen Stellen fehlen in der Liste. */
    readonly isFlat: boolean;
    /** Solche Abschnitte, auch einzelne Stellen darin; fehlt die Angabe, ist er überall null. */
    readonly flatOn?: readonly Interval[];
    /** Auf einem ganzen Abschnitt lässt sich der Term nur nicht von null unterscheiden. */
    readonly seemsFlat?: boolean;
    /** Teile des Intervalls, in denen weitere liegen können; leer, wenn die Liste vollständig ist */
    readonly open: readonly Interval[];
}

/** Zu viele Stellen, etwa Polstellen des Tangens in einem unendlichen Intervall */
export class TooManyZeros extends Error {}

/** Mehr Lösungen in einem Intervall werden nicht einzeln verfolgt. */
export const MAX_ZEROS = 200;
/** Numerische Nullstellen sind auf wenige Einheiten der letzten Stelle genau. */
const SAME_POINT = 2 ** -46;
/**
 * Lassen sich so viele Paare nicht trennen, hat jede Stelle eine Wiederholung aus einer anderen
 * Umformung, und genauer hinzusehen brächte nichts mehr.
 */
const MAX_NARROWED = 6;
/** So nah beieinander könnten zwei Schreibweisen derselben Zahl liegen. */
const NEARBY = 1e-9;

export const complete = (zeros: readonly Zero[]): ZeroSearch => ({
    zeros,
    isComplete: true,
    isFlat: false,
    open: [],
});

export const NO_ZEROS = complete([]);
/** Der Term ist überall null. */
export const FLAT: ZeroSearch = { ...NO_ZEROS, isFlat: true };

export const incomplete = (zeros: readonly Zero[], open: readonly Interval[]): ZeroSearch => ({
    zeros,
    isComplete: open.length === 0,
    isFlat: false,
    open,
});

export function zeroAt(exact: Term): Zero {
    const { value } = preciseValue(exact);
    return { value: Number.isNaN(value) ? valueOf(exact) : value, exact };
}

/** Vereinigung der Nullstellen mehrerer Faktoren oder Fälle */
export function joinSearches(parts: readonly ZeroSearch[]): ZeroSearch {
    const flat = parts.filter(({ isFlat }) => isFlat);
    const flatOn = flat.every((part) => part.flatOn !== undefined)
        ? flat.flatMap((part) => part.flatOn ?? [])
        : [];
    return {
        zeros: parts.flatMap(({ zeros }) => zeros),
        isComplete: parts.every(({ isComplete }) => isComplete),
        isFlat: flat.length > 0,
        ...(flatOn.length === 0 ? {} : { flatOn }),
        ...(parts.some(({ seemsFlat }) => seemsFlat === true) ? { seemsFlat: true } : {}),
        open: parts.flatMap(({ open }) => open),
    };
}

/** Ob zwei Zahlen bis auf einen Anteil ihrer Größe gleich sind */
export const isClose = (a: number, b: number, tolerance: number): boolean =>
    a === b ||
    (Number.isFinite(a - b) && Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b)));

/** Ob die Stelle a bewiesen unter b liegt. Schranken, die sich berühren, sind offen. */
function isBelow(a: Enclosure, b: Enclosure): boolean {
    const order = compareRationals(a.high, b.low);
    const isPoint = compareRationals(a.low, b.high) === 0;
    return order < 0 || (order === 0 && !isPoint);
}

/** Auf welcher Seite der Schranken die exakte Stelle liegt; 0, wenn sie dazwischen liegen kann */
export function sideOf(exact: Term, { low, high }: Enclosure): -1 | 0 | 1 {
    if (certainSign(subtract(exact, number(low)), 'quick') === -1) return -1;
    return certainSign(subtract(exact, number(high)), 'quick') === 1 ? 1 : 0;
}

/** Ob eine exakte Stelle unter, über oder zwischen den Schranken einer anderen liegt */
function sideOfOther(exact: Term, enclosure: Enclosure): -1 | 1 | null {
    const side = sideOf(exact, enclosure);
    if (side !== 0) return side;
    const { low, high } = enclosure;
    if (exact.type !== 'number' || compareRationals(low, high) === 0) return null;
    // An den Schranken selbst hat f ein Vorzeichen; dort liegt die andere Stelle nicht.
    if (compareRationals(exact.value, low) === 0) return -1;
    return compareRationals(exact.value, high) === 0 ? 1 : null;
}

function orderOfExact(a: Term, b: Term): -1 | 0 | 1 | null {
    if (equals(a, b)) return 0;
    const difference = subtract(a, b);
    const sign = certainSign(difference, 'quick');
    return sign === null && isProvablyZero(difference) ? 0 : sign;
}

/** Bewiesene Reihenfolge zweier Stellen; `null`, wenn sie sich nicht unterscheiden lassen */
function orderOf(a: Zero, b: Zero): -1 | 0 | 1 | null {
    if (a.exact !== null && b.exact !== null) return orderOfExact(a.exact, b.exact);
    if (a.enclosure !== undefined && b.enclosure !== undefined) {
        if (isBelow(a.enclosure, b.enclosure)) return -1;
        return isBelow(b.enclosure, a.enclosure) ? 1 : null;
    }
    if (a.exact !== null && b.enclosure !== undefined) return sideOfOther(a.exact, b.enclosure);
    if (a.enclosure === undefined || b.exact === null) return null;
    const side = sideOfOther(b.exact, a.enclosure);
    if (side === null) return null;
    return side === 1 ? -1 : 1;
}

/**
 * Ob beide dieselbe Stelle sind; `null`, wenn sie sich nicht unterscheiden lassen. Verschiedene Werte
 * bleiben getrennt, auch wenn ihre Dezimalwerte fast gleich sind.
 */
export function isSame(a: Zero, b: Zero): boolean | null {
    const tolerance = a.exact === null || b.exact === null ? SAME_POINT : NEARBY;
    if (!isClose(a.value, b.value, tolerance)) return false;
    const order = orderOf(a, b);
    return order === null ? null : order === 0;
}

/** Nullstellen desselben Terms trennt schon die Suche; genauer hinzusehen brächte nichts. */
const haveDistinctSources = (a: Zero, b: Zero): boolean =>
    a.source !== undefined && b.source !== undefined && !equals(a.source, b.source);

/** Bei gleicher Gleitkommazahl entscheidet der Beweis: 200/3 liegt vor 66.66666666666667. */
const compare = (a: Zero, b: Zero): number =>
    a.value === b.value ? (orderOf(a, b) ?? 0) : a.value - b.value;

export const sortZeros = (zeros: readonly Zero[]): Zero[] => zeros.toSorted(compare);

/**
 * Sortiert und ohne Wiederholungen; der exakte Wert geht vor. `merged` nennt die Stellen, die nur
 * deshalb als eine zählen, weil sie sich nicht unterscheiden lassen.
 */
export function mergeZeros(zeros: readonly Zero[]): {
    readonly zeros: Zero[];
    readonly merged: Interval[];
} {
    const result: Zero[] = [];
    const merged: Interval[] = [];
    const isDistinct = (a: Zero, b: Zero): boolean =>
        merged.length < MAX_NARROWED &&
        haveDistinctSources(a, b) &&
        orderOf(narrow(a), narrow(b)) !== null;
    for (const zero of sortZeros(zeros.filter(({ value }) => !Number.isNaN(value)))) {
        const index = result.findIndex((other) => isSame(other, zero) ?? !isDistinct(other, zero));
        const known = result[index];
        if (known === undefined) {
            result.push(zero);
            continue;
        }
        if (isSame(known, zero) === null) merged.push({ from: known.value, to: zero.value });
        if (known.exact === null) result[index] = zero;
    }
    return { zeros: result, merged };
}

export const uniqueZeros = (zeros: readonly Zero[]): Zero[] => mergeZeros(zeros).zeros;

/** Ränder wie 3.141592653589793 meinen auch die Stelle π, die sie nur gerundet treffen. */
export function withRoundedEnds({ from, to }: Interval): Interval {
    const outward = (end: number, direction: -1 | 1): number => {
        const { MAX_VALUE } = Number;
        if (!Number.isFinite(end)) return end;
        const rounded = end + direction * 4 * 2 ** -52 * Math.abs(end);
        // Eine endliche Grenze bleibt endlich, auch dicht unter der größten Gleitkommazahl.
        return Math.min(MAX_VALUE, Math.max(-MAX_VALUE, rounded));
    };
    return { from: outward(from, -1), to: outward(to, 1) };
}

export function isInside({ value }: Zero, interval: Interval): boolean {
    const { from, to } = withRoundedEnds(interval);
    return value >= from && value <= to;
}
