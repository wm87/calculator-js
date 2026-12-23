import { limitOf, type Location, type Side } from '../calculus/asymptotics.ts';
import { compareTerms, isProvablyZero } from '../calculus/identity.ts';
import { toFunction, valueOf } from '../calculus/numeric.ts';
import type { Condition } from '../calculus/parse.ts';
import { linearCoefficients } from '../calculus/polynomials.ts';
import { costOf, simplify } from '../calculus/simplify.ts';
import {
    fraction,
    integer,
    isFunction,
    isNumber,
    isZero,
    negate,
    number,
    PI,
    power,
    product,
    quotient,
    replace,
    subtermsOf,
    subtract,
    sum,
    TWO,
    X,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import { fromTerm, insert, recognize, type Value } from '../calculus/value.ts';
import { singularPointsIn, TooManyZeros, zerosIn, type Interval } from '../calculus/zeros.ts';
import {
    absolute,
    fromDecimal,
    greatestCommonDivisor,
    leastCommonMultiple,
} from '../exact/rational.ts';
import { meetsConditions, type ExactFunction, type PlotFunction } from './plot-function.ts';
import { scanBreaks, scanZeros } from './scan.ts';

export type { Value } from '../calculus/value.ts';

export type Edge =
    | { readonly type: 'finite'; readonly value: Value }
    | { readonly type: 'infinite'; readonly sign: -1 | 1 }
    /** Dort ist f nicht definiert. */
    | { readonly type: 'undefined' }
    /** Kein Grenzwert gefunden, etwa bei sin(1/x) */
    | { readonly type: 'unknown' };

export interface ZeroPoint {
    readonly x: Value;
    /** Vielfachheit; `null`, wenn sie nicht feststeht */
    readonly multiplicity: number | null;
    readonly changesSign: boolean;
}
export interface Extremum {
    readonly x: Value;
    readonly y: Value;
    readonly kind: 'maximum' | 'minimum';
    /** Größter oder kleinster Wert im ganzen Intervall */
    readonly isGlobal: boolean;
    /** Spitze ohne waagerechte Tangente, wie bei |x| */
    readonly isKink: boolean;
}
export interface Inflection {
    readonly x: Value;
    readonly y: Value;
    readonly slope: Value;
    /** Wendepunkt mit waagerechter Tangente */
    readonly isSaddle: boolean;
}
export interface Singularity {
    readonly x: Value;
    readonly kind: 'edge' | 'gap' | 'jump' | 'pole' | 'unknown';
    readonly below: Edge;
    readonly above: Edge;
}

export interface Section<Direction extends string> {
    readonly from: Value;
    readonly to: Value;
    readonly direction: Direction;
}
export type Trend = 'constant' | 'falling' | 'rising';
export type Bend = 'concave' | 'convex' | 'straight';

export interface Asymptote {
    /** Näherungskurve, meist eine Gerade */
    readonly term: Term;
    readonly side: 'both' | 'left' | 'right';
}
export interface RangeEnd {
    readonly value: Value | null;
    readonly isAttained: boolean;
}

export interface Discussion {
    readonly interval: Interval;
    /** `false`, wenn Stellen nur auf einem Raster gesucht wurden */
    readonly isExact: boolean;
    /** Zu viele Stellen im Intervall; dann fehlen Punkte und Abschnitte. */
    readonly isIncomplete: boolean;
    readonly conditions: readonly Condition[];
    readonly symmetry: 'even' | 'odd' | null;
    readonly period: Term | null;
    readonly intercept: Value | null;
    readonly zeros: readonly ZeroPoint[];
    /** Abschnitte, auf denen f durchgehend 0 ist */
    readonly zeroRanges: readonly { readonly from: Value; readonly to: Value }[];
    readonly extrema: readonly Extremum[];
    readonly inflections: readonly Inflection[];
    readonly singularities: readonly Singularity[];
    readonly trends: readonly Section<Trend>[];
    readonly bends: readonly Section<Bend>[];
    readonly behaviour: { readonly left: Edge; readonly right: Edge } | null;
    readonly asymptotes: readonly Asymptote[];
    /** Werte im Intervall; `null`, wenn f dort nirgends definiert ist */
    readonly range: { readonly low: RangeEnd; readonly high: RangeEnd } | null;
}

const SAME_POINT = 1e-9;
const NUMERIC_ZERO = 1e-9;
/** Längere exakte Werte sind als Dezimalzahl besser lesbar. */
const MAX_COST = 16;
const MAX_MULTIPLICITY = 8;
const MAX_ASYMPTOTE_DEGREE = 4;

const isClose = (a: number, b: number, tolerance = SAME_POINT): boolean =>
    Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));

