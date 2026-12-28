import type { Condition } from '../calculus/parse.ts';
import { ZERO, type Term } from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { TooManyZeros } from '../calculus/zeros.ts';
import {
    compareValues,
    mergeCells,
    type Anatomy,
    type Bounds,
    type Cell,
    type Inflection,
    type OpenKind,
    type Place,
    type Range,
    type ZeroPoint,
} from './anatomy.ts';
import { isBeyond, isFinite, toReadable, UNDEFINED, type Edge } from './edges.ts';
import { examineExact } from './exact-anatomy.ts';
import { domainOf } from './height.ts';
import { horizonOf, type Asymptote } from './horizon.ts';
import { imageOf, type ValueSet } from './image.ts';
import { examineNumerically } from './numeric-anatomy.ts';
import type { ExactFunction, PlotFunction } from './plot-function.ts';
import { periodOfFunction, symmetryOf, type Symmetry } from './symmetry.ts';

export type { Value } from '../calculus/value.ts';
export type { Bounds, Contact, Inflection, OpenKind, ZeroPoint } from './anatomy.ts';
export type { Edge } from './edges.ts';
export type { Asymptote } from './horizon.ts';
export type { RangeEnd, RangePart, ValueSet } from './image.ts';

export interface Extremum {
    readonly x: Value;
    readonly y: Value;
    readonly kind: 'maximum' | 'minimum';
    /** Größter oder kleinster Wert im ganzen Intervall */
    readonly isGlobal: boolean;
    /** Spitze ohne waagerechte Tangente, wie bei |x| */
    readonly isKink: boolean;
    /** Einzelner Wert an einer Sprungstelle, wie bei x mod 2 */
    readonly isJump: boolean;
}
export interface Singularity {
    readonly x: Value;
    /** f(x); `null`, wenn es dort keinen Wert gibt oder er nicht feststeht */
    readonly own: Value | null;
    /** `point`: Neben der Stelle gibt es auf beiden Seiten keine Werte. */
    readonly kind: 'edge' | 'gap' | 'jump' | 'point' | 'pole' | 'unknown';
    readonly below: Edge;
    readonly above: Edge;
}

export interface Section<Direction extends string> extends Range {
    readonly direction: Direction;
}
export type Trend = 'constant' | 'falling' | 'rising';
type Bend = 'concave' | 'convex' | 'straight';

export interface Discussion {
    readonly interval: Bounds;
    /** `false`, wenn Stellen nur auf einem Raster gesucht wurden */
    readonly isExact: boolean;
    /** Zu viele Stellen im Intervall; dann fehlen Punkte und Abschnitte. */
    readonly isIncomplete: boolean;
    /** Punkte, von denen es außer den genannten noch weitere geben kann */
    readonly open: readonly OpenKind[];
    readonly conditions: readonly Condition[];
    readonly symmetry: Symmetry['kind'];
    /** Wie sicher die Aussage zur Symmetrie ist; `null` ohne exakten Term */
    readonly symmetryCertainty: Symmetry['certainty'] | null;
    readonly period: Term | null;
    readonly intercept: Value | null;
    readonly zeros: readonly ZeroPoint[];
    /** Abschnitte, auf denen f durchgehend 0 ist */
    readonly zeroRanges: readonly Range[];
    readonly extrema: readonly Extremum[];
    readonly inflections: readonly Inflection[];
    readonly singularities: readonly Singularity[];
    readonly trends: readonly Section<Trend>[];
    readonly bends: readonly Section<Bend>[];
    readonly behaviour: { readonly left: Edge; readonly right: Edge } | null;
    readonly asymptotes: readonly Asymptote[];
    /** Werte im Intervall; `null`, wenn f dort nirgends definiert oder die Liste unvollständig ist */
    readonly range: ValueSet | null;
}

// --- Stellen -------------------------------------------------------------------------------------

function kindOf({ own, below, above, isUnsettled }: Place): Singularity['kind'] {
    const edges = [below, above];
    if (edges.every(({ type }) => type === 'undefined')) return 'point';
    if (edges.some(({ type }) => type === 'infinite')) return 'pole';
    if (isUnsettled || edges.some(({ type }) => type === 'unknown')) return 'unknown';
    if (!isFinite(below) || !isFinite(above)) return 'edge';
    const isSame = compareValues(below.value, above.value) === 0;
    // Ein einzelner abweichender Wert wie sgn(0)² ist auch ein Sprung.
    return isSame && own === null ? 'gap' : 'jump';
}

const singularitiesOf = ({ places }: Anatomy): Singularity[] =>
    places
        .filter((place) => !place.isContinuous)
        .map((place) => ({
            x: place.x,
            kind: kindOf(place),
            below: place.below,
            above: place.above,
            own: place.own,
        }))
        // Zwischen zwei Lücken ohne eigenen Wert gibt es dort nichts zu berichten.
        .filter(({ kind, own }) => kind !== 'point' || own !== null);

/** Ob f auf einer Seite über (1) oder unter (−1) dem Wert der Stelle liegt; `null`, wenn offen */
function sideOf(edge: Edge, own: Value, cell: Cell | undefined, towards: -1 | 1): number | null {
    if (edge.type === 'infinite') return edge.sign;
    if (edge.type !== 'finite') return null;
    const order = compareValues(edge.value, own);
    if (order !== 0) return order;
    return typeof cell?.sign === 'number' ? towards * cell.sign : null;
}

