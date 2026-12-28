import { affordable, Memo, spend, spentSteps, withBudget } from '../../budget.ts';
import { boundsOver, complexityOf, type Range } from '../enclosure.ts';
import { toFunction, type RealFunction } from '../numeric.ts';
import { linearCoefficients } from '../polynomials.ts';
import { sampleAt, valueAt, type Effort } from '../precise.ts';
import {
    addEstimates,
    integrateAdaptively,
    integrateFromZero,
    integrateToInfinity,
    integrateToInfinityAdaptively,
    type Estimate,
} from '../quadrature.ts';
import { toScaledFunction } from '../scaled.ts';
import {
    call,
    constantValue,
    hasSpecialFunction,
    integer,
    isFunction,
    product,
    subtermsOf,
    sum,
    X,
    ZERO,
    type Term,
} from '../term.ts';
import { integrateWaves } from '../waves/integrate-waves.ts';
import { TooManyZeros, zerosIn } from '../zeros.ts';
import { withNoise, type Compile, type Settle } from './noise.ts';
import { searchPeaks, type PeakSearch } from './peaks.ts';
import { comparePositions, sampleInside, splitAt, type Piece, type Position } from './pieces.ts';
import { breaksIn, distinct, placesIn, type Place } from './places.ts';
import { shiftTo, splitAngles } from './shift.ts';
import { toBounds, toLimit } from './value-bounds.ts';

/** Numerische Werte, unabhängig von der Stammfunktion und nur geschätzt genau */

/** Bis zu diesem relativen Fehler lohnt kein zweites Verfahren. */
const ACCURATE = 1e-10;
/** Funktionsaufrufe mal Aufwand des Terms; zusammen höchstens einige Zehntelsekunden */
const MAX_EFFORT = 6_000_000;
/** An Singularitäten hilft der zweite Versuch selten, er soll dann nicht lange dauern. */
const FALLBACK_EFFORT = 1_500_000;
/** Schritte einer Quadratur, samt Werten, die mit vielen Stellen nachgerechnet werden müssen */
const QUADRATURE_STEPS = 1_500_000;
/** Anteil der verbliebenen Rechenschritte, den eine Quadratur haben darf */
const QUADRATURE_SHARE = 0.5;
/** Rechenschritte je Funktionsaufruf und Einheit des Aufwands */
const STEPS_PER_CALL = 0.05;
/** So viele Aufrufe zählt das Budget auf einmal; einzeln wären es Bruchteile von Schritten. */
const CALLS_PER_COUNT = 64;
/** Reihen und Kettenbrüche wie in S(x) dauern so lange wie Dutzende gewöhnlicher Funktionen. */
const SPECIAL_WORK = 60;
/** Raster für die Suche nach Vorzeichenwechseln */
const SCAN_POINTS = 8192;

/**
 * Integrand für Stichproben: `NaN` heißt „nicht definiert“, ±Infinity „Wert fehlt“, weil er zu groß
 * ist oder sich hinter Auslöschung verbirgt. Was `settle` nicht ersetzt, wird nachgerechnet, nach
 * `maxSteps` Schritten aber nicht mehr; dann ist `NaN` beides.
 */
export function toSampled(
    integrand: Term,
    effort: Effort,
    maxSteps = Infinity,
    settle: Settle = () => null,
): RealFunction {
    const f = toFunction(integrand);
    let steps = 0;
    return (x) => {
        const value = f(x);
        if (!Number.isNaN(value)) return value;
        const settled = settle(x);
        if (settled !== null || steps > maxSteps) return settled ?? value;
        const before = spentSteps();
        const sampled = sampleAt(integrand, x, effort);
        steps += spentSteps() - before;
        return sampled;
    };
}

/**
 * Ob ein fehlender Wert zu groß für eine Gleitkommazahl ist; `null`, wenn das nicht feststeht. Von
 * √(1 − erf(x²)) fehlt er bei x = 27 nur, weil er so klein ist, und von eˣ·ln(1 + e^(−x)) bei
 * x = 10⁶, weil ihn die Auslöschung verdeckt.
 */
