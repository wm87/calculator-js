import { spentSteps } from '../budget.ts';
import type { Side } from '../calculus/asymptotics.ts';
import type { Condition } from '../calculus/parse.ts';
import { certainSign, valueAt } from '../calculus/precise.ts';
import { isGenuineZero, isolatingFactorsOf } from '../calculus/probe.ts';
import { integer, ONE, subtract, ZERO, type Term } from '../calculus/term.ts';
import { fromTerm, recognize, type Value } from '../calculus/value.ts';
import {
    searchSingularPoints,
    searchZeros,
    type Interval,
    type Zero,
    type ZeroSearch,
} from '../calculus/zeros.ts';
import {
    compareValues,
    contactOf,
    isSamePoint,
    mergeCells,
    mergePoints,
    nodesOf,
    rangesBetween,
    type Anatomy,
    type Bounds,
    type Cell,
    type CellSign,
    type Inflection,
    type OpenKind,
    type Place,
    type Range,
    type ZeroPoint,
} from './anatomy.ts';
import {
    approximation,
    edgeOf,
    finite,
    isBeyond,
    isFinite,
    markRounded,
    readable,
    UNDEFINED,
    UNKNOWN,
    type Edge,
} from './edges.ts';
import { domainOf, heightAtSolution, heightOf } from './height.ts';
import { differentiable, type Differentiable } from './true-place.ts';
import { constantAt } from './insertion.ts';
import { multiplicityAt } from './multiplicity.ts';
import type { ExactFunction } from './plot-function.ts';
import { SignProbe, type Domain, type Sign } from './signs.ts';

/** Anteile eines Abschnitts, an denen sein Vorzeichen bestimmt wird, zuletzt dicht an den Rändern */
const SHARES = [0.5, 0.31, 0.73, 2 ** -5, 1 - 2 ** -5, 2 ** -10, 1 - 2 ** -10, 2 ** -20, 2 ** -40];
/** An so vielen Stellen eines Abschnitts muss das Vorzeichen übereinstimmen. */
const EVIDENCE = 3;
/** Abstände der Proben neben einer Stelle, als Anteil des Platzes bis zur nächsten */
const BESIDE = [2 ** -5, 2 ** -12, 2 ** -19] as const;
/** So viele Rechenschritte dürfen die Reihen für alle Grenzwerte zusammen kosten. */
const SERIES_STEPS = 500_000;
/** Anteil eines Abschnitts, ab dem ein offener Teil seine Aussage unsicher macht */
const RELEVANT_SHARE = 1e-6;
/** Außerhalb dieses Umkreises, relativ zu Stelle und Intervall, wird nichts mehr zusammengefasst. */
const MERGED = 2 ** -38;

const placeIn = ({ from, to }: Range, share: number): number =>
    from.value + share * (to.value - from.value);

/** Sammelt, wo die Suche nach einer Art von Stellen offen blieb. */
class OpenParts {
    readonly #parts = new Map<OpenKind, readonly Interval[]>();

