import { withBudget } from '../budget.ts';
import {
    commonDivisor,
    degreeOf,
    derivativeOf,
    dividePolynomials,
    leadingOf,
    toIntegerPolynomial,
    type RationalPolynomial,
} from '../exact/rational-polynomial.ts';
import {
    absolute,
    add,
    bitLength,
    divide,
    greatestCommonDivisor,
    integerRootOf,
    multiply,
    negate as negateRational,
    rational,
    round,
    toNumber,
    ZERO as RATIONAL_ZERO,
    type Rational,
} from '../exact/rational.ts';
import {
    exactPolynomial,
    isolateRoots,
    isSettledDouble,
    refineRoot,
    signOfPolynomial,
    type BoundedPolynomial,
    type RootEnclosure,
} from '../exact/real-roots.ts';
import { middleOfBounds } from './bounds.ts';
import { isProvablyZero } from './identity.ts';
import { certainSign, preciseDecimal } from './precise.ts';
import { fromCoefficients } from './polynomials.ts';
import { simplify } from './simplify.ts';
import {
    expand,
    fraction,
    integer,
    isNumber,
    isZero,
    negate,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    squareRoot,
    subtract,
    sum,
    TWO,
    X,
    ZERO,
    type Term,
} from './term.ts';
import { recognize } from './value.ts';
import {
    complete,
    FLAT,
    incomplete,
    NO_ZEROS,
    zeroAt,
    type Enclosure,
    type Zero,
    type ZeroSearch,
} from './zero.ts';

/**
 * Alle reellen Nullstellen eines Polynoms mit beliebigen konstanten Koeffizienten. Exakt sind sie,
 * soweit sie sich auf Brüche, quadratische Gleichungen und Wurzeln zurückführen lassen; die übrigen
 * sind einzeln eingeschlossen und als Gleitkommazahl angegeben.
 */

/** Rund eine halbe Sekunde; darüber hinaus bleibt die allgemeine Suche. */
const BUDGET = 400_000;
/** Genauigkeit irrationaler Koeffizienten; damit lassen sich auch dichte Nullstellen trennen. */
const COEFFICIENT_DIGITS = 80;
const COEFFICIENT_BITS = 256;
/** Geltende Bits, auf die eine Wurzel eingeschlossen wird */
const ROOT_BITS = 160;
/** Bis zu diesem Grad lohnt sich die Suche nach einer Verschiebung wie in (x + 100)²⁰ = 2·100²⁰. */
const MAX_SHIFTED_DEGREE = 64;

const isNull = ({ n }: Rational): boolean => n === 0n;
const distanceOf = (a: Rational, b: Rational): Rational => add(a, negateRational(b));

/** Vorzeichen einer Konstanten; was sich nicht entscheiden lässt, gilt als `null`. */
const signOf = (term: Term): -1 | 0 | 1 | null => certainSign(term);

/** Lösungen von ax² + bx + c = 0 mit beliebigen Konstanten; `null`, wenn a auch null sein könnte */
export function solveQuadratic(c: Term, b: Term, a: Term): Term[] | null {
    const direction = signOf(a);
    if (direction === null || direction === 0) return null;
    const discriminant = simplify(subtract(power(b, TWO), product(integer(4), a, c)));
    const sign = signOf(discriminant);
    if (sign === null) return null;
    if (sign < 0) return [];
    const scale = reciprocal(product(TWO, a));
    if (sign === 0) return [simplify(product(negate(b), scale))];
    const root = squareRoot(discriminant);
    return [sum(negate(b), root), subtract(negate(b), root)].map((part) =>
        simplify(product(part, scale)),
    );
}

/** Größter gemeinsamer Teiler aller Exponenten: x⁶ − 3x³ + 1 ist ein Polynom in x³. */
function strideOf<T>(coefficients: readonly T[], isEmpty: (value: T) => boolean): number {
    let stride = 0n;
    for (const [degree, value] of coefficients.entries()) {
        if (!isEmpty(value)) stride = greatestCommonDivisor(stride, BigInt(degree));
    }
    return Number(stride);
}

