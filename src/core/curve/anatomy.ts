import { isProvablyZero } from '../calculus/identity.ts';
import { certainSign } from '../calculus/precise.ts';
import { equals, number, subtract, type Term } from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { isClose } from '../calculus/zero.ts';
import type { Interval } from '../calculus/zeros.ts';
import { fromDecimal } from '../exact/rational.ts';
import type { Edge } from './edges.ts';
import type { Sign } from './signs.ts';

/**
 * Aufbau einer Funktion auf einem Intervall: die Stellen, an denen sich etwas ändert, und was
 * dazwischen gilt. Daraus folgt jede Aussage der Kurvendiskussion, gleich ob die Stellen exakt oder
 * auf einem Raster gefunden sind.
 */
export interface Anatomy {
    /** Lücken, Pole, Sprünge, Ränder und Knicke, von links nach rechts */
    readonly places: readonly Place[];
    readonly zeros: readonly ZeroPoint[];
    /** Abschnitte, auf denen f durchgehend 0 ist */
    readonly zeroRanges: readonly Range[];
    /** Verlauf: Vorzeichen von f′; geteilt wird auch an jeder Stelle aus `places`. */
    readonly slopes: readonly Cell[];
    /** Krümmung: Vorzeichen von f″ */
    readonly bends: readonly Cell[];
    readonly inflections: readonly Inflection[];
    /** Wert an einer Stelle, an der f stetig ist */
    readonly heightAt: (x: Value) => Value;
    /** Ob f an einer Extremstelle nachweislich keine waagerechte Tangente hat */
    readonly isKinkAt: (x: Value) => boolean;
    /** Arten von Stellen, deren Liste nicht bewiesen vollständig ist */
    readonly open: readonly OpenKind[];
}

/** Art von Stellen, deren Liste nicht bewiesen vollständig ist */
export type OpenKind = 'extrema' | 'inflections' | 'singularities' | 'zeros';

export interface Range {
    readonly from: Value;
    readonly to: Value;
}

/** `undefined`, wo f nicht erklärt ist; `open`, wo sich das Vorzeichen nicht beweisen lässt */
export type CellSign = Sign | 'open' | 'undefined';
export interface Cell extends Range {
    readonly sign: CellSign;
}

/** Stelle, an der f nicht glatt, nicht stetig oder nicht erklärt ist */
export interface Place {
    readonly x: Value;
    /** f(x); `null`, wenn es dort keinen Wert gibt oder er nicht feststeht */
    readonly own: Value | null;
    readonly below: Edge;
    readonly above: Edge;
    readonly isContinuous: boolean;
    /** Ob f(x) vom gemeinsamen Grenzwert abweichen kann, ohne dass es sich feststellen ließ */
    readonly isUnsettled: boolean;
}

/**
 * Wie der Graph eine Nullstelle erreicht: `ends`, wenn er nur auf einer Seite weitergeht, `alone` bei
 * einem einzelnen Punkt, `jumps` an einer Sprungstelle, `open`, wenn es nicht feststeht
 */
export type Contact = 'alone' | 'crosses' | 'ends' | 'jumps' | 'open' | 'touches';

export interface ZeroPoint {
    readonly x: Value;
    /** Vielfachheit; `null`, wenn es keine gibt, sie nicht feststeht oder zu groß zum Nennen ist */
    readonly multiplicity: number | null;
    readonly changesSign: boolean;
    readonly contact: Contact;
}
export interface Inflection {
    readonly x: Value;
    readonly y: Value;
    /** ±Infinity bei senkrechter Tangente oder jenseits von ±10³⁰⁸ */
    readonly slope: Value;
    readonly isVertical: boolean;
    /** Wendepunkt mit waagerechter Tangente */
    readonly isSaddle: boolean;
}

/** Untersuchtes Intervall; `ends` sind seine Grenzen, wie sie eingegeben sind, etwa −2π. */
export interface Bounds extends Interval {
    readonly ends?: readonly [from: Value, to: Value];
}

const meantBy = (value: number): Value => fromTerm(number(fromDecimal(value)));

/** Genaue Grenzen; eine Zahl allein steht für die Dezimalzahl, als die man sie schreibt. */
export const endsOf = ({ from, to, ends }: Bounds): readonly [from: Value, to: Value] =>
    ends ?? [meantBy(from), meantBy(to)];

