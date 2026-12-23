import { CalculatorError } from '../errors.ts';
import { convergenceAt, limitOf, type Limit, type Location } from './asymptotics.ts';
import { encloseConstant, encloseIntegral, type Range } from './enclosure.ts';
import { condenseLogarithms } from './logarithms.ts';
import { toFunction, valueOf } from './numeric.ts';
import type { Bound } from './parse.ts';
import {
    addEstimates,
    integrateFromZero,
    integrateToInfinity,
    type Estimate,
} from './quadrature.ts';
import { simplify } from './simplify.ts';
import { call, negate, ONE, product, replace, subtract, sum, X, ZERO, type Term } from './term.ts';
import { singularPointsIn, TooManyZeros, zerosIn, type Interval, type Zero } from './zeros.ts';

/** Kritische Stelle eines uneigentlichen Integrals */
export interface ImproperPoint {
    readonly location: Location;
    /** Führende Ordnung des Integranden, aus der die Konvergenz folgt */
    readonly leading: Term | null;
}

export interface DefiniteValue {
    readonly type: 'value';
    /** Geschlossener Ausdruck; `null`, wenn nur ein Zahlenwert bekannt ist */
    readonly exact: Term | null;
    readonly value: number;
    /** Bewiesene Einschließung; nur für eigentliche Integrale */
    readonly enclosure: Range | null;
    /** Geschätzter Fehler, falls es weder einen exakten Wert noch eine Einschließung gibt */
    readonly error: number | null;
    /** Stellen, an denen das Integral uneigentlich ist, dort aber konvergiert */
    readonly improper: readonly ImproperPoint[];
    /** Inhalt der Fläche zwischen Graph und x-Achse, falls er vom Integral abweicht */
    readonly area: number | null;
}

export interface Divergence {
    readonly type: 'divergent';
    readonly point: ImproperPoint;
    /** Vorzeichen, falls das Integral bestimmt gegen ±∞ geht */
    readonly sign: -1 | 1 | null;
    readonly principalValue: Term | null;
}

export type DefiniteResult =
    | DefiniteValue
    | Divergence
    | { readonly type: 'undefined'; readonly at: number }
    | { readonly type: 'undecided' };

/** Bei mehr Polen wird kein Hauptwert mehr bestimmt. */
const MAX_POLES = 6;
/** Zulässige Abweichung zwischen exaktem Wert und unabhängiger numerischer Rechnung */
const AGREEMENT = 1e-7;

interface Position {
    readonly value: number;
    /** `null` für ±∞ und für nur numerisch bekannte Stellen */
    readonly exact: Term | null;
}

function toPosition(bound: Bound): Position {
    if (bound === '∞') return { value: Infinity, exact: null };
    if (bound === '-∞') return { value: -Infinity, exact: null };
    return { value: valueOf(bound), exact: bound };
}

function locationOf({ value, exact }: Position, side: 'above' | 'below'): Location | null {
    if (value === Infinity) return { type: 'infinity', sign: 1 };
    if (value === -Infinity) return { type: 'infinity', sign: -1 };
    return exact === null ? null : { type: 'point', point: exact, side };
}

/** Ob eine Funktion an der Stelle glatt ist, weil dort keiner ihrer kritischen Punkte liegt */
function isRegularAt({ value }: Position, points: readonly Zero[]): boolean {
    if (!Number.isFinite(value)) return false;
    const margin = 1e-9 * Math.max(1, Math.abs(value));
    return points.every((point) => Math.abs(point.value - value) > margin);
}

/** Teilintervall zwischen zwei benachbarten kritischen Stellen */
interface Piece {
    readonly from: Position;
    readonly to: Position;
}

/** Zerlegt das Intervall an den inneren Stellen. */
function splitAt(from: Position, to: Position, points: readonly Zero[]): Piece[] {
    const isBetween = ({ value }: Zero): boolean => {
        const margin = 1e-9 * Math.max(1, Math.abs(value));
        return value > from.value + margin && value < to.value - margin;
    };
    const stops = [from, ...points.filter(isBetween), to];
    return stops.slice(1).map((stop, index) => ({ from: stops[index] ?? from, to: stop }));
}

/** Eine Stelle im Inneren des Teilintervalls */
function sampleInside({ from, to }: Piece, share: number): number {
    if (from.value === -Infinity) return to.value === Infinity ? share - 0.5 : to.value - 1 / share;
    if (to.value === Infinity) return from.value + 1 / share;
    return from.value + share * (to.value - from.value);
}