const everyNth = <T>(coefficients: readonly T[], stride: number): T[] =>
    coefficients.filter((_, degree) => degree % stride === 0);

/** Schranken der n-ten Wurzel einer eingeschlossenen positiven Zahl */
function rootBounds({ low, high }: Enclosure, n: number): Enclosure {
    // Auch eine sehr kleine Zahl behält so genug geltende Stellen.
    const shift = BigInt(ROOT_BITS + Math.max(0, bitLength(low.d) - bitLength(low.n)));
    const [below, above] = [low, high].map((bound) =>
        integerRootOf((bound.n << (BigInt(n) * shift)) / bound.d, n),
    );
    return {
        low: rational(below ?? 0n, 1n << shift),
        high: rational((above ?? 0n) + 1n, 1n << shift),
    };
}

const mirror = ({ low, high }: Enclosure): Enclosure => ({
    low: negateRational(high),
    high: negateRational(low),
});

/** Eine Nullstelle, die nur zwischen Schranken bekannt ist */
const zeroBetween = (enclosure: Enclosure): Zero => ({
    value: toNumber(middleOfBounds(enclosure)),
    exact: null,
    enclosure,
});

/** Reelle Lösungen von xⁿ = y; `null`, wenn das Vorzeichen von y offen ist */
function rootsOf({ exact, enclosure }: Zero, n: number): Zero[] | null {
    if (exact === null) {
        if (enclosure === undefined) return null;
        const isNegative = enclosure.high.n < 0n;
        // Die Null selbst hat als Nullstelle immer einen exakten Wert.
        if (!isNegative && enclosure.low.n <= 0n) return null;
        if (isNegative && n % 2 === 0) return [];
        const size = rootBounds(isNegative ? mirror(enclosure) : enclosure, n);
        const sides = n % 2 === 0 ? [size, mirror(size)] : [isNegative ? mirror(size) : size];
        return sides.map(zeroBetween);
    }
    const sign = signOf(exact);
    if (sign === null) return null;
    if (sign === 0) return [zeroAt(ZERO)];
    if (sign < 0 && n % 2 === 0) return [];
    const signs = n % 2 === 0 ? [1, -1] : [sign];
    const size = simplify(power(sign < 0 ? negate(exact) : exact, fraction(1, n)));
    return signs.map((side) => zeroAt(side < 0 ? simplify(negate(size)) : size));
}

function rootsOfAll(powers: readonly Zero[], n: number): Zero[] | null {
    const roots = powers.map((zero) => rootsOf(zero, n));
    return roots.includes(null) ? null : roots.flatMap((part) => part ?? []);
}

// --- Rationale Koeffizienten ---------------------------------------------------------------------

/** Teile ohne mehrfache Nullstellen, nach Yun */
function separateMultiplicities(polynomial: RationalPolynomial): RationalPolynomial[] {
    const parts: RationalPolynomial[] = [];
    let repeated = commonDivisor(polynomial, derivativeOf(polynomial));
    let distinct = dividePolynomials(polynomial, repeated).quotient;
    while (degreeOf(distinct) > 0) {
        const higher = commonDivisor(distinct, repeated);
        const { quotient: part } = dividePolynomials(distinct, higher);
        if (degreeOf(part) > 0) parts.push(part);
        repeated = dividePolynomials(repeated, higher).quotient;
        distinct = higher;
    }
    return parts;
}

/** p(x + h) nach Horner */
function shiftArgument(polynomial: RationalPolynomial, h: Rational): RationalPolynomial {
    const result = [...polynomial];
    for (let start = result.length - 2; start >= 0; start -= 1) {
        for (let index = start; index < result.length - 1; index += 1) {
            const next = multiply(result[index + 1] ?? RATIONAL_ZERO, h);
            result[index] = add(result[index] ?? RATIONAL_ZERO, next);
        }
    }
    return result;
}

/**
 * (x + 1)⁶ = 5 ist ausmultipliziert nicht mehr als Potenz zu erkennen. Verschiebt man den Schwerpunkt
 * der Nullstellen nach null, bleiben nur durch 6 teilbare Exponenten übrig.
 */
