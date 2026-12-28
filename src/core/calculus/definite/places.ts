import { affordable, withBudget } from '../../budget.ts';
import { differentiate } from '../differentiate.ts';
import { toFunction, type RealFunction } from '../numeric.ts';
import { periodOf } from '../period.ts';
import { valueAt } from '../precise.ts';
import {
    constantValue,
    integer,
    isFunction,
    numberAt,
    ONE,
    quotient,
    subtermsOf,
    subtract,
    sum,
    termsOf,
    type PowerTerm,
    type Term,
} from '../term.ts';
import { searchQuietly, searchZeros, type Interval } from '../zeros.ts';
import type { Piece } from './pieces.ts';

/**
 * Stufen und Glocken, abgelesen am Term. Zwischen ihren Stützstellen weiß eine Quadratur nichts vom
 * Integranden: tanh(300(x − 32,2))·tanh(300(x − 32,4)) hält sie von 0 bis 100 überall für 1. Wo
 * sich ein Teilterm auf kurzer Strecke ändert, steht aber in seinem Argument.
 */
export interface Place {
    readonly at: number;
    /** Größenordnung der Strecke, auf der sich der Integrand hier ändert */
    readonly width: number;
}

/** Bei Argument 0 wechseln diese Funktionen zwischen zwei festen Werten; 1/cosh hat eine Glocke. */
const STEPS = ['atan', 'C', 'cosh', 'erf', 'S', 'Si', 'tanh'] as const;
/** Anteil am ganzen Bereich; breitere Stellen treffen gewöhnliche Stützstellen von selbst. */
const NARROW = 0.1;
/** Für alle Gleichungen zusammen; meistens sind sie linear und kosten fast nichts. */
const SEARCH_STEPS = 20_000;
const SEARCH_SHARE = 0.1;

/** Noch mehr Wiederholungen könnte keine Quadratur einzeln auflösen. */
const MAX_PERIODS = 1000;

/**
 * Kleinere Potenzen ändern sich kaum schneller als ihre Basis; cos(x)¹⁶ ist erst viermal so schmal
 * wie cos x.
 */
const STEEP_POWER = 16;

/**
 * In so vielen eigenen Breiten Abstand ist eine Flanke noch aufgelöst: Die Abschnitte um eine Stelle
 * wachsen mit dem Abstand auf das Achtfache.
 */
const FLANK_REACH = 8;

/** So wird eine Breite auf wenige Hundertstel genau; zwei gleiche Stufen bekommen dieselbe. */
const WIDTH_HALVINGS = 5;

/** Gleichung, deren Lösungen die Stellen sind */
interface Source {
    readonly equation: Term;
    /** Änderung zwischen einer Lösung und x; ab 1 ist die Stufe oder Glocke vorüber. */
    readonly changeFrom: (at: number) => RealFunction;
    readonly isFlank: boolean;
}

/**
 * Mitten und Flanken einer Stufe oder Glocke. Hängt ihr Argument gekrümmt von x ab, kann sie an den
 * Flanken viel steiler sein als um ihre Mitte: e^(−x¹⁵⁰) fällt bei x = 1 auf einem Hundertstel ab.
 */
const sourcesAt = (
    centers: readonly Term[],
    flanks: readonly Term[],
    changeFrom: Source['changeFrom'],
): readonly Source[] => [
    ...centers.map((equation) => ({ equation, changeFrom, isFlank: false })),
    ...flanks.map((equation) => ({ equation, changeFrom, isFlank: true })),
];

/**
 * Stufe von tanh(u) oder 1/(1 + eᵘ), wo u null wird, oder eine Delle, wo u null nur nahe kommt. Ist
 * |u| dort groß, macht erst eine ebenso große Änderung etwas aus. An den Flanken ist u genau ±1.
 */
function stepOf(u: Term): readonly Source[] {
    const f = toFunction(u);
    const changeAfter = (start: number): RealFunction => {
        const scale = Math.max(1, Math.abs(start));
        return (x) => Math.abs(f(x) - start) / scale;
    };
    const slope = differentiate(u);
    const centers = slope.isConstant ? [u] : [u, slope];
    const levels = slope.isConstant ? [] : [1, -1];
    return [
        ...sourcesAt(centers, [], (at) => changeAfter(f(at))),
        ...levels.flatMap((level) =>
            sourcesAt([], [subtract(u, integer(level))], () => changeAfter(level)),
        ),
    ];
}

