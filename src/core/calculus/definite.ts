import { CalculatorError } from '../errors.ts';
import { SMALLEST_NORMAL } from '../exact/rational.ts';
import { convergenceAt } from './asymptotics.ts';
import { areaOf, type Area } from './definite/area.ts';
import { examine, type ImproperPoint, type Verdict } from './definite/convergence.ts';
import {
    countWaves,
    estimateImproper,
    estimatePrincipalValue,
    estimateProper,
    kinksOf,
} from './definite/estimate.ts';
import { attempt, evaluate, limitAt, type Evaluation } from './definite/evaluation.ts';
import {
    comparePositions,
    locationOf,
    splitAt,
    toPosition,
    type Piece,
    type Position,
} from './definite/pieces.ts';
import { losesDigits, shiftTo, writtenForValues } from './definite/shift.ts';
import { encloseConstant, encloseIntegral, type EnclosureResult, type Range } from './enclosure.ts';
import type { Bound } from './parse.ts';
import { certainSign, isUndefined, undecidable } from './precise.ts';
import type { Estimate } from './quadrature.ts';
import { rangeOver } from './range.ts';
import { simplify } from './simplify.ts';
import {
    constantValue,
    equals,
    isNegative,
    negate,
    product,
    replace,
    subtermsOf,
    subtract,
    sum,
    X,
    ZERO,
    type Term,
} from './term.ts';
import { fromTerm, recognize } from './value.ts';
import { searchGaps, TooManyZeros, type Interval, type ZeroSearch } from './zeros.ts';

export type { Area } from './definite/area.ts';
export type { ImproperPoint } from './definite/convergence.ts';

export interface DefiniteValue {
    readonly type: 'value';
    /** Geschlossener Ausdruck; `null`, wenn nur ein Zahlenwert bekannt ist */
    readonly exact: Term | null;
    /** ±Infinity, wenn der exakte Wert zu groß für eine Gleitkommazahl ist */
    readonly value: number;
    /** Bewiesene Einschließung; nur für eigentliche Integrale */
    readonly enclosure: Range | null;
    /** Geschätzter Fehler, falls der Wert aus einer Quadratur stammt */
    readonly error: number | null;
    /**
     * Ob eine zweite Rechnung den exakten Wert bestätigt. Bei Werten über 10³⁰⁸ und bei manchen
     * Schwingungen belegt ihn allein die Stammfunktion.
     */
    readonly isConfirmed: boolean;
    /** Sprungstellen der Stammfunktion, an denen der Hauptsatz das Intervall teilt */
    readonly jumps: readonly Term[];
    /** Stellen, an denen das Integral uneigentlich ist, dort aber konvergiert */
    readonly improper: readonly ImproperPoint[];
    /** Inhalt der Fläche zwischen Graph und x-Achse, falls er vom Integral abweicht */
    readonly area: Area | null;
}

export interface Divergence {
    readonly type: 'divergent';
    readonly point: ImproperPoint;
    /** Vorzeichen, falls das Integral bestimmt gegen ±∞ geht */
    readonly sign: -1 | 1 | null;
    readonly principalValue: Term | null;
}

/** Das Integral existiert, sein Wert ist aber nicht genau genug bekannt. */
export interface Imprecise {
    readonly type: 'imprecise';
    readonly improper: readonly ImproperPoint[];
    /** Bewiesene Einschließung; nur für eigentliche Integrale */
    readonly enclosure: Range | null;
}

export type DefiniteResult =
    | DefiniteValue
    | Divergence
    | Imprecise
    | { readonly type: 'undefined'; readonly at: number }
    | { readonly type: 'undecided' };

/** Bei mehr Polen wird kein Hauptwert mehr bestimmt. */
const MAX_POLES = 6;