const numeric = (value: number): Value => ({
    value: Math.abs(value) < NUMERIC_ZERO ? 0 : value,
    exact: null,
});
/** Grenzen sind eingegebene Zahlen und damit exakt. */
const endOf = (value: number): Value => fromTerm(number(fromDecimal(value)));

// --- Exakte Stellen ------------------------------------------------------------------------------

/** Setzt eine Stelle ein; ohne exakte Stelle oder bei unhandlichem Ergebnis nur als Zahl. */
function substitute(term: Term, x: Value): Value {
    const value = toFunction(term)(x.value);
    if (x.exact === null) return numeric(value);
    const exact = insert(term, x.exact);
    if (exact?.isConstant !== true || costOf(exact) > MAX_COST) return numeric(value);
    const result = valueOf(exact);
    return Number.isFinite(result) ? { value: result, exact } : numeric(value);
}

function uniqueValues(values: readonly Value[]): Value[] {
    const sorted = values.toSorted((a, b) => a.value - b.value);
    const result: Value[] = [];
    for (const value of sorted) {
        const last = result.at(-1);
        if (last === undefined || !isClose(last.value, value.value)) result.push(value);
        else if (last.exact === null) result[result.length - 1] = value;
    }
    return result;
}

/** Alles, was die Einteilung des Intervalls über f wissen muss */
interface Candidates {
    readonly zeros: readonly Value[];
    readonly stationary: readonly Value[];
    readonly inflections: readonly Value[];
    readonly breaks: readonly Value[];
}

function exactCandidates({ term, first, second, conditions }: ExactFunction, interval: Interval) {
    const solve = (equation: Term): Value[] =>
        zerosIn(equation, interval).map((zero) => recognize(equation, zero));
    return {
        zeros: solve(term),
        stationary: solve(first),
        inflections: solve(second),
        breaks: uniqueValues([
            ...singularPointsIn(term, interval),
            ...singularPointsIn(first, interval),
            ...conditions.flatMap((condition) => boundariesOf(condition, interval)),
        ]),
    };
}

/** Stellen, an denen eine Bedingung gerade noch oder nicht mehr gilt */
function boundariesOf({ kind, term }: Condition, interval: Interval): Value[] {
    if (kind !== 'unit') return zerosIn(term, interval);
    return [1, -1].flatMap((bound) => zerosIn(subtract(term, integer(bound)), interval));
}

/** Breite, über die der Differenzenquotient einen Knick verschmiert */
const KINK_WIDTH = 1e-4;