function isLargeAt(integrand: Term, x: number): boolean | null {
    const value = toScaledFunction(integrand)(x) ?? valueAt(integrand, x);
    if (Math.abs(value ?? 0) === Infinity) return true;
    const range = boundsOver(integrand, { low: x, high: x });
    if (range === null || Number.isFinite(range.high - range.low)) return false;
    return Math.max(range.low, -range.high) >= Number.MAX_VALUE ? true : null;
}

/**
 * Ob der Integrand den Bereich der Gleitkommazahlen verlässt: gar nicht, nur in Zwischenwerten wie
 * bei eˣ/(1 + eˣ), mit seinem Wert selbst oder vielleicht mit ihm
 */
function overflowOf(
    integrand: Term,
    pieces: readonly Piece[],
): 'inside' | 'none' | 'unknown' | 'value' {
    const [fast, extended] = [toFunction(integrand), toSampled(integrand, 'full')];
    const missing = pieces
        .flatMap((piece) => [0.001, 0.21, 0.5, 0.83, 0.999].map((at) => sampleInside(piece, at)))
        .filter((x) => Number.isNaN(fast(x)))
        .map((x) => ({ x, value: extended(x) }))
        .filter(({ value }) => !Number.isNaN(value));
    const isLarge = missing
        .filter(({ value }) => !Number.isFinite(value))
        .map(({ x }) => isLargeAt(integrand, x));
    if (isLarge.includes(true)) return 'value';
    if (isLarge.includes(null)) return 'unknown';
    return missing.length > 0 ? 'inside' : 'none';
}

const workOf = (integrand: Term): number =>
    complexityOf(integrand) + (hasSpecialFunction(integrand) ? SPECIAL_WORK : 0);

const evaluationsFor = (integrand: Term, effort = FALLBACK_EFFORT): number =>
    Math.ceil(effort / workOf(integrand));

/**
 * Zählt die Aufrufe als Rechenschritte. Jedes Stück hat zwar eine eigene Grenze, bei Hunderten von
 * Stücken hielte die Summe aber nichts auf.
 */
function counted(f: RealFunction, integrand: Term): RealFunction {
    const steps = Math.ceil(STEPS_PER_CALL * CALLS_PER_COUNT * workOf(integrand));
    let calls = 0;
    return (x) => {
        if (calls % CALLS_PER_COUNT === 0) spend(steps);
        calls += 1;
        return f(x);
    };
}

const toCounted: Compile = (term) => counted(toFunction(term), term);

/** So viel darf das Nachrechnen fehlender Werte mit vielen Stellen kosten. */
const SAMPLING_STEPS = 20_000;
/** Eine Schwingung besteht aus vielen Abschnitten, und bis zum letzten darf kein Wert fehlen. */
const WAVE_SAMPLING_STEPS = 120_000;
/** Wie `toCounted`, aber mit nachgerechneten Werten, wo Gleitkommazahlen nicht reichen */
const toIntegrand: Compile = (term, settle) =>
    counted(toSampled(term, 'quick', SAMPLING_STEPS, settle), term);
const toWave: Compile = (term, settle) =>
    counted(toSampled(term, 'quick', WAVE_SAMPLING_STEPS, settle), term);

export const UNKNOWN: Estimate = { value: NaN, error: Infinity, size: 0 };

/** Reichen die Schritte nicht, bleibt der Wert offen; was ohne die Quadratur feststeht, gilt weiter. */
function withinShare<T extends Estimate | null>(estimate: () => T): Estimate | T {
    const steps = affordable(QUADRATURE_STEPS, QUADRATURE_SHARE);
    const result = withBudget<Estimate | T>(steps, estimate, () => UNKNOWN);
    // Läuft ∫ |f| über, wäre daran gemessen jeder Fehler klein.
    return result !== null && !Number.isFinite(result.size) ? UNKNOWN : result;
}

/** Nur als Zahl bekannte Stelle */
const toRegular = (value: number): Position => ({ value, exact: null });

// --- Knicke und Nullstellen ----------------------------------------------------------------------