// --- Vergleichen ---------------------------------------------------------------------------------

/** Berechnete Stellen und Werte sind mindestens so genau, relativ zu ihrer Größe. */
const PRECISION = 2 ** -40;
/** Dichter beieinander können exakte Werte liegen, die sich als Zahl kaum unterscheiden. */
const NEARBY = 1e-9;

/**
 * Vorzeichen von a − b. Exakte Werte vergleicht der Beweis, gerundete nur bis auf ihren Fehler;
 * `scale` ist die Größenordnung aller beteiligten Zahlen.
 */
export function compareValues(a: Value, b: Value, scale = 0): Sign {
    const difference = a.value - b.value;
    const estimate = difference > 0 ? 1 : difference < 0 ? -1 : 0;
    if (a.exact === null || b.exact === null) {
        const isSame =
            isClose(a.value, b.value, PRECISION) || Math.abs(difference) <= 2 ** -48 * scale;
        return isSame ? 0 : estimate;
    }
    const isFar = Number.isFinite(difference) && !isClose(a.value, b.value, NEARBY);
    return isFar ? estimate : (provenOrder(a.exact, b.exact) ?? estimate);
}

/** Welche der beiden Zahlen größer ist; `null`, wo es offen bleibt. 0 heißt bewiesen gleich. */
export function provenOrder(a: Term, b: Term): Sign | null {
    if (equals(a, b)) return 0;
    const difference = subtract(a, b);
    return certainSign(difference) ?? (isProvablyZero(difference) ? 0 : null);
}

/** Sortiert Stellen und fasst gleiche zusammen; der exakte Wert geht vor. */
export function mergePoints(points: readonly Value[], { from, to }: Interval): Value[] {
    const scale = 2 ** -4 * (to - from);
    const result: Value[] = [];
    for (const point of points.toSorted((a, b) => a.value - b.value || compareValues(a, b))) {
        const last = result.at(-1);
        if (last === undefined || compareValues(last, point, scale) !== 0) result.push(point);
        else if (last.exact === null) result[result.length - 1] = point;
    }
    return result;
}

export const isSamePoint = (a: Value, b: Value, { from, to }: Interval): boolean =>
    compareValues(a, b, 2 ** -4 * (to - from)) === 0;

/**
 * Stellen zwischen den Rändern samt diesen. Ein Rand wie 3.141592653589793 meint die Stelle π, die
 * er nur gerundet trifft.
 */
export function nodesOf(points: readonly Value[], interval: Bounds): Value[] {
    const [first, last] = endsOf(interval);
    const isEnd = (point: Value, end: Value): boolean => isClose(point.value, end.value, 2 ** -50);
    const inner = mergePoints(points, interval).filter(
        ({ value }) => value > interval.from && value < interval.to,
    );
    const meant = (end: Value): Value => points.find((point) => isEnd(point, end)) ?? end;
    return [
        meant(first),
        ...inner.filter((point) => !isEnd(point, first) && !isEnd(point, last)),
        meant(last),
    ];
}

export const rangesBetween = (nodes: readonly Value[]): Range[] =>
    nodes.slice(1).map((to, index) => ({ from: nodes[index] ?? to, to }));

/** Benachbarte Zellen mit demselben Vorzeichen als ein Abschnitt, wenn dazwischen nichts trennt */
export function mergeCells(
    cells: readonly Cell[],
    isInterrupted: (x: Value) => boolean,
): readonly Cell[] {
    const merged: Cell[] = [];
    for (const cell of cells) {
        const last = merged.at(-1);
        const isContinued =
            last?.sign === cell.sign && last.to === cell.from && !isInterrupted(cell.from);
        if (isContinued) merged[merged.length - 1] = { ...last, to: cell.to };
        else merged.push(cell);
    }
    return merged;
}

/** Wie der Graph die x-Achse erreicht, nach den Vorzeichen links und rechts */
export function contactOf(signs: readonly CellSign[]): Contact {
    const known = signs.filter((sign) => sign !== 'undefined');
    if (known.length === 0) return 'alone';
    if (known.length < signs.length) return 'ends';
    const [a, b] = known;
    if (typeof a !== 'number' || typeof b !== 'number' || a * b === 0) return 'open';
    return a * b < 0 ? 'crosses' : 'touches';
}