function numericCandidates({ value, slope }: PlotFunction, interval: Interval): Candidates {
    const jumps = scanBreaks(value, interval);
    const isFar = (x: number, others: readonly number[]): boolean =>
        others.every((other) => Math.abs(other - x) > 10 * KINK_WIDTH);
    const kinks = scanBreaks(slope, interval, KINK_WIDTH).filter((x) =>
        isFar(x, [...jumps, interval.from, interval.to]),
    );
    const breaks = [...jumps, ...kinks];
    const stationary = scanZeros(slope, interval, breaks).filter((x) => isFar(x, breaks));
    // Doppelte Nullstellen haben keinen Vorzeichenwechsel, liegen aber in einem Extremum.
    const isZeroAt = (x: number): boolean => Math.abs(value(x)) < NUMERIC_ZERO;
    const touches = [...stationary, ...breaks].filter(
        (x) => isZeroAt(x) && !isZeroAt(x - KINK_WIDTH) && !isZeroAt(x + KINK_WIDTH),
    );
    return {
        zeros: uniqueValues([...scanZeros(value, interval, jumps), ...touches].map(numeric)),
        stationary: uniqueValues(stationary.map(numeric)),
        // Zweite Differenzen sind für verlässliche Wendepunkte zu ungenau.
        inflections: [],
        breaks: uniqueValues(breaks.map(numeric)),
    };
}

// --- Verhalten an einzelnen Stellen --------------------------------------------------------------

/** Schätzt den einseitigen Grenzwert aus immer näheren Funktionswerten. */
function estimateEdge(f: (x: number) => number, x: number, side: Side): Edge {
    const direction = side === 'above' ? 1 : -1;
    const scale = Math.max(1, Math.abs(x));
    const values = [1e-3, 1e-5, 1e-7].map((step) => f(x + direction * step * scale));
    const [far = NaN, middle = NaN, near = NaN] = values;
    if (Number.isNaN(near)) return { type: 'undefined' };
    const isGrowing = Math.abs(near) > 1.5 * Math.abs(middle) && Math.abs(middle) > Math.abs(far);
    if (isGrowing && Math.abs(near) > 1e3) return { type: 'infinite', sign: near > 0 ? 1 : -1 };
    if (Math.abs(near - middle) < 1e-3 * Math.max(1, Math.abs(near))) {
        // Genauer als der verbleibende Abstand zur Stelle ist die Schätzung nicht.
        const isVanishing = Math.abs(near) < 1e-5 && Math.abs(near) < Math.abs(middle) / 10;
        return { type: 'finite', value: numeric(isVanishing ? 0 : Number(near.toPrecision(6))) };
    }
    return { type: 'unknown' };
}

function edgeAt(plot: PlotFunction, x: Value, side: Side): Edge {
    const direction = side === 'above' ? 1 : -1;
    const beside = x.value + direction * 1e-6 * Math.max(1, Math.abs(x.value));
    if (!plot.isAllowed(beside)) return { type: 'undefined' };
    if (plot.exact !== null && x.exact !== null) {
        const limit = limitOf(plot.exact.term, { type: 'point', point: x.exact, side });
        const edge = toEdge(limit);
        if (edge !== null) return edge;
    }
    return estimateEdge(plot.value, x.value, side);
}

function toEdge(limit: ReturnType<typeof limitOf>): Edge | null {
    switch (limit.type) {
        case 'finite':
            return { type: 'finite', value: fromTerm(simplify(limit.value)) };
        case 'infinite':
            return limit;
        case 'undefined':
            return { type: 'undefined' };
        case 'unknown':
            return null;
    }
}

interface Break {
    readonly x: Value;
    readonly below: Edge;
    readonly above: Edge;
    readonly isContinuous: boolean;
}

const isFinite = (edge: Edge): edge is Edge & { readonly type: 'finite' } => edge.type === 'finite';

function examineBreak(plot: PlotFunction, x: Value): Break {
    const [below, above] = [edgeAt(plot, x, 'below'), edgeAt(plot, x, 'above')];
    const own = plot.isAllowed(x.value, true) ? plot.value(x.value) : NaN;
    const isContinuous =
        isFinite(below) &&
        isFinite(above) &&
        isClose(below.value.value, above.value.value, 1e-6) &&
        isClose(own, below.value.value, 1e-6);
    return { x, below, above, isContinuous };
}

