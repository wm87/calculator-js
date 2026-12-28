import { affordable, withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { add, divide, fromNumber, multiply, toNumber, type Rational } from '../exact/rational.ts';
import { limitOf } from './asymptotics.ts';
import {
    around,
    boundsOf,
    closeBoundsOf,
    exactly,
    hullOfBounds,
    keepsSign,
    locateChange,
    middleOfBounds,
    narrow,
    outward,
    surround,
} from './bounds.ts';
import { splitAngles } from './definite/shift.ts';
import { provenSign } from './identity.ts';
import type { Condition } from './parse.ts';
import { linearCoefficients } from './polynomials.ts';
import {
    certainSign,
    certainSignNear,
    isUndefined,
    preciseDecimal,
    type Effort,
} from './precise.ts';
import { contains, RangeProgram, type Range } from './range.ts';
import { clearDenominators, splitCommonFactor, vanishingParts } from './rewrite.ts';
import { costOf, simplify } from './simplify.ts';
import {
    equals,
    factorsOf,
    isNegative,
    isNonNegative,
    isPositiveConstant,
    isZero,
    mapChildren,
    negate,
    number,
    numberAt,
    ONE,
    power,
    quotient,
    replace,
    splitConstant,
    subtract,
    sum,
    termsOf,
    TWO,
    X,
    ZERO,
    type Term,
} from './term.ts';
import { insertInto, recognize } from './value.ts';
import { zeroAt, type Enclosure, type Zero } from './zero.ts';
import { searchQuietly, searchZeros } from './zeros.ts';

/**
 * Probe für gefundene Nullstellen: Ist f dort wirklich null, und gehört die Stelle zum
 * Definitionsbereich der eingegebenen Funktion? Dicht an einer Lücke oder einem Rand entscheidet
 * keine Gleitkommazahl. ln(x − 1) + x = −40 hat die Lösung 1 + e⁻⁴¹, gerundet also 1, und dort gibt
 * es den Logarithmus nicht; sin 4x/cos 2x = 0 hat bei 45° keine, obwohl der Zähler verschwindet.
 */

type Sign = -1 | 0 | 1;
type Side = -1 | 1;
/** Die bestätigte Stelle, `false`, wo f nachweislich nicht null ist, sonst `null` */
type Verdict = Zero | false | null;

/** Bedingung in der Form h > 0, h ≥ 0 oder h ≠ 0; aus |u| ≤ 1 wird 1 − u² ≥ 0. */
interface Limit {
    readonly kind: 'nonnegative' | 'nonzero' | 'positive';
    readonly term: Term;
    /** Terme, die am Rand null sind, etwa u − 1 und u + 1 */
    readonly borders: readonly Term[];
}

/**
 * Halbe Breite der Umgebung einer gerundeten Stelle, relativ zu ihrer Größe. Die breiteren gelten
 * nach Umformungen, die Stellen gekostet haben.
 */
const SPREADS = [2 ** -46, 2 ** -36, 2 ** -24] as const;
/** Abstände vom Rand als Zweierexponenten; gegen einen Logarithmus helfen nur sehr kleine. */
const DISTANCES = [60, 240, 1000, 3800] as const;
/** Halbierungen, bis ein Rand ohne exakten Wert auf rund 40 Stellen feststeht */
const HALVINGS = 100;
/** Ändert sich f auf dem Weg zum Rand weniger, zeigt erst der Grenzwert, was dort geschieht. */
const SETTLED = 2 ** -20;
/** Fällt f auf dem Weg zum Rand stärker, geht es dort gegen null. */
const VANISHING = 2 ** -40;
const DIGITS = 6;
/** Schritte, um einen Rand exakt zu bestimmen, und ihr Anteil am Rest */
const BORDER_BUDGET = 30_000;
const BORDER_SHARE = 0.3;
/** So viele Summanden eines Randes werden probiert, um f dort auszurechnen. */
const MAX_SUMMANDS = 4;

const signOfRational = ({ n }: Rational): Sign => (n > 0n ? 1 : n < 0n ? -1 : 0);

const toLimit = ({ kind, term }: Condition): Limit =>
    kind === 'unit'
        ? {
              kind: 'nonnegative',
              term: subtract(ONE, power(term, TWO)),
              borders: [subtract(term, ONE), sum(term, ONE)],
          }
        : { kind, term, borders: [term] };

function allows({ kind }: Limit, sign: Sign): boolean {
    if (kind === 'nonzero') return sign !== 0;
    return kind === 'positive' ? sign === 1 : sign !== -1;
}

/** Ob die Bedingung auf dem ganzen Bereich gilt oder nirgends; `null`, wenn er ihren Rand enthält */
function holdsOver(limit: Limit, box: Range): boolean | null {
    const verdict = holdsAsWritten(limit, box);
    if (verdict !== null) return verdict;
    // Von cos(x − 10¹⁶) kennt die Gleitkommarechnung sonst nur den ganzen Wertebereich.
    const term = splitAngles(limit.term);
    return equals(term, limit.term) ? null : holdsAsWritten({ ...limit, term }, box);
}

function holdsAsWritten(limit: Limit, box: Range): boolean | null {
    const [range] = new RangeProgram(limit.term).evaluate(box, 0) ?? [];
    if (range === undefined) return false;
    if (!contains(range, 0)) return allows(limit, range.low > 0 ? 1 : -1);
    if (range.low === 0 && range.high === 0) return allows(limit, 0);
    if (limit.kind === 'nonnegative' && range.low === 0) return true;
    return limit.kind === 'positive' && range.high === 0 ? false : null;
}

/** Wert an einer beliebig genau angegebenen Stelle; `null`, wo er sich nicht bestimmen lässt */
const decimalAt = (term: Term, x: Term): Rational | null => preciseDecimal(term, DIGITS, x);

/** Ob der Term rund um die Stelle überall einen Wert hat, wie groß er auch sein mag */
function isDefinedAround(term: Term, exact: Term): boolean {
    const program = new RangeProgram(term);
    return program.evaluate(around(zeroAt(exact).value, SPREADS[0]), 0) !== null && program.isTotal;
}

/**
 * Vorzeichen an einer Stelle, für die sich der Term nicht bilden lässt: 3^(4·10⁹) hat zu viele
 * Ziffern. Ein Produkt damit ist trotzdem null, wenn es einer der anderen Faktoren ist.
 */
function signOfLarge(term: Term, exact: Term, effort?: Effort): Sign | null | undefined {
    const factors = factorsOf(term);
    if (factors.length < 2) return certainSignNear(term, exact);
    const signs = factors.map((factor) => signAt(factor, exact, effort));
    if (signs.includes(undefined)) return undefined;
    const isDefined = factors.every(
        (factor, index) => signs[index] !== null || isDefinedAround(factor, exact),
    );
    return signs.includes(0) && isDefined ? 0 : certainSignNear(term, exact);
}

/** Vorzeichen an einer exakten Stelle; `undefined`, wo der Term nicht erklärt ist */
function signAt(term: Term, exact: Term, effort?: Effort): Sign | null | undefined {
    let inserted: Term;
    try {
        inserted = replace(term, X, exact);
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
        return error.code === 'domain' ? undefined : signOfLarge(term, exact, effort);
    }
    if (isUndefined(inserted)) return undefined;
    const quick = certainSign(inserted, 'quick');
    if (quick !== null || effort === 'quick') return quick;
    // Eine Null unter einer Wurzel, wie bei √(x² − e·x − 1), zeigt erst das Vereinfachen.
    const simplified = insertInto(term, exact);
    const isVanishing = simplified !== null && simplified !== 'open' && isZero(simplified);
    return isVanishing ? 0 : provenSign(inserted);
}

/**
 * Vorzeichen für eine Bedingung. Auch in ihrem Term kann erst das Umformen eine Lücke hinterlassen
 * haben, wie in ln(1 + √(x⁶·(x − 6))) bei 0; für eine echte gibt es immer eine eigene Bedingung.
 */
function signOfLimit(term: Term, exact: Term, effort?: Effort): Sign | null | undefined {
    const sign = signAt(term, exact, effort);
    return sign === undefined ? signAtGap(term, exact, effort) : sign;
}

/** Ob die Bedingung an der Stelle gilt; `null`, wenn es offen bleibt */
export function holdsAt(condition: Condition, { value, exact }: Zero): boolean | null {
    const limit = toLimit(condition);
    if (exact === null) return holdsOver(limit, around(value, SPREADS[0]));
    const sign = signOfLimit(limit.term, exact);
    return sign === null ? null : sign !== undefined && allows(limit, sign);
}

// --- Ränder und Lücken neben einer gerundeten Stelle ---------------------------------------------

/** Lage eines Randes: Stellen dicht davor und dahinter, die entferntesten zuerst */
interface Border {
    /** Exakte Lage, falls bekannt */
    readonly exact: Term | null;
    readonly beside: (side: Side) => readonly Term[];
}

/** 2^(−exponent), gemessen an der Größenordnung von x */
function distanceAt(x: number, exponent: number): Rational {
    const size = Math.floor(Math.log2(Math.max(Math.abs(x), 2 ** -1074)));
    const shift = exponent - size;
    return shift >= 0 ? { n: 1n, d: 1n << BigInt(shift) } : { n: 1n << BigInt(-shift), d: 1n };
}

/** Der Rand in diesem Bereich als exakte Zahl: 1/7 aus x² − 1/49 = 0 errät niemand, auflösen geht. */
function solveBorder(term: Term, box: Range): Term | null {
    const middle = box.low + (box.high - box.low) / 2;
    const guess = recognize(term, { value: middle, exact: null });
    if (guess.exact !== null && contains(box, guess.value)) return guess.exact;
    const search = withBudget(
        affordable(BORDER_BUDGET, BORDER_SHARE),
        () => searchQuietly(() => searchZeros(term, { from: box.low, to: box.high })),
        () => null,
    );
    return search?.zeros.length === 1 ? (search.zeros[0]?.exact ?? null) : null;
}

function exactBorderIn(term: Term, box: Range): Term | null {
    const linear = linearCoefficients(term);
    const exact =
        linear === null
            ? solveBorder(term, box)
            : simplify(negate(quotient(linear.offset, linear.slope)));
    return exact !== null && contains(box, zeroAt(exact).value) ? exact : null;
}

/** Sucht im Bereich die Stelle, an der h das Vorzeichen wechselt oder null wird. */
function findBorder(term: Term, box: Range): Border | null {
    const exact = exactBorderIn(term, box);
    if (exact !== null) {
        const beside = (side: Side): Term[] =>
            DISTANCES.map((exponent) => {
                const { n, d } = distanceAt(box.high, exponent);
                return sum(exact, number({ n: BigInt(side) * n, d }));
            });
        return { exact, beside };
    }
    let [low, high] = [fromNumber(box.low), fromNumber(box.high)];
    const last = certainSignNear(term, number(high));
    if (last === null || last === 0 || certainSignNear(term, number(low)) !== -last) return null;
    const places: (readonly [low: Rational, high: Rational])[] = [];
    for (let index = 1; index <= HALVINGS; index += 1) {
        const middle = multiply(add(low, high), { n: 1n, d: 2n });
        const sign = certainSignNear(term, number(middle));
        if (sign === null) return null;
        if (sign === last) high = middle;
        else low = middle;
        // Erst an zwei Abständen ist zu sehen, ob f zum Rand hin wächst oder verschwindet.
        if (index % (HALVINGS / 2) === 0) places.push([low, high]);
    }
    return {
        exact: null,
        beside: (side) => places.map(([below, above]) => number(side < 0 ? below : above)),
    };
}

/** `null`, wenn f bis zum Rand weder verschwindet noch das Vorzeichen wechselt */
type Course =
    | { readonly type: 'open' | 'vanishing' }
    /** Zwischen diesen Stellen wechselt f das Vorzeichen. */
    | { readonly type: 'crossing'; readonly between: readonly [Term, Term] }
    | null;
const OPEN: Course = { type: 'open' };
const VANISHES: Course = { type: 'vanishing' };

/** Wohin f am Rand geht, wo es sich zu langsam ändert, um es an einzelnen Stellen zu sehen */
function courseAtLimit(
    term: Term,
    { exact }: Border,
    side: Side,
    nearest: { readonly place: Term; readonly sign: Sign },
): Course {
    if (exact === null) return OPEN;
    const limit = limitOf(term, {
        type: 'point',
        point: exact,
        side: side < 0 ? 'below' : 'above',
    });
    if (limit.type !== 'infinite' && limit.type !== 'finite') return OPEN;
    const sign = limit.type === 'infinite' ? limit.sign : certainSign(limit.value);
    if (sign === null) return OPEN;
    if (sign === 0) return VANISHES;
    if (sign !== nearest.sign) return { type: 'crossing', between: [nearest.place, exact] };
    return limit.type === 'infinite' ? OPEN : null;
}

/**
 * Faktoren, deren Nullstellen die von f sind, wo f einen Wert hat: Zu 1/(10u)¹⁰⁰ − 1/u⁹⁹ gehört
 * 1/10¹⁰⁰ − u. Damit lässt sich rechnen, wo die Summanden selbst jeden Zahlenbereich sprengen.
 */
function decisiveParts(term: Term): readonly Term[] {
    const partsOf = (whole: Term): readonly Term[] =>
        factorsOf(whole).flatMap((factor) => {
            if (factor.type === 'power' && !factor.isConstant) {
                if (isNegative(factor.exponent)) return [];
                if (isPositiveConstant(factor.exponent)) return partsOf(factor.base);
            }
            if (factor.type !== 'sum' || factor.isConstant) return [factor];
            const cleared = clearDenominators(factor);
            if (cleared !== null) return partsOf(cleared);
            const split = splitCommonFactor(factor);
            return split === null ? [factor] : [split.factor, ...partsOf(split.rest)];
        });
    try {
        return partsOf(term);
    } catch (error) {
        if (error instanceof CalculatorError) return [term];
        throw error;
    }
}

/**
 * Ob der Teil zwischen dem Rand und der Stelle `outer` im Bereich beweisbar nirgends null ist, außer
 * wo f keinen Wert hat
 */
function isNeverZeroBeside(
    part: Term,
    open: Limit,
    { exact }: Border,
    box: Range,
    outer: Term,
): boolean {
    const program = new RangeProgram(part);
    const [value, slope] = program.evaluate(box, 1) ?? [];
    if (value === undefined || slope === undefined) return false;
    const isExcluded = (): boolean =>
        open.kind !== 'nonnegative' && factorsOf(open.term).some(({ key }) => key === part.key);
    if (!contains(value, 0) || isExcluded()) return true;
    if (!program.isTotal || contains(slope, 0) || exact === null) return false;
    // Dazwischen ist er streng monoton; dann entscheiden die beiden Enden.
    const sign = signAt(part, exact);
    return sign === 0 || (sign != null && sign === certainSignNear(part, outer));
}

/** Wie sich f von einer Stelle im Definitionsbereich auf den Rand zubewegt */
function courseTowards(
    term: Term,
    outer: Term,
    border: Border,
    side: Side,
    isNeverZero: (part: Term) => boolean,
): Course {
    const start = decimalAt(term, outer);
    if (start === null) return OPEN;
    const first = signOfRational(start);
    if (first === 0) return { type: 'crossing', between: [outer, outer] };
    let last = start;
    let before = outer;
    let isVanishing = false;
    for (const [index, place] of border.beside(side).entries()) {
        const value = decimalAt(term, place);
        if (value === null) break;
        if (signOfRational(value) !== first) {
            return { type: 'crossing', between: [before, place] };
        }
        const growth = index === 0 ? 0 : toNumber(divide(value, last)) - 1;
        // Auch was wächst, kann noch umkehren: 1/(10u)¹⁰⁰ − 1/u⁹⁹ erst bei u = 10⁻¹⁰⁰.
        if (growth > SETTLED) {
            if (decisiveParts(term).every(isNeverZero)) return null;
            return courseAtLimit(term, border, side, { place, sign: first });
        }
        // Neben einem riesigen Summanden wie in ln x + 10⁹ ist der Logarithmus noch nicht zu sehen.
        if (index > 0 && growth > -SETTLED) break;
        // Auch dann kann f noch wechseln: arcosh x = 10⁻¹⁰⁰ gilt erst bei 1 + 5·10⁻²⁰¹.
        isVanishing ||= toNumber(divide(value, start)) < VANISHING;
        last = value;
        before = place;
    }
    const course = courseAtLimit(term, border, side, { place: before, sign: first });
    return isVanishing && course?.type === 'open' ? VANISHES : course;
}

/** Vorzeichen, wenn man einen Summanden von h = 0 durch die übrigen ausdrückt */
function signWithout(main: Term, h: Term, term: Term): Sign | null {
    const [scale, moving] = splitConstant(main);
    try {
        const value = negate(quotient(subtract(h, main), scale));
        const inserted = simplify(replace(term, moving, value));
        return inserted.isConstant ? provenSign(inserted) : null;
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/**
 * Vorzeichen an der Stelle, an der h null ist: Aus x³ + x − 1 = 0 folgt dort x³ = 1 − x. Nicht jeder
 * Summand eignet sich; setzt man in eˣ − x − 2 das x ein, bleibt es im Exponenten stehen.
 */
function signAtRootOf(h: Term, term: Term): Sign | null {
    const summands = termsOf(h)
        .filter((part) => !part.isConstant)
        .toSorted((a, b) => costOf(b) - costOf(a));
    for (const main of summands.slice(0, MAX_SUMMANDS)) {
        const sign = signWithout(main, h, term);
        if (sign !== null) return sign;
    }
    return null;
}

/** Der Rand selbst, wenn f dort bewiesen null ist und alle Bedingungen gelten */
function zeroAtBorder(
    { borders }: Limit,
    term: Term,
    limits: readonly Limit[],
    { exact }: Border,
    box: Range,
): Zero | null {
    const verdict = exact === null ? null : examineExact(term, limits, exact);
    if (exact !== null && verdict !== null) return verdict ? zeroAt(exact) : null;
    const h = borders
        .flatMap(factorsOf)
        .find((part) => locateChange([part], exactly(box)) !== null);
    if (h === undefined || signAtRootOf(h, term) !== 0) return null;
    const isAllowed = limits.every((limit) => {
        const sign = holdsOver(limit, box) === true ? 1 : signAtRootOf(h, limit.term);
        return sign !== null && allows(limit, sign);
    });
    return isAllowed ? locateChange([h], exactly(box)) : null;
}

/** Die Nullstelle zwischen zwei Stellen, so genau, wie sie dazwischen bestimmt werden kann */
function zeroBetween(term: Term, places: readonly [Term, Term]): Zero | null {
    // Neben einem Pol bei −210 liegt links und rechts eine; gemeinsam ist ihren Schranken nur −210.
    const [first, last] = places.map((exact) => boundsOf(zeroAt(exact)));
    if (first == null || last == null) return null;
    const enclosure = hullOfBounds(first, last);
    const value = toNumber(middleOfBounds(enclosure));
    return locateChange([term], enclosure) ?? { value, exact: null, enclosure };
}

/** Zuerst die Seite des Randes, auf der die Schranken liegen: Neben einem Pol gibt es oft zwei Stellen. */
function sidesOf({ beside }: Border, enclosure: Enclosure): readonly Side[] {
    const nearest = beside(1).at(-1);
    const middle = number(middleOfBounds(enclosure));
    const isAbove = nearest !== undefined && certainSign(subtract(middle, nearest), 'quick') === 1;
    return isAbove ? [1, -1] : [-1, 1];
}

/** Ob die Stelle zum Definitionsbereich gehört; `null`, wenn es offen bleibt */
function isAllowedAt(limits: readonly Limit[], x: Term): boolean | null {
    const verdicts = limits.map((limit) => {
        const sign = certainSignNear(limit.term, x);
        return sign === null ? null : allows(limit, sign);
    });
    if (verdicts.includes(false)) return false;
    return verdicts.includes(null) ? null : true;
}

/**
 * Der Rand h = 0 liegt so nah an der gefundenen Stelle, dass beide gerundet zusammenfallen. Eine
 * Nullstelle gibt es dann, wenn f auf einer erlaubten Seite bis zum Rand das Vorzeichen wechselt
 * oder wenn der Rand selbst dazugehört und f dort null ist.
 */
function examineBorder(
    open: Limit,
    term: Term,
    limits: readonly Limit[],
    border: Border,
    enclosure: Enclosure,
): Verdict {
    const box = outward(enclosure);
    const known = zeroAtBorder(open, term, limits, border, box);
    if (known !== null) return known;
    const isClosed = limits.every(
        (limit) => limit.kind === 'nonnegative' || holdsOver(limit, box) === true,
    );
    let [isUnsure, isIsolated] = [false, true];
    for (const side of sidesOf(border, enclosure)) {
        const outer = numberAt(side < 0 ? box.low : box.high);
        const verdicts = [outer, ...border.beside(side)].map((x) => isAllowedAt(limits, x));
        isUnsure ||= verdicts.includes(null);
        if (verdicts.includes(false)) continue;
        isIsolated = false;
        const isNeverZero = (part: Term): boolean =>
            isNeverZeroBeside(part, open, border, box, outer);
        const courseOf = (part: Term): Course =>
            courseTowards(part, outer, border, side, isNeverZero);
        const course = courseOf(term);
        if (course?.type === 'crossing') return zeroBetween(term, course.between);
        isUnsure ||= course?.type === 'open';
        if (course?.type !== 'vanishing') continue;
        // Dass f am Rand null wird und nicht nur fast, ist damit nicht bewiesen. Gehört er nicht dazu,
        // kann f noch davor null sein: (10u)¹⁰⁰ − u⁹⁹ bei u = 10⁻¹⁰⁰.
        isUnsure ||=
            isClosed ||
            !decisiveParts(term).every((part) => isNeverZero(part) || courseOf(part) === null);
    }
    // √(cos x − x) + √(x − cos x) ist nur an einer Stelle erklärt, und die ist selbst der Rand.
    return isUnsure || (isIsolated && isClosed) ? null : false;
}

function examineEdges(
    term: Term,
    limits: readonly Limit[],
    open: readonly Limit[],
    enclosure: Enclosure,
): Verdict {
    let isUnsure = false;
    for (const limit of open) {
        const border = findBorder(limit.term, outward(enclosure));
        const verdict = border && examineBorder(limit, term, limits, border, enclosure);
        if (verdict !== null && verdict !== false) return verdict;
        isUnsure ||= verdict === null;
    }
    return isUnsure ? null : false;
}

// --- Probe ---------------------------------------------------------------------------------------

/** Ob f in der Umgebung bewiesen nirgends null ist: Der Wert ist größer als jede Änderung. */
function staysAway(term: Term, x: number, box: Range): boolean {
    const program = new RangeProgram(term);
    const [value, slope] = program.evaluate(box, 1) ?? [];
    if (value === undefined || !contains(value, 0)) return true;
    if (!program.isTotal || slope === undefined) return false;
    const center = decimalAt(term, numberAt(x));
    const steepest = Math.max(Math.abs(slope.low), Math.abs(slope.high));
    const change = steepest * (box.high - box.low) * (1 + 2 ** -40) + Number.MIN_VALUE;
    return center !== null && Math.abs(toNumber(center)) > change;
}

/** Bereich, in dem eine gefundene Stelle sicher liegt */
export const rangeAround = ({ value, enclosure }: Zero): Range =>
    enclosure === undefined ? around(value, SPREADS[2]) : outward(enclosure);

/**
 * Zwischen bewiesenen Schranken liegt nur diese eine Stelle. Weiter außen zu suchen, fände eine
 * andere: Neben der Lösung einer Wurzelgleichung liegt oft eine, die erst das Quadrieren brachte.
 */
function examineEnclosure(
    term: Term,
    limits: readonly Limit[],
    zero: Zero,
    enclosure: Enclosure,
): Verdict {
    const box = outward(enclosure);
    const verdicts = limits.map((limit) => {
        const verdict = holdsOver(limit, box);
        if (verdict !== null || !keepsSign(limit.term, enclosure)) return verdict;
        // Neben dem Rand 1 liegt auch 1 + 10⁻²⁰ noch im Definitionsbereich.
        const sign = certainSignNear(limit.term, number(middleOfBounds(enclosure)));
        return sign === null ? null : allows(limit, sign);
    });
    if (verdicts.includes(false)) return false;
    const open = limits.filter((_, index) => verdicts[index] === null);
    // Ränder und Steigungen untersucht nur Gleitkomma; x = arsinh(e) − 10³¹⁰ liegt weit außerhalb.
    const isReachable = Number.isFinite(box.high - box.low);
    if (open.length > 0) return isReachable ? examineEdges(term, limits, open, enclosure) : null;
    const change = locateChange(vanishingParts(term), enclosure);
    if (change !== null) return change;
    const narrowed = narrow(zero).enclosure;
    if (narrowed !== undefined && narrowed !== enclosure) {
        const verdict = locateChange(vanishingParts(term), narrowed);
        if (verdict !== null) return verdict;
    }
    const isAway = keepsSign(term, enclosure) || (isReachable && staysAway(term, box.low, box));
    if (isAway) return false;
    // u¹⁰⁰⁰/(1 + u¹⁰⁰¹) = 0,01 gilt 10^(−2000) unter u = 100. Ist das gerade eine der Schranken, zeigt
    // sich der Wechsel erst an der nächsten Gleitkommazahl.
    return isReachable ? locateChange(vanishingParts(term), exactly(box)) : null;
}

function examineRounded(term: Term, limits: readonly Limit[], zero: Zero): Verdict {
    const { value: x, enclosure } = zero;
    if (enclosure !== undefined) return examineEnclosure(term, limits, zero, enclosure);
    if (!Number.isFinite(x)) return null;
    const parts = vanishingParts(term);
    for (const share of SPREADS) {
        const box = around(x, share);
        const verdicts = limits.map((limit) => holdsOver(limit, box));
        if (verdicts.includes(false)) return false;
        const open = limits.filter((_, index) => verdicts[index] === null);
        if (open.length > 0) {
            const verdict = examineEdges(term, limits, open, exactly(box));
            if (verdict !== null) return verdict;
            // Eine Seite eines Wechsels kann jenseits des ungeklärten Randes liegen.
            continue;
        }
        const change = locateChange(parts, exactly(box));
        if (change !== null) return change;
    }
    return staysAway(term, x, around(x, SPREADS[0])) ? false : null;
}

/**
 * Aus √(x²·(x − 1)) wird |x|·√(x − 1), und das hat bei 0 eine Lücke, die Eingabe aber den Wert 0.
 * Erfüllt die Stelle alle Bedingungen, zählt deshalb der Faktor, der dort verschwindet.
 */
function fillGaps(term: Term, exact: Term, effort?: Effort): Term {
    if (term.isConstant) return term;
    const isGap =
        term.type === 'product' &&
        signAt(term, exact, effort) === undefined &&
        term.factors.some((factor) => signAt(factor, exact, effort) === 0);
    return isGap ? ZERO : mapChildren(term, (child) => fillGaps(child, exact, effort));
}

/**
 * Derselbe Term ohne die Lücke, die erst das Umformen an dieser Stelle hinterließ. Wer ihn dort
 * einsetzen will und keinen Wert bekommt, erfährt so, welchen die Eingabe hat.
 */
export function withoutGapAt(term: Term, conditions: readonly Condition[], x: Term): Term {
    if (!conditions.every((condition) => holdsAt(condition, zeroAt(x)) === true)) return term;
    try {
        return fillGaps(term, x);
    } catch (error) {
        if (error instanceof CalculatorError) return term;
        throw error;
    }
}

/** Vorzeichen des gefüllten Terms; `undefined`, wenn auch er dort nicht erklärt ist */
function signAtGap(term: Term, exact: Term, effort?: Effort): Sign | null | undefined {
    try {
        return signAt(fillGaps(term, exact, effort), exact, effort);
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
        // (3 + √(x²·(x − 1)))^100001 hat bei 0 einen Wert, nur nicht als Bruch.
        return error.code === 'domain' ? undefined : null;
    }
}

/**
 * Terme, an deren Nullstellen f einen Wert haben kann, obwohl es ringsum keinen hat: √(x²·(x − 1))
 * ist bei x = 0 erklärt, sonst nur ab 1.
 */
export const isolatingFactorsOf = (conditions: readonly Condition[]): Term[] =>
    conditions
        .filter(({ kind }) => kind === 'nonnegative')
        .flatMap(({ term }) => factorsOf(term))
        .filter((factor) => !factor.isConstant && isNonNegative(factor));

/**
 * Ob einer der Teile null ist, von denen es abhängt, wo f selbst nicht auszurechnen ist. Ob f an der
 * Stelle einen Wert hat, zeigen sie nicht; dafür müssen alle Bedingungen gelten.
 */
function vanishesInPart(term: Term, exact: Term, effort?: Effort): boolean | null {
    const parts = decisiveParts(term);
    if (parts.length === 1 && parts[0]?.key === term.key) return null;
    const signs = parts.map((part) => signAt(part, exact, effort));
    if (signs.includes(undefined)) return null;
    if (signs.includes(0)) return true;
    return signs.includes(null) ? null : false;
}

function examineExact(
    term: Term,
    limits: readonly Limit[],
    exact: Term,
    effort?: Effort,
): boolean | null {
    let isUnsure = false;
    for (const limit of limits) {
        const sign = signOfLimit(limit.term, exact, effort);
        if (sign === undefined || (sign !== null && !allows(limit, sign))) return false;
        isUnsure ||= sign === null;
    }
    const own = signAt(term, exact, effort);
    const sign = own === undefined && !isUnsure ? signAtGap(term, exact, effort) : own;
    if (sign === 1 || sign === -1) return false;
    // Lücken, die keine Bedingung nennt und die sich nicht füllen lassen, bleiben offen.
    if (isUnsure || sign === undefined) return null;
    return sign === 0 || vanishesInPart(term, exact, effort);
}

/**
 * Prüft, ob eine gefundene Stelle wirklich eine Nullstelle von f innerhalb des Definitionsbereichs
 * ist, und gibt sie so genau zurück, wie sie dabei bekannt wird. `null` heißt, es ist offen; eine
 * solche Stelle ist keine Nullstelle. Die Bedingungen sind die der eingegebenen Funktion.
 */
export function confirmZero(term: Term, conditions: readonly Condition[], zero: Zero): Verdict {
    const limits = conditions.map(toLimit);
    if (zero.exact === null) return examineRounded(term, limits, zero);
    const verdict = examineExact(term, limits, zero.exact, 'quick');
    if (verdict !== null) return verdict && zero;
    // arsinh(sinh 2 + 5 − 5) = 2 lässt sich nicht immer beweisen. Exakte Stellen stammen aber aus
    // Umformungen, die keine Lösung verlieren: Liegt so dicht daneben eine, ist es diese.
    const { exact, value } = zero;
    const near = exact.type === 'number' ? surround(exact.value) : closeBoundsOf(zero);
    const isUsable = value !== 0 && near !== null;
    const nearby = isUsable ? examineEnclosure(term, limits, zero, near) : null;
    if (nearby !== null) return nearby && zero;
    return examineExact(term, limits, zero.exact) && zero;
}

/** Ob die Stelle eine Nullstelle innerhalb des Definitionsbereichs ist; `null`, wenn es offen ist */
export function isGenuineZero(
    term: Term,
    conditions: readonly Condition[],
    zero: Zero,
): boolean | null {
    const verdict = confirmZero(term, conditions, zero);
    return verdict === null ? null : verdict !== false;
}