// --- Exakter Wert --------------------------------------------------------------------------------

function limitAt(
    antiderivative: Term,
    position: Position,
    side: 'above' | 'below',
    points: readonly Zero[],
): Limit {
    // An glatten Stellen ist der Grenzwert der Funktionswert.
    if (position.exact !== null && isRegularAt(position, points)) {
        return { type: 'finite', value: replace(antiderivative, X, position.exact) };
    }
    const location = locationOf(position, side);
    return location === null ? { type: 'unknown' } : limitOf(antiderivative, location);
}

/** Σ F(rechts) − F(links) über alle Stücke, in denen F stetig ist */
function evaluatePieces(
    antiderivative: Term,
    pieces: readonly Piece[],
    points: readonly Zero[],
): Term | null {
    const terms: Term[] = [];
    for (const { from, to } of pieces) {
        const upper = limitAt(antiderivative, to, 'below', points);
        const lower = limitAt(antiderivative, from, 'above', points);
        if (upper.type !== 'finite' || lower.type !== 'finite') return null;
        terms.push(upper.value, negate(lower.value));
    }
    return simplify(condenseLogarithms(simplify(sum(...terms))));
}

/** Hauptsatz der Differential- und Integralrechnung, auch über Sprungstellen von F hinweg */
function evaluateExactly(
    antiderivative: Term,
    from: Position,
    to: Position,
    points: readonly Zero[],
): Term | null {
    try {
        const interval: Interval = { from: from.value, to: to.value };
        const breaks = [...points, ...singularPointsIn(antiderivative, interval)];
        const sorted = breaks.sort((a, b) => a.value - b.value);
        return evaluatePieces(antiderivative, splitAt(from, to, sorted), sorted);
    } catch (error) {
        if (error instanceof TooManyZeros || error instanceof CalculatorError) return null;
        throw error;
    }
}

// --- Numerischer Wert ----------------------------------------------------------------------------

/** Integral über ein Stück; jeder Rand wird in den Nullpunkt verschoben, das vermeidet Auslöschung. */
function estimatePiece(integrand: Term, { from, to }: Piece): Estimate {
    const shift = ({ value, exact }: Position, direction: Term): ((t: number) => number) => {
        if (exact !== null) {
            return toFunction(replace(integrand, X, sum(exact, product(direction, X))));
        }
        const f = toFunction(integrand);
        const sign = direction === ONE ? 1 : -1;
        return (t) => f(value + sign * t);
    };
    const minus = negate(ONE);
    if (from.value === -Infinity && to.value === Infinity) {
        const center: Position = { value: 0, exact: ZERO };
        return addEstimates(
            integrateToInfinity(shift(center, ONE)),
            integrateToInfinity(shift(center, minus)),
        );
    }
    if (to.value === Infinity) return integrateToInfinity(shift(from, ONE));
    if (from.value === -Infinity) return integrateToInfinity(shift(to, minus));
    const half = 0.5 * (to.value - from.value);
    return addEstimates(
        integrateFromZero(shift(from, ONE), half, from.value),
        integrateFromZero(shift(to, minus), half, to.value),
    );
}

// --- Konvergenz ----------------------------------------------------------------------------------

type Verdict =
    | { readonly type: 'converges'; readonly points: readonly ImproperPoint[] }
    | {
          readonly type: 'diverges';
          readonly point: ImproperPoint;
          readonly signs: readonly (-1 | 1)[];
          readonly points: readonly Position[];
          /** Ob alle Pole untersucht wurden; nur dann gibt es einen Hauptwert. */
          readonly isComplete: boolean;
      }
    | { readonly type: 'undefined'; readonly at: number }
    | { readonly type: 'unknown'; readonly points: readonly ImproperPoint[] };

/** Ob der Integrand an der Stelle selbst endlich ist, das Integral dort also eigentlich */
function isBoundedAt(integrand: Term, location: Location): boolean {
    return location.type === 'point' && limitOf(integrand, location).type === 'finite';
}

interface DivergentEnd {
    readonly point: ImproperPoint;
    readonly sign: -1 | 1;
    readonly at: Position;
}

function describeDivergence(ends: readonly DivergentEnd[], isComplete: boolean): Verdict {
    const [first] = ends;
    if (first === undefined) return { type: 'unknown', points: [] };
    return {
        type: 'diverges',
        point: first.point,
        signs: ends.map(({ sign }) => sign),
        points: ends.map(({ at }) => at),
        isComplete,
    };
}