function solveShifted(polynomial: RationalPolynomial): Zero[] | null {
    const degree = degreeOf(polynomial);
    if (degree > MAX_SHIFTED_DEGREE) return null;
    const second = polynomial[degree - 1] ?? RATIONAL_ZERO;
    if (isNull(second)) return null;
    const lead = multiply(leadingOf(polynomial), rational(BigInt(degree)));
    const center = negateRational(divide(second, lead));
    const shifted = shiftArgument(polynomial, center);
    if (strideOf(shifted, isNull) === 1) return null;
    const roots = solveDistinct(shifted).map(({ exact, enclosure }) => {
        if (exact !== null) return zeroAt(simplify(sum(exact, number(center))));
        if (enclosure === undefined) return null;
        return zeroBetween({ low: add(enclosure.low, center), high: add(enclosure.high, center) });
    });
    return roots.includes(null) ? null : roots.flatMap((zero) => zero ?? []);
}

/** Faktoren p und q mit p·q = Polynom; p enthält alle Paare entgegengesetzter Nullstellen. */
function splitOpposites(
    polynomial: RationalPolynomial,
): readonly [RationalPolynomial, RationalPolynomial] | null {
    const mirrored = polynomial.map((value, degree) =>
        degree % 2 === 0 ? value : negateRational(value),
    );
    const shared = commonDivisor(polynomial, mirrored);
    if (degreeOf(shared) === 0 || degreeOf(shared) === degreeOf(polynomial)) return null;
    return [shared, dividePolynomials(polynomial, shared).quotient];
}

interface Known {
    readonly integers: BoundedPolynomial;
    readonly lead: bigint;
    readonly enclosures: readonly RootEnclosure[];
}

function enclose(polynomial: RationalPolynomial): Known {
    const values = toIntegerPolynomial(polynomial);
    const integers = exactPolynomial(values);
    const lead = absolute(values.at(-1) ?? 1n);
    // Bis hierher verfeinert, liegt höchstens noch ein Bruch mit dem Nenner `lead` im Intervall.
    const width = rational(1n, 1n << BigInt(2 * bitLength(lead) + 40));
    const isNarrow = (low: Rational, high: Rational): boolean =>
        distanceOf(distanceOf(high, low), width).n <= 0n;
    const enclosures = isolateRoots(integers).map((root) => refineRoot(integers, root, isNarrow));
    return { integers, lead, enclosures };
}

/**
 * Der Nenner jeder rationalen Nullstelle teilt den Leitkoeffizienten. Der nächste solche Bruch kann
 * auch eine Nachbarin sein; er zählt nur, wenn er im Intervall liegt.
 */
function rationalRootIn({ integers, lead }: Known, { low, high }: RootEnclosure): Rational | null {
    if (low.n === high.n && low.d === high.d) return low;
    const candidate = rational(round(multiply(high, rational(lead))), lead);
    const isInside = distanceOf(candidate, low).n >= 0n && distanceOf(high, candidate).n >= 0n;
    return isInside && signOfPolynomial(integers, candidate) === 0 ? candidate : null;
}

/** Quadratischer Teiler zu zwei Nullstellen; Summe und Produkt sind Vielfache von 1/lead. */
function quadraticFactor(polynomial: RationalPolynomial, known: Known): RationalPolynomial | null {
    const { enclosures, lead } = known;
    const nearest = (value: Rational): Rational | null => {
        const scaled = multiply(value, rational(lead));
        const whole = rational(round(scaled));
        const distance = Math.abs(toNumber(distanceOf(scaled, whole)));
        return distance < 1e-6 ? rational(whole.n, lead) : null;
    };
    for (const [index, { low: a }] of enclosures.entries()) {
        for (const { low: b } of enclosures.slice(index + 1)) {
            const total = nearest(add(a, b));
            const constant = total === null ? null : nearest(multiply(a, b));
            if (total === null || constant === null) continue;
            const factor = [constant, negateRational(total), rational(1n)];
            if (dividePolynomials(polynomial, factor).rest.length === 0) return factor;
        }
    }
    return null;
}