/** Vorzeichenwechsel auf einem Raster, durch Bisektion verfeinert */
function scanSigns(f: RealFunction, from: number, to: number): Position[] {
    const step = (to - from) / SCAN_POINTS;
    const found: Position[] = [];
    let previous = f(from);
    for (let index = 1; index <= SCAN_POINTS; index += 1) {
        const right = from + index * step;
        const value = f(right);
        if (previous * value < 0) {
            let [low, high] = [right - step, right];
            for (let middle = 0.5 * (low + high); low < middle && middle < high;) {
                if (f(middle) * previous > 0) low = middle;
                else high = middle;
                middle = 0.5 * (low + high);
            }
            found.push({ value: high, exact: null });
        }
        if (value !== 0) previous = value;
    }
    return found;
}

/** Nullstellen; sind es zu viele, um sie einzeln zu lösen, hilft in endlichen Intervallen das Raster. */
export function signChangesOf(term: Term, from: Position, to: Position): readonly Position[] {
    try {
        return zerosIn(term, { from: from.value, to: to.value });
    } catch (error) {
        if (!(error instanceof TooManyZeros)) throw error;
        const isFinite = Number.isFinite(from.value) && Number.isFinite(to.value);
        return isFinite
            ? scanSigns(toCounted(term), from.value, to.value)
            : firstSignChange(term, from, to);
    }
}

/** Nullstelle neben dem endlichen Rand; eine Schwingung hat die übrigen im Abstand der Periode. */
function firstSignChange(term: Term, from: Position, to: Position): readonly Position[] {
    const period = periodsOf(term).at(-1);
    if (period === undefined) return [];
    if (Number.isFinite(from.value)) {
        return signChangesOf(term, from, toRegular(from.value + period)).slice(0, 1);
    }
    return Number.isFinite(to.value)
        ? signChangesOf(term, toRegular(to.value - period), to).slice(-1)
        : [];
}

/** Knicke des Integranden: Dort wechselt das Argument eines Betrags das Vorzeichen. */
export function kinksOf(integrand: Term, from: Position, to: Position): readonly Position[] {
    const kinks = subtermsOf(integrand).flatMap((part) =>
        isFunction(part, 'abs') && !part.isConstant ? signChangesOf(part.argument, from, to) : [],
    );
    return splitAt(from, to, kinks)
        .slice(1)
        .map((piece) => piece.from);
}

// --- Einzelne Stücke -----------------------------------------------------------------------------

/** f(p + t) oder f(p − t); den Rand in den Nullpunkt zu verschieben vermeidet Auslöschung an ihm. */
function shift(
    integrand: Term,
    { value, exact }: Position,
    direction: -1 | 1,
    compile: Compile,
): RealFunction {
    if (exact !== null) {
        const moved = sum(exact, product(integer(direction), X));
        return compile(splitAngles(shiftTo(integrand, moved, 0)));
    }
    const f = compile(integrand);
    return (t) => f(value + direction * t);
}

/** Anteile der Länge, in denen die Einteilung zu den Rändern hin feiner wird */
const EDGES = [64, 64 ** 2, 64 ** 3].map((ratio) => 1 / ratio);

/** Bei mehr Stellen, etwa den Knicken von |sin x|, bekommt nicht jede eigene Stücke; das dauert. */
const MAX_GRADED = 64;

/**
 * Teilpunkte für die adaptive Quadratur. Stufen und Spitzen liegen gern genau am Rand, wie bei
 * tanh(40(x − 700)) ab x = 700, oder an einem Knick, wie bei |tanh(100(x − 5))|; zwischen
 * gleichmäßigen Stützstellen blieben sie dort unbemerkt. An `cuts` richtet sich die Einteilung schon
 * nach der Breite der Stelle; feiner träfe sie nur Werte, von denen die Auslöschung nichts übrig lässt.
 */
function gradedStops(
    { from, to }: Piece,
    kinks: readonly Position[],
    cuts: readonly Position[] = [],
): number[] {
    const known = new Set(cuts.map(({ value }) => value));
    const gradedWith = (shares: readonly number[], { from: low, to: high }: Piece): number[] =>
        shares.flatMap((share) => {
            const distance = share * (high.value - low.value);
            return [
                ...(known.has(low.value) ? [] : [low.value + distance]),
                ...(known.has(high.value) ? [] : [high.value - distance]),
            ];
        });
    const stretches = kinks.length < MAX_GRADED ? splitAt(from, to, kinks) : [];
    const edges = [
        ...gradedWith(EDGES, { from, to }),
        ...stretches.flatMap((stretch) => gradedWith(EDGES.slice(0, 2), stretch)),
    ];
    const pieces = splitAt(from, to, [...kinks, ...cuts, ...edges.map(toRegular)]);
    return [from.value, ...pieces.map((piece) => piece.to.value)];
}