/** Untersucht beide Ränder jedes Stücks mit dem Grenzwertkriterium. */
function examine(integrand: Term, pieces: readonly Piece[], singular: readonly Zero[]): Verdict {
    const f = toFunction(integrand);
    const points: ImproperPoint[] = [];
    const divergent: DivergentEnd[] = [];
    let isUnknown = false;
    for (const piece of pieces) {
        const samples = [0.21, 0.5, 0.83].map((share) => sampleInside(piece, share));
        const missing = samples.find((x) => Number.isNaN(f(x)));
        if (missing !== undefined) return { type: 'undefined', at: missing };
        for (const [position, side] of [
            [piece.from, 'above'],
            [piece.to, 'below'],
        ] as const) {
            if (isRegularAt(position, singular)) continue;
            const location = locationOf(position, side);
            if (location === null) {
                isUnknown = true;
                continue;
            }
            const verdict = convergenceAt(integrand, location);
            if (verdict.type === 'undefined') return { type: 'undefined', at: position.value };
            if (verdict.type === 'unknown') {
                if (!isBoundedAt(integrand, location)) {
                    isUnknown = true;
                    points.push({ location, leading: null });
                }
            } else if (verdict.type === 'diverges') {
                divergent.push({
                    point: { location, leading: verdict.leading },
                    sign: verdict.sign,
                    at: position,
                });
                // Bei vielen Polen steht das Urteil fest, sobald beide Vorzeichen vorkommen.
                const isMixed = new Set(divergent.map(({ sign }) => sign)).size > 1;
                if (isMixed && pieces.length > MAX_POLES) {
                    return describeDivergence(divergent, false);
                }
            } else if (!isBoundedAt(integrand, location)) {
                points.push({ location, leading: verdict.leading });
            }
        }
    }
    if (divergent.length > 0) return describeDivergence(divergent, true);
    return { type: isUnknown ? 'unknown' : 'converges', points };
}

/**
 * Cauchy-Hauptwert für Pole im Inneren: Grenzwert von F(p − ε) − F(p + ε), falls sich die
 * unbeschränkten Teile beider Seiten aufheben.
 */
function principalValue(
    antiderivative: Term | null,
    from: Position,
    to: Position,
    poles: readonly Position[],
): Term | null {
    const inner = [...new Map(poles.map((pole) => [pole.value, pole])).values()];
    const isInner = inner.every(({ value }) => value > from.value && value < to.value);
    if (antiderivative === null || !isInner || inner.length > MAX_POLES) return null;
    const points = singularPointsIn(antiderivative, { from: from.value, to: to.value });
    const upper = limitAt(antiderivative, to, 'below', points);
    const lower = limitAt(antiderivative, from, 'above', points);
    if (upper.type !== 'finite' || lower.type !== 'finite') return null;
    const terms = [upper.value, negate(lower.value)];
    for (const { exact } of inner) {
        if (exact === null) return null;
        const jump = subtract(
            replace(antiderivative, X, subtract(exact, X)),
            replace(antiderivative, X, sum(exact, X)),
        );
        const limit = limitOf(jump, { type: 'point', point: ZERO, side: 'above' });
        if (limit.type !== 'finite') return null;
        terms.push(limit.value);
    }
    return simplify(condenseLogarithms(simplify(sum(...terms))));
}

// --- Zusammenführung -----------------------------------------------------------------------------

function areaOf(integrand: Term, a: Term, b: Term, interval: Interval): number | null {
    let changesSign = false;
    try {
        const f = toFunction(integrand);
        const zeros = zerosIn(integrand, interval).map(({ value }) => value);
        const stops = [interval.from, ...zeros, interval.to];
        const signs = stops
            .slice(1)
            .map((stop, index) => Math.sign(f(0.5 * (stop + (stops[index] ?? stop)))))
            .filter((sign) => Math.abs(sign) === 1);
        changesSign = new Set(signs).size > 1;
    } catch (error) {
        if (!(error instanceof TooManyZeros)) throw error;
    }
    if (!changesSign) return null;
    const result = encloseIntegral(call('abs', integrand), a, b);
    return result.type === 'enclosed' ? 0.5 * (result.range.low + result.range.high) : null;
}