    note(kind: OpenKind, search: ZeroSearch): readonly Zero[] {
        if (!search.isComplete) this.add(kind, search.open);
        return search.zeros;
    }
    add(kind: OpenKind, parts: readonly Interval[] = []): void {
        this.#parts.set(kind, [...this.of(kind), ...parts]);
    }
    of(kind: OpenKind): readonly Interval[] {
        return this.#parts.get(kind) ?? [];
    }
    get kinds(): OpenKind[] {
        return [...this.#parts.keys()];
    }
    /** Wo weitere Stellen dieser Art liegen können, steht auch das Vorzeichen daneben nicht fest. */
    touches(kind: OpenKind, { from, to }: Range): boolean {
        const width = to.value - from.value;
        return [...this.of(kind), ...this.of('singularities')].some(
            (part) =>
                Math.min(to.value, part.to) - Math.max(from.value, part.from) >
                RELEVANT_SHARE * width,
        );
    }
}

/**
 * Exakte Werte zu numerischen Nullstellen. Liegt eine andere Nullstelle dem erratenen Wert näher, ist
 * er deren Wert: Neben 0 kann auch 3·10⁻⁷ eine sein.
 */
export function recognizeAll(term: Term, zeros: readonly Zero[]): Value[] {
    return zeros.map((zero) => {
        const known = recognize(term, zero);
        const distance = Math.abs(zero.value - known.value);
        const isTaken = zeros.some((other) => Math.abs(other.value - known.value) < distance);
        return markRounded(isTaken ? zero : known);
    });
}

/** Gefundene Nullstellen und dazu Stellen, an denen f einen Wert haben kann, aber ringsum keinen hat */
export function withIsolated(
    found: readonly Value[],
    isolated: readonly Value[],
    interval: Interval,
): Value[] {
    const points = [...found];
    for (const x of isolated) {
        // Dieselbe Stelle kann aus mehreren Wurzeln stammen.
        if (!points.some((known) => isSamePoint(known, x, interval))) points.push(x);
    }
    return points.toSorted((a, b) => a.value - b.value);
}

/** Gleichungen für die Stellen, an denen eine Bedingung gerade noch oder nicht mehr gilt */
const bordersOf = ({ kind, term }: Condition): readonly Term[] =>
    kind === 'unit' ? [subtract(term, ONE), subtract(term, integer(-1))] : [term];

class Examiner {
    readonly #exact: ExactFunction;
    readonly #interval: Bounds;
    readonly #domain: Domain;
    readonly #value: SignProbe;
    readonly #open = new OpenParts();
    #steps = 0;
    readonly #places: readonly Place[];
    /** Abschnitte zwischen den Stellen aus `places`; auf jedem ist f überall oder nirgends erklärt. */
    readonly #spans: readonly (Range & { readonly isDefined: boolean | null })[];