function classifyBreak({ x, below, above, isContinuous }: Break): Singularity[] {
    if (isContinuous) return [];
    const edges = [below, above];
    if (edges.every(({ type }) => type === 'undefined')) return [];
    let kind: Singularity['kind'] = 'unknown';
    if (edges.some(({ type }) => type === 'infinite')) kind = 'pole';
    else if (edges.some(({ type }) => type === 'undefined')) kind = 'edge';
    else if (isFinite(below) && isFinite(above)) {
        kind = isClose(below.value.value, above.value.value, 1e-6) ? 'gap' : 'jump';
    }
    return [{ x, kind, below, above }];
}

/** Ordnung der ersten Ableitung, die an der Nullstelle nicht verschwindet */
function multiplicityAt({ term, first, second }: ExactFunction, x: Value): number | null {
    let derivative = term;
    for (let order = 0; order < MAX_MULTIPLICITY; order += 1) {
        const { value, exact } = substitute(derivative, x);
        const vanishes = exact === null ? Math.abs(value) < 1e-7 : isZero(exact);
        if (Number.isNaN(value)) return null;
        if (!vanishes) return order === 0 ? null : order;
        if (order === 0) derivative = first;
        else if (order === 1) derivative = second;
        // Höhere Ableitungen werden schnell unhandlich; nur bei Polynomen lohnt sich das.
        else return multiplicityOfPolynomial(term, x, order);
    }
    return null;
}

function multiplicityOfPolynomial(term: Term, x: Value, minimum: number): number | null {
    if (x.exact === null) return null;
    for (let order = minimum; order <= MAX_MULTIPLICITY; order += 1) {
        const divisor = power(subtract(X, x.exact), integer(-order));
        const limit = limitOf(product(term, divisor), {
            type: 'point',
            point: x.exact,
            side: 'above',
        });
        if (limit.type === 'finite' && !isZero(limit.value)) return order;
        if (limit.type !== 'finite') return null;
    }
    return null;
}

// --- Abschnitte ----------------------------------------------------------------------------------

/** Vorzeichen auf einem offenen Abschnitt ohne Nullstellen; `null`, wo f nicht definiert ist */
function signBetween(f: (x: number) => number, from: number, to: number): number | null {
    const values = [0.5, 0.31, 0.73].map((share) => f(from + share * (to - from)));
    const known = values.filter((value) => !Number.isNaN(value));
    if (known.length < values.length) return null;
    const largest = known.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
    return Math.abs(largest) < 1e-9 ? 0 : Math.sign(largest);
}

interface Cell {
    readonly from: Value;
    readonly to: Value;
    readonly sign: number | null;
}

function divide(f: (x: number) => number, points: readonly Value[], interval: Interval): Cell[] {
    const inner = points.filter(({ value }) => value > interval.from && value < interval.to);
    const nodes = uniqueValues([endOf(interval.from), ...inner, endOf(interval.to)]);
    return nodes.slice(1).map((to, index) => {
        const from = nodes[index] ?? to;
        return { from, to, sign: signBetween(f, from.value, to.value) };
    });
}

/** Fasst benachbarte Abschnitte mit gleichem Verlauf zusammen, wenn f dazwischen stetig ist. */
function mergeCells<Direction extends string>(
    cells: readonly Cell[],
    names: Readonly<Record<'-1' | '0' | '1', Direction>>,
    isInterrupted: (x: Value) => boolean,
): Section<Direction>[] {
    const sections: Section<Direction>[] = [];
    for (const { from, to, sign } of cells) {
        if (sign === null) continue;
        const direction = names[String(sign) as '-1' | '0' | '1'];
        const last = sections.at(-1);
        const isContinued =
            last?.direction === direction && last.to.value === from.value && !isInterrupted(from);
        if (isContinued) sections[sections.length - 1] = { ...last, to };
        else sections.push({ from, to, direction });
    }
    return sections;
}

const neighboursOf = (cells: readonly Cell[], x: Value) => ({
    before: cells.find(({ to }) => isClose(to.value, x.value))?.sign ?? null,
    after: cells.find(({ from }) => isClose(from.value, x.value))?.sign ?? null,
});