function agrees(exact: number, numeric: number, scale: number): boolean {
    return Math.abs(exact - numeric) <= AGREEMENT * Math.max(1e-6, scale, Math.abs(numeric));
}

function integrateForward(
    integrand: Term,
    from: Position,
    to: Position,
    antiderivative: Term | null,
): DefiniteResult {
    const interval: Interval = { from: from.value, to: to.value };
    let points: Zero[];
    try {
        points = singularPointsIn(integrand, interval);
    } catch (error) {
        if (error instanceof TooManyZeros) return { type: 'undecided' };
        throw error;
    }
    const pieces = splitAt(from, to, points);
    const verdict = examine(integrand, pieces, points);
    if (verdict.type === 'undefined') return verdict;
    if (verdict.type === 'diverges') {
        const [first] = verdict.signs;
        const isUniform = verdict.signs.every((sign) => sign === first);
        return {
            type: 'divergent',
            point: verdict.point,
            sign: isUniform && first !== undefined ? first : null,
            principalValue: verdict.isComplete
                ? principalValue(antiderivative, from, to, verdict.points)
                : null,
        };
    }

    const isProper = verdict.type === 'converges' && verdict.points.length === 0;
    const exact =
        antiderivative === null ? null : evaluateExactly(antiderivative, from, to, points);
    const exactValue = exact === null ? NaN : valueOf(exact);

    if (isProper && from.exact !== null && to.exact !== null) {
        const result = encloseIntegral(integrand, from.exact, to.exact);
        if (result.type === 'undefined') return { type: 'undefined', at: result.from };
        if (result.type === 'enclosed') {
            const { range } = result;
            const middle = 0.5 * (range.low + range.high);
            const scale = Math.max(
                Math.abs(range.low),
                Math.abs(range.high),
                range.high - range.low,
            );
            const isConfirmed = agrees(exactValue, middle, scale);
            return {
                type: 'value',
                exact: isConfirmed ? exact : null,
                value: isConfirmed ? exactValue : middle,
                enclosure: range,
                error: null,
                improper: [],
                area: areaOf(integrand, from.exact, to.exact, interval),
            };
        }
    }

    const estimate = addEstimates(...pieces.map((piece) => estimatePiece(integrand, piece)));
    const isReliable = estimate.error <= 1e-6 * Math.max(1e-3, Math.abs(estimate.value));
    // Bei schwach konvergenten Schwingungen wie sin(x)/x versagt die Quadratur; dann entscheidet
    // der Grenzwert der bewiesenen Stammfunktion.
    const isConfirmed =
        !Number.isNaN(exactValue) &&
        (!isReliable || agrees(exactValue, estimate.value, Math.abs(estimate.value)));
    if (!isConfirmed && (verdict.type === 'unknown' || !isReliable)) return { type: 'undecided' };
    return {
        type: 'value',
        exact: isConfirmed ? exact : null,
        value: isConfirmed ? exactValue : estimate.value,
        enclosure: null,
        error: isConfirmed ? null : estimate.error,
        improper: verdict.points,
        area: null,
    };
}

/** Rechteck mit der Höhe c */
function integrateConstant(height: Term, from: Term, to: Term): DefiniteResult {
    const exact = simplify(product(height, subtract(to, from)));
    return {
        type: 'value',
        exact,
        value: valueOf(exact),
        enclosure: encloseConstant(exact),
        error: null,
        improper: [],
        area: null,
    };
}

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
    if (result.type !== 'value') return result;
    const { exact, value, enclosure } = result;
    return {
        ...result,
        exact: exact === null ? null : negate(exact),
        value: -value,
        enclosure: enclosure === null ? null : { low: -enclosure.high, high: -enclosure.low },
    };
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
    const [from, to] = [toPosition(lower), toPosition(upper)];
    if (Number.isNaN(from.value) || Number.isNaN(to.value)) {
        throw new CalculatorError('input', 'Integrationsgrenzen sind nicht definiert');
    }
    if (from.value === to.value) {
        return {
            type: 'value',
            exact: ZERO,
            value: 0,
            enclosure: { low: 0, high: 0 },
            error: null,
            improper: [],
            area: null,
        };
    }
    if (integrand.isConstant && from.exact !== null && to.exact !== null) {
        return integrateConstant(integrand, from.exact, to.exact);
    }
    return from.value < to.value
        ? integrateForward(integrand, from, to, antiderivative)
        : reverse(integrateForward(integrand, to, from, antiderivative));
}