    constructor(exact: ExactFunction, interval: Bounds) {
        this.#exact = exact;
        this.#interval = interval;
        this.#domain = domainOf(exact);
        this.#value = new SignProbe(exact.term);
        const points = this.#findPlaces();
        this.#spans = rangesBetween(nodesOf(points, interval)).map((range) => ({
            ...range,
            isDefined:
                SHARES.map((share) => this.#domain.has(placeIn(range, share))).find(
                    (isDefined) => isDefined !== null,
                ) ?? null,
        }));
        this.#places = points.map((x) => this.#examine(x));
    }

    examine(): Anatomy {
        const { term, first, second } = this.#exact;
        const zeros = this.#solve(term, 'zeros');
        const stationary = this.#solve(first, 'extrema');
        const bending = this.#solve(second, 'inflections');
        const slopes = this.#divide(first, stationary, 'extrema');
        const bends = this.#divide(second, bending, 'inflections');
        this.#noteHidden(stationary);
        const points = this.#examineZeros(zeros);
        const heightAt = (x: Value, equation: Differentiable): Value => {
            // Dass (2^(ln 3/ln 2) − 3)² null ist, zeigt kein Umformen, aber die Suche weiß es schon.
            const isZeroPoint = points.some((zero) => isSameTerm(zero.x, x));
            return isZeroPoint ? fromTerm(ZERO) : heightOf(this.#exact, x, equation);
        };
        const slopeEquation = { term: first, first: second };
        /** Höhen aller besonderen Punkte, die mit x zu einer Stelle zusammengefasst sind */
        const heightsNear = (x: Value): Value[] => {
            const isMerged = (other: Value): boolean =>
                other !== x && isSamePoint(other, x, this.#interval);
            return [
                ...stationary
                    .filter(isMerged)
                    .flatMap((other) => heightAtSolution(this.#exact, other, slopeEquation) ?? []),
                ...points.filter((zero) => isMerged(zero.x)).map(() => fromTerm(ZERO)),
            ];
        };
        return {
            places: this.#places.map((place) => this.#settle(place, heightsNear(place.x))),
            zeros: points,
            zeroRanges: slopes.filter(
                (cell) => cell.sign === 0 && this.#signOn(this.#value, cell) === 0,
            ),
            slopes,
            bends,
            inflections: this.#findInflections(bends, stationary, (x) =>
                heightAt(x, differentiable(second)),
            ),
            heightAt: (x) => this.#outermost(x, [heightAt(x, slopeEquation), ...heightsNear(x)]),
            isKinkAt: (x) => this.#isKinkAt(x),
            open: this.#open.kinds,
        };
    }

    /** Abschnitte, auf denen f überall null ist */
    flatRanges(): readonly Range[] {
        const { term } = this.#exact;
        const cells = this.#divide(term, this.#solve(term, 'zeros'), 'zeros');
        const isInterrupted = (x: Value): boolean => this.#placeAt(x)?.isContinuous === false;
        return mergeCells(cells, isInterrupted)
            .filter(({ sign }) => sign === 0)
            .map(({ from, to }) => ({ from, to }));
    }

    // --- Stellen ---

    #solve(equation: Term, kind: OpenKind): Value[] {
        const zeros = this.#open.note(kind, searchZeros(equation, this.#interval));
        return recognizeAll(equation, zeros);
    }

    /** Alle Stellen, an denen f oder f′ nicht glatt oder nicht erklärt sein kann */
    #findPlaces(): Value[] {
        const { term, first, conditions } = this.#exact;
        const singular = [term, first].flatMap((part) =>
            this.#open.note('singularities', searchSingularPoints(part, this.#interval)),
        );
        const borders = conditions
            .flatMap(bordersOf)
            .flatMap((border) =>
                this.#open.note('singularities', searchZeros(border, this.#interval)),
            );
        return mergePoints([...singular, ...borders].map(markRounded), this.#interval);
    }

    #placeAt(x: Value): Place | undefined {
        return this.#places.find((place) => isSamePoint(place.x, x, this.#interval));
    }

    /** Platz auf einer Seite von x bis zur nächsten Stelle, am Rand des Intervalls darüber hinaus */
    #roomBeside(x: Value, side: Side, others: readonly Value[]): number {
        const { from, to } = this.#interval;
        const direction = side === 'above' ? 1 : -1;
        const distances = [...others.map(({ value }) => value), from, to]
            .map((value) => direction * (value - x.value))
            .filter((distance) => distance > 2 ** -44 * Math.abs(x.value));
        return Math.min(to - from, ...distances);
    }

    /** Stellen dicht neben x, die sich als Zahl noch von x unterscheiden */
    #probesBeside(x: Value, side: Side, others: readonly Value[]): number[] {
        const room = this.#roomBeside(x, side, others) * (side === 'above' ? 1 : -1);
        return BESIDE.map((share) => x.value + share * room).filter(
            (probe) => Math.abs(probe - x.value) > 2 ** -44 * Math.abs(x.value),
        );
    }

    /**
     * Einseitiger Grenzwert von f oder f′. cos(arctan(e^x)/sin x) kostet an jedem seiner vielen Pole
     * das volle Budget einer Reihe; dann müssen die Werte neben der Stelle genügen.
     */
    #edgeOf(term: Term, x: Value, side: Side): Edge {
        const start = spentSteps();
        const edge = edgeOf(term, x, side, this.#steps <= SERIES_STEPS);
        this.#steps += spentSteps() - start;
        return edge;
    }

    /** Ob f auf dieser Seite dicht neben x erklärt ist; `null`, wenn es nicht feststeht */
    #isDefinedBeside(x: Value, side: Side): boolean | null {
        const span = this.#spans.find((range) => (side === 'above' ? range.from : range.to) === x);
        if (span !== undefined) return span.isDefined;
        const known = this.#probesBeside(x, side, []).map((probe) => this.#domain.has(probe));
        return known.length > 0 && known.every((own) => own === known[0])
            ? (known[0] ?? null)
            : null;
    }

    /** Aus elementaren Funktionen zusammengesetzt, ist f stetig, wo immer es erklärt ist. */
    #examine(x: Value): Place {
        const { term } = this.#exact;
        const sides = (['below', 'above'] as const).map(
            (side) => [side, this.#isDefinedBeside(x, side)] as const,
        );
        const limitOn = (side: Side, isDefined: boolean | null): Edge => {
            if (isDefined === null) return UNKNOWN;
            return isDefined ? this.#edgeOf(term, x, side) : UNDEFINED;
        };
        const isMember = this.#domain.includes(x);
        const height = isMember ? heightOf(this.#exact, x) : null;
        let own = height === null || Number.isNaN(height.value) ? null : height;
        const edges = sides.map(([side, isDefined]) =>
            own !== null && isDefined === true ? finite(own) : limitOn(side, isDefined),
        );
        const [below = UNKNOWN, above = UNKNOWN] = edges;
        // Beim Vereinfachen kann ein Wert verloren gehen; dann ist er der Grenzwert.
        if (isMember) own ??= edges.find(isFinite)?.value ?? null;
        // Bei √((2^x − 3)²·(x − 3)) + 1 lässt sich nicht beweisen, dass log₂ 3 allein dazugehört.
        const isAlone = edges.every(({ type }) => type === 'undefined');
        if (isMember && own === null && isAlone) {
            this.#open.add('singularities', [{ from: x.value, to: x.value }]);
        }
        const isContinuous = own !== null && edges.every(isFinite);
        return { x, own, below, above, isContinuous, isUnsettled: false };
    }

    /**
     * Höhe einer Stelle, für die mehrere besondere Punkte stehen: In (u² − 4)² mit u = eˣ − x⁹ liegen
     * zwei Tiefpunkte und der Hochpunkt dazwischen so dicht, dass davon nur ein Tiefpunkt bleibt. Er
     * liegt so tief wie der tiefste. Die erste Höhe gilt, wo sich das nicht entscheiden lässt.
     */
    #outermost(x: Value, heights: readonly [Value, ...Value[]]): Value {
        if (heights.every(({ value }) => value === heights[0].value)) return heights[0];
        const reach = MERGED * Math.max(Math.abs(x.value), this.#interval.to - this.#interval.from);
        const { term, first } = this.#exact;
        const outside = [-1, 1].map((side) => ({
            value: valueAt(term, x.value + side * reach) ?? NaN,
            // Steigung von der Stelle weg: positiv auf beiden Seiten eines Tiefpunkts
            slope: side * (valueAt(first, x.value + side * reach) ?? NaN),
        }));
        const isBeyondAll = (order: -1 | 1): boolean =>
            outside.every((own) => heights.every(({ value }) => order * (own.value - value) >= 0));
        // In (1/(1 + |u|) − 1/2)² ragt der Knick zwischen zwei Tiefpunkten über die Umgebung hinaus.
        const isTurning = (order: -1 | 1): boolean =>
            outside.every(({ slope }) => order * slope > 0);
        const sides = [1, -1] as const;
        const direction = sides.find(isBeyondAll) ?? sides.find(isTurning);
        if (direction === undefined) return heights[0];
        return heights.reduce((best, own) =>
            direction * (best.value - own.value) > 0 ? own : best,
        );
    }

    /** Berücksichtigt an einer Stelle auch Punkte, die mit ihr zusammengefasst sind. */
    #settle(place: Place, others: readonly Value[]): Place {
        if (place.own === null || others.length === 0) return place;
        const own = this.#outermost(place.x, [place.own, ...others]);
        const settle = (edge: Edge): Edge =>
            isFinite(edge) && edge.value === place.own ? finite(own) : edge;
        return { ...place, own, below: settle(place.below), above: settle(place.above) };
    }

    // --- Abschnitte ---

    #signOn(probe: SignProbe, range: Range): CellSign {
        const { value: from } = range.from;
        const { value: to } = range.to;
        const middle = placeIn(range, 0.5);
        const span = this.#spans.find((own) => own.from.value <= middle && own.to.value >= middle);
        if (span?.isDefined === false) return 'undefined';
        if (span?.isDefined !== true) return 'open';
        const signs: Sign[] = [];
        for (const share of SHARES) {
            const x = placeIn(range, share);
            const sign = x > from && x < to ? probe.at(x) : null;
            if (sign !== null) signs.push(sign);
            if (signs.length === EVIDENCE) break;
        }
        // Verschiedene Vorzeichen verraten eine Nullstelle, die der Suche entgangen ist.
        const [first = 'open'] = signs;
        const isEnough = signs.length === EVIDENCE || (first !== 0 && signs.length > 0);
        return isEnough && signs.every((sign) => sign === first) ? first : 'open';
    }

    /** Zerlegt das Intervall an den Nullstellen einer Ableitung und bestimmt ihr Vorzeichen. */
    #divide(derivative: Term, zeros: readonly Value[], kind: OpenKind): Cell[] {
        const probe = new SignProbe(derivative);
        const places = this.#places.map(({ x }) => x);
        const nodes = nodesOf([...places, ...zeros], this.#interval).map(
            (node) => this.#placeAt(node)?.x ?? node,
        );
        const cells = rangesBetween(nodes).map((range): Cell => {
            const sign = this.#signOn(probe, range);
            const isUnsure = sign !== 'undefined' && this.#open.touches(kind, range);
            return { ...range, sign: isUnsure ? 'open' : sign };
        });
        if (cells.some(({ sign }) => sign === 'open')) this.#open.add(kind);
        return cells;
    }

    /** Fällt ein Extremum gerundet auf einen Pol, geht es in der Einteilung unter. */
    #noteHidden(stationary: readonly Value[]): void {
        const isHidden = stationary.some((x) => {
            const place = x.exact === null ? this.#placeAt(x) : undefined;
            return place !== undefined && !place.isContinuous;
        });
        if (isHidden) this.#open.add('extrema');
    }

    #isKinkAt(x: Value): boolean {
        if (this.#placeAt(x) === undefined) return false;
        const slopes = (['below', 'above'] as const).map((side) =>
            this.#edgeOf(this.#exact.first, x, side),
        );
        if (slopes.some(({ type }) => type === 'infinite')) return true;
        return slopes.every(isFinite) && slopes.some(({ value }) => value.value !== 0);
    }

    // --- Wendepunkte ---

    /** Gemeinsame Steigung beider Seiten; `null` an einem Knick */
    #slopeAcross(x: Value): Value | null {
        const [below, above] = (['below', 'above'] as const).map((side) =>
            this.#edgeOf(this.#exact.first, x, side),
        );
        if (below?.type === 'finite' && above?.type === 'finite') {
            return compareValues(below.value, above.value) === 0 ? below.value : null;
        }
        const isVertical =
            below?.type === 'infinite' && above?.type === 'infinite' && below.sign === above.sign;
        return isVertical ? { value: below.sign * Infinity, exact: null } : null;
    }

    #slopeAt(x: Value): Value {
        const inserted = x.exact === null ? null : constantAt(this.#exact.first, x.exact);
        if (inserted !== null) return readable(inserted);
        return approximation(valueAt(this.#exact.first, x.value) ?? NaN);
    }

    #findInflections(
        bends: readonly Cell[],
        stationary: readonly Value[],
        heightAt: (x: Value) => Value,
    ): Inflection[] {
        return bends.slice(1).flatMap((cell, index) => {
            const before = bends[index]?.sign;
            const isTurning =
                typeof before === 'number' &&
                typeof cell.sign === 'number' &&
                before * cell.sign < 0;
            const x = cell.from;
            const place = this.#placeAt(x);
            if (!isTurning || place?.isContinuous === false) return [];
            const slope = place === undefined ? this.#slopeAt(x) : this.#slopeAcross(x);
            if (slope === null) return [];
            const isSaddle =
                isFlat(slope) ?? stationary.some((other) => isSamePoint(other, x, this.#interval));
            const y = place?.own ?? heightAt(x);
            // Wo f glatt ist, war die Steigung nur zu groß für eine Gleitkommazahl.
            const isVertical = place !== undefined && isBeyond(slope);
            return [
                { x, y, slope: isSaddle ? { ...slope, value: 0 } : slope, isVertical, isSaddle },
            ];
        });
    }

    // --- Nullstellen ---

    #examineZeros(found: readonly Value[]): ZeroPoint[] {
        const { term, conditions } = this.#exact;
        const isolated = isolatingFactorsOf(conditions).flatMap((part) =>
            this.#solve(part, 'zeros'),
        );
        const candidates = withIsolated(found, isolated, this.#interval);
        const zeros = candidates.filter((x) => {
            const isGenuine = isGenuineZero(term, conditions, x);
            // Eine Stelle, an der es offen bleibt, ist keine Nullstelle, aber es kann dort eine geben.
            if (isGenuine === null) this.#open.add('zeros', [{ from: x.value, to: x.value }]);
            return isGenuine === true;
        });
        const others = [...zeros, ...this.#places.map(({ x }) => x)];
        return zeros.map((x) => {
            const place = this.#placeAt(x);
            // Neben dem Pol von ln(x + 7) − 6x liegt eine Nullstelle, die gerundet auf ihn fällt.
            const isHidden = place !== undefined && place.own?.value !== 0;
            const order = place === undefined ? multiplicityAt(term, x) : null;
            if (order !== null) {
                const multiplicity = order > Number.MAX_SAFE_INTEGER ? null : Number(order);
                const changesSign = order % 2n === 1n;
                const contact = changesSign ? 'crosses' : 'touches';
                return { x, multiplicity, changesSign, contact };
            }
            const signs = isHidden
                ? this.#signsAround(x, place, others, zeros)
                : (['below', 'above'] as const).map((side) => this.#signBeside(x, side, others));
            const contact = contactOf(signs);
            return { x, multiplicity: null, changesSign: contact === 'crosses', contact };
        });
    }

    #signBeside(x: Value, side: Side, others: readonly Value[]): CellSign {
        const place = this.#placeAt(x);
        if (place?.[side].type === 'undefined') return 'undefined';
        const probes = this.#probesBeside(x, side, others);
        const signs = probes.map((probe) =>
            this.#domain.has(probe) === false ? 'undefined' : this.#value.at(probe),
        );
        const [first = null] = signs;
        return first !== null && signs.every((sign) => sign === first) ? first : 'open';
    }

    /** Vorzeichen beiderseits einer Nullstelle, die nur durch Rundung auf einer anderen Stelle liegt */
    #signsAround(
        x: Value,
        place: Place,
        others: readonly Value[],
        zeros: readonly Value[],
    ): readonly CellSign[] {
        const [below, above] = [place.below, place.above];
        if ((below.type === 'undefined') === (above.type === 'undefined')) {
            const signs = [
                this.#signBeside(x, 'below', others),
                this.#signBeside(x, 'above', others),
            ];
            // Wechselt f neben einem Knick das Vorzeichen, dann an der einzigen Nullstelle dort.
            const isOnly = zeros.every(
                (zero) => zero === x || !isSamePoint(zero, x, this.#interval),
            );
            const isCrossing = signs.includes(1) && signs.includes(-1);
            return isOnly && place.isContinuous && isCrossing ? signs : ['open', 'open'];
        }
        const isAbove = below.type === 'undefined';
        const inner = signOfEdge(isAbove ? above : below);
        return [inner ?? 'open', this.#signBeside(x, isAbove ? 'above' : 'below', others)];
    }
}

const isSameTerm = (a: Value, b: Value): boolean =>
    a.exact !== null && a.exact.key === b.exact?.key;

/** Ob eine Steigung bewiesen null ist oder nicht; sonst entscheidet, ob f′ dort eine Nullstelle hat. */
function isFlat({ value, exact }: Value): boolean | null {
    if (exact === null) return value === 0 ? true : null;
    const sign = certainSign(exact);
    return sign === null ? null : sign === 0;
}

function signOfEdge(edge: Edge): Sign | null {
    if (edge.type === 'infinite') return edge.sign;
    if (edge.type !== 'finite' || edge.value.value === 0) return null;
    return edge.value.value > 0 ? 1 : -1;
}

/** Untersucht eine Funktion mit exaktem Term. Wirft `TooManyZeros` bei zu vielen Stellen. */
export const examineExact = (exact: ExactFunction, interval: Bounds): Anatomy =>
    new Examiner(exact, interval).examine();

/** Abschnitte, auf denen die Funktion überall null ist */
export const flatRangesOf = (exact: ExactFunction, interval: Bounds): readonly Range[] =>
    new Examiner(exact, interval).flatRanges();