// --- Eigenschaften des ganzen Terms --------------------------------------------------------------

function symmetryOf({ term, conditions }: ExactFunction): Discussion['symmetry'] {
    // Der Definitionsbereich muss selbst symmetrisch sein: x·(x − 1)/(x − 1) ist nicht ungerade.
    const checks = conditions.map((condition) => ({
        ...condition,
        evaluate: toFunction(condition.term),
    }));
    const limits = { from: -1000, to: 1000 };
    try {
        const probes = conditions.flatMap((condition) =>
            boundariesOf(condition, limits).flatMap(({ value }) => [value, value + 0.01]),
        );
        const isBalanced = [...probes, 0.37, 2.9, 41].every(
            (x) => meetsConditions(checks, x, 1e-9) === meetsConditions(checks, -x, 1e-9),
        );
        if (!isBalanced) return null;
    } catch (error) {
        if (!(error instanceof TooManyZeros)) throw error;
    }
    if (term.isConstant) return 'even';
    const mirrored = simplify(replace(term, X, negate(X)));
    if (compareTerms(mirrored, term) === 'proven') return 'even';
    return compareTerms(mirrored, negate(term)) === 'proven' ? 'odd' : null;
}

/** Kleinste gefundene Periode, durch Einsetzen von x + p bewiesen */
function periodOf({ term }: ExactFunction): Term | null {
    const rates = subtermsOf(term).flatMap((part) => {
        if (!isFunction(part, 'sin', 'cos', 'tan') || part.isConstant) return [];
        return [linearCoefficients(part.argument)?.slope ?? null];
    });
    const [reference] = rates;
    if (reference === undefined || reference === null) return null;
    let numerator = 0n;
    let denominator = 1n;
    for (const rate of rates) {
        const ratio = rate === null ? null : simplify(quotient(rate, reference));
        // Schwingungen mit irrationalem Frequenzverhältnis haben keine gemeinsame Periode.
        if (ratio === null || !isNumber(ratio)) return null;
        numerator = greatestCommonDivisor(numerator, ratio.value.n);
        denominator = leastCommonMultiple(denominator, ratio.value.d);
    }
    const isBackwards = valueOf(reference) < 0;
    const whole = product(
        TWO,
        PI,
        fraction(absolute(denominator), absolute(numerator)),
        power(isBackwards ? negate(reference) : reference, integer(-1)),
    );
    const isPeriod = (candidate: Term): boolean =>
        compareTerms(simplify(replace(term, X, sum(X, candidate))), term) === 'proven';
    if (!isPeriod(whole)) return null;
    const part = [4, 3, 2].map((count) => product(whole, fraction(1, count))).find(isPeriod);
    return simplify(part ?? whole);
}

const infinity = (sign: -1 | 1): Location => ({ type: 'infinity', sign });

/** Näherungskurve im Unendlichen: Potenzen werden nacheinander abgezogen. */
function asymptoteAt(term: Term, sign: -1 | 1): Term | null {
    let rest = term;
    let result: Term = ZERO;
    for (let degree = MAX_ASYMPTOTE_DEGREE; degree >= 0; degree -= 1) {
        const limit = limitOf(product(rest, power(X, integer(-degree))), infinity(sign));
        if (limit.type !== 'finite') return null;
        if (isZero(limit.value)) continue;
        const part = product(limit.value, power(X, integer(degree)));
        result = sum(result, part);
        rest = simplify(subtract(rest, part));
    }
    // Ein Polynom ist nicht seine eigene Asymptote.
    return isZero(rest) ? null : simplify(result);
}

function asymptotesOf({ term }: ExactFunction): Asymptote[] {
    if (term.isConstant) return [];
    const [left, right] = [asymptoteAt(term, -1), asymptoteAt(term, 1)];
    if (left !== null && right !== null && isProvablyZero(subtract(left, right))) {
        return [{ term: right, side: 'both' }];
    }
    return [
        ...(left === null ? [] : [{ term: left, side: 'left' as const }]),
        ...(right === null ? [] : [{ term: right, side: 'right' as const }]),
    ];
}