/**
 * Glocke oder Delle am Scheitel von w, vorüber, sobald sich w um `riseAt` geändert hat. Am Scheitel
 * von x² − 2√3·x + 3 bliebe in Gleitkommazahlen nur Rundung.
 */
function bellOf(
    w: Term,
    riseAt: (vertex: number) => number,
    flanks: readonly Term[],
): readonly Source[] {
    const slope = differentiate(w);
    if (slope.isConstant) return [];
    const f = toFunction(w);
    return sourcesAt([slope], flanks, (at) => {
        const vertex = valueAt(w, at, 'quick') ?? NaN;
        const rise = riseAt(vertex);
        // Reicht w bis null, ist die Stelle keine Glocke, sondern singulär.
        return (x) => (rise === 0 ? NaN : (f(x) - vertex) / rise);
    });
}

/** eʷ ist auf ein e-tel gefallen, wenn w um 1 kleiner ist. */
const exponentialBell = (w: Term): readonly Source[] => bellOf(w, () => -1, [sum(w, ONE)]);

/**
 * Glocke von wᶜ. Bei 1/w und √w ist sie vorüber, wenn sich w verdoppelt hat; in 1/(1 + u²)ᴺ und
 * cos(u)ᴺ genügt dafür schon der N-te Teil.
 */
function powerBell(w: Term, exponent: number): readonly Source[] {
    const share = Math.abs(exponent) < 1 ? 1 : -1 / exponent;
    const riseAt = (vertex: number): number => share * vertex;
    const floor = termsOf(w).find((part) => part.isConstant);
    if (floor === undefined) return bellOf(w, riseAt, []);
    // 30²⁰⁰¹ + x²⁰⁰¹ hätte keinen Wert als Gleitkommazahl.
    const scaled = sum(...termsOf(w).map((part) => quotient(part, floor)));
    return bellOf(scaled, riseAt, [subtract(scaled, numberAt(1 + share))]);
}

const isGrowth = (part: Term): part is PowerTerm =>
    part.type === 'power' && part.base.isConstant && !part.isConstant;

/** Exponentialfunktionen im Inneren anderer Funktionen; als bloßer Faktor ist eᵘ keine Stufe. */
const innerGrowthOf = (part: Term): readonly PowerTerm[] =>
    (part.type === 'function'
        ? [part.argument]
        : part.type === 'power'
          ? [part.base, part.exponent]
          : []
    )
        .flatMap(subtermsOf)
        .filter(isGrowth);

function sourcesIn(part: Term): readonly Source[] {
    if (part.isConstant) return [];
    const inner = innerGrowthOf(part).flatMap(({ exponent }) => stepOf(exponent));
    if (isFunction(part, ...STEPS)) return [...stepOf(part.argument), ...inner];
    if (part.type !== 'power') return inner;
    const { base, exponent } = part;
    if (base.isConstant) return [...exponentialBell(exponent), ...inner];
    const degree = exponent.isConstant ? constantValue(exponent) : NaN;
    const isSteep = degree < 1 || degree >= STEEP_POWER;
    return isSteep ? [...powerBell(base, degree), ...inner] : inner;
}

/**
 * Lösungen einer Gleichung. In e^(−10⁴·sin²(5x)) wiederholen sie sich mit der Periode, dann genügt
 * es, eine davon zu durchsuchen. Auch eine unvollständige Liste hilft; ohne sie rechnen die
 * Quadraturen wie sonst.
 */
function solutionsOf(equation: Term, { from, to }: Interval): readonly number[] {
    const solveUpTo = (end: number): readonly number[] =>
        (searchQuietly(() => searchZeros(equation, { from, to: end }))?.zeros ?? []).map(
            ({ value }) => value,
        );
    const period = periodOf(equation);
    const length = period === null ? NaN : constantValue(period);
    const count = Math.ceil((to - from) / length);
    if (!(count >= 2 && count <= MAX_PERIODS)) return solveUpTo(to);
    const first = solveUpTo(from + length);
    const all = Array.from({ length: count }, (_, n) => first.map((at) => at + n * length));
    return all.flat().filter((at) => at <= to);
}