/**
 * Funktionsaufrufe je Abschnitt, mit denen ein glattes Stück auskommt: 15 für ihn selbst, 30 für
 * die Hälften, die ihn bestätigen, und einige für den, der noch einmal halbiert wird
 */
const SMOOTH_EFFORT = 64;
/** So viele Aufrufe je Extremstelle braucht die adaptive Quadratur mindestens. */
const EVALUATIONS_PER_WAVE = 30;
/** Anteil an der ausführlichen Rechnung, den sie im ersten Versuch höchstens haben dürfen */
const WAVE_SHARE = 0.25;
/** Relativ zu ∫ |f|; ein größerer Fehler deutet auf eine Singularität am Rand. */
const SMOOTH_ERROR = 1e-13;

/** Ob ein Fehler am Wert selbst gemessen klein ist oder unter dem liegt, was im Ganzen auffällt */
const isAccurate = ({ value, error }: Estimate, negligible = 0): boolean =>
    error <= Math.max(ACCURATE * Math.abs(value), negligible);

/** Kreisfrequenzen aller Winkelfunktionen; `NaN`, wo sie sich ändert wie bei sin(x²) */
const ratesOf = (integrand: Term): readonly number[] =>
    subtermsOf(integrand)
        .filter((part) => !part.isConstant)
        .filter((part) => isFunction(part, 'sin', 'cos'))
        .map((part) => {
            const linear = linearCoefficients(part.argument);
            return linear === null ? NaN : Math.abs(constantValue(linear.slope));
        });

/**
 * Halbe und ganze Periode, nach der sich alle Winkelfunktionen wiederholen, falls es sie gibt. Nach
 * der halben wechselt sin x nur das Vorzeichen, damit konvergiert die Reihe schneller.
 */
function periodsOf(integrand: Term): readonly number[] {
    const rates = ratesOf(integrand);
    if (rates.length === 0 || rates.some(Number.isNaN)) return [];
    const common = rates.reduce((a, b) => {
        while (b > 1e-6 * a) [a, b] = [b, a % b];
        return a;
    });
    const isUsable = Number.isFinite(common) && common > 0.02 * Math.min(...rates);
    return isUsable ? [Math.PI / common, (2 * Math.PI) / common] : [];
}

/** Zahl der halben Perioden der schnellsten Winkelfunktion auf einer Strecke */
const halfWavesIn = (integrand: Term, length: number): number =>
    (Math.max(0, ...ratesOf(integrand).filter(Number.isFinite)) * length) / Math.PI;

/** Erster Abschnitt mit dem Rand bei null, danach eine Periode nach der anderen */
function integrateOscillation(
    g: RealFunction,
    position: number,
    length: number,
    maxEvaluations: number,
    places: readonly number[],
): Estimate {
    const half = 0.5 * length;
    const later = places.map((at) => at - length);
    return addEstimates([
        integrateFromZero(g, half, position),
        integrateFromZero((t) => g(length - t), half, position + length),
        integrateWaves((t) => g(length + t), length, maxEvaluations, later),
    ]);
}

/**
 * Integral über ein Stück mit einem unendlichen Rand; erst wenn die Substitution versagt, kommen
 * Schwingungen und Spitzen in Betracht.
 */
function integrateTail(
    integrand: Term,
    { from, to }: Piece,
    compile: Compile,
    negligible: number,
): Estimate {
    const [edge, direction] = to.value === Infinity ? [from, 1 as const] : [to, -1 as const];
    const g = shift(integrand, edge, direction, compile);
    const maxEvaluations = evaluationsFor(integrand);
    const integrateWith = (length: number): Estimate => {
        const places = breaksIn(integrand, { from, to }, length).map(
            (at) => direction * (at - edge.value),
        );
        return integrateOscillation(g, edge.value, length, maxEvaluations, places);
    };
    const methods = [
        ...periodsOf(integrand).map((length) => () => integrateWith(length)),
        () => integrateToInfinityAdaptively(g, maxEvaluations),
    ];
    let best = integrateToInfinity(g);
    for (const method of methods) {
        if (isAccurate(best, negligible)) break;
        const estimate = method();
        if (estimate.error < best.error) best = estimate;
    }
    return best;
}