/** Stellen, an denen f auf beiden Seiten höher oder auf beiden Seiten tiefer liegt */
function peaksOf({ slopes, places, heightAt, isKinkAt }: Anatomy): Omit<Extremum, 'isGlobal'>[] {
    return slopes.slice(1).flatMap((after, index) => {
        const before = slopes[index];
        const x = after.from;
        const place = places.find((candidate) => candidate.x === x);
        const y = place === undefined ? heightAt(x) : place.own;
        if (y === null || Number.isNaN(y.value)) return [];
        const own: Edge = { type: 'finite', value: y };
        const left = sideOf(place?.below ?? own, y, before, -1);
        const right = sideOf(place?.above ?? own, y, after, 1);
        if (left === null || right === null || left * right <= 0) return [];
        return [
            {
                x,
                y,
                kind: left < 0 ? 'maximum' : 'minimum',
                isKink: place?.isContinuous !== false && isKinkAt(x),
                isJump: place?.isContinuous === false,
            },
        ];
    });
}

/** Ob ein Extremum bewiesen der größte oder kleinste Wert im ganzen Intervall ist */
function isGlobalIn(range: ValueSet | null, { kind, y }: Omit<Extremum, 'isGlobal'>): boolean {
    if (range?.isComplete !== true) return false;
    const end = kind === 'maximum' ? range.parts.at(-1)?.high : range.parts[0]?.low;
    if (end?.value == null || isBeyond(end.value) || isBeyond(y)) return false;
    return end.isAttained && compareValues(end.value, y) === 0;
}

// --- Abschnitte ----------------------------------------------------------------------------------

type Names<Direction extends string> = Readonly<Record<'-1' | '0' | '1', Direction>>;

/** Fasst benachbarte Abschnitte mit gleichem Verlauf zusammen; ungeklärte bleiben weg. */
const sectionsOf = <Direction extends string>(
    cells: readonly Cell[],
    names: Names<Direction>,
    isInterrupted: (x: Value) => boolean,
): Section<Direction>[] =>
    mergeCells(cells, isInterrupted).flatMap(({ from, to, sign }) =>
        typeof sign === 'number' ? [{ from, to, direction: names[`${sign}`] }] : [],
    );

function describe(anatomy: Anatomy) {
    const { places, slopes, bends } = anatomy;
    const isInterrupted = (x: Value): boolean =>
        places.some((place) => place.x === x && !place.isContinuous);
    const isPlace = (x: Value): boolean => places.some((place) => place.x === x);
    const range = imageOf(anatomy);
    return {
        zeros: anatomy.zeros,
        zeroRanges: mergeCells(
            anatomy.zeroRanges.map((zeroRange) => ({ ...zeroRange, sign: 0 as const })),
            isInterrupted,
        ).map(({ from, to }) => ({ from, to })),
        extrema: peaksOf(anatomy).map((peak) => ({ ...peak, isGlobal: isGlobalIn(range, peak) })),
        inflections: anatomy.inflections,
        singularities: singularitiesOf(anatomy),
        trends: sectionsOf(
            slopes,
            { '-1': 'falling', '0': 'constant', '1': 'rising' },
            isInterrupted,
        ),
        bends: sectionsOf(bends, { '-1': 'concave', '0': 'straight', '1': 'convex' }, isPlace),
        range,
        open: anatomy.open,
    };
}

const NOTHING = {
    zeros: [],
    zeroRanges: [],
    extrema: [],
    inflections: [],
    singularities: [],
    trends: [],
    bends: [],
    range: null,
    open: [],
};

// --- Kurvendiskussion ----------------------------------------------------------------------------

/** `null`, wenn es im Intervall zu viele Stellen gibt, um sie einzeln zu untersuchen */
function examine(plot: PlotFunction, interval: Bounds): Anatomy | null {
    try {
        return plot.exact === null
            ? examineNumerically(plot, interval)
            : examineExact(plot.exact, interval);
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

const NO_TRAITS = {
    symmetry: null,
    symmetryCertainty: null,
    period: null,
    behaviour: null,
    asymptotes: [],
};

/** Was für den ganzen Term gilt, unabhängig vom Intervall */
function describeTerm(exact: ExactFunction | null, interval: Bounds) {
    if (exact === null) {
        return NO_TRAITS;
    }
    if (domainOf(exact).isEmpty) {
        const behaviour = { left: UNDEFINED, right: UNDEFINED };
        const symmetry = { symmetry: null, symmetryCertainty: 'open' } as const;
        return { ...symmetry, period: null, behaviour, asymptotes: [] };
    }
    const { kind, certainty } = symmetryOf(exact, interval);
    const { left, right, asymptotes } = horizonOf(exact);
    return {
        symmetry: kind,
        symmetryCertainty: certainty,
        period: periodOfFunction(exact),
        behaviour: { left, right },
        asymptotes,
    };
}

/**
 * Untersucht f auf dem Intervall. Nullstellen von f, f′ und f″ sowie alle Lücken und Knicke teilen
 * es in Abschnitte, auf denen das Vorzeichen feststeht; daraus folgt jede weitere Aussage.
 */
export function discuss(plot: PlotFunction, interval: Bounds): Discussion {
    const { exact } = plot;
    const anatomy = examine(plot, interval);
    const intercept = toReadable(plot.valueAt(fromTerm(ZERO)));
    return {
        interval,
        isExact: exact !== null,
        isIncomplete: anatomy === null,
        conditions: exact?.conditions ?? [],
        ...describeTerm(exact, interval),
        intercept: Number.isNaN(intercept.value) ? null : intercept,
        ...(anatomy === null ? NOTHING : describe(anatomy)),
    };
}

/** Platzhalter für eine Funktion, deren Untersuchung nicht zu Ende kam */
export const withoutResult = (interval: Bounds): Discussion => ({
    interval,
    isExact: false,
    isIncomplete: true,
    conditions: [],
    ...NO_TRAITS,
    intercept: null,
    ...NOTHING,
});

export { intersect, searchIntersections } from './intersection.ts';
export type { Intersection, IntersectionSearch } from './intersection.ts';