/** Schmalere Einschließungen belegen einen exakten Wert auch ohne Quadratur. */
const TIGHT = 1e-6;
/** So schmal belegen sie ihn noch, wenn die Quadratur nicht widerspricht. */
const CONVINCING = 1e-3;
/** Zulässige Abweichung zwischen exaktem Wert und unabhängiger numerischer Rechnung */
const AGREEMENT = 1e-7;
/** Relativ zum Wert: Mit diesem Fehler stimmen alle angezeigten Ziffern. */
const SHARP = 5e-13;
/** Genauer als bis auf diesen Fehler rechnet auch die Quadratur nicht. */
const FINEST = 1e-13;
/** Ein Wert unterhalb dieses Fehlers darf als null gelten. */
const NEGLIGIBLE = 1e-9;
/** Relativ zum Wert: Mit einem größeren Fehler stünde nicht einmal die erste Ziffer fest. */
const ROUGH = 0.1;
/** Relativ zu ihrer Größe: Bei dichter liegenden Grenzen verfälscht schon deren Rundung den Wert. */
const NARROW = 1e-2;

/** Zwei Schreibweisen desselben Integranden */
interface Integrand {
    /** Für Nullstellen, Pole und exakte Werte */
    readonly term: Term;
    /** Für Zahlenwerte; bei großen Winkeln und neben ±1 behalten sie nur so alle Ziffern. */
    readonly numeric: Term;
}

/** Cauchy-Hauptwert, sofern eine symmetrische Quadratur ihn bestätigt */
function principalValue(
    integrand: Term,
    antiderivative: Term,
    pieces: readonly Piece[],
    singular: readonly Position[],
    poles: readonly Position[],
): Term | null {
    const [from, to] = [pieces[0]?.from, pieces.at(-1)?.to];
    if (from === undefined || to === undefined) return null;
    const isInner = poles.every(
        (pole) => comparePositions(pole, from) > 0 && comparePositions(pole, to) < 0,
    );
    const inner = splitAt(from, to, poles)
        .slice(1)
        .map((piece) => piece.from);
    if (!isInner || inner.length > MAX_POLES) return null;
    const evaluation = evaluate(antiderivative, from, to, singular, inner);
    if (evaluation === null) return null;
    const { value, error, size } = estimatePrincipalValue(integrand, pieces, inner);
    const tolerance = AGREEMENT * size;
    const isConfirmed =
        error <= tolerance && Math.abs(evaluation.value - value) <= tolerance + error;
    return isConfirmed ? evaluation.exact : null;
}

// --- Vergleich mit der numerischen Rechnung ------------------------------------------------------

/** Ob die Quadratur den exakten Wert bestätigt */
function agrees(exact: number, { value, error, size }: Estimate): boolean {
    // Für |x| − x²/x ist jeder Funktionswert null, einen Maßstab gibt es dann nicht.
    if (exact === value) return true;
    const isUsable = error <= CONVINCING * size;
    return isUsable && Math.abs(exact - value) <= Math.max(10 * error, AGREEMENT * size);
}

/** Ob ein Wert mit diesem Fehler gezeigt werden darf; `relative` ist der Maßstab am Wert selbst. */
const isPresentable = ({ value, error, size }: Estimate, relative: number): boolean =>
    error <= relative * Math.abs(value) || error <= NEGLIGIBLE * size;

/** Die Zahl aus dem Bereich, die einer anderen am nächsten liegt */
const nearestIn = ({ low, high }: Range, value: number): number =>
    Math.min(high, Math.max(low, value));

/** Ob die Quadratur dem Wert deutlich widerspricht; eine ungenaue sagt darüber nichts. */
const contradicts = ({ range }: Evaluation, estimate: Estimate): boolean =>
    isPresentable(estimate, TIGHT) &&
    Math.abs(nearestIn(range, estimate.value) - estimate.value) > 1000 * estimate.error;

const withoutExtras = {
    exact: null,
    enclosure: null,
    error: null,
    isConfirmed: false,
    jumps: [],
    improper: [],
    area: null,
} as const;

type Enclosed = Extract<EnclosureResult, { type: 'enclosed' }>;

const middleOf = ({ low, high }: Range): number => 0.5 * low + 0.5 * high;
const radiusOf = ({ low, high }: Range): number => 0.5 * high - 0.5 * low;

/** Ob die Einschließung allein schon alle angezeigten Ziffern liefert */
const isSharp = ({ range, size }: Enclosed): boolean =>
    radiusOf(range) <= Math.max(SHARP * Math.abs(middleOf(range)), FINEST * size);