/** Was die Suche nach Spitzen über die Größe des Integranden verrät */
type Scale = Pick<PeakSearch, 'height' | 'mass'>;

/** Bereich, in dem der Wert an einer Stelle liegt; zweimal nacheinander gefragt, rechnet er einmal. */
function toRangeAt(term: Term): (x: number) => Range | null {
    const bounds = toBounds(term);
    let [last, range]: [number, Range | null] = [NaN, null];
    return (x) => {
        if (x !== last) [last, range] = [x, bounds(x, x)];
        return range;
    };
}

/** So unsicher darf ein Stück neben ∫ |f| sein oder ein einzelner Wert neben dem größten. */
const TINY = 1e-14;

/**
 * Integral über eine Strecke, auf der Gleitkommazahlen für manche Werte nicht reichen. Dort helfen
 * Schranken, wenn sie neben `mass` oder wenigstens neben dem größten Wert, `height`, eng sind: Nahe
 * 0 kennt niemand sin(x^(−40)), aber x^84·sin(x^(−40)) ist dort höchstens x^84. Diese Unsicherheit
 * geht für die ganze Strecke in den Fehler ein.
 */
function withoutTiny(
    compile: Compile,
    { from, to }: Piece,
    { height, mass }: Scale,
    integrate: (compile: Compile) => Estimate,
): Estimate {
    const length = to.value - from.value;
    let uncertainty = 0;
    const estimate = integrate((term) => {
        const rangeAt = toRangeAt(term);
        const settle = (x: number, allowed: number): number | null => {
            const range = rangeAt(x);
            const width = range === null ? Infinity : range.high - range.low;
            if (range === null || !(width <= allowed)) return null;
            uncertainty = Math.max(uncertainty, width);
            return range.low + 0.5 * width;
        };
        const f = compile(term, (x) => settle(x, (TINY * mass) / length));
        return (x) => {
            const value = f(x);
            return Number.isFinite(value) ? value : (settle(x, TINY * height) ?? value);
        };
    });
    return { ...estimate, error: estimate.error + uncertainty * length };
}

/** Integrand mit dem, was über das ganze Integral schon bekannt ist */
interface Task extends Scale {
    readonly integrand: Term;
    /** Schnitte um schmale Stellen */
    readonly cuts: readonly Position[];
}

/** Was Schwingungen im ersten Versuch zusätzlich kosten dürfen; zu viele löst er ohnehin nicht. */
function waveEffort(integrand: Term, { from, to }: Piece): number {
    const effort = EVALUATIONS_PER_WAVE * halfWavesIn(integrand, to.value - from.value);
    return effort <= WAVE_SHARE * evaluationsFor(integrand) ? effort : 0;
}

/** Erster Versuch: Zwischen Knicken ist der Integrand meistens glatt, da reichen wenige Stellen. */
function integrateQuickly(task: Task, piece: Piece, compile: Compile): Estimate {
    const { integrand, mass, cuts } = task;
    const length = piece.to.value - piece.from.value;
    if (!Number.isFinite(length)) return UNKNOWN;
    // Rechts einer Stufe wie 1 − erf(100(x − 20)) lohnt keine einzige Stützstelle mehr.
    const most = toLimit(toBounds(integrand))(piece.from.value, piece.to.value) ?? Infinity;
    if (most * length <= TINY * mass) return { value: 0, error: most * length, size: 0 };
    const stops = gradedStops(piece, [], cuts);
    const maxEvaluations = SMOOTH_EFFORT * (stops.length - 1) + waveEffort(integrand, piece);
    return withoutTiny(compile, piece, task, (bounded) =>
        integrateAdaptively(bounded(integrand), stops, maxEvaluations),
    );
}

/**
 * Integral über ein Stück, das nicht nach beiden Seiten unendlich ist. An seinen Rändern darf der
 * Integrand unbeschränkt sein. Auf einen Fehler unter `negligible` kommt es nicht an.
 */