/** Ob eine Stelle nicht weiter als `reach` ihrer Breiten von einer ähnlich schmalen entfernt ist */
const isNear = ({ at, width }: Place, known: Place, reach: number): boolean =>
    Math.max(Math.abs(known.at - at), known.width) <= reach * width;

/** Von mehreren Stellen, die enger beieinanderliegen als ihre Breite, bleibt die schmalste. */
export function distinct(places: readonly Place[]): readonly Place[] {
    const kept: Place[] = [];
    for (const place of places.toSorted((a, b) => a.width - b.width)) {
        if (!kept.some((known) => isNear(place, known, 1))) kept.push(place);
    }
    return kept.toSorted((a, b) => a.at - b.at);
}

/** Woran sich zeigt, ob eine Stelle schmal ist: am Bereich oder am Abstand zu seinem Rand */
function scaleAt({ from: { value: a }, to: { value: b } }: Piece, at: number): number {
    if (Number.isFinite(b - a)) return b - a;
    return Number.isFinite(a) ? at - a : Number.isFinite(b) ? b - at : Math.abs(at);
}

/**
 * Abstand, in dem die Änderung 1 erreicht. Aus der Ableitung ließe er sich nicht immer ablesen: Bei
 * tanh((x − 3)³) und e^(−(x − 3)⁴) verschwindet sie an der Stelle selbst.
 */
function widthOf(change: RealFunction, at: number, limit: number): number {
    const isOver = (distance: number): boolean =>
        change(at - distance) >= 1 || change(at + distance) >= 1;
    let [low, high] = [0, Number.EPSILON * limit];
    while (high < limit && !isOver(high)) [low, high] = [high, 2 * high];
    for (let count = 0; count < WIDTH_HALVINGS; count += 1) {
        const middle = 0.5 * (low + high);
        if (isOver(middle)) high = middle;
        else low = middle;
    }
    return high;
}

/** Alle Stufen und Glocken im Bereich, auch breite; reichen die Schritte nicht, die ersten davon */
function searchPlaces(integrand: Term, piece: Piece): readonly Place[] {
    const interval = { from: piece.from.value, to: piece.to.value };
    const found: Place[] = [];
    const add = (place: Place, isFlank: boolean): void => {
        const isResolved = isFlank && found.some((known) => isNear(place, known, FLANK_REACH));
        if (!isResolved) found.push(place);
    };
    const search = (): void => {
        const sources = subtermsOf(integrand).flatMap(sourcesIn);
        // Ob eine Flanke für sich zählt, zeigt sich erst neben den Mitten.
        for (const { equation, changeFrom, isFlank } of sources.toSorted(
            (a, b) => Number(a.isFlank) - Number(b.isFlank),
        )) {
            for (const at of solutionsOf(equation, interval)) {
                const limit = scaleAt(piece, at);
                const width = widthOf(changeFrom(at), at, limit);
                if (width < limit) add({ at, width }, isFlank);
            }
        }
    };
    withBudget(affordable(SEARCH_STEPS, SEARCH_SHARE), search, () => undefined);
    return found;
}

/** Schmale Stufen und Glocken im Bereich, nach ihrer Lage geordnet */
export const placesIn = (integrand: Term, piece: Piece): readonly Place[] =>
    distinct(
        searchPlaces(integrand, piece).filter(
            ({ at, width }) => width <= NARROW * scaleAt(piece, at),
        ),
    );

/** Breite in halben Perioden, ab der eine Änderung des Abfalls sich in der Schwingung aufhebt */
const SMOOTH_WIDTH = 12;

/**
 * Stellen, an denen eine Schwingung mit dieser halben Periode aus dem Takt gerät. Erst hinter der
 * letzten schwingt cos(x)·(1 − tanh(x − 200)) regelmäßig; vorher sagen die ersten Perioden nichts
 * über die späteren. Eine breite Glocke wie 1/(100² + x²) stört eine reine Schwingung dagegen nicht:
 * Von ihr bleibt nur e^(−ω·Breite), nach zwölf halben Perioden also weniger als 10^(−16). Hat die
 * Schwingung einen Mittelwert, muss ihn ohnehin die Vorschau verfolgen.
 */
export const breaksIn = (integrand: Term, piece: Piece, halfPeriod: number): readonly number[] =>
    distinct(searchPlaces(integrand, piece))
        .filter(({ width }) => width < SMOOTH_WIDTH * halfPeriod)
        .map(({ at }) => at);