function behaviourOf({ term }: ExactFunction): Discussion['behaviour'] {
    const at = (sign: -1 | 1): Edge => toEdge(limitOf(term, infinity(sign))) ?? { type: 'unknown' };
    return { left: at(-1), right: at(1) };
}

// --- Wertebereich --------------------------------------------------------------------------------

function rangeOf(
    height: (x: Value) => Value,
    ends: readonly [Value, Value],
    points: readonly { readonly y: Value }[],
    breaks: readonly Break[],
): Discussion['range'] {
    const [from, to] = ends;
    const attained = [
        ...points.map(({ y }) => y),
        ...[from, to, ...breaks.map(({ x }) => x)].map(height),
    ].filter(({ value }) => !Number.isNaN(value));
    const approached: Value[] = [];
    for (const { x, below, above } of breaks) {
        const edges = [
            ...(x.value > from.value ? [below] : []),
            ...(x.value < to.value ? [above] : []),
        ];
        for (const edge of edges) {
            if (edge.type === 'infinite') {
                approached.push({ value: edge.sign * Infinity, exact: null });
            }
            if (isFinite(edge)) approached.push(edge.value);
        }
    }
    const pick = (sign: -1 | 1): RangeEnd | null => {
        const [first, ...others] = [...attained, ...approached];
        if (first === undefined) return null;
        const best = others.reduce((a, b) => (sign * b.value > sign * a.value ? b : a), first);
        if (!Number.isFinite(best.value)) return { value: null, isAttained: false };
        const isBest = ({ value }: Value): boolean => isClose(value, best.value);
        const known = [...attained, ...approached].filter(isBest);
        return {
            value: known.find(({ exact }) => exact !== null) ?? best,
            isAttained: attained.some(isBest),
        };
    };
    const [low, high] = [pick(-1), pick(1)];
    return low === null || high === null ? null : { low, high };
}

// --- Kurvendiskussion ----------------------------------------------------------------------------

const NOTHING: Candidates = { zeros: [], stationary: [], inflections: [], breaks: [] };

