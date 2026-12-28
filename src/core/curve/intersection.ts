import { valueAt, type Formula } from '../calculus/precise.ts';
import { isGenuineZero, isolatingFactorsOf } from '../calculus/probe.ts';
import { simplify } from '../calculus/simplify.ts';
import { MINUS_ONE, subtract, ZERO } from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { searchQuietly, searchZeros, TooManyZeros } from '../calculus/zeros.ts';
import { productOf, sumOf } from '../standard/formula.ts';
import type { Bounds, Range } from './anatomy.ts';
import { approximation, toReadable } from './edges.ts';
import { flatRangesOf, recognizeAll, withIsolated } from './exact-anatomy.ts';
import { heightOf } from './height.ts';
import { examineNumerically } from './numeric-anatomy.ts';
import { isSameFormula, NumericProbe, rounded } from './numeric-probe.ts';
import type { ExactFunction, PlotFunction } from './plot-function.ts';
import { PLACE_ERROR, truePlaceOf, valueAtPlace, type Differentiable } from './true-place.ts';

export interface Intersection {
    readonly x: Value;
    readonly y: Value;
}

export interface IntersectionSearch {
    readonly points: readonly Intersection[];
    /** Abschnitte, auf denen beide Graphen zusammenfallen */
    readonly overlaps: readonly Range[];
    /** Es ist bewiesen, dass es im Intervall keine weiteren gibt. */
    readonly isComplete: boolean;
    /**
     * `crowded`: Es gibt mehr Schnittpunkte, als sich einzeln angeben lassen. `unsettled`: Die
     * Funktionen springen oder schwingen zu oft, um welche zu suchen. Die Liste ist dann leer.
     */
    readonly outcome: 'crowded' | 'listed' | 'unsettled';
}

const withoutList = (outcome: 'crowded' | 'unsettled'): IntersectionSearch => ({
    points: [],
    overlaps: [],
    isComplete: false,
    outcome,
});

function searchExactly(a: ExactFunction, b: ExactFunction, interval: Bounds): IntersectionSearch {
    const difference = simplify(subtract(a.term, b.term));
    const first = simplify(subtract(a.first, b.first));
    const conditions = [...a.conditions, ...b.conditions];
    const search = searchZeros(difference, interval);
    const { zeros } = search;
    const isFlat = search.isFlat || search.seemsFlat === true;
    // Wo nur eine einzelne Stelle zum Definitionsbereich gehört, sucht der Term nicht.
    const isolated = isolatingFactorsOf(conditions).map((part) => ({
        part,
        found: searchQuietly(() => searchZeros(part, interval)),
    }));
    const candidates = withIsolated(
        recognizeAll(difference, zeros),
        isolated.flatMap(({ part, found }) => recognizeAll(part, found?.zeros ?? [])),
        interval,
    );
    const verdicts = candidates.map((x) => isGenuineZero(difference, conditions, x));
    const points = candidates
        .filter((_, index) => verdicts[index] === true)
        .map((x) => ({ x, y: heightAtCrossing(a, b, { term: difference, first }, x) }));
    const overlaps = isFlat
        ? flatRangesOf(
              {
                  term: difference,
                  first,
                  second: simplify(subtract(a.second, b.second)),
                  conditions,
              },
              interval,
          )
        : [];
    // Dass beide zusammenfallen, steht dann fest, aber nicht wo.
    if (isFlat && overlaps.length === 0) return withoutList('crowded');
    const isComplete =
        search.isComplete &&
        isolated.every(({ found }) => found?.isComplete === true) &&
        !verdicts.includes(null);
    return { points, overlaps, isComplete, outcome: 'listed' };
}

/** Lagen um eine gerundete Stelle, im Verhältnis zu ihrem größten Fehler */
const NEARBY = [-1, -0.5, 0, 0.5, 1] as const;

/**
 * So stark schwankt eine Funktion, solange die Stelle x nur gerundet bekannt ist. An ihrer Steigung
 * wäre das nicht abzulesen: Bei ∛u ist sie an der Nullstelle von u unendlich groß.
 */
function swayOf(valueOf: (x: number) => number, x: number, own = NaN): number {
    const around = NEARBY.map((share) => valueOf(x + share * PLACE_ERROR * Math.abs(x)));
    // √u hat dort nur auf einer Seite Werte. Die Spitze von e^(−|u|) kann schmaler sein als der
    // Abstand der Proben; dann verrät sie nur der Wert an der Stelle selbst.
    const values = [own, ...around].filter((value) => !Number.isNaN(value));
    const sway = Math.max(...values) - Math.min(...values);
    return values.length < 2 || Number.isNaN(sway) ? Infinity : sway;
}

/** So weit dürfen zwei Funktionen an ihrer Schnittstelle durch Rundung noch auseinander liegen. */
const AGREEMENT = 1e-12;

const agree = (a: Value, b: Value): boolean =>
    Math.abs(a.value - b.value) <= AGREEMENT * Math.abs(a.value);

/** Der exakte von zwei gleichen Werten, wenn es einen gibt */
const clearer = (a: Value, b: Value): Value => (a.exact === null ? b : a);

/**
 * Gemeinsamer Wert an einer gerundeten Schnittstelle. Wo eˣ − x¹⁰ den Graphen von x trifft, ändert es
 * sich in der letzten Stelle von x um mehr, als x selbst ausmacht; erst an der wahren Stelle stimmen
 * beide überein.
 */