/** Gleitkommawert einer eingeschlossenen Nullstelle, mit den Schranken zum Unterscheiden */
function roundedRoot(polynomial: BoundedPolynomial, root: RootEnclosure): Zero {
    const { low, high } = refineRoot(polynomial, root, isSettledDouble);
    return { value: toNumber(low), exact: null, enclosure: { low, high } };
}

const linearRoot = (root: Rational): RationalPolynomial => [negateRational(root), rational(1n)];

/** Nullstellen eines Polynoms, das keine mehrfachen hat */
function solveDistinct(polynomial: RationalPolynomial): Zero[] {
    const [constant = RATIONAL_ZERO] = polynomial;
    if (degreeOf(polynomial) <= 0) return [];
    if (isNull(constant)) return [zeroAt(ZERO), ...solveDistinct(polynomial.slice(1))];
    if (degreeOf(polynomial) <= 2) {
        const [c = ZERO, b = ZERO, a] = polynomial.map(number);
        if (a === undefined) return [zeroAt(negate(quotient(c, b)))];
        return (solveQuadratic(c, b, a) ?? []).map(zeroAt);
    }
    const stride = strideOf(polynomial, isNull);
    if (stride > 1) {
        const roots = rootsOfAll(solveDistinct(everyNth(polynomial, stride)), stride);
        if (roots !== null) return roots;
    }
    const shifted = solveShifted(polynomial);
    if (shifted !== null) return shifted;
    const parts = splitOpposites(polynomial);
    if (parts !== null) return parts.flatMap(solveDistinct);

    const known = enclose(polynomial);
    const rationals = known.enclosures.flatMap((root) => rationalRootIn(known, root) ?? []);
    if (rationals.length > 0) {
        const rest = rationals.reduce(
            (dividend, root) => dividePolynomials(dividend, linearRoot(root)).quotient,
            polynomial,
        );
        return [...rationals.map((root) => zeroAt(number(root))), ...solveDistinct(rest)];
    }
    const factor = quadraticFactor(polynomial, known);
    if (factor !== null) {
        const rest = dividePolynomials(polynomial, factor).quotient;
        return [factor, rest].flatMap(solveDistinct);
    }
    return known.enclosures.map((root) => roundedRoot(known.integers, root));
}

const solveRational = (polynomial: RationalPolynomial): ZeroSearch =>
    complete(separateMultiplicities(polynomial).flatMap(solveDistinct));

// --- Irrationale Koeffizienten -------------------------------------------------------------------

/** Ganzzahlige Näherungen der Koeffizienten mit Fehlerschranken; `null`, wo Ziffern fehlen */
function approximate(coefficients: readonly Term[]): BoundedPolynomial | null {
    const decimals: Rational[] = [];
    for (const coefficient of coefficients) {
        const decimal = isZero(coefficient)
            ? RATIONAL_ZERO
            : preciseDecimal(coefficient, COEFFICIENT_DIGITS);
        if (decimal === null) return null;
        decimals.push(decimal);
    }
    const sizes = decimals
        .filter((value) => !isNull(value))
        .map(({ n, d }) => bitLength(n) - bitLength(d));
    const shift = COEFFICIENT_BITS - Math.min(...sizes);
    const scale = shift >= 0 ? rational(1n << BigInt(shift)) : rational(1n, 1n << BigInt(-shift));
    const values = decimals.map((value) => round(multiply(value, scale)));
    // 80 geltende Ziffern lassen einen relativen Fehler unter 2⁻²⁶⁰ zu, das Runden eine Einheit.
    const errors = values.map((value) => (value === 0n ? 0n : (absolute(value) >> 256n) + 1n));
    return { values, errors };
}

/** Quotient durch x − p nach Horner; `null`, wenn p nicht beweisbar eine Nullstelle ist */
function deflate(coefficients: readonly Term[], root: Term): Term[] | null {
    if (coefficients.length < 2) return null;
    const quotient: Term[] = [];
    let carry: Term = ZERO;
    for (const coefficient of coefficients.toReversed()) {
        carry = simplify(expand(sum(product(carry, root), coefficient)));
        quotient.push(carry);
    }
    const rest = quotient.pop() ?? ZERO;
    return signOf(rest) === 0 || isProvablyZero(rest) ? quotient.reverse() : null;
}