function findCandidates(plot: PlotFunction, interval: Interval): Candidates | null {
    try {
        return plot.exact === null
            ? numericCandidates(plot, interval)
            : exactCandidates(plot.exact, interval);
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

/**
 * Untersucht f auf dem Intervall. Nullstellen von f, f′ und f″ sowie alle Lücken und Knicke teilen
 * es in Abschnitte, auf denen das Vorzeichen feststeht; daraus folgt jede weitere Aussage.
 */
export function discuss(plot: PlotFunction, interval: Interval): Discussion {
    const { exact } = plot;
    const candidates = findCandidates(plot, interval);
    const { zeros, stationary, inflections, breaks: places } = candidates ?? NOTHING;
    const isDefined = ({ value }: Value): boolean =>
        plot.isAllowed(value, true) && !Number.isNaN(plot.value(value));
    const breaks = places.map((x) => examineBreak(plot, x));
    const isInterrupted = (x: Value): boolean =>
        breaks.some((point) => !point.isContinuous && isClose(point.x.value, x.value));
    const isBreak = (x: Value): boolean => places.some(({ value }) => isClose(value, x.value));
    const height = (x: Value): Value => {
        if (!plot.isAllowed(x.value, true)) return numeric(NaN);
        if (exact === null) return numeric(plot.value(x.value));
        return substitute(exact.term, x);
    };

    const slopes =
        candidates === null ? [] : divide(plot.slope, [...stationary, ...places], interval);
    const bends =
        candidates === null || exact === null
            ? []
            : divide(plot.curvature, [...inflections, ...places], interval);

    const turning = uniqueValues([
        ...stationary,
        ...breaks.filter(({ isContinuous }) => isContinuous).map(({ x }) => x),
    ]).filter((x) => isDefined(x) && !isInterrupted(x));
    const peaks = turning.flatMap((x) => {
        const { before, after } = neighboursOf(slopes, x);
        if (before === null || after === null || before * after >= 0) return [];
        const kind: Extremum['kind'] = before > 0 ? 'maximum' : 'minimum';
        return [{ x, y: height(x), kind, isKink: isBreak(x) }];
    });
    const ends = [endOf(interval.from), endOf(interval.to)] as const;
    const range = candidates === null ? null : rangeOf(height, ends, peaks, breaks);
    const extrema = peaks.map((peak) => {
        const end = peak.kind === 'maximum' ? range?.high : range?.low;
        const isGlobal =
            end?.isAttained === true &&
            end.value !== null &&
            isClose(end.value.value, peak.y.value);
        return { ...peak, isGlobal };
    });

    const turns = inflections.flatMap((x) => {
        if (!isDefined(x) || isBreak(x)) return [];
        const { before, after } = neighboursOf(bends, x);
        if (before === null || after === null || before * after >= 0) return [];
        const slope = exact === null ? numeric(plot.slope(x.value)) : substitute(exact.first, x);
        const isSaddle = slope.exact === null ? Math.abs(slope.value) < 1e-6 : isZero(slope.exact);
        return [{ x, y: height(x), slope, isSaddle }];
    });

    const trends = mergeCells(
        slopes,
        { '-1': 'falling', '0': 'constant', '1': 'rising' },
        isInterrupted,
    );

    return {
        interval,
        isExact: exact !== null,
        isIncomplete: candidates === null,
        conditions: exact?.conditions ?? [],
        symmetry: exact === null ? null : symmetryOf(exact),
        period: exact === null ? null : periodOf(exact),
        intercept: isDefined(numeric(0))
            ? height(exact === null ? numeric(0) : fromTerm(ZERO))
            : null,
        zeros: zeros.filter(isDefined).map((x) => {
            const multiplicity = exact === null ? null : multiplicityAt(exact, x);
            const gap = 1e-4 * Math.max(1, Math.abs(x.value));
            const isCrossing = plot.value(x.value - gap) * plot.value(x.value + gap) < 0;
            return {
                x,
                multiplicity,
                changesSign: multiplicity === null ? isCrossing : multiplicity % 2 === 1,
            };
        }),
        zeroRanges: trends.filter(({ from, to, direction }) => {
            const middle = plot.value((from.value + to.value) / 2);
            return direction === 'constant' && Math.abs(middle) < NUMERIC_ZERO;
        }),
        extrema,
        inflections: turns,
        singularities: breaks.flatMap(classifyBreak),
        trends,
        bends: mergeCells(bends, { '-1': 'concave', '0': 'straight', '1': 'convex' }, isBreak),
        behaviour: exact === null ? null : behaviourOf(exact),
        asymptotes: exact === null ? [] : asymptotesOf(exact),
        range,
    };
}

export interface Intersection {
    readonly x: Value;
    readonly y: Value;
}

/** Schnittpunkte zweier Funktionen; `null` bei zu vielen oder unendlich vielen */
export function intersect(
    a: PlotFunction,
    b: PlotFunction,
    interval: Interval,
): Intersection[] | null {
    if (a.exact === null || b.exact === null) {
        const difference = (x: number): number => a.value(x) - b.value(x);
        const breaks = scanBreaks(difference, interval);
        return scanZeros(difference, interval, breaks).map((x) => ({
            x: numeric(x),
            y: numeric(a.value(x)),
        }));
    }
    const { term } = a.exact;
    const difference = simplify(subtract(term, b.exact.term));
    if (isZero(difference)) return null;
    try {
        return zerosIn(difference, interval)
            .map((zero) => recognize(difference, zero))
            .filter(({ value }) => !Number.isNaN(a.value(value)) && !Number.isNaN(b.value(value)))
            .map((x) => ({ x, y: substitute(term, x) }));
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}