/**
 * Meistens ist die Einschließung der zerlegten Winkel enger. Bei schnellen Schwingungen reicht der
 * Aufwand aber oft nur für den kürzeren Term; bewiesen sind beide.
 */
function encloseBest(
    { term, numeric }: Integrand,
    enclose: (written: Term) => EnclosureResult,
): EnclosureResult {
    const split = enclose(numeric);
    if (equals(term, numeric) || split.type === 'undefined') return split;
    if (split.type === 'enclosed' && isSharp(split)) return split;
    const whole = enclose(term);
    if (split.type !== 'enclosed') return whole;
    if (whole.type !== 'enclosed') return split;
    return {
        type: 'enclosed',
        range: {
            low: Math.max(split.range.low, whole.range.low),
            high: Math.min(split.range.high, whole.range.high),
        },
        size: Math.min(split.size, whole.size),
    };
}

/** Eigentliches Integral: Die Einschließung ist bewiesen, der exakte Wert muss in ihr liegen. */
function properValue(
    integrand: Term,
    [from, to]: readonly [Position, Position],
    kinks: readonly Position[],
    enclosure: Enclosed,
    evaluation: Evaluation | null,
): DefiniteValue | Imprecise {
    const { range, size } = enclosure;
    const [middle, radius] = [middleOf(range), radiusOf(range)];
    let estimated: Estimate | null = null;
    const estimate = (): Estimate => (estimated ??= estimateProper(integrand, from, to, kinks));
    const shared = { ...withoutExtras, type: 'value', enclosure: range } as const;
    const unknown = { type: 'imprecise', improper: [], enclosure: range } as const;
    const numericValue = (): DefiniteValue | null => {
        const enclosed: Estimate = { value: middle, error: radius, size };
        const refined = isSharp(enclosure) ? enclosed : estimate();
        const best = refined.error < radius ? refined : enclosed;
        if (!isPresentable(best, ROUGH)) {
            // So nahe bei 0 fehlen Gleitkommazahlen die Stellen; gerundet ist der Wert dort 0.
            const isVanishing = Math.max(-range.low, range.high) < SMALLEST_NORMAL;
            return isVanishing ? { ...shared, value: 0 } : null;
        }
        const value = roundToZero(nearestIn(range, best.value), best.error);
        return { ...shared, value, error: best === enclosed ? null : best.error };
    };

    if (evaluation !== null) {
        const { exact, value, jumps, isProven } = evaluation;
        const rounding = 4 * Number.EPSILON * Math.abs(value);
        const isInside =
            Math.abs(nearestIn(evaluation.range, middle) - middle) <= radius + rounding;
        if (isInside) {
            // Eine breite Einschließung enthält auch falsche Werte; dann zählt die Quadratur mit.
            const control = radius > TIGHT * size ? estimate() : null;
            if (control !== null && contradicts(evaluation, control)) return unknown;
            const isConfirmed =
                control === null || radius <= CONVINCING * size || agrees(value, control);
            if (isConfirmed || isProven) {
                const found: DefiniteValue = { ...shared, exact, value, jumps, isConfirmed };
                const uncertainty = radiusOf(evaluation.range);
                const numeric = uncertainty > 0 ? numericValue() : null;
                const isFiner = numeric !== null && (numeric.error ?? radius) < uncertainty;
                return isFiner ? { ...found, value: numeric.value, error: numeric.error } : found;
            }
        }
    }
    return numericValue() ?? unknown;
}

/** Von einem Wert, der kleiner ist als sein Fehler, steht keine Ziffer fest. */
const roundToZero = (value: number, error: number): number =>
    Math.abs(value) <= error ? 0 : value;