function sharedValueNear(
    a: ExactFunction,
    b: ExactFunction,
    equation: Differentiable,
    x: number,
): Value | null {
    const place = truePlaceOf(equation.term, x, equation);
    if (place === null) return null;
    const [own, other] = [a, b].map(({ term }) => valueAtPlace(term, place, x));
    return own && other && agree(own, other) ? toReadable(clearer(own, other)) : null;
}

interface Reading {
    readonly y: Value;
    readonly sway: number;
}

/**
 * Wert einer der beiden Funktionen an einer Schnittstelle. An einer gerundeten kann ein exakter Wert
 * von der Nullstelle eines inneren Teils stammen, die nur daneben liegt; sicher ist er dort nicht.
 */
function readingAt(exact: ExactFunction, x: Value): Reading {
    const own = heightOf(exact, x);
    const y = x.exact !== null || exact.term.isConstant ? own : { ...own, exact: null };
    const valueOf = (place: number): number => valueAt(exact.term, place, 'quick') ?? NaN;
    return { y, sway: swayOf(valueOf, x.value, y.value) };
}

/** Gemeinsamer Wert an einer Schnittstelle; exakt bekannt ist oft nur einer. */
function heightAtCrossing(
    a: ExactFunction,
    b: ExactFunction,
    equation: Differentiable,
    x: Value,
): Value {
    const shared = x.exact === null ? sharedValueNear(a, b, equation, x.value) : null;
    if (shared !== null) return shared;
    // Sonst zählt die Funktion, die im Umkreis der Stelle weniger schwankt.
    const [own, other] = [readingAt(a, x), readingAt(b, x)];
    const [calm, wild] = other.sway < own.sway ? [other.y, own.y] : [own.y, other.y];
    if (calm.exact !== null) return calm;
    return wild.exact !== null || Number.isNaN(calm.value) ? wild : calm;
}

/** Unterschied zweier Werte, exakt, damit nahe einer Berührstelle nicht alles null ist */
function differenceOf(a: Value, b: Value): Value {
    if (a.exact === null || b.exact === null) {
        const difference = a.value - b.value;
        return difference === 0 ? approximation(0) : rounded(difference);
    }
    return fromTerm(simplify(subtract(a.exact, b.exact)));
}

function errorOfDifference(a: PlotFunction, b: PlotFunction, x: number): number {
    const size = Math.abs(a.value(x) - b.value(x));
    const passed = a.errorAt(x) + b.errorAt(x);
    return Number.isNaN(size) ? passed : passed + Number.EPSILON * size;
}

function searchNumerically(a: PlotFunction, b: PlotFunction, interval: Bounds): IntersectionSearch {
    const difference = {
        value: (x: number): number => a.value(x) - b.value(x),
        valueAt: (x: Value): Value => differenceOf(a.valueAt(x), b.valueAt(x)),
        formulaAt: (x: number): Formula | null => {
            const [first, second] = [a.formulaAt(x), b.formulaAt(x)];
            if (first === null || second === null) return null;
            if (isSameFormula(first, second)) return ZERO;
            return sumOf(first, productOf(MINUS_ONE, second));
        },
        errorAt: (x: number): number => errorOfDifference(a, b, x),
        seams: {
            steps: [...a.seams.steps, ...b.seams.steps],
            corners: [...a.seams.corners, ...b.seams.corners],
            divisors: [...a.seams.divisors, ...b.seams.divisors],
            levels: [...a.seams.levels, ...b.seams.levels],
        },
    };
    const { zeros, zeroRanges } = examineNumerically(difference, interval);
    // An einer Stufe entscheidet sonst die Rundung der Stelle, welchen Wert floor(100x) dort hat.
    const probes = [a, b].map((plot) => ({ plot, probe: new NumericProbe(plot, interval) }));
    const heightAt = (x: number): Value => {
        const rated = probes.map(({ plot, probe }) => ({ probe, sway: swayOf(plot.value, x) }));
        const calmest = rated.reduce((best, own) => (own.sway < best.sway ? own : best));
        return calmest.probe.heightAt(x);
    };
    return {
        points: zeros.map(({ x }) => ({ x, y: heightAt(x.value) })),
        overlaps: zeroRanges,
        isComplete: false,
        outcome: 'listed',
    };
}

/** Sucht alle gemeinsamen Punkte zweier Graphen im Intervall. */
export function searchIntersections(
    a: PlotFunction,
    b: PlotFunction,
    interval: Bounds,
): IntersectionSearch {
    const isExact = a.exact !== null && b.exact !== null;
    try {
        return isExact
            ? searchExactly(a.exact, b.exact, interval)
            : searchNumerically(a, b, interval);
    } catch (error) {
        if (error instanceof TooManyZeros) return withoutList(isExact ? 'crowded' : 'unsettled');
        throw error;
    }
}

/** Die Schnittpunkte allein; `null`, wenn es zu viele oder unendlich viele sind */
export function intersect(
    a: PlotFunction,
    b: PlotFunction,
    interval: Bounds,
): readonly Intersection[] | null {
    const { points, overlaps, outcome } = searchIntersections(a, b, interval);
    return outcome !== 'listed' || overlaps.length > 0 ? null : points;
}
