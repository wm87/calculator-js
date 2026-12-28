import { affordable, Memo, spend, spentSteps, withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import {
    absolute as absoluteOf,
    isLess,
    negate as negateRational,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { limitOf, type Location } from './asymptotics.ts';
import {
    around,
    boundsOf,
    exactly,
    hullOfBounds,
    locateChange,
    middleOf,
    middleOfBounds,
    outward,
    shorten,
    ZERO_WIDTH,
} from './bounds.ts';
import { derivativeOf } from './differentiate.ts';
import { findFlat, probesOf } from './flat.ts';
import { isProvablyZero, provenSign } from './identity.ts';
import { isolateZeros, NO_PARTITION, RINGS, type Partition } from './isolate.ts';
import { toExtendedFunction, toFunction, type RealFunction } from './numeric.ts';
import {
    certainFloor,
    certainSign,
    certainSignAt,
    isUndefinedAt,
    isUnreachable,
    preciseDecimal,
    valueAt,
} from './precise.ts';
import { solvePolynomial, solveQuadratic } from './polynomial-zeros.ts';
import { coefficientsOf, linearCoefficients } from './polynomials.ts';
import { contains, RangeProgram, rangeOver, type Range } from './range.ts';
import {
    clearDenominators,
    combineLogarithms,
    compareExponentials,
    eliminateRadical,
    revealAbsolute,
    splitAbsolute,
    splitCommonFactor,
    substitutionsOf,
    VANISHING_AT_ZERO,
} from './rewrite.ts';
import { withoutHugeFactor } from './search-form.ts';
import { costOf, simplify } from './simplify.ts';
import {
    call,
    constantValue,
    equals,
    exp,
    HALF,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNegative,
    isPositive,
    isPositiveConstant,
    isZero,
    MINUS_ONE,
    negate,
    number,
    numberAt,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    splitConstant,
    splitPower,
    subtermsOf,
    subtract,
    sum,
    TWO,
    X,
    ZERO,
    type FunctionName,
    type FunctionTerm,
    type PowerTerm,
    type SumTerm,
    type Term,
} from './term.ts';
import { provenSignAt, recognize } from './value.ts';
import {
    bySine,
    byHalfAngle,
    inverseAngle,
    isWaveZero,
    toWaveFraction,
    waveBasisOf,
    type WavePolynomial,
} from './trigonometric.ts';
import {
    complete,
    FLAT,
    incomplete,
    isInside,
    isSame,
    joinSearches,
    MAX_ZEROS,
    mergeZeros,
    NO_ZEROS,
    sortZeros,
    TooManyZeros,
    uniqueZeros,
    withRoundedEnds,
    zeroAt,
    type Enclosure,
    type Interval,
    type Zero,
    type ZeroSearch,
} from './zero.ts';

export { TooManyZeros, type Interval, type Zero, type ZeroSearch } from './zero.ts';

/**
 * Löst f(x) = 0 in einem Intervall. Zuerst wird die Gleichung exakt umgeformt und aufgelöst; was
 * bleibt, wird numerisch gesucht und die Vollständigkeit mit Wertebereichen oder dem Satz von Rolle
 * bewiesen. Gelingt der Beweis nicht, sagt das Ergebnis es.
 *
 * Die Liste kann Stellen enthalten, an denen f selbst nicht erklärt ist, etwa 0 bei x·ln x. Ob eine
 * Stelle zum Definitionsbereich gehört, prüft der Aufrufer.
 */

/** Schritte für eine ganze Suche, für jede Umformung und für die Suche über f′ */
const TOTAL_BUDGET = 1_200_000;
const REWRITE_BUDGET = 300_000;
const ROLLE_BUDGET = 500_000;
/** Grundaufwand jeder Gleichung, auch wenn sie sich sofort auflösen lässt */
const EQUATION_STEPS = 50;
/**
 * Anteile am jeweils noch vorhandenen Budget. Eine Umformung führt oft auf weitere Gleichungen;
 * so bleibt nach jeder, die zu nichts führt, genug für die numerische Suche.
 */
const SEARCH_SHARE = 0.9;
const REWRITE_SHARE = 0.25;
const PROOF_SHARE = 0.2;
const ROLLE_SHARE = 0.5;
/** So oft wird abgeleitet, um Nullstellen zwischen denen der Ableitung zu suchen. */
const MAX_DERIVATIONS = 5;
const MAX_DERIVATIVE_COST = 400;
/** Bei mehr offenen Teilen schwingt f meist, und auch die Ableitung hat zu viele Nullstellen. */
const MAX_OPEN = 100;
const SAMPLES = 400;
/** Manche Stelle fällt nachher noch weg; bei so vielen bleiben auch danach zu viele übrig. */
const MAX_CANDIDATES = 2 * MAX_ZEROS;
const GOLDEN = 0.6180339;
const MAX_FLAT_TESTS = 12;
const MIN_FLAT_WIDTH = 1e-6;
/** So weit daneben, relativ zur Stelle, zählt nicht mehr, dass sie selbst gerundet ist. */
const BESIDE = 2 ** -20;
/** Schritte je Raster für die Vorzeichen von Werten, die als Gleitkommazahl null sind */
const HIDDEN_SIGNS_BUDGET = 10_000;
/** So oft darf das Vorzeichen auch auf einem groben Raster wechseln. */
const MAX_CHANGES = 8;
/** Schmalere Abschnitte gibt es nur neben 0, und dort läuft schon x² unter. */
const SMALLEST_SAMPLED = 2 ** -500;
/** Bis hierher liegen die Stützstellen eines Rasters in gleichen Abständen. */
const NEAR = 64;

interface Scope {
    readonly interval: Interval;
    /** Verbleibende Ableitungen */
    readonly depth: number;
}

/** Ob a kleiner, gleich oder größer als b ist; `null`, wenn es sich nicht entscheiden lässt */
const compareConstants = (a: Term, b: Term): -1 | 0 | 1 | null => certainSign(subtract(a, b));

/** Lösungen, die nur unter einer Bedingung an die rechte Seite existieren */
function whenever(
    isPossible: boolean | null,
    scope: Scope,
    solutions: () => ZeroSearch,
): ZeroSearch {
    if (isPossible === null) return incomplete(solutions().zeros, [scope.interval]);
    return isPossible ? solutions() : NO_ZEROS;
}

// --- Periodische Gleichungen ---------------------------------------------------------------------

/** Stützstellen; im Unendlichen in allen Größenordnungen */
function samplesOf({ from, to }: Interval): number[] {
    if (Number.isFinite(to - from)) {
        const step = (to - from) / (SAMPLES - 1);
        return Array.from({ length: SAMPLES }, (_, index) => from + step * index);
    }
    const sizes = Array.from({ length: SAMPLES }, (_, index) => 2 ** ((index - SAMPLES / 2) / 2));
    return sizes.flatMap((x) => [-x, x]).filter((x) => x >= from && x <= to);
}

interface Values {
    /** Kleinster und größter Wert, exakt: Von 10¹⁶ aus gesehen ist eine Periode winzig. */
    readonly low: Term;
    readonly high: Term;
    /** Ob sicher alle Werte dazwischen liegen */
    readonly isComplete: boolean;
}

/** Wertebereich, aus dem die Vielfachen der Periode stammen; `null`, wenn er offen ist */
function valuesOf(term: Term, interval: Interval, width: number): Values | null {
    const count = ({ from, to }: Interval): number => (to - from) / width;
    const between = ({ from, to }: Interval, isComplete: boolean): Values => ({
        low: numberAt(from),
        high: numberAt(to),
        isComplete,
    });
    const reach = withRoundedEnds(interval);
    const linear = linearCoefficients(term);
    if (linear !== null) {
        const { slope, offset } = linear;
        const steepness = Math.abs(constantValue(slope));
        if (!((steepness * (interval.to - interval.from)) / width <= MAX_ZEROS)) {
            throw new TooManyZeros();
        }
        const [first, last] = [reach.from, reach.to].map((x) =>
            sum(product(slope, numberAt(x)), offset),
        );
        if (first === undefined || last === undefined) return null;
        const sign = certainSign(slope);
        const [low, high] = sign === -1 ? [last, first] : [first, last];
        return { low, high, isComplete: sign !== null };
    }
    const { low, high } = rangeOver(term, reach);
    const outer = { from: low, to: high };
    if (count(outer) <= 2 * MAX_ZEROS) return between(outer, true);
    const reached = samplesOf(interval)
        .map(toFunction(term))
        .filter((value) => !Number.isNaN(value));
    // Bei x²·e⁹⁰⁰ hat keine Stützstelle eine Gleitkommazahl zum Wert.
    if (reached.length === 0) return null;
    // Werte, die ein stetiger Term annimmt, nimmt er mitsamt allen dazwischen an.
    const values = { from: Math.min(...reached), to: Math.max(...reached) };
    if (count(values) > MAX_ZEROS) throw new TooManyZeros();
    return between(values, false);
}

/** So nah an einer ganzen Zahl zählt das Vielfache mit; ob die Stelle dazugehört, zeigt sie selbst. */
const INDEX_MARGIN = number({ n: 1n, d: 1n << 30n });

/** Das kleinste und das größte k mit start + k·period im Wertebereich; `null`, wenn es offen ist */
function multiplesIn(
    { low, high }: Values,
    start: Term,
    period: Term,
): { readonly first: bigint; readonly last: bigint } | null {
    const indexOf = (value: Term): Term => quotient(subtract(value, start), period);
    const below = certainFloor(subtract(indexOf(low), INDEX_MARGIN));
    const last = certainFloor(sum(indexOf(high), INDEX_MARGIN));
    return below === null || last === null ? null : { first: below + 1n, last };
}

/** Lösungen u = start + k·period innerhalb des Wertebereichs von u */
function periodic(
    inner: Term,
    starts: readonly Term[],
    period: Term,
    scope: Scope,
    solve: typeof solveFor = solveFor,
): ZeroSearch {
    const width = constantValue(period);
    // Ohne Zahlenwert ließen sich die Vielfachen nicht abzählen, und die leere Liste wäre falsch.
    if (![period, ...starts].every((term) => Number.isFinite(constantValue(term)))) {
        return incomplete([], [scope.interval]);
    }
    const range = valuesOf(inner, scope.interval, width);
    if (range === null) return incomplete([], [scope.interval]);
    let count = 0;
    const parts = starts.flatMap((start) => {
        const multiples = multiplesIn(range, start, period);
        if (multiples === null) return [incomplete([], [scope.interval])];
        const found: ZeroSearch[] = [];
        for (let k = multiples.first; k <= multiples.last; k += 1n) {
            const search = solve(inner, sum(start, product(integer(k), period)), scope);
            count += search.zeros.filter((zero) => isInside(zero, scope.interval)).length;
            if (count > MAX_CANDIDATES) throw new TooManyZeros();
            found.push(search);
        }
        return found;
    });
    const joined = joinSearches(parts);
    if (range.isComplete) return joined;
    return joinSearches([joined, incomplete([], unboundedParts(inner, joined.zeros, scope))]);
}

/** Um jede Stelle, an der u unbeschränkt ist, reicht die Liste nur bis zur nächsten Nullstelle. */
function unboundedParts(inner: Term, zeros: readonly Zero[], scope: Scope): Interval[] {
    const { from, to } = scope.interval;
    const nodes = searchQuietly(() => findSingularPoints(inner, scope, true));
    if (nodes?.isComplete !== true || nodes.zeros.length === 0) return [scope.interval];
    return nodes.zeros.map(({ value: node }) => ({
        from: Math.max(from, ...zeros.flatMap(({ value }) => (value < node ? [value] : []))),
        to: Math.min(to, ...zeros.flatMap(({ value }) => (value > node ? [value] : []))),
    }));
}

const FULL_TURN = product(TWO, PI);

// --- Umkehren der äußersten Funktion -------------------------------------------------------------

/** Löst term = value nach x auf, indem die äußerste Funktion schrittweise umgekehrt wird. */
function solveFor(term: Term, value: Term, scope: Scope): ZeroSearch {
    if (isZero(value)) return findZeros(term, scope);
    if (coefficientsOf(term) !== null) return findZeros(subtract(term, value), scope);
    const [scale, rest] = splitConstant(term);
    if (scale.key !== ONE.key) return solveFor(rest, simplify(quotient(value, scale)), scope);
    if (term.type === 'power') return solvePower(term, value, scope);
    if (term.type === 'function') return solveFunction(term, value, scope);
    const signed = signedPowerOf(term);
    const difference = subtract(term, value);
    if (signed !== null) return keepGenuine(difference, solveSignedPower(signed, value, scope));
    return term.type === 'sum'
        ? findZeros(difference, scope)
        : searchNumerically(difference, scope);
}

/** Auf so viele Bits genau wird eine eingeschlossene rechte Seite zurückgerechnet. */
const SIDE_BITS = 160;

/**
 * Wie `solveFor` für eine rechte Seite, von der nur Schranken bekannt sind. Gelöst wird mit beiden
 * Schranken; gehört zu jeder Lösung der einen genau eine der anderen, liegt die gesuchte dazwischen.
 * Kommen dabei Lösungen hinzu, etwa weil die Seite am Rand des Wertebereichs liegt, bleibt offen, ob
 * es sie gibt: arcsin x = 1,5707963267949 hat gerundet eine Lösung und mit π/2 auch.
 */
function solveForRounded(term: Term, zero: Zero, scope: Scope): ZeroSearch {
    const bounds = boundsOf(zero);
    if (bounds === null) return incomplete([], [scope.interval]);
    const [first, last] = [
        shorten(bounds.low, SIDE_BITS),
        negateRational(shorten(negateRational(bounds.high), SIDE_BITS)),
    ].map((side) => solveFor(term, number(side), scope));
    if (first === undefined || last === undefined) return incomplete([], [scope.interval]);
    const [starts, ends] = [first, last].map(({ zeros }) => sortZeros(zeros).map(boundsOf));
    const hulls = starts?.flatMap((start, index) => {
        const end = ends?.[index];
        return start && end ? [hullOfBounds(start, end)] : [];
    });
    const isMatched =
        first.isComplete &&
        last.isComplete &&
        starts?.length === ends?.length &&
        hulls?.length === starts?.length &&
        hulls?.every(({ high }, index) => {
            const next = hulls[index + 1];
            return next === undefined || isLess(high, next.low);
        });
    if (isMatched === true && hulls !== undefined) {
        return { ...first, isFlat: false, zeros: hulls.map(zeroWithin) };
    }
    const zeros = [...first.zeros, ...last.zeros].map(({ value }) => ({ value, exact: null }));
    return incomplete(uniqueZeros(zeros), [scope.interval]);
}

const zeroWithin = (enclosure: Enclosure): Zero => ({
    value: toNumber(middleOfBounds(enclosure)),
    exact: null,
    enclosure,
});

const solveForZero = (term: Term, zero: Zero, scope: Scope): ZeroSearch =>
    zero.exact === null ? solveForRounded(term, zero, scope) : solveFor(term, zero.exact, scope);

/** value^(1/exponent); `null`, wenn die Zahl zu groß oder zu klein wird */
function rootOf(value: Term, exponent: Term): Term | null {
    try {
        return simplify(power(value, reciprocal(exponent)));
    } catch (error) {
        if (error instanceof CalculatorError && error.code === 'overflow') return null;
        throw error;
    }
}

function solvePower(term: PowerTerm, value: Term, scope: Scope): ZeroSearch {
    const { base, exponent } = term;
    const sign = certainSign(value);
    // Ist die Basis vielleicht 1 oder der Exponent vielleicht 0, gilt die Gleichung immer oder nie.
    const decisive = base.isConstant ? call('ln', base) : exponent;
    const isOpen = decisive.isConstant && certainSign(decisive) === null;
    if (isOpen && !isUnreachable(decisive)) return incomplete([], [scope.interval]);
    if (isExponential(term) || base.isConstant) {
        return whenever(sign === null ? null : sign > 0, scope, () => {
            const logarithm = simplify(quotient(call('ln', value), call('ln', base)));
            return solveFor(exponent, logarithm, scope);
        });
    }
    if (!exponent.isConstant) {
        // uᵛ = c mit c > 0 heißt v·ln u = ln c.
        return whenever(sign === null ? null : sign > 0, scope, () =>
            findZeros(
                simplify(subtract(product(exponent, call('ln', base)), call('ln', value))),
                scope,
            ),
        );
    }
    const isEven = isInteger(exponent) && exponent.value.n % 2n === 0n;
    if (sign === null) return incomplete([], [scope.interval]);
    if (sign < 0 && (isEven || !isInteger(exponent))) return NO_ZEROS;
    const size = rootOf(sign < 0 ? negate(value) : value, exponent);
    // Bei x^(1/5000) = 0,37 läge x jenseits aller Zahlen, die sich ausschreiben lassen.
    if (size === null) return incomplete([], [scope.interval]);
    if (!isEven) return solveFor(base, sign < 0 ? negate(size) : size, scope);
    return joinSearches([solveFor(base, size, scope), solveFor(base, negate(size), scope)]);
}

interface SignedPower {
    readonly base: Term;
    readonly exponent: Term;
    /** Ob |u|^r das Vorzeichen von u bekommt; sonst ist u ≥ 0 oder das Vorzeichen egal. */
    readonly isSigned: boolean;
}

/**
 * uⁿ·|u|^(r − n), mit ungeradem n die für alle u erklärte Form von ∛u, 1/∛u und (∛u)⁵; mit einem
 * Bruch für n entsteht sie aus √u·∛u.
 */
function signedPowerOf(term: Term): SignedPower | null {
    if (term.type !== 'product' || term.factors.length !== 2) return null;
    const powers = term.factors.map(splitPower);
    const [size, sizeExponent] = powers.find(([own]) => isFunction(own, 'abs')) ?? [];
    const [base, count] = powers.find(([own]) => own !== size) ?? [];
    if (size === undefined || base === undefined || !equals(size, call('abs', base))) return null;
    if (sizeExponent?.isConstant !== true || count?.isConstant !== true) return null;
    const exponent = sum(sizeExponent, count);
    const sign = certainSign(exponent);
    if (sign === null || sign === 0) return null;
    return { base, exponent, isSigned: isInteger(count) && count.value.n % 2n !== 0n };
}

/** Die Funktion ist auf jeder Seite der Null streng monoton und behält dort ihr Vorzeichen. */
function solveSignedPower(
    { base, exponent, isSigned }: SignedPower,
    value: Term,
    scope: Scope,
): ZeroSearch {
    const sign = certainSign(value);
    if (sign === null) return incomplete([], [scope.interval]);
    if (sign < 0 && !isSigned) return NO_ZEROS;
    const size = simplify(power(sign < 0 ? negate(value) : value, reciprocal(exponent)));
    return solveFor(isSigned ? base : call('abs', base), sign < 0 ? negate(size) : size, scope);
}

/** Wert liegt zwischen den Grenzen; `null`, wenn es sich nicht entscheiden lässt */
function isBetween(value: Term, low: Term, high: Term, isOpen = false): boolean | null {
    const signs = [compareConstants(value, low), compareConstants(high, value)];
    if (signs.includes(-1)) return false;
    if (signs.includes(null)) return null;
    return !(isOpen && signs.includes(0));
}

/** Ungerade und streng monoton: Aus g(u) = g(v) folgt u = v und aus g(u) = −g(v) folgt u = −v. */
const ODD_AND_MONOTONIC: ReadonlySet<FunctionName> = new Set<FunctionName>([
    'asin',
    'atan',
    'erf',
    'erfi',
    'sinh',
    'tanh',
]);

/**
 * Das c, wenn die rechte Seite selbst f(c) oder −f(c) ist. Von tanh 700 führt die Umkehrformel erst
 * mit über 600 Ziffern zurück auf 700.
 */
function originOf(name: FunctionName, value: Term): Term | null {
    const isOdd = ODD_AND_MONOTONIC.has(name);
    if (!isOdd && name !== 'acos' && name !== 'ln') return null;
    if (value.type === 'function' && value.name === name) return value.argument;
    const mirrored = negate(value);
    const isMirrored = isOdd && mirrored.type === 'function' && mirrored.name === name;
    return isMirrored ? negate(mirrored.argument) : null;
}

function solveFunction(term: FunctionTerm, value: Term, scope: Scope): ZeroSearch {
    const { name, argument } = term;
    const origin = originOf(name, value);
    if (origin !== null) return solveFor(argument, simplify(origin), scope);
    const quarter = product(HALF, PI);
    const sign = certainSign(value);
    const invert = (inverse: Term): ZeroSearch => solveFor(argument, simplify(inverse), scope);
    const root = (offset: Term): Term => squareRoot(sum(power(value, TWO), offset));
    switch (name) {
        case 'ln':
            return invert(exp(value));
        case 'abs':
            return whenever(sign === null ? null : sign >= 0, scope, () =>
                joinSearches([invert(value), invert(negate(value))]),
            );
        case 'sin':
            return whenever(isBetween(value, MINUS_ONE, ONE), scope, () => {
                const angle = inverseAngle('asin', value);
                return periodic(argument, [angle, subtract(PI, angle)], FULL_TURN, scope);
            });
        case 'cos':
            return whenever(isBetween(value, MINUS_ONE, ONE), scope, () => {
                const angle = inverseAngle('acos', value);
                return periodic(argument, [angle, negate(angle)], FULL_TURN, scope);
            });
        case 'tan':
            return periodic(argument, [inverseAngle('atan', value)], PI, scope);
        case 'asin':
            return whenever(isBetween(value, negate(quarter), quarter), scope, () =>
                invert(call('sin', value)),
            );
        case 'acos':
            return whenever(isBetween(value, ZERO, PI), scope, () => invert(call('cos', value)));
        case 'atan':
            return whenever(isBetween(value, negate(quarter), quarter, true), scope, () =>
                invert(call('tan', value)),
            );
        case 'sinh':
            return invert(call('ln', sum(value, root(ONE))));
        case 'cosh':
            return whenever(
                compareConstants(value, ONE) === null ? null : compareConstants(value, ONE) !== -1,
                scope,
                () => {
                    const isOwn = value.type === 'function' && value.name === name;
                    const inverse = isOwn
                        ? value.argument
                        : call('ln', sum(value, root(MINUS_ONE)));
                    const size = simplify(inverse);
                    return joinSearches([invert(size), invert(negate(size))]);
                },
            );
        case 'tanh':
            return whenever(isBetween(value, MINUS_ONE, ONE, true), scope, () => {
                const ratio = quotient(sum(ONE, value), subtract(ONE, value));
                return invert(product(HALF, call('ln', ratio)));
            });
        case 'erf':
            return whenever(isBetween(value, MINUS_ONE, ONE, true), scope, () =>
                solveSpecial(term, value, scope, [REALS]),
            );
        case 'erfi':
            return solveSpecial(term, value, scope, [REALS]);
        case 'Ei':
            // Links der Null fällt Ei von 0 bis −∞, rechts steigt es von −∞ bis ∞.
            return whenever(sign === null ? null : true, scope, () =>
                solveSpecial(term, value, scope, sign === -1 ? [NEGATIVE, POSITIVE] : [POSITIVE]),
            );
        case 'C':
        case 'Ci':
        case 'S':
        case 'Si':
            return solveSpecial(term, value, scope, null);
    }
}

const REALS: Interval = { from: -Infinity, to: Infinity };
const NEGATIVE: Interval = { from: -Infinity, to: 0 };
const POSITIVE: Interval = { from: 0, to: Infinity };

/**
 * Integralfunktionen haben keine Umkehrfunktion mit eigenem Namen. Gesucht wird deshalb zuerst der
 * Wert ihres Arguments, auf Ästen, die alle Werte bis zur gefragten Seite genau einmal annehmen, oder
 * ohne solche Äste numerisch.
 */
function solveSpecial(
    { name, argument }: FunctionTerm,
    value: Term,
    scope: Scope,
    branches: readonly Interval[] | null,
): ZeroSearch {
    const own = subtract(call(name, X), value);
    const { low, high } = rangeOver(argument, scope.interval);
    const search =
        branches === null
            ? searchNumerically(own, { ...scope, interval: { from: low, to: high } })
            : searchBranches(own, branches);
    if (equals(argument, X)) return search;
    const parts = search.zeros.map((zero) => solveForZero(argument, zero, scope));
    const isOpen = search.open.length > 0;
    return joinSearches([incomplete([], isOpen ? [scope.interval] : []), ...parts]);
}

/** Je Ast eine Nullstelle; f wechselt dort beweisbar das Vorzeichen und ist streng monoton. */
function searchBranches(term: Term, branches: readonly Interval[]): ZeroSearch {
    const parts = branches.map((branch) => {
        const last = branch.to === 0 ? -1 : 1;
        const zero = locateCrossing(term, endAt(branch.from), endAt(branch.to), last);
        return zero === null ? incomplete([], [branch]) : complete([zero]);
    });
    return joinSearches(parts);
}

const squareRoot = (term: Term): Term => power(term, HALF);

// --- Prüfen von Kandidaten -----------------------------------------------------------------------

/** Bewiesenes Vorzeichen eines Terms an einer Stelle; `undefined`, wo er nicht erklärt ist */
function signAt(term: Term, zero: Zero): -1 | 0 | 1 | null | undefined {
    if (zero.exact !== null) return provenSignAt(term, zero.exact);
    const program = new RangeProgram(withoutHugeFactor(term));
    const [range] = program.evaluate(rangeAround(zero), 0) ?? [];
    if (range === undefined) return undefined;
    if (!contains(range, 0)) return range.low > 0 ? 1 : -1;
    return null;
}

/** Bereich, in dem die gesuchte Nullstelle sicher liegt */
const rangeAround = ({ value, enclosure }: Zero): Range =>
    enclosure === undefined ? around(value, ZERO_WIDTH) : outward(enclosure);

/**
 * Eine Rückrechnung wie x = ln t kostet nahe x = 0 fast alle Stellen, und aus t ≈ √3 wird mit
 * x = t² − 3 fast nie genau 0. Zwischen den Schranken wird die Stelle deshalb an f selbst neu
 * bestimmt; dabei zeigt sich auch, ob es sie gibt.
 */
function polish(term: Term, zero: Zero, scope: Scope): readonly Zero[] {
    if (zero.exact !== null) return [zero];
    const { value, enclosure } = zero;
    if (enclosure !== undefined) {
        const range = outward(enclosure);
        const program = new RangeProgram(term);
        const [values] = program.evaluate(range, 0) ?? [];
        if (values === undefined || !contains(values, 0)) return [];
        const change = program.isTotal ? locateChange([term], enclosure) : null;
        return change === null ? searchWithin(term, zero, range, scope) : [change];
    }
    for (const share of [ZERO_WIDTH, 2 ** -36, 2 ** -24, 2 ** -12, 2 ** -5]) {
        const { low, high } = around(value, share);
        const [first, last] = [low, high].map((x) => Math.sign(valueAt(term, x, 'quick') ?? NaN));
        if (first === undefined || last === undefined || !(first * last < 0)) continue;
        return [locateCrossing(term, endAt(low), endAt(high), last) ?? zero];
    }
    return [zero];
}

/** Sucht in einem winzigen Bereich, in dem f auch einen Rand oder einen Knick haben kann. */
function searchWithin(term: Term, zero: Zero, range: Range, scope: Scope): readonly Zero[] {
    const interval = { from: range.low, to: range.high };
    const partition = partitionOf(term, { ...scope, interval });
    const { zeros, open } = isolateZeros(term, interval, partition);
    if (open.length === 0) return uniqueZeros(zeros);
    // Gibt es die Stelle, dann in einem der offenen Teile, oft dicht an einem Rand.
    const low = Math.max(range.low, Math.min(...open.map(({ from }) => from)));
    const high = Math.min(range.high, Math.max(...open.map(({ to }) => to)));
    const isNarrower = zeros.length === 0 && Number.isFinite(low) && Number.isFinite(high);
    return [isNarrower ? zeroWithin(exactly({ low, high })) : zero];
}

/** Sortiert aus, was erst durch eine Umformung hinzukam. */
function keepGenuine(term: Term, search: ZeroSearch): ZeroSearch {
    const zeros = search.zeros.filter((zero) => {
        const sign = signAt(term, zero);
        return sign === 0 || sign === null;
    });
    return { ...search, zeros };
}

// --- Summen --------------------------------------------------------------------------------------

type Strategy = (term: SumTerm, scope: Scope) => ZeroSearch | null;

const solveAsPolynomial: Strategy = (term) => {
    const coefficients = coefficientsOf(term);
    return coefficients === null ? null : solvePolynomial(coefficients);
};

/** Nur ein Summand enthält x: Die Gleichung lässt sich von außen nach innen auflösen. */
const solveIsolated: Strategy = (term, scope) => {
    const [moving, ...others] = term.terms.filter((part) => !part.isConstant);
    if (moving === undefined || others.length > 0) return null;
    const constant = sum(...term.terms.filter((part) => part.isConstant));
    // Ein quadratischer Term hat eine übliche Lösungsformel.
    if ((coefficientsOf(term)?.length ?? Infinity) <= 3) return null;
    if (coefficientsOf(moving) !== null && moving.type !== 'power') return null;
    const [scale, rest] = splitConstant(moving);
    const value = simplify(negate(quotient(constant, scale)));
    return rest.type === 'power' ? solvePower(rest, value, scope) : solveFor(rest, value, scope);
};

const solvePositive: Strategy = (term) =>
    isPositive(term) || isPositive(negate(term)) ? NO_ZEROS : null;

const solveRevealed: Strategy = (term, scope) => {
    const revealed = revealAbsolute(term);
    return revealed.key === term.key ? null : findZeros(simplify(revealed), scope);
};

const solveFactored: Strategy = (term, scope) => {
    const parts = splitCommonFactor(term);
    if (parts === null) return null;
    return joinSearches([parts.factor, parts.rest].map((part) => findZeros(part, scope)));
};

const solveCleared: Strategy = (term, scope) => {
    const cleared = clearDenominators(term);
    // Zu viele Nullstellen kann auch erst der Nenner beigesteuert haben.
    const search = cleared === null ? null : searchQuietly(() => findZeros(cleared, scope));
    return search === null ? null : keepGenuine(term, search);
};

const solveAbsolute: Strategy = (term, scope) => {
    const cases = splitAbsolute(term);
    if (cases === null) return null;
    const { inner, positive, negative } = cases;
    const sides = [
        { sign: 1, search: findZeros(positive, scope) },
        { sign: -1, search: findZeros(negative, scope) },
    ].map(({ sign, search }) => ({
        search,
        sign,
        flatOn: search.isFlat ? partsWithSign(inner, sign, search.flatOn, scope) : [],
    }));
    const isFlat = sides.some(({ flatOn }) => flatOn !== null && flatOn.length > 0);
    return joinSearches(
        sides.map(({ sign, search, flatOn }) => ({
            zeros: search.zeros.filter((zero) => {
                const own = signAt(inner, zero);
                // Der Rand eines Abschnitts, auf dem f überall null ist, gehört zu diesem.
                return own === undefined || own === null
                    ? !isFlat
                    : own === sign || (own === 0 && !isFlat);
            }),
            isComplete: search.isComplete && flatOn !== null,
            isFlat: flatOn !== null && flatOn.length > 0,
            ...(flatOn === null || flatOn.length === 0 ? {} : { flatOn }),
            open: flatOn === null ? [scope.interval] : search.open,
        })),
    );
};

/**
 * Die Teile der angegebenen Abschnitte, in denen u das angegebene Vorzeichen hat; `null`, wenn nicht
 * alle Nullstellen von u bekannt sind
 */
function partsWithSign(
    inner: Term,
    sign: number,
    within: readonly Interval[] | undefined,
    scope: Scope,
): readonly Interval[] | null {
    const { from, to } = scope.interval;
    const search = findZeros(inner, scope);
    if (!search.isComplete) return null;
    const zeros = uniqueZeros(search.zeros).map(({ value }) => value);
    const largest = Number.MAX_VALUE;
    return (within ?? [{ from: Math.max(from, -largest), to: Math.min(to, largest) }]).flatMap(
        (part) => {
            const stops = zeros.filter((value) => value > part.from && value < part.to);
            const ends = [part.from, ...stops, part.to];
            return ends.slice(1).flatMap((end, index) => {
                const piece = { from: ends[index] ?? end, to: end };
                return certainSignAt(inner, insideOf(piece)) === sign ? [piece] : [];
            });
        },
    );
}

/** Eine Stelle im Abschnitt, möglichst nahe der Null, wo sich noch alles ausrechnen lässt */
function insideOf({ from, to }: Interval): number {
    if (from < 0 && to > 0) return Math.max(from / 2, Math.min(to / 2, 0.375));
    const [near, far] = from >= 0 ? [from, to] : [to, from];
    const step = Math.min(1 + Math.abs(near), Math.abs(far - near) / 2);
    return near + Math.sign(far - near) * step;
}

const solveSameFunction: Strategy = (term, scope) => {
    const [first, second, ...others] = term.terms.map(splitConstant);
    if (first === undefined || second === undefined || others.length > 0) return null;
    const [[a, left], [b, right]] = [first, second];
    if (left.type !== 'function' || right.type !== 'function') return null;
    if (left.name !== right.name || !ODD_AND_MONOTONIC.has(left.name)) return null;
    const isOpposite = certainSign(sum(a, b)) === 0;
    if (!isOpposite && compareConstants(a, b) !== 0) return null;
    const { argument } = right;
    const equation = subtract(left.argument, isOpposite ? argument : negate(argument));
    // Außerhalb von [−1; 1] sind die Argumente vielleicht gleich, der Arkussinus aber nicht erklärt.
    return keepGenuine(term, findZeros(simplify(equation), scope));
};

const solveBySubstitution: Strategy = (term, scope) => {
    for (const { term: replaced, kernel, isNonNegative } of substitutionsOf(term)) {
        if (costOf(replaced) > costOf(term) * 3 + 40) continue;
        const range = rangeOver(kernel, scope.interval);
        const interval = {
            from: isNonNegative ? Math.max(0, range.low) : range.low,
            to: range.high,
        };
        const equation = simplify(replaced);
        const search = findZeros(equation, { ...scope, interval });
        const inner = withoutRepeats(equation, search, interval);
        if (inner.isFlat) {
            if (reachesFlat(kernel, inner, scope)) return FLAT;
            continue;
        }
        const values = inner.zeros.filter((zero) => isInside(zero, interval));
        const found = joinSearches(values.map((zero) => solveForZero(kernel, zero, scope)));
        const zeros = found.zeros.flatMap((zero) => polish(term, zero, scope));
        const solutions = { ...found, zeros };
        if (inner.isComplete) return solutions;
        if (solutions.zeros.length > 0) return incomplete(solutions.zeros, [scope.interval]);
    }
    return null;
};

/** Ob der Kern Werte annimmt, für die die umgeformte Gleichung immer gilt */
const reachesFlat = (kernel: Term, { flatOn = [] }: ZeroSearch, scope: Scope): boolean =>
    flatOn.some((part) =>
        solveFor(kernel, numberAt(insideOf(part)), scope).zeros.some(
            ({ value }) => value > scope.interval.from && value < scope.interval.to,
        ),
    );

/** Gleichungen in sin und cos von Vielfachen eines Winkels θ */
const solveWaves: Strategy = (term, scope) => {
    const basis = waveBasisOf(term);
    const fraction = basis === null ? null : toWaveFraction(term, basis);
    if (basis === null || fraction === null) return null;
    const { numerator } = fraction;
    if (isWaveZero(numerator)) return FLAT;
    const [sine, cosine] = [call('sin', basis.angle), call('cos', basis.angle)];
    const inFunction = (coefficients: readonly Term[], wave: Term): ZeroSearch | null => {
        const values = solvePolynomial(coefficients);
        if (values === null) return null;
        const parts = values.zeros.map((zero) => solveForZero(wave, zero, scope));
        return joinSearches([{ ...values, zeros: [] }, ...parts]);
    };
    const both = (own: Term, rest: ZeroSearch | null): ZeroSearch | null =>
        rest === null ? null : joinSearches([findZeros(own, scope), rest]);
    if (numerator.odd.length === 0) return inFunction(numerator.even, cosine);
    const converted = bySine(numerator);
    if (converted.odd.length === 0) return inFunction(converted.even, sine);
    if (numerator.even.length === 0) return both(sine, inFunction(numerator.odd, cosine));
    if (converted.even.length === 0) return both(cosine, inFunction(converted.odd, sine));
    return solveHalfAngle(basis.angle, numerator, scope);
};

/** a·s + b·c + c₀ = 0 und alle übrigen über t = tan(θ/2) */
function solveHalfAngle(angle: Term, wave: WavePolynomial, scope: Scope): ZeroSearch | null {
    const { even, odd } = wave;
    const [constant = ZERO, b = ZERO] = even;
    const [a = ZERO] = odd;
    if (even.length === 2 && odd.length === 1 && isZero(constant)) {
        const start = inverseAngle('atan', simplify(negate(quotient(b, a))));
        return periodic(angle, [start], PI, scope);
    }
    // Zu θ = π gehört t = ∞; dort ist s = 0 und c = −1.
    const opposite = simplify(
        sum(...even.map((value, degree) => (degree % 2 === 0 ? value : negate(value)))),
    );
    const oppositeSign = certainSign(opposite);
    if (oppositeSign === null) return null;
    const coefficients = byHalfAngle(wave);
    const tangents =
        coefficients.length === 3 ? quadraticSearch(coefficients) : solvePolynomial(coefficients);
    if (tangents === null) return null;
    const exact = tangents.zeros.flatMap((zero) =>
        zero.exact === null ? [] : [product(TWO, inverseAngle('atan', zero.exact))],
    );
    const starts = oppositeSign === 0 ? [PI, ...exact] : exact;
    const tangent = call('tan', product(HALF, angle));
    const parts = [
        periodic(angle, starts, FULL_TURN, scope),
        ...tangents.zeros
            .filter((zero) => zero.exact === null)
            .map((zero) => solveForRounded(tangent, zero, scope)),
    ];
    return joinSearches([{ ...tangents, zeros: [] }, ...parts]);
}

function quadraticSearch([c = ZERO, b = ZERO, a = ZERO]: readonly Term[]): ZeroSearch | null {
    const roots = solveQuadratic(c, b, a);
    return roots === null ? null : complete(roots.map(zeroAt));
}

/** Löst die umgeformte Gleichung und behält, was auch die ursprüngliche erfüllt. */
const solveRewritten =
    (rewrite: (term: SumTerm) => Term | null): Strategy =>
    (term, scope) => {
        const rewritten = rewrite(term);
        if (rewritten === null || isZero(rewritten)) return null;
        const search = findZeros(rewritten, scope);
        return search.isFlat ? null : keepGenuine(term, search);
    };

/** Danach ist die Gleichung nur einfacher geworden; an der ursprünglichen gelänge nicht mehr. */
const EQUIVALENT: ReadonlySet<Strategy> = new Set([solveRevealed, solveCleared, solveAbsolute]);

const STRATEGIES: readonly Strategy[] = [
    solveIsolated,
    solveAsPolynomial,
    solvePositive,
    solveRevealed,
    solveCleared,
    solveAbsolute,
    solveFactored,
    solveSameFunction,
    solveBySubstitution,
    solveWaves,
    solveRewritten(eliminateRadical),
    solveRewritten(combineLogarithms),
    solveRewritten(compareExponentials),
];

/** Eine Umformung darf scheitern: am Aufwand oder an Zahlen, die sich exakt nicht bilden lassen. */
function attempt(strategy: Strategy, term: SumTerm, scope: Scope): ZeroSearch | null {
    const compute = (): ZeroSearch | null => {
        try {
            return strategy(term, scope);
        } catch (error) {
            if (error instanceof CalculatorError) return null;
            throw error;
        }
    };
    if (EQUIVALENT.has(strategy)) return compute();
    return withBudget(affordable(REWRITE_BUDGET, REWRITE_SHARE), compute, () => null);
}

function solveSum(term: SumTerm, scope: Scope): ZeroSearch {
    const partial: ZeroSearch[] = [];
    for (const strategy of STRATEGIES) {
        const search = attempt(strategy, term, scope);
        if (search === null) continue;
        if (search.isComplete || EQUIVALENT.has(strategy)) return search;
        partial.push(search);
    }
    const numeric = searchNumerically(term, scope);
    return numeric.isComplete
        ? numeric
        : { ...numeric, zeros: joinSearches([...partial, numeric]).zeros };
}

// --- Numerische Suche ----------------------------------------------------------------------------

/** Kritische Stellen, an denen die Suche von vornherein teilt */
function partitionOf(term: Term, scope: Scope): Partition {
    const search = withBudget(
        affordable(REWRITE_BUDGET, REWRITE_SHARE),
        () => searchQuietly(() => findSingularPoints(term, { ...scope, depth: 0 }, true)),
        () => null,
    );
    return search === null
        ? NO_PARTITION
        : { nodes: uniqueZeros(search.zeros), isComplete: search.isComplete };
}

function searchNumerically(term: Term, scope: Scope): ZeroSearch {
    let found: ZeroSearch = incomplete([], [scope.interval]);
    return withBudget(
        affordable(TOTAL_BUDGET, SEARCH_SHARE),
        () =>
            searchByRanges(term, scope, (search) => {
                found = search;
            }),
        () => found,
    );
}

/** `report` bekommt den Zwischenstand, damit er auch gilt, wenn das Budget nicht bis zum Ende reicht. */
function searchByRanges(
    term: Term,
    scope: Scope,
    report: (search: ZeroSearch) => void,
): ZeroSearch {
    const isZeroTerm = withBudget(
        affordable(REWRITE_BUDGET, PROOF_SHARE),
        () => isProvablyZero(term),
        () => false,
    );
    if (isZeroTerm) return FLAT;
    const flat = findFlat(term, probesOf(scope.interval), scope.interval);
    if (flat !== null) return flat;
    const partition = partitionOf(term, scope);
    const { zeros, open, isCrowded } = isolateZeros(term, scope.interval, partition);
    if (open.length === 0) return complete(zeros);
    report(incomplete(zeros, open));
    const pieces = joinAdjacent(open);
    const isProvable = partition.isComplete && !isCrowded && pieces.length <= MAX_OPEN;
    if (scope.depth > 0 && isProvable) {
        const between = withBudget(
            affordable(ROLLE_BUDGET, ROLLE_SHARE),
            () => searchBetweenExtrema(term, partition.nodes, scope),
            () => null,
        );
        if (between !== null) return complete(between);
    }
    const wide = open
        .filter(({ from, to }) => Number.isFinite(to - from) && to - from > MIN_FLAT_WIDTH)
        .slice(0, MAX_FLAT_TESTS);
    const inside = wide.map(({ from, to }) => from + GOLDEN * (to - from));
    const flatInside = findFlat(term, inside, scope.interval);
    if (flatInside !== null) return { ...flatInside, zeros };
    // Über viele Schwingungen hinweg träfe ein Raster nur zufällige Nullstellen.
    if (isCrowded) return incomplete(zeros, open);
    const parts = pieces.filter(
        ({ from, to }) => Number.isFinite(to - from) && to - from > SMALLEST_SAMPLED,
    );
    const isNear = ({ from, to }: Interval): boolean =>
        Math.max(Math.abs(from), Math.abs(to)) <= NEAR;
    const near = parts.filter(isNear);
    const far = parts.filter((part) => !isNear(part));
    const found = [...zeros];
    for (const group of [near, far]) {
        for (const part of group) {
            found.push(...sampleZeros(term, part, SAMPLES / group.length));
            report(incomplete([...found], open));
        }
    }
    return incomplete(found, open);
}

/**
 * Fügt aneinanderstoßende Teile derselben Größenordnung zusammen; geteilt hat sie die Suche oft nur,
 * weil Rundung stört.
 */
function joinAdjacent(parts: readonly Interval[]): Interval[] {
    const joined: Interval[] = [];
    for (const part of parts.toSorted((a, b) => a.from - b.from)) {
        const last = joined.at(-1);
        const isInside = !RINGS.some((ring) => ring === Math.abs(part.from));
        if (last?.to === part.from && isInside)
            joined[joined.length - 1] = { from: last.from, to: part.to };
        else joined.push(part);
    }
    return joined;
}

/** Stützstellen; weit draußen im gleichen Verhältnis, denn dort reicht ein Abschnitt von 2²⁰ bis 2⁶⁰ */
function gridOver({ from, to }: Interval, steps: number): number[] {
    const isFar = Math.max(Math.abs(from), Math.abs(to)) > NEAR && from * to > 0;
    return Array.from({ length: steps + 1 }, (_, index) => {
        if (index === steps) return to;
        const share = index / steps;
        return isFar ? from * (to / from) ** share : from + (to - from) * share;
    });
}

/** Stützstelle mit dem Vorzeichen von f */
interface Sample {
    readonly x: number;
    readonly sign: number;
}

/** Vorzeichenwechsel auf einem Raster, wo der Beweis nicht gelang */
function sampleZeros(term: Term, interval: Interval, count: number): Zero[] {
    const f = toExtendedFunction(term, 'quick');
    let budget = HIDDEN_SIGNS_BUDGET;
    const signOn = (x: number): number => {
        const value = f(x);
        if (value !== 0) return Math.sign(value);
        // Auch 10⁻¹⁰⁰⁰ hat ein Vorzeichen. An einer Nullstelle fände die genaue Rechnung nie eines.
        const start = spentSteps();
        const certain = withBudget(
            Math.max(0, budget / 8),
            () => certainSignAt(term, x),
            () => null,
        );
        budget -= spentSteps() - start;
        return certain ?? 0;
    };
    // Dicht an einer Nullstelle hat f oft kein sicheres Vorzeichen; dann zählen die Nachbarn. Über
    // eine Lücke hinweg endet erst die Suche dazwischen.
    const samples = gridOver(interval, Math.max(2, Math.ceil(count)))
        .map((x): Sample => ({ x, sign: signOn(x) }))
        .filter(({ sign }) => sign === 1 || sign === -1);
    const changes = samples.slice(1).flatMap((right, index) => {
        const left = samples[index] ?? right;
        return left.sign === right.sign ? [] : [[left, right] as const];
    });
    // So viele auf so wenigen Stützstellen sind zufällige Treffer zwischen vielen Schwingungen.
    if (changes.length > MAX_CHANGES && changes.length > samples.length / 4) return [];
    return changes.flatMap(
        ([left, right]) => locateSampled(term, ...narrowSampled(f, left, right)) ?? [],
    );
}

/**
 * Halbiert, solange die Gleitkommarechnung genügt; genaue Werte sind teuer. Gegenüber den Enden
 * kleine Werte können schon ganz aus Rundungsfehlern bestehen.
 */
function narrowSampled(f: RealFunction, left: Sample, right: Sample): [Sample, Sample] {
    let [low, high] = [left, right];
    const least = 2 ** -30 * Math.max(Math.abs(f(left.x)), Math.abs(f(right.x)));
    for (;;) {
        const x = middleOf(low.x, high.x);
        const value = f(x);
        if (x <= low.x || x >= high.x || !(Math.abs(value) > least)) return [low, high];
        const middle = { x, sign: Math.sign(value) };
        if (middle.sign === low.sign) low = middle;
        else high = middle;
    }
}

/** Nullstelle zwischen zwei Stützstellen; `null`, wenn der Wechsel an einem Pol oder Sprung liegt */
function locateSampled(term: Term, left: Sample, right: Sample): Zero | null {
    const zero = locateCrossing(term, endAt(left.x), endAt(right.x), right.sign);
    if (zero === null) return null;
    const { value } = zero;
    const sizeAt = (x: number): Rational | null => {
        const height = preciseDecimal(term, 1, numberAt(x));
        return height && { n: absoluteOf(height.n), d: height.d };
    };
    const own = sizeAt(value);
    // Offen bleibt der Wert nur, wo sich alles aufhebt.
    if (own === null) return isUndefinedAt(term, value) ? null : zero;
    const reach = BESIDE * Math.max(right.x - left.x, Math.abs(value));
    const beside = [value - reach, value + reach].map(sizeAt);
    const isSmallest = beside.some(
        (other) => other !== null && isLess({ n: 2n * own.n, d: own.d }, other),
    );
    return isSmallest ? zero : null;
}

/** Richtung, aus der ein Abschnitt an einen seiner Ränder stößt */
type Side = 'above' | 'below';

/**
 * Nach dem Satz von Rolle liegt zwischen benachbarten Nullstellen eines glatten f eine von f′. Sind
 * alle Nullstellen von f′ und alle kritischen Stellen von f bekannt, ist f dazwischen streng monoton
 * und hat je Abschnitt höchstens eine Nullstelle; ob, sagen die Vorzeichen an den Rändern. `null`,
 * wenn sich das nicht vollständig entscheiden lässt.
 */
function searchBetweenExtrema(
    term: Term,
    nodes: readonly Zero[],
    scope: Scope,
): readonly Zero[] | null {
    const derivative = simplify(derivativeOf(term));
    if (costOf(derivative) > MAX_DERIVATIVE_COST) return null;
    const deeper = { ...scope, depth: scope.depth - 1 };
    const stationary = searchQuietly(() => findZeros(derivative, deeper));
    if (stationary?.isComplete !== true || stationary.isFlat) return null;
    // Zwischen Stellen jenseits der Gleitkommazahlen lässt sich f nicht mehr auswerten.
    if (![...nodes, ...stationary.zeros].every(isFiniteZero)) return null;
    const { interval } = scope;
    const ends = [endAt(interval.from), endAt(interval.to)];
    const { zeros: distinct, merged } = mergeZeros([...ends, ...nodes, ...stationary.zeros]);
    // Fällt ein Extremum nur gerundet auf einen Rand, liegt dazwischen vielleicht eine Nullstelle.
    if (merged.length > 0) return null;
    const points = distinct.filter((zero) => isInside(zero, interval));
    const isSingular = (point: Zero): boolean =>
        nodes.some((node) => isSame(node, point) !== false);
    const zeros: Zero[] = [];
    for (const [index, point] of points.entries()) {
        if (!Number.isFinite(point.value) || signAt(term, point) !== null) continue;
        // Eine doppelte Nullstelle ist nur mit ihrem exakten Wert zu beweisen.
        const known = recognize(derivative, point);
        if (signAt(term, known) !== 0) return null;
        points[index] = known;
    }
    zeros.push(...points.filter((point) => isFiniteZero(point) && signAt(term, point) === 0));
    for (const [index, right] of points.slice(1).entries()) {
        const left = points[index] ?? right;
        const middle = between(left.value, right.value);
        // Zwischen Stellen mit derselben Gleitkommazahl gibt es keine, an der sich f prüfen ließe.
        const isTight = middle <= left.value || middle >= right.value;
        if (!isTight && isUndefinedAt(term, middle)) continue;
        const [first, last] = [
            endSign(term, left, 'above', isSingular(left)) ??
                escapingSign(term, derivative, left.value, right.value),
            endSign(term, right, 'below', isSingular(right)) ??
                escapingSign(term, derivative, right.value, left.value),
        ];
        if (first === null || last === null) return null;
        if (first * last >= 0) continue;
        const crossing = isTight
            ? locateBetween(term, left, right)
            : locateCrossing(term, left, right, last);
        if (crossing === null) return null;
        // Glatte Stellen wie 0 trifft die Bisektion genau.
        const exact = zeroAt(numberAt(crossing.value));
        zeros.push(signAt(term, exact) === 0 ? exact : crossing);
    }
    return zeros;
}

/** Ende eines Intervalls als Stelle */
const endAt = (value: number): Zero => ({
    value,
    exact: Number.isFinite(value) ? numberAt(value) : null,
});

const isFiniteZero = ({ value }: Zero): boolean => Number.isFinite(value);

/** Eine Stelle im offenen Abschnitt, auch wenn er unbeschränkt ist */
function between(from: number, to: number): number {
    const largest = Number.MAX_VALUE;
    if (from === -Infinity) {
        return to === Infinity ? 0 : Math.max(-largest, Math.min(-1, 2 * to, to - 1));
    }
    if (to === Infinity) return Math.min(largest, Math.max(1, 2 * from, from + 1));
    return from + (to - from) / 2;
}

/** Vorzeichen von f dicht am Rand; 0, wenn f dort gegen 0 geht */
function endSign(term: Term, end: Zero, side: Side, isSingular: boolean): -1 | 0 | 1 | null {
    const isFinite = Number.isFinite(end.value);
    if (isFinite && !isSingular) return signAt(term, end) ?? null;
    if (isFinite && end.exact === null) return null;
    const location: Location =
        end.exact === null || !isFinite
            ? { type: 'infinity', sign: end.value > 0 ? 1 : -1 }
            : { type: 'point', point: end.exact, side };
    const limit = limitOf(term, location);
    if (limit.type === 'infinite') return limit.sign;
    return limit.type === 'finite' ? certainSign(limit.value) : null;
}

/**
 * Vorzeichen am Ende `to` eines Abschnitts, auf dem f streng monoton ist, wenn sich kein Grenzwert
 * finden lässt: Entfernt sich f dorthin von der Null, bleibt es bei dem Vorzeichen davor.
 */
function escapingSign(term: Term, derivative: Term, to: number, from: number): -1 | 1 | null {
    const direction = to > from ? 1 : -1;
    for (const share of [2, 30, 300]) {
        const x = Number.isFinite(to)
            ? to - direction * 2 ** -share * Math.min(1, Math.abs(to - from))
            : direction * 2 ** share + (Number.isFinite(from) ? from : 0);
        const [value, slope] = [valueAt(term, x), valueAt(derivative, x)];
        if (value === null || slope === null) continue;
        const [sign, trend] = [Math.sign(value), Math.sign(slope) * direction];
        if (sign === trend && (sign === 1 || sign === -1)) return sign;
    }
    return null;
}

/** Tastet sich von `start` nach außen, bis f das angegebene Vorzeichen hat. */
function reachSign(term: Term, start: number, direction: -1 | 1, sign: number): number | null {
    for (let exponent = 0; exponent < 1024; exponent += exponent < 64 ? 1 : 64) {
        const x = start + direction * 2 ** exponent;
        if (Math.sign(valueAt(term, x) ?? NaN) === sign) return x;
    }
    return null;
}

/** Wechsel zwischen zwei Stellen, die nur ihre Schranken unterscheiden */
function locateBetween(term: Term, left: Zero, right: Zero): Zero | null {
    const [low, high] = [boundsOf(left)?.high, boundsOf(right)?.low];
    return low === undefined || high === undefined ? null : locateChange([term], { low, high });
}

/** Halbiert einen Abschnitt, auf dem f stetig ist und das Vorzeichen wechselt. */
function locateCrossing(term: Term, left: Zero, right: Zero, last: number): Zero | null {
    const [from, to] = [left.value, right.value];
    // Ein Rand wie √999999 liegt neben der Gleitkommazahl, auf die er gerundet ist.
    const boundsOver = (low: number, high: number): Enclosure => {
        const own = exactly({ low, high });
        const [first, final] = [
            low === from ? boundsOf(left)?.low : own.low,
            high === to ? boundsOf(right)?.high : own.high,
        ];
        return { low: first ?? own.low, high: final ?? own.high };
    };
    const center = Number.isFinite(from) ? from : Number.isFinite(to) ? to : 0;
    let low = Number.isFinite(from) ? from : reachSign(term, center, -1, -last);
    let high = Number.isFinite(to) ? to : reachSign(term, center, 1, last);
    while (low !== null && high !== null) {
        const middle = middleOf(low, high);
        const crossing = { value: middle, exact: null, enclosure: boundsOver(low, high) };
        // Am Rand selbst, etwa bei ln(x − 1) + x = −40, hat f vielleicht keinen Wert.
        if (middle <= low || middle >= high) return { ...crossing, source: term };
        const value = valueAt(term, middle);
        const isUnknown = Number.isNaN(value);
        if (value === null || (isUnknown && isUndefinedAt(term, middle))) return null;
        // Auch e^(−1000) ist als Gleitkommazahl 0, und dicht an der Nullstelle heben sich große
        // Summanden fast ganz auf.
        const sign = value === 0 || isUnknown ? certainSignAt(term, middle) : Math.sign(value);
        if (sign === null) return { ...crossing, source: term };
        if (sign === 0) return zeroAt(numberAt(middle));
        if (sign === last) high = middle;
        else low = middle;
    }
    return null;
}

/** `null` statt eines Abbruchs bei zu vielen Stellen */
export function searchQuietly<T>(search: () => T): T | null {
    try {
        return search();
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

// --- Beliebige Terme -----------------------------------------------------------------------------

/** Eine Konstante, die sich nicht von null trennen lässt, kann überall null sein. */
function searchConstant(term: Term, scope: Scope): ZeroSearch {
    const sign = provenSign(term);
    if (sign === null) return incomplete([], [scope.interval]);
    return sign === 0 ? FLAT : NO_ZEROS;
}

function findZeros(term: Term, scope: Scope): ZeroSearch {
    // Umformungen rufen sich gegenseitig auf; so endet das spätestens mit dem Budget.
    spend(EQUATION_STEPS);
    if (term.isConstant) return searchConstant(term, scope);
    switch (term.type) {
        case 'variable':
            return complete([zeroAt(ZERO)]);
        case 'product':
            return joinSearches(term.factors.map((factor) => findZeros(factor, scope)));
        case 'power': {
            const { base, exponent } = term;
            if (isPositiveConstant(exponent)) return findZeros(base, scope);
            // Mit negativem Exponenten wird eine Potenz so wenig null wie eine Exponentialfunktion.
            const sign = exponent.isConstant ? certainSign(exponent) : -1;
            if (sign === 1) return findZeros(base, scope);
            return sign === null
                ? incomplete(findZeros(base, scope).zeros, [scope.interval])
                : NO_ZEROS;
        }
        case 'function': {
            const { name, argument } = term;
            if (name === 'sin' || name === 'tan') return periodic(argument, [ZERO], PI, scope);
            if (name === 'cos') return periodic(argument, [product(HALF, PI)], PI, scope);
            if (name === 'ln' || name === 'acos') return solveFor(argument, ONE, scope);
            if (name === 'cosh') return NO_ZEROS;
            return VANISHING_AT_ZERO.has(name)
                ? findZeros(argument, scope)
                : solveFunction(term, ZERO, scope);
        }
        case 'sum':
            return solveSum(term, scope);
        case 'number':
        case 'constant':
            return NO_ZEROS;
    }
}

const remembered = new Memo<ZeroSearch | null>(400);

/**
 * Behält das Ergebnis; `null` steht für zu viele Stellen. Was `finish` damit noch macht, zählt nicht
 * zum Budget der Suche, sonst ginge alles verloren, was sie mit den letzten Schritten fand.
 */
function rememberSearch(
    kind: string,
    interval: Interval,
    search: () => ZeroSearch,
    finish = (found: ZeroSearch): ZeroSearch => found,
): ZeroSearch {
    const key = `${interval.from}|${interval.to}|${kind}`;
    let known = remembered.get(key);
    if (known === undefined) {
        try {
            const found = withBudget(affordable(TOTAL_BUDGET, SEARCH_SHARE), search, () =>
                incomplete([], [interval]),
            );
            known = restrictTo(interval, finish(withoutUnlocated(found, interval)));
        } catch (error) {
            if (!(error instanceof TooManyZeros)) throw error;
            known = null;
        }
        remembered.set(key, known);
    }
    if (known === null) throw new TooManyZeros();
    return known;
}

/** Ob f zwischen zwei fast gleichen Stellen und dicht daneben streng monoton ist */
function isMonotonicAround(term: Term, { from, to }: Interval): boolean {
    const reach = Math.max(Number.MIN_VALUE, Math.max(Math.abs(from), Math.abs(to)) * ZERO_WIDTH);
    const program = new RangeProgram(term);
    const slope = program.evaluate({ low: from - reach, high: to + reach }, 1)?.[1];
    return program.isTotal && slope !== undefined && !contains(slope, 0);
}

/** Von cos(10^2000) ist keine Ziffer bekannt; ob so eine Stelle im Intervall liegt, bleibt offen. */
function withoutUnlocated(search: ZeroSearch, interval: Interval): ZeroSearch {
    const zeros = search.zeros.filter(({ value }) => !Number.isNaN(value));
    return zeros.length === search.zeros.length
        ? search
        : { ...search, zeros, isComplete: false, open: [...search.open, interval] };
}

/**
 * Sortiert die Nullstellen von f und fasst gleiche zusammen. Dass zwei gerundete dieselbe sind, ist
 * nur bewiesen, wo f dazwischen monoton ist. Sonst nennt das ausmultiplizierte Polynom jede genau
 * einmal, oder es bleibt offen.
 */
function withoutRepeats(term: Term, found: ZeroSearch, interval: Interval): ZeroSearch {
    const search = withoutUnlocated(found, interval);
    const { zeros, merged } = mergeZeros(search.zeros);
    const doubtful = search.isComplete
        ? merged.filter((part) => !isMonotonicAround(term, part))
        : [];
    if (doubtful.length === 0) return { ...search, zeros };
    const coefficients = coefficientsOf(term);
    const known = coefficients === null ? null : solvePolynomial(coefficients);
    if (known !== null) return { ...known, zeros: sortZeros(known.zeros) };
    return { ...search, zeros, isComplete: false, open: [...search.open, ...doubtful] };
}

function restrictTo(interval: Interval, search: ZeroSearch): ZeroSearch {
    const zeros = search.zeros.filter((zero) => isInside(zero, interval));
    if (zeros.length > MAX_ZEROS) throw new TooManyZeros();
    return { ...search, zeros };
}

const scopeOf = (interval: Interval): Scope => ({ interval, depth: MAX_DERIVATIONS });

/**
 * Nullstellen im abgeschlossenen Intervall, exakt, soweit sich die Gleichung auflösen lässt, und ob
 * es beweisbar alle sind. Wirft `TooManyZeros`, wenn es zu viele werden.
 */
export function searchZeros(term: Term, interval: Interval): ZeroSearch {
    return rememberSearch(
        term.key,
        interval,
        () => findZeros(term, scopeOf(interval)),
        (found) => withoutRepeats(term, found, interval),
    );
}

/** Aus einem unbeschränkten Bereich gibt es nur bewiesene Listen, sonst wären sie willkürlich. */
function requireProof({ zeros, isComplete }: ZeroSearch, { from, to }: Interval): Zero[] {
    if (!isComplete && !Number.isFinite(to - from)) throw new TooManyZeros();
    return [...zeros];
}

/** Die Nullstellen allein; ob es alle sind, sagt `searchZeros`. */
export function zerosIn(term: Term, interval: Interval): Zero[] {
    return requireProof(searchZeros(term, interval), interval);
}

function findSingularPoints(term: Term, scope: Scope, withKinks: boolean): ZeroSearch {
    const parts: ZeroSearch[] = [];
    const seen = new Set<string>();
    for (const part of subtermsOf(term)) {
        if (part.isConstant || seen.has(part.key)) continue;
        seen.add(part.key);
        if (part.type === 'power') {
            const { base, exponent } = part;
            const isSmooth = isInteger(exponent) && !isNegative(exponent);
            if (!base.isConstant && !isSmooth) parts.push(findZeros(base, scope));
        } else if (isFunction(part, 'ln', 'Ei', 'Ci') || (withKinks && isFunction(part, 'abs'))) {
            parts.push(findZeros(part.argument, scope));
        } else if (isFunction(part, 'tan')) {
            parts.push(findZeros(call('cos', part.argument), scope));
        } else if (isFunction(part, 'asin', 'acos')) {
            parts.push(
                solveFor(part.argument, ONE, scope),
                solveFor(part.argument, MINUS_ONE, scope),
            );
        }
    }
    const search = withoutUnlocated(joinSearches(parts), scope.interval);
    return { ...search, zeros: uniqueZeros(search.zeros) };
}

/**
 * Stellen, an denen der Term nicht glatt oder nicht definiert sein kann: Nullstellen von Nennern,
 * Radikanden und Beträgen, Randpunkte von Logarithmen und Arkusfunktionen sowie Pole des Tangens.
 */
export function searchSingularPoints(term: Term, interval: Interval): ZeroSearch {
    return rememberSearch(`Rand ${term.key}`, interval, () =>
        findSingularPoints(term, scopeOf(interval), true),
    );
}

/**
 * Dieselben Stellen ohne die Knicke von Beträgen. Integrale stören sie nicht, und |sin x| hätte auf
 * langen Intervallen zu viele davon.
 */
export function searchGaps(term: Term, interval: Interval): ZeroSearch {
    return rememberSearch(`Lücke ${term.key}`, interval, () =>
        findSingularPoints(term, scopeOf(interval), false),
    );
}

/** Diese Stellen allein; ob es alle sind, sagt `searchGaps`. */
export function singularPointsIn(term: Term, interval: Interval): Zero[] {
    return requireProof(searchGaps(term, interval), interval);
}