function estimatePiece(
    task: Task,
    { from, to }: Piece,
    compile: Compile,
    negligible: number,
): Estimate {
    const { integrand } = task;
    if (!Number.isFinite(to.value - from.value)) {
        return integrateTail(integrand, { from, to }, compile, negligible);
    }
    return withoutTiny(compile, { from, to }, task, (bounded) =>
        estimateStretch(task, { from, to }, bounded, negligible),
    );
}

function estimateStretch(
    { integrand, cuts }: Task,
    { from, to }: Piece,
    compile: Compile,
    negligible: number,
): Estimate {
    const half = 0.5 * (to.value - from.value);
    const estimate = addEstimates([
        integrateFromZero(shift(integrand, from, 1, compile), half, from.value),
        integrateFromZero(shift(integrand, to, -1, compile), half, to.value),
    ]);
    if (isAccurate(estimate, negligible)) return estimate;
    const stops = gradedStops({ from, to }, [], cuts);
    const adaptive = integrateAdaptively(compile(integrand), stops, evaluationsFor(integrand));
    return adaptive.error < estimate.error ? adaptive : estimate;
}

/**
 * Summe über Stücke, an deren Rändern die kritischen Stellen liegen. Was ein Stück ungenau macht,
 * ist am ganzen Integral zu messen: Links der Stufe besteht 1 + erf(500(x − 50)) nur aus
 * Rundungsfehlern, und die werden durch weitere Stützstellen nicht kleiner.
 */
function integratePieces(task: Task, pieces: readonly Piece[], compile: Compile): Estimate {
    const attempts = pieces.map((piece) => ({
        piece,
        quick: integrateQuickly(task, piece, compile),
    }));
    const known = attempts.map(({ quick }) => quick).filter(({ error }) => error < Infinity);
    const negligible = (SMOOTH_ERROR * addEstimates(known).size) / pieces.length;
    return addEstimates(
        attempts.map(({ piece, quick }) =>
            quick.error <= Math.max(SMOOTH_ERROR * quick.size, negligible)
                ? quick
                : estimatePiece(task, piece, compile, negligible),
        ),
    );
}

// --- Ganze Integrale -----------------------------------------------------------------------------

const CENTER: Position = { value: 0, exact: ZERO };

interface PlaceSearch extends Omit<PeakSearch, 'peaks'> {
    readonly places: readonly Place[];
}

/** Schmale Stellen des Integranden: abgelesen am Term oder an seinen Werten gefunden */
function findPlaces(integrand: Term, compile: Compile, piece: Piece, share = 1): PlaceSearch {
    const { peaks, ...found } = searchPeaks(integrand, compile, piece, share);
    return { places: distinct([...placesIn(integrand, piece), ...peaks]), ...found };
}

/** Schnitte an jeder Stelle und in diesen Abständen, höchstens bis zur Mitte vor der nächsten */
const cutsAt = (places: readonly Place[], distances: readonly number[]): readonly Position[] =>
    places
        .flatMap(({ at, width }, index) => {
            const before = at - 0.5 * (at + (places[index - 1]?.at ?? -Infinity));
            const after = 0.5 * (at + (places[index + 1]?.at ?? Infinity)) - at;
            return [
                at,
                ...distances
                    .map((distance) => distance * width)
                    .flatMap((distance) => [
                        ...(distance < before ? [at - distance] : []),
                        ...(distance < after ? [at + distance] : []),
                    ]),
            ];
        })
        .map(toRegular);

/** Abstände in Breiten; so treffen die Stützstellen auch sehr schmale Stellen. */
const GRADES = Array.from({ length: 16 }, (_, index) => 8 ** index);
/** Entfernung in Breiten, nach der eine Spitze abgeklungen ist oder nur noch langsam abfällt */
const PLACE_SPAN = 64;

interface Refinement extends Omit<PeakSearch, 'peaks'> {
    readonly pieces: readonly Piece[];
    readonly cuts: readonly Position[];
}