/**
 * Mehrfache Nullstellen lassen sich mit gerundeten Koeffizienten nicht abzählen. Lässt sich ihr
 * exakter Wert erraten, wird sie abgespalten und der Rest für sich gelöst.
 */
function splitCluster(coefficients: readonly Term[], { low }: RootEnclosure): ZeroSearch | null {
    const { exact } = recognize(fromCoefficients(coefficients, X), {
        value: toNumber(low),
        exact: null,
    });
    if (exact === null) return null;
    let quotient = deflate(coefficients, exact);
    if (quotient === null) return null;
    for (let next: Term[] | null = quotient; next !== null; next = deflate(next, exact)) {
        quotient = next;
    }
    const rest = solve(quotient);
    return rest === null ? null : { ...rest, zeros: [zeroAt(exact), ...rest.zeros] };
}

function solveIrrational(coefficients: readonly Term[]): ZeroSearch | null {
    const polynomial = approximate(coefficients);
    if (polynomial === null) return null;
    const enclosures = isolateRoots(polynomial);
    const cluster = enclosures.find(({ isIsolated }) => !isIsolated);
    const split = cluster === undefined ? null : splitCluster(coefficients, cluster);
    if (split !== null) return split;
    const zeros = enclosures.map((root) => roundedRoot(polynomial, root));
    const open = enclosures.flatMap(({ isIsolated, low, high }) =>
        isIsolated ? [] : [{ from: toNumber(low), to: toNumber(high) }],
    );
    // Um eine offene Stelle können auch mehrere Nullstellen oder gar keine liegen.
    return incomplete(
        zeros.filter((_, index) => enclosures[index]?.isIsolated === true),
        open,
    );
}

// --- Beliebige Koeffizienten ---------------------------------------------------------------------

function solve(coefficients: readonly Term[]): ZeroSearch | null {
    const lowest = coefficients.findIndex((value) => !isZero(value));
    if (lowest > 0) {
        const rest = solve(coefficients.slice(lowest));
        return rest === null ? null : { ...rest, zeros: [zeroAt(ZERO), ...rest.zeros] };
    }
    const [c = ZERO, b = ZERO, a = ZERO] = coefficients;
    if (coefficients.length <= 1) return NO_ZEROS;
    if (coefficients.length === 2) return complete([zeroAt(simplify(negate(quotient(c, b))))]);
    const stride = strideOf(coefficients, isZero);
    if (stride > 1) {
        const powers = solve(everyNth(coefficients, stride));
        const roots = powers === null ? null : rootsOfAll(powers.zeros, stride);
        return powers === null || roots === null ? null : { ...powers, zeros: roots };
    }
    if (coefficients.length === 3) {
        const roots = solveQuadratic(c, b, a);
        return roots === null ? null : complete(roots.map(zeroAt));
    }
    if (coefficients.every(isNumber)) return solveRational(coefficients.map(({ value }) => value));
    const lead = coefficients.at(-1) ?? ZERO;
    const monic = coefficients.map((value) => simplify(quotient(value, lead)));
    if (monic.every(isNumber)) return solveRational(monic.map(({ value }) => value));
    return solveIrrational(coefficients);
}

/**
 * Nullstellen zu den Koeffizienten, der konstante zuerst. `null`, wenn der Aufwand zu groß ist oder
 * ein Koeffizient nicht genau genug bekannt ist.
 */
export function solvePolynomial(coefficients: readonly Term[]): ZeroSearch | null {
    const isNothing = (value: Term): boolean =>
        (signOf(value) ?? (isProvablyZero(value) ? 0 : null)) === 0;
    const significant = coefficients.map((value) => (isNothing(value) ? ZERO : value));
    const degree = significant.findLastIndex((value) => !isZero(value));
    if (degree < 0) return FLAT;
    // Könnte der höchste Koeffizient null sein, wäre schon der Grad falsch.
    if (signOf(significant[degree] ?? ONE) === null) return null;
    return withBudget(
        BUDGET,
        () => solve(significant.slice(0, degree + 1)),
        () => null,
    );
}