function improperValue(
    integrand: Term,
    pieces: readonly Piece[],
    improper: readonly ImproperPoint[],
    isConvergent: boolean,
    evaluation: Evaluation | null,
): DefiniteResult {
    if (evaluation === null && !isConvergent) return { type: 'undecided' };
    const estimate = estimateImproper(integrand, pieces);
    const isRefuted = evaluation !== null && estimate !== null && contradicts(evaluation, estimate);
    if (evaluation !== null && !isRefuted) {
        const { exact, value, jumps, isProven } = evaluation;
        const isConfirmed = estimate !== null && agrees(value, estimate);
        if (isConfirmed || isProven) {
            return { ...withoutExtras, type: 'value', exact, value, jumps, improper, isConfirmed };
        }
    }
    if (estimate === null) {
        throw new CalculatorError('overflow', 'Funktionswerte zu groß für die Integration');
    }
    if (!isConvergent) return { type: 'undecided' };
    // Bei einem Widerspruch steht nicht fest, welche der beiden Rechnungen irrt.
    if (isRefuted || !isPresentable(estimate, TIGHT)) {
        return { type: 'imprecise', improper, enclosure: null };
    }
    const { error } = estimate;
    const value = roundToZero(estimate.value, error);
    return { ...withoutExtras, type: 'value', value, error, improper };
}

// --- Zusammenführung -----------------------------------------------------------------------------

function divergenceOf(
    integrand: Term,
    antiderivative: Term | null,
    pieces: readonly Piece[],
    points: readonly Position[],
    { point, sign, poles, open }: Extract<Verdict, { type: 'diverges' }>,
): Divergence {
    // Ein offener Rand könnte in die Gegenrichtung gehen, und ∞ − ∞ hat keinen Wert. Hat die
    // Stammfunktion dort aber einen Grenzwert, konvergiert das Integral an diesem Rand.
    const isSettled = open?.every(({ position, side }) => {
        const limit = attempt(
            () => antiderivative && limitAt(antiderivative, position, side, points),
        );
        return limit?.type === 'finite';
    });
    return {
        type: 'divergent',
        point,
        sign: isSettled === true ? sign : null,
        principalValue:
            antiderivative === null || isSettled !== true
                ? null
                : principalValue(integrand, antiderivative, pieces, points, poles),
    };
}

/**
 * Nimmt die Fläche ins Ergebnis auf. |∫ f| kann nicht größer sein als ∫ |f|; ist es doch so, hat
 * eine Quadratur eine schmale Stelle übersehen. Einem nur geschätzten Wert ist dann nicht zu
 * trauen, denn die Fläche ist an jedem Vorzeichenwechsel geteilt. Steht der Wert dagegen fest, irrt
 * die Fläche.
 */
function compareWithArea(result: DefiniteValue, area: Area | null): DefiniteValue | Imprecise {
    const { value, error, improper, enclosure } = result;
    const uncertainty = error ?? 4 * Number.EPSILON * Math.abs(value);
    const isPossible = area === null || Math.abs(value) - uncertainty <= area.value + area.error;
    if (isPossible) return { ...result, area };
    return error === null ? result : { type: 'imprecise', improper, enclosure };
}