/** Teilt die Stücke an Knicken und schmalen Stellen; am Rand findet jede Quadratur sie vor. */
function refine(integrand: Term, compile: Compile, pieces: readonly Piece[]): Refinement {
    const searches = pieces.map((piece) =>
        findPlaces(integrand, compile, piece, 1 / pieces.length),
    );
    const parts = pieces.flatMap(({ from, to }, index) => {
        const isWhole = from.value === -Infinity && to.value === Infinity;
        const places = searches[index]?.places ?? [];
        const cuts = places.length < MAX_GRADED ? cutsAt(places, [PLACE_SPAN]) : [];
        return splitAt(from, to, [...cuts, ...(isWhole ? [CENTER] : [])]);
    });
    return {
        pieces: parts.flatMap(({ from, to }) => splitAt(from, to, kinksOf(integrand, from, to))),
        cuts: searches.flatMap(({ places }) => cutsAt(places, GRADES)),
        height: Math.max(...searches.map(({ height }) => height)),
        mass: searches.reduce((total, { mass }) => total + mass, 0),
        isComplete: searches.every(({ isComplete }) => isComplete),
    };
}

/** Uneigentliches Integral als Summe über Stücke, an deren Rändern seine kritischen Stellen liegen */
function estimatePieces(integrand: Term, refined: Refinement): Estimate {
    const isWave = periodsOf(integrand).length > 0;
    const estimate = withNoise(isWave ? toWave : toIntegrand, (compile) =>
        integratePieces({ integrand, ...refined }, refined.pieces, compile),
    );
    // Sind alle Stützstellen null, ist der Integrand zu klein für eine Aussage.
    return refined.isComplete && estimate.size > 0 ? estimate : { ...estimate, error: Infinity };
}

/**
 * Uneigentliches Integral, dessen kritische Stellen Ränder der Stücke sind; `null`, wenn die Werte
 * des Integranden zu groß für Gleitkommazahlen sind
 */
export function estimateImproper(integrand: Term, pieces: readonly Piece[]): Estimate | null {
    return withinShare(() => {
        const overflow = overflowOf(integrand, pieces);
        if (overflow === 'value') return null;
        if (overflow === 'unknown') return UNKNOWN;
        const compile = overflow === 'inside' ? toIntegrand : toCounted;
        return estimatePieces(integrand, refine(integrand, compile, pieces));
    });
}

/**
 * ∫ |f| dx eines uneigentlichen Integrals. `signChanges` sind die Vorzeichenwechsel von f. Nur dort
 * hat |f| andere Knicke als f; sie in jedem Abschnitt noch einmal zu suchen fände bei Schwingungen
 * mit wachsender Frequenz immer neue.
 */
export function estimateMagnitude(
    integrand: Term,
    pieces: readonly Piece[],
    signChanges: readonly Position[],
): Estimate {
    return withinShare(() => {
        if (overflowOf(integrand, pieces) !== 'none') return UNKNOWN;
        const refined = refine(integrand, toCounted, pieces);
        const parts = refined.pieces.flatMap(({ from, to }) => splitAt(from, to, signChanges));
        return estimatePieces(call('abs', integrand), { ...refined, pieces: parts });
    });
}

/**
 * Eigentliches Integral mit mehr Schwingungen, als sich einzeln auflösen lassen. Klingen sie früh ab
 * wie bei (1 + x/50)²⁰⁰·e^(−25x)·cos(3x), kommt es nur auf die ersten an.
 */
function estimateDamped(integrand: Term, from: Position, to: Position): Estimate {
    const estimate = estimateImproper(integrand, [{ from, to }]);
    return estimate !== null && isAccurate(estimate) ? estimate : UNKNOWN;
}

/** Eigentliches Integral, auch mit Tausenden von Schwingungen */
export function estimateProper(
    integrand: Term,
    from: Position,
    to: Position,
    kinks: readonly Position[],
): Estimate {
    const maxEvaluations = evaluationsFor(integrand, MAX_EFFORT);
    const waves = countWaves(integrand, from.value, to.value);
    if (waves * EVALUATIONS_PER_WAVE > maxEvaluations) return estimateDamped(integrand, from, to);
    return withinShare(() => estimateBetween(integrand, from, to, kinks, maxEvaluations));
}

function estimateBetween(
    integrand: Term,
    from: Position,
    to: Position,
    kinks: readonly Position[],
    maxEvaluations: number,
): Estimate {
    const { places, isComplete, ...scale } = findPlaces(integrand, toCounted, { from, to });
    const stops = gradedStops({ from, to }, kinks, cutsAt(places, GRADES));
    const estimate = withNoise(toIntegrand, (compile) =>
        withoutTiny(compile, { from, to }, scale, (bounded) =>
            integrateAdaptively(bounded(integrand), stops, maxEvaluations),
        ),
    );
    return isComplete ? estimate : { ...estimate, error: Infinity };
}

