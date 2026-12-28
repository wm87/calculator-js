import { boundsOver } from '../calculus/enclosure.ts';
import type { Condition } from '../calculus/parse.ts';
import { hasPeriod } from '../calculus/period.ts';
import { linearCoefficients } from '../calculus/polynomials.ts';
import { certainFloor, certainSign } from '../calculus/precise.ts';
import { confirmZero, holdsAt, rangeAround } from '../calculus/probe.ts';
import { simplify } from '../calculus/simplify.ts';
import {
    exp,
    integer,
    isInteger,
    isZero,
    negate,
    product,
    quotient,
    replace,
    subtract,
    sum,
    variable,
    X,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import { fromTerm, insert, recognize, type Value } from '../calculus/value.ts';
import { mergeZeros, type Interval, type Zero } from '../calculus/zero.ts';
import { searchQuietly, searchZeros } from '../calculus/zeros.ts';
import { CalculatorError } from '../errors.ts';
import {
    isPositiveCase,
    negativesOf,
    parityOf,
    raiseIn,
    requireSigns,
    type Case,
    type OpenBase,
    type State,
} from './cases.ts';
import { domainOf, type OpenPowerRule } from './domain.ts';
import {
    agreesAt,
    confirm,
    confirmedOf,
    isIdentity,
    sideAt,
    translateBoth,
    type Equation,
    type Problem,
    type Translation,
    type Verdict,
} from './equation.ts';
import type { Environment } from './exact.ts';
import { isImpossible } from './families.ts';
import { NotExact } from './formula.ts';
import type { Raise } from './translate.ts';

/**
 * Lösungen, an denen die Basis einer Potenz mit der Unbekannten im Exponenten null oder negativ ist.
 * Jeder Fall mit negativen Basen ist eine gewöhnliche Gleichung, und von ihren Lösungen zählen die,
 * an denen die Exponenten ganz sind. So bleibt auch bewiesen, dass keine fehlt.
 */

/** Bis zu diesem Betrag werden ganze Exponenten ausprobiert. */
const MAX_SAMPLE = 12;
/** So viele ganze Exponenten in einem offenen Abschnitt werden einzeln eingesetzt. */
const MAX_WHOLE = 40;
const EVERYWHERE = { from: -Infinity, to: Infinity };

/**
 * Übersetzung für einen dieser Fälle. Lässt sich ein Teil darin nicht ausrechnen, bleibt nur der Fall
 * offen; die übrigen Lösungen gelten trotzdem.
 */
function translateIn(
    equation: Equation,
    environment: Environment,
    raise: Raise,
): Translation | null | undefined {
    try {
        return translateBoth(equation, environment, raise);
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

// --- Negative Basen ------------------------------------------------------------------------------

/**
 * Stelle bei x, an der v ganz ist und die Parität des Falls hat; `false`, wenn es bewiesen keine
 * gibt, und `null`, wenn es offen bleibt
 */
function wholePlaceNear(exponent: Term, state: State, x: Zero): Verdict {
    if (x.exact !== null) {
        const value = insert(exponent, x.exact);
        const floor = value === null ? null : certainFloor(value);
        if (value === null || floor === null) return null;
        const sign = certainSign(subtract(value, integer(floor)));
        if (sign === null) return null;
        return sign === 0 && parityOf(floor) === state && x;
    }
    const place = rangeAround(x);
    const values = boundsOver(exponent, place);
    if (values === null) return null;
    const whole = Math.ceil(values.low);
    if (whole > values.high) return false;
    if (whole + 1 <= values.high || !Number.isSafeInteger(whole)) return null;
    if (parityOf(BigInt(whole)) !== state) return false;
    const equation = simplify(subtract(exponent, integer(whole)));
    const search = searchQuietly(() => searchZeros(equation, { from: place.low, to: place.high }));
    if (search?.isComplete !== true || search.zeros.length > 1) return null;
    const [zero] = search.zeros;
    return zero === undefined ? false : zero.exact === null ? null : zero;
}

/** Stelle bei x, an der alle Exponenten des Falls ganz sind */
function wholePlaceIn(each: Case, x: Zero): Verdict {
    const places = negativesOf(each).map(({ exponent, state }) =>
        wholePlaceNear(exponent, state, x),
    );
    if (places.includes(false)) return false;
    return places.find((place) => place !== null) ?? null;
}

/**
 * Ob beide Seiten im ganzen Fall gleich sind. Mit u = ±eˢ lassen sich die Potenzen von u
 * zusammenfassen: Aus x·(−x)^x + (−x)^(x + 1) wird für x < 0 null, aus |x|^(2x) − x^(2x) für x > 0.
 */
function isIdentityIn(each: Case, term: Term): boolean {
    if (isIdentity(term)) return true;
    return each.some(({ base, state }) => {
        const signed = (u: Term): Term => (state === 'positive' ? u : negate(u));
        const linear = linearCoefficients(base);
        if (linear === null) {
            const size = variable('?');
            const inserted = replace(term, signed(base), size);
            return isZero(simplify(replace(inserted, base, signed(size))));
        }
        const inverse = quotient(subtract(signed(exp(X)), linear.offset), linear.slope);
        return isIdentity(simplify(replace(term, X, simplify(inverse))));
    });
}

/** Ein Fall als eigene Gleichung, die `solve` wie jede andere löst */
export interface Variant {
    readonly raise?: Raise;
    readonly rule?: OpenPowerRule;
    /** Ob beide Seiten überall gleich sind, wo der Fall gilt */
    readonly isIdentity: (term: Term) => boolean;
    readonly confirm: (problem: Problem, x: Zero) => Verdict;
    /** Ob mit jeder Lösung auch alle um p verschobenen Lösungen sind */
    readonly keepsPeriod: (period: Term) => boolean;
    /** Lösungen, wenn beide Seiten im ganzen Fall übereinstimmen */
    readonly settle: (equation: Equation, environment: Environment) => Family;
    /** Lösungen in Abschnitten, die die Suche offen lässt; `null`, wenn es offen bleibt */
    readonly settleOpen: (
        equation: Equation,
        environment: Environment,
        open: readonly Interval[],
    ) => readonly Zero[] | null;
}

export interface Family {
    readonly values: readonly Zero[];
    readonly period: Value | null;
    readonly isComplete: boolean;
    /** Bereich, in dem auch ohne vollständige Liste bewiesen keine Lösung fehlt */
    readonly settled?: Interval;
}

/** Alle Basen sind positiv, oder es gibt keine Potenz mit der Unbekannten im Exponenten. */
export const positiveVariantOf = (each: Case): Omit<Variant, 'settle'> => ({
    ...(each.length === 0 ? {} : { rule: requireSigns(each) }),
    isIdentity: (term) => isIdentityIn(each, term),
    confirm,
    keepsPeriod: () => true,
    settleOpen: () => null,
});

function confirmIn(each: Case, problem: Problem, x: Zero): Verdict {
    const zero = confirmZero(problem.term, problem.conditions, x);
    if (zero === false) return false;
    const place = wholePlaceIn(each, zero ?? x);
    if (place === null || place === false) return place;
    const isEqual = agreesAt(problem.equation, problem.environment, place);
    return isEqual && place;
}

/** Ob sich mit x → x + p weder die Basen noch die Paritäten der Exponenten ändern */
const keepsPeriodIn = (each: Case, period: Term): boolean =>
    negativesOf(each).every(({ base, exponent }) => {
        const change = simplify(subtract(replace(exponent, X, sum(X, period)), exponent));
        const isEven = isInteger(change) && change.value.n % 2n === 0n;
        return isEven && (base.isConstant || hasPeriod(base, period));
    });

/** (−1)^x = 1 gilt für alle geraden Zahlen: Schar der Stellen, an denen v die Parität hat */
function familyOf(each: Case): Family | null {
    const [first, ...rest] = each;
    const linear = first?.base.isConstant === true ? linearCoefficients(first.exponent) : null;
    if (first === undefined || linear === null || rest.length > 0) return null;
    const period = simplify(quotient(integer(2), linear.slope));
    const size = certainSign(period) === -1 ? negate(period) : period;
    const parity = integer(first.state === 'odd' ? 1 : 0);
    const start = simplify(quotient(subtract(parity, linear.offset), linear.slope));
    const count = certainFloor(quotient(start, size));
    if (count === null) return null;
    const nearest = simplify(subtract(start, product(integer(count), size)));
    return { values: [fromTerm(nearest)], period: fromTerm(size), isComplete: true };
}

/** Stellen, an denen der erste Exponent des Falls eine kleine ganze Zahl ist */
function samplesOf(each: Case): readonly Value[] {
    const [first] = negativesOf(each);
    const linear = first === undefined ? null : linearCoefficients(first.exponent);
    return Array.from({ length: 2 * MAX_SAMPLE + 1 }, (_, index) => {
        const whole = integer(index - MAX_SAMPLE);
        if (linear === null) return fromTerm(whole);
        return fromTerm(simplify(quotient(subtract(whole, linear.offset), linear.slope)));
    });
}

/** Im Fall gilt die Gleichung überall, wo es die Potenzen gibt; das sind meist unendlich viele Stellen. */
function settleIn(each: Case, equation: Equation, environment: Environment): Family {
    const agrees = (x: Value): boolean => agreesAt(equation, environment, x) === true;
    const family = familyOf(each);
    if (family?.values.every(agrees) === true) return family;
    return { values: samplesOf(each).filter(agrees), period: null, isComplete: false };
}

/** Lösungen mit kleinen ganzen Exponenten, wenn es zu viele Fälle gibt, um alle durchzurechnen */
export function sampleCases(
    cases: readonly Case[],
    equation: Equation,
    environment: Environment,
): Family {
    const places = new Map(
        cases.flatMap(samplesOf).flatMap((x) => (x.exact === null ? [] : [[x.exact.key, x]])),
    );
    const values = [...places.values()].filter((x) => agreesAt(equation, environment, x) === true);
    return { values, period: null, isComplete: false };
}

/** In einem beschränkten Abschnitt gibt es nur wenige Stellen, an denen v ganz ist. */
function settleOpenIn(
    each: Case,
    equation: Equation,
    environment: Environment,
    open: readonly Interval[],
): readonly Zero[] | null {
    const { exponent } =
        negativesOf(each).find((power) => linearCoefficients(power.exponent)) ?? {};
    const linear = exponent === undefined ? null : linearCoefficients(exponent);
    if (exponent === undefined || linear === null || open.length === 0) return null;
    const found = new Map<string, Zero>();
    for (const { from, to } of open) {
        const values = boundsOver(exponent, { low: from, high: to });
        if (values === null || !(values.high - values.low <= MAX_WHOLE)) return null;
        for (let whole = Math.ceil(values.low); whole <= values.high; whole += 1) {
            const distance = subtract(integer(whole), linear.offset);
            const place = fromTerm(simplify(quotient(distance, linear.slope)));
            const isEqual = agreesAt(equation, environment, place);
            if (isEqual === null) return null;
            if (isEqual && place.exact !== null) found.set(place.exact.key, place);
        }
    }
    return [...found.values()];
}

/** Ein Fall mit einer negativen Basis */
export const variantOf = (each: Case): Variant => ({
    raise: raiseIn(each),
    rule: requireSigns(each),
    isIdentity: (term) => isIdentityIn(each, term),
    confirm: (problem, x) => confirmIn(each, problem, x),
    keepsPeriod: (period) => keepsPeriodIn(each, period),
    settle: (equation, environment) => settleIn(each, equation, environment),
    settleOpen: (equation, environment, open) => settleOpenIn(each, equation, environment, open),
});

// --- Basis null ----------------------------------------------------------------------------------

/** Setzt für alle Potenzen dieser Basis null ein, auch für solche, deren Basis dadurch null wird. */
const raiseToZero =
    ({ base, inner }: OpenBase): Raise =>
    (part, own, exponent) => {
        if (own.key === base.key || isZero(own)) return ZERO;
        // Eine negative Zahl hat nur einzelne Potenzen; dann hilft nur Einsetzen.
        if (own.isConstant && certainSign(own) !== 1) throw new NotExact();
        return raiseIn(inner)(part, own, exponent);
    };

/** Lösungen, an denen diese Basis null ist */
export function solveAtZeroBase(
    equation: Equation,
    environment: Environment,
    open: OpenBase,
): Family {
    const { base, inner } = open;
    const unknown = { values: [], period: null, isComplete: false };
    const translation = translateIn(equation, environment, raiseToZero(open));
    if (translation === undefined) return { ...unknown, isComplete: true };
    // (x − 2)^x = 5 kann bei x = 2 nicht gelten, wie auch immer der Exponent dort ist.
    const sign = translation?.term.isConstant === true ? certainSign(translation.term) : null;
    if (sign === 1 || sign === -1) return { ...unknown, isComplete: true };
    const search = searchQuietly(() => searchZeros(base, EVERYWHERE));
    if (search === null || search.isFlat) return unknown;
    const verdicts = search.zeros.map((zero): Verdict => {
        const own = recognize(base, zero);
        const place =
            own.exact === null && !isPositiveCase(inner) ? wholePlaceIn(inner, zero) : own;
        if (place === false || place === null) return place;
        if (place.exact !== null) return agreesAt(equation, environment, place) && place;
        return translation && confirmAtZero(equation, environment, open, translation, zero);
    });
    return {
        values: mergeZeros(confirmedOf(verdicts)).zeros,
        period: null,
        isComplete: search.isComplete && !verdicts.includes(null),
    };
}

/** Probe an einer nur gerundet bekannten Nullstelle der Basis */
function confirmAtZero(
    { left, right }: Equation,
    { angleUnit }: Environment,
    { base, inner }: OpenBase,
    { term, translate }: Pick<Problem, 'term'> & { readonly translate: Translate },
    zero: Zero,
): Verdict {
    const others: Condition[] = [];
    const rule: OpenPowerRule = (part, own, exponent) => {
        // 0ᵛ gibt es nur für v > 0.
        if (own.key === base.key || isZero(own)) return [{ kind: 'positive', term: exponent }];
        const conditions = requireSigns(inner)(part, own, exponent);
        others.push(...conditions);
        return conditions;
    };
    const conditions = domainOf([left, right], translate, angleUnit, rule);
    const isAlways = isIdentity(term);
    const verdict = confirmZero(isAlways ? base : term, conditions, zero);
    if (verdict !== false) return isAlways ? verdict : null;
    // Ist dort eine andere Basis negativ, kann ihre Potenz trotzdem einen Wert haben.
    return others.every((condition) => holdsAt(condition, zero) === true) ? false : null;
}

type Translate = Parameters<typeof domainOf>[1];

// --- Identitäten ---------------------------------------------------------------------------------

/** Ob beide Seiten überall gleich sind, wo sie einen Wert haben, und ob es solche Stellen gibt */
interface Agreement {
    /** `false` heißt auch, dass es offen ist. */
    readonly isEverywhere: boolean;
    readonly hasPlaces: boolean;
}

const NOWHERE: Agreement = { isEverywhere: true, hasPlaces: false };

/** Vergleicht beide Seiten einer Identität an den Stellen, an denen diese Basis null ist. */
export function agreeAtZeroBase(
    equation: Equation,
    environment: Environment,
    open: OpenBase,
): Agreement {
    const translation = translateIn(equation, environment, raiseToZero(open));
    if (translation === undefined) return NOWHERE;
    const isAlways = translation !== null && isIdentity(translation.term);
    const search = searchQuietly(() => searchZeros(open.base, EVERYWHERE));
    if (search?.isComplete !== true || search.isFlat) {
        return { isEverywhere: isAlways, hasPlaces: true };
    }
    const { unknown, left, right } = equation;
    const verdicts = search.zeros.map((zero) => {
        const place = recognize(open.base, zero);
        if (place.exact === null) return isAlways ? true : null;
        const sides = [left, right].map((side) => sideAt(side, unknown, place, environment));
        return sides.includes(null) ? 'undefined' : agreesAt(equation, environment, place);
    });
    return {
        isEverywhere: verdicts.every((verdict) => verdict === true || verdict === 'undefined'),
        hasPlaces: verdicts.some((verdict) => verdict !== 'undefined'),
    };
}

/** Vergleicht beide Seiten einer Identität in einem Fall mit negativen Basen. */
export function agreeInCase(equation: Equation, environment: Environment, each: Case): Agreement {
    const translation = translateIn(equation, environment, raiseIn(each));
    if (translation === undefined) return NOWHERE;
    if (translation === null) return { isEverywhere: false, hasPlaces: true };
    const { term, translate } = translation;
    const sides = [equation.left, equation.right];
    const conditions = domainOf(sides, translate, environment.angleUnit, requireSigns(each));
    if (isImpossible(conditions)) return NOWHERE;
    return { isEverywhere: isIdentityIn(each, term), hasPlaces: true };
}