/** Lücken des Integranden; `null`, wenn es zu viele sind oder in einem unbeschränkten Bereich offen */
function gapsBetween(integrand: Term, from: Position, to: Position): ZeroSearch | null {
    try {
        const search = searchGaps(integrand, { from: from.value, to: to.value });
        return search.isComplete || Number.isFinite(to.value - from.value) ? search : null;
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

/** Ob das Integral an einem übersehenen Pol nicht in die Gegenrichtung gehen kann */
function isBoundedAgainst(integrand: Term, sign: -1 | 1 | null, interval: Interval): boolean {
    const { low, high } = rangeOver(integrand, interval);
    return sign === 1 ? low > -Infinity : sign === -1 && high < Infinity;
}

function integrateForward(
    integrand: Integrand,
    from: Position,
    to: Position,
    antiderivative: Term | null,
): DefiniteResult {
    const { term, numeric } = integrand;
    const gaps = gapsBetween(term, from, to);
    if (gaps === null) return { type: 'undecided' };
    const points = gaps.zeros.map((point) => sharpen(term, point));
    const pieces = splitAt(from, to, points);
    const first = examine(term, pieces, points);
    // Dass 1 + tanh(500x − 1950) bei 0 nicht verschwindet, zeigt oft erst die andere Schreibweise. Wo
    // Pole fehlen können, bleibt es bei der ersten Antwort.
    const isOpen = first.type === 'unknown' && gaps.isComplete && !equals(term, numeric);
    const verdict = isOpen ? examine(numeric, pieces, points) : first;
    if (verdict.type === 'undefined') return verdict;
    if (verdict.type === 'diverges') {
        if (gaps.isComplete) return divergenceOf(term, antiderivative, pieces, points, verdict);
        const isUniform = isBoundedAgainst(term, verdict.sign, { from: from.value, to: to.value });
        const known = isUniform ? verdict : { ...verdict, open: null };
        return divergenceOf(term, null, pieces, points, known);
    }

    const isConvergent = verdict.type === 'converges';
    const isProper = isConvergent && verdict.points.length === 0;
    const evaluateBetween = (start: Position, end: Position): Evaluation | null =>
        antiderivative === null ? null : evaluate(antiderivative, start, end, points);
    const withArea = (result: DefiniteResult): DefiniteResult => {
        if (result.type !== 'value' || !isConvergent) return result;
        // Auch an hebbaren Lücken hat der Integrand keinen Wert, den eine Quadratur treffen dürfte.
        const isPlain = isProper && pieces.length === 1;
        const task = { numeric, pieces, isProper: isPlain, evaluate: evaluateBetween };
        return compareWithArea(result, areaOf(term, task));
    };
    const evaluation = evaluateBetween(from, to);
    if (isProper && from.exact !== null && to.exact !== null) {
        const [a, b] = [from.exact, to.exact];
        const kinks = kinksOf(term, from, to);
        const waves = countWaves(numeric, from.value, to.value);
        const hints = cutsAround(kinks, from, to);
        const enclosure = encloseBest(integrand, (written) =>
            encloseIntegral(written, a, b, { hints, waves }),
        );
        if (enclosure.type === 'undefined') return { type: 'undefined', at: enclosure.from };
        if (enclosure.type === 'enclosed') {
            return withArea(properValue(numeric, [from, to], kinks, enclosure, evaluation));
        }
    }
    // Einschließen lässt sich nur ein beschränkter Integrand. Ohne diesen Beweis kann zwischen den
    // Grenzen noch ein Pol liegen, den die Suche nicht gefunden hat.
    if (!gaps.isComplete) return { type: 'undecided' };
    return withArea(improperValue(numeric, pieces, verdict.points, isConvergent, evaluation));
}

/** Sucht zu einer nur numerisch bekannten Polstelle wie ∛2 den exakten Wert. */
function sharpen(integrand: Term, point: Position): Position {
    if (point.exact !== null) return point;
    for (const part of subtermsOf(integrand)) {
        if (part.type !== 'power' || part.isConstant || !isNegative(part.exponent)) continue;
        const found = recognize(part.base, point);
        if (found.exact !== null) return found;
    }
    return point;
}

/** Schmale Streifen um jeden Knick; links und rechts davon ist der Integrand glatt. */
function cutsAround(kinks: readonly Position[], from: Position, to: Position): number[] {
    return kinks.flatMap(({ value }) => {
        const margin = Math.max(
            1e-10 * (to.value - from.value),
            8 * Number.EPSILON * Math.abs(value),
        );
        return [value - margin, value + margin];
    });
}

/** Rechteck mit der Höhe c */
function integrateConstant(height: Term, from: Term, to: Term): DefiniteResult {
    const exact = simplify(product(height, subtract(to, from)));
    return {
        ...withoutExtras,
        type: 'value',
        exact,
        value: fromTerm(exact).value,
        enclosure: encloseConstant(exact),
        isConfirmed: true,
    };
}

const reverseRange = (range: Range | null): Range | null =>
    range === null ? null : { low: -range.high, high: -range.low };

/** Kehrt ein Ergebnis um, wenn die obere Grenze kleiner ist als die untere. */
function reverse(result: DefiniteResult): DefiniteResult {
    const flip = (sign: -1 | 1 | null): -1 | 1 | null =>
        sign === null ? null : sign === 1 ? -1 : 1;
    if (result.type === 'divergent') {
        const { principalValue: value } = result;
        return {
            ...result,
            sign: flip(result.sign),
            principalValue: value === null ? null : negate(value),
        };
    }
    if (result.type === 'undefined' || result.type === 'undecided') return result;
    const enclosure = reverseRange(result.enclosure);
    if (result.type === 'imprecise') return { ...result, enclosure };
    const { exact, value, jumps } = result;
    return {
        ...result,
        exact: exact === null ? null : negate(exact),
        value: value === 0 ? 0 : -value,
        jumps: jumps.toReversed(),
        enclosure,
    };
}

/** ∫ₐᵃ f dx = 0, sofern f bei a oder wenigstens daneben integrierbar ist */
function integrateOverPoint(integrand: Term, position: Position): DefiniteResult {
    if (position.exact === null) {
        throw new CalculatorError(
            'input',
            'Zwischen gleichen unendlichen Grenzen gibt es kein Integral',
        );
    }
    const isIntegrable = (['above', 'below'] as const).some((side) => {
        const location = locationOf(position, side);
        return location !== null && convergenceAt(integrand, location).type === 'converges';
    });
    if (!isDefinedAt(integrand, position.exact) && !isIntegrable) {
        return { type: 'undefined', at: position.value };
    }
    return {
        ...withoutExtras,
        type: 'value',
        exact: ZERO,
        value: 0,
        enclosure: { low: 0, high: 0 },
        isConfirmed: true,
    };
}

function isDefinedAt(integrand: Term, x: Term): boolean {
    return attempt(() => (isUndefined(replace(integrand, X, x)) ? null : true)) ?? false;
}

/**
 * Mit x = a + t ein Integral von 0 bis b − a; `null`, wenn das nichts bringt oder nicht gelingt. Es
 * hilft, wenn sich weit weg von null Glieder aufheben oder a und b dicht beieinander liegen.
 */
function integrateShifted(
    integrand: Term,
    from: Term,
    to: Term,
    antiderivative: Term | null,
): DefiniteValue | null {
    const [start, end] = [fromTerm(ZERO), fromTerm(simplify(subtract(to, from)))];
    const [origin, moved] = [Math.abs(constantValue(from)), sum(from, X)];
    const isNarrow = end.value < NARROW * origin;
    if (!isNarrow && !losesDigits(integrand, moved, origin, end.value)) return null;
    const term = shiftTo(integrand, moved, end.value);
    const result = integrateForward(
        { term, numeric: writtenForValues(term) },
        start,
        end,
        antiderivative === null ? null : replace(antiderivative, X, moved),
    );
    const isPlain = result.type === 'value' && result.improper.length + result.jumps.length === 0;
    return isPlain ? result : null;
}

/**
 * Bestimmtes Integral mit unabhängiger Kontrolle: Der exakte Wert aus der Stammfunktion wird nur
 * ausgegeben, wenn er zur Einschließung oder zur numerischen Quadratur passt.
 */
export function integrateBetween(
    integrand: Term,
    lower: Bound,
    upper: Bound,
    antiderivative: Term | null,
): DefiniteResult {
    const [a, b] = [toPosition(lower), toPosition(upper)];
    const order = comparePositions(a, b);
    if (order === 0 && a.exact !== null && b.exact !== null) {
        if (certainSign(subtract(a.exact, b.exact)) === null) throw undecidable();
    }
    if (order === 0) return integrateOverPoint(integrand, a);
    const [from, to] = order < 0 ? [a, b] : [b, a];
    const orient = (result: DefiniteResult): DefiniteResult =>
        order < 0 ? result : reverse(result);
    if (from.exact !== null && to.exact !== null) {
        if (integrand.isConstant) return orient(integrateConstant(integrand, from.exact, to.exact));
        if (from.value > 0 || to.value < 0) {
            const shifted = integrateShifted(integrand, from.exact, to.exact, antiderivative);
            if (shifted !== null) return orient(shifted);
        }
    }
    const unchanged = { term: integrand, numeric: writtenForValues(integrand) };
    return orient(integrateForward(unchanged, from, to, antiderivative));
}