/** Raster für die Phase, die sich auch bei schnellen Schwingungen nur langsam ändert */
const PHASE_POINTS = 256;

/** Weg, den das Argument einer Winkelfunktion zurücklegt, in halben Perioden */
function countHalfPeriods(argument: Term, from: number, to: number): number {
    const phase = toCounted(argument);
    let [distance, last] = [0, phase(from)];
    for (let index = 1; index <= PHASE_POINTS; index += 1) {
        const value = phase(from + ((to - from) * index) / PHASE_POINTS);
        if (Number.isFinite(value - last)) distance += Math.abs(value - last);
        last = value;
    }
    return distance / Math.PI;
}

/** Anteil der verbliebenen Rechenschritte, den die Zählung der Extremstellen haben darf */
const COUNTING_SHARE = 0.25;
const countedWaves = new Memo<number>(64);

/** Ungefähre Zahl der Extremstellen; `Infinity`, wenn schon das Zählen zu lange dauert */
export function countWaves(integrand: Term, from: number, to: number): number {
    const key = `${integrand.key} ${from} ${to}`;
    const known = countedWaves.get(key);
    if (known !== undefined) return known;
    const count = withBudget(
        affordable(Infinity, COUNTING_SHARE),
        () => scanWaves(integrand, from, to),
        () => Infinity,
    );
    countedWaves.set(key, count);
    return count;
}

function scanWaves(integrand: Term, from: number, to: number): number {
    const phases = subtermsOf(integrand).flatMap((part) =>
        isFunction(part, 'sin', 'cos', 'tan') && !part.isConstant
            ? [countHalfPeriods(part.argument, from, to)]
            : [],
    );
    return Math.max(countExtrema(toCounted(integrand), from, to), ...phases);
}

function countExtrema(f: RealFunction, from: number, to: number): number {
    let [count, last, slope] = [0, f(from), 0];
    for (let index = 1; index <= SCAN_POINTS; index += 1) {
        const value = f(from + ((to - from) * index) / SCAN_POINTS);
        const next = Math.sign(value - last);
        if (next * slope < 0) count += 1;
        if (next !== 0) slope = next;
        last = value;
    }
    return count;
}

/**
 * Hauptwert ohne Stammfunktion: Um jeden Pol p wird f(p + t) + f(p − t) integriert, dort heben sich
 * die unbeschränkten Teile auf. Die Stücke dazwischen sind gewöhnliche Integrale.
 */
export function estimatePrincipalValue(
    integrand: Term,
    pieces: readonly Piece[],
    poles: readonly Position[],
): Estimate {
    const isPole = (position: Position): boolean =>
        poles.some((pole) => comparePositions(pole, position) === 0);
    const radiusAt = (pole: Position): number =>
        0.5 *
        Math.min(
            1,
            ...pieces
                .filter(({ from, to }) =>
                    [from, to].some((end) => comparePositions(end, pole) === 0),
                )
                .map(({ from, to }) => to.value - from.value),
        );
    const moved = (position: Position, sign: -1 | 1): Position =>
        isPole(position)
            ? { value: position.value + sign * radiusAt(position), exact: null }
            : position;
    const outside = pieces
        .map(({ from, to }) => ({ from: moved(from, 1), to: moved(to, -1) }))
        // Zwischen zwei Polen im Abstand 1 bleibt nichts übrig.
        .filter(({ from, to }) => from.value < to.value);
    const around = (pole: Position): Estimate => {
        const above = shift(integrand, pole, 1, toIntegrand);
        const below = shift(integrand, pole, -1, toIntegrand);
        const both = (t: number): number => above(t) + below(t);
        return integrateAdaptively(both, [0, radiusAt(pole)], evaluationsFor(integrand));
    };
    return withinShare(() => {
        const refined = refine(integrand, toCounted, outside);
        return addEstimates([
            integratePieces({ integrand, ...refined }, refined.pieces, toIntegrand),
            ...poles.map(around),
        ]);
    });
}
