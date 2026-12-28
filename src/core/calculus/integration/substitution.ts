import {
    greatestCommonDivisor,
    leastCommonMultiple,
    rational,
    type Rational,
} from '../../exact/rational.ts';
import { differentiate } from '../differentiate.ts';
import {
    coefficientsOf,
    divideCoefficients,
    fromCoefficients,
    isPolynomial,
    linearCoefficients,
    toPolynomialDegree,
} from '../polynomials.ts';
import { costOf, simplify } from '../simplify.ts';
import {
    call,
    equals,
    exp,
    expand,
    factorsOf,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNegative,
    isNumber,
    isOne,
    isZero,
    mapChildren,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    splitCoefficient,
    splitConstant,
    splitPower,
    subtermsOf,
    subtract,
    termsOf,
    ZERO,
    type Term,
} from '../term.ts';
import {
    operator,
    reduced,
    writeAssignment,
    writeIntegral,
    type Context,
    type Integral,
    type Strategy,
} from './common.ts';

/**
 * Höhere Grade kommen nur von hohen Potenzen von x. In g = x² − 1 geschrieben hätten sie Hunderte
 * Glieder, und die Substitution machte nichts einfacher.
 */
const MAX_COMPOSED_DEGREE = 100;

/**
 * Schreibt ein Polynom als Polynom in g, etwa x⁴ + x² + 1 als u² − u + 1 mit u = x² + 1. Seine
 * Koeffizienten sind die Reste bei wiederholter Division durch g; jeder muss konstant sein.
 */
function composePolynomial(
    coefficients: readonly Term[],
    inner: readonly Term[],
    u: Term,
): Term | null {
    const degree = inner.length - 1;
    // h(g(x)) hat den Grad deg h · deg g.
    const composedDegree = Math.max(0, coefficients.length - 1) / degree;
    if (!Number.isInteger(composedDegree)) return null;
    if (inner.slice(0, degree).every(isZero)) return composeMonomial(coefficients, inner, u);
    if (composedDegree > MAX_COMPOSED_DEGREE || !matchesLeading(coefficients, inner)) return null;
    const composed: Term[] = [];
    let remaining = coefficients;
    while (remaining.length >= inner.length) {
        const { whole, rest } = divideCoefficients(remaining, inner);
        if (!rest.slice(1).every(isZero)) return null;
        composed.push(rest[0] ?? ZERO);
        remaining = whole;
    }
    return remaining.length > 1 ? null : fromCoefficients([...composed, remaining[0] ?? ZERO], u);
}

/**
 * Ob die beiden höchsten Glieder zu h(g(x)) passen. Sie kommen allein aus c·gᵏ: Mit g = axᵐ + bxᵐ⁻¹ + …
 * verhalten sie sich wie a zu k·b. Meistens erspart das alle Divisionen.
 */
function matchesLeading(coefficients: readonly Term[], inner: readonly Term[]): boolean {
    const [first, second] = [coefficients.at(-1), coefficients.at(-2)];
    const [a = ONE, b = ZERO] = [inner.at(-1), inner.at(-2)];
    if (first === undefined || second === undefined || inner.length < 3) return true;
    const count = (coefficients.length - 1) / (inner.length - 1);
    return isZero(expand(subtract(product(second, a), product(integer(count), b, first))));
}

/**
 * Dasselbe für g = a·xᵐ. Die Koeffizienten lassen sich ablesen; für x¹⁰⁰⁰ − x⁹⁹⁹ und g = x² wären
 * es fünfhundert Divisionen, bis die ungerade Potenz auffällt.
 */
function composeMonomial(
    coefficients: readonly Term[],
    inner: readonly Term[],
    u: Term,
): Term | null {
    const [degree, lead] = [inner.length - 1, inner.at(-1) ?? ONE];
    const composed: Term[] = [];
    for (const [index, value] of coefficients.entries()) {
        if (index % degree === 0) {
            composed.push(product(value, power(lead, integer(-index / degree))));
        } else if (!isZero(value)) return null;
    }
    return fromCoefficients(composed, u);
}

/** Drückt den Term ganz durch u = g(x) aus oder liefert `null`. */
function rewrite(term: Term, target: Term, u: Term, x: Term): Term | null {
    const [targetBase, targetExponent] = splitPower(target);
    const inner = coefficientsOf(target);
    const visit = (part: Term): Term => {
        if (equals(part, target)) return u;
        if (part.isConstant) return part;
        if (part.type === 'variable') {
            const linear = inner === null ? null : composePolynomial([ZERO, ONE], inner, u);
            return linear ?? part;
        }
        const [base, exponent] = splitPower(part);
        if (isExponential(target) && isExponential(part)) {
            const ratio = quotient(exponent, targetExponent);
            if (isInteger(ratio)) return power(u, ratio);
        } else if (equals(base, targetBase) && isNumber(exponent) && isNumber(targetExponent)) {
            const ratio = quotient(exponent, targetExponent);
            if (isInteger(ratio)) return power(u, ratio);
        }
        if (inner !== null) {
            // (x² + 3)²⁰ wird zu (u + 2)²⁰; ausmultipliziert wären es einundzwanzig Summanden.
            const isPower = base.type === 'sum' && isInteger(exponent) && !isOne(exponent);
            const composedBase = isPower ? compose(base, inner) : null;
            if (composedBase !== null) return power(composedBase, exponent);
            const composed = compose(part, inner);
            if (composed !== null) return composed;
        }
        return mapChildren(part, visit);
    };
    const compose = (part: Term, by: readonly Term[]): Term | null => {
        const coefficients = coefficientsOf(part);
        return coefficients === null ? null : composePolynomial(coefficients, by, u);
    };
    const result = visit(term);
    return subtermsOf(result).some((part) => equals(part, x)) ? null : result;
}

/** Exponentialfunktion mit dem größten gemeinsamen Exponenten: e^(2x) + e^(3x) → eˣ */
function commonExponential(term: Term): Term[] {
    const rates = new Map<string, { readonly direction: Term; measure: Rational }>();
    for (const part of subtermsOf(term)) {
        if (!isExponential(part) || part.isConstant || termsOf(part.exponent).length > 1) continue;
        const [coefficient, direction] = splitCoefficient(part.exponent);
        const known = rates.get(direction.key);
        const { n, d } = known?.measure ?? { n: 0n, d: 1n };
        const measure = rational(
            greatestCommonDivisor(n * coefficient.d, coefficient.n * d),
            d * coefficient.d,
        );
        rates.set(direction.key, { direction, measure });
    }
    return [...rates.values()].map(({ direction, measure }) =>
        exp(product(number(measure), direction)),
    );
}

/** Der Kehrwert 1/ln(x) hilft nie weiter als ln(x) selbst und e^(−x) nicht weiter als e^x. */
const isReciprocal = (candidate: Term): boolean => isNegative(splitPower(candidate)[1]);

/** Mögliche neue Variablen, aussichtsreiche zuerst: große Teile vor kleinen, Kehrwerte zuletzt */
function candidatesOf(term: Term, x: Term): Term[] {
    const found = new Map<string, Term>();
    const add = (candidate: Term): void => {
        if (!candidate.isConstant && !equals(candidate, x)) found.set(candidate.key, candidate);
    };
    for (const part of subtermsOf(term).slice(1)) {
        if (part.type === 'function' || part.type === 'sum' || part.type === 'power') add(part);
        if (part.type === 'function') add(part.argument);
        if (part.type === 'power') {
            add(part.base);
            add(part.exponent);
            const { base, exponent } = part;
            // Aus x⁴ kommt auch u = x² in Frage.
            if (equals(base, x) && isInteger(exponent) && exponent.value.n % 2n === 0n) {
                add(power(x, integer(2)));
            }
        }
    }
    for (const candidate of commonExponential(term)) add(candidate);
    return [...found.values()]
        .filter((candidate) => coefficientsOf(candidate)?.length !== 2)
        .sort((a, b) => Number(isReciprocal(a)) - Number(isReciprocal(b)) || costOf(b) - costOf(a));
}

function solveIn(
    rule: string,
    integrand: Term,
    target: Term,
    transformed: Term,
    { x, substitute }: Context,
): Integral | null {
    return substitute(integrand, target, (inner) => {
        const result = inner.integrate(transformed);
        if (result === null) return null;
        const step = reduced(
            rule,
            integrand,
            x,
            () => writeIntegral(transformed, inner.x),
            operator('  mit  '),
            () => writeAssignment(inner.x, target),
        );
        return { term: result.term, steps: [step, ...result.steps] };
    });
}

/** Der Integrand in u = g(x), geteilt durch g′(x); `null`, wenn sich x nicht herauskürzt */
function transform(integrand: Term, target: Term, { x, nextVariable: u }: Context): Term | null {
    const derivative = simplify(differentiate(target));
    if (isZero(derivative)) return null;
    const ratio = simplify(quotient(integrand, derivative));
    const transformed = rewrite(ratio, target, u, x);
    if (transformed === null) return null;
    const simplified = simplify(transformed);
    return costOf(simplified) > 2 * costOf(integrand) + 6 ? null : simplified;
}

/** Eine neue Variable und der Integrand darin */
interface Change {
    readonly target: Term;
    readonly transformed: Term;
}

/** Statt u = √(x² + 1) wählt man u = x² + 1, wenn davon nur eine Potenz übrig bleibt. */
function toBase({ target, transformed }: Change, integrand: Term, context: Context): Change {
    const [base, exponent] = splitPower(target);
    if (!exponent.isConstant || base.isConstant || base.type === 'variable') {
        return { target, transformed };
    }
    const inBase = transform(integrand, base, context);
    const isPower = inBase !== null && splitPower(splitConstant(inBase)[1])[0].type === 'variable';
    return isPower ? { target: base, transformed: inBase } : { target, transformed };
}

/** f(g(x))·g′(x): Die innere Ableitung kürzt sich weg. */
export const byDerivativeDivides: Strategy = (integrand, context) => {
    const solve = ({ target, transformed }: Change): Integral | null =>
        solveIn('Substitution', integrand, target, transformed, context);
    const guessed: Change[] = [];
    for (const target of candidatesOf(integrand, context.x)) {
        const transformed = transform(integrand, target, context);
        if (transformed === null) continue;
        const change = toBase({ target, transformed }, integrand, context);
        // Mit u = e^(1/x) bliebe ∫ −1 du: Die Substitution setzte das Ergebnis schon voraus.
        if (change.transformed.isConstant) {
            guessed.push(change);
            continue;
        }
        const result = solve(change);
        if (result !== null) return result;
    }
    const [first] = guessed;
    return first === undefined ? null : solve(first);
};

/** (g(x))ⁿ mit einem Polynom g und natürlichem n */
interface PolynomialPower {
    readonly base: Term;
    readonly count: number;
}

function toPolynomialPower(factor: Term): PolynomialPower | null {
    const [base, exponent] = splitPower(factor);
    const isPower = isPolynomial(base) && isInteger(exponent) && exponent.value.n > 0n;
    return isPower ? { base, count: Number(exponent.value.n) } : null;
}

/**
 * r(x)·(g(x))ⁿ dx = q(u)·uⁿ du mit q = r/g′; `null`, wenn sich r/g′ nicht durch u ausdrücken lässt
 * oder q so viele Potenzen von u beisteuert, dass Ausmultiplizieren einfacher ist. Die Potenz selbst
 * bleibt dabei, wie sie ist: Schon (x² + 1)³⁰ hätte ausmultipliziert einunddreißig Summanden.
 */
function transformPower(
    integrand: Term,
    { base, count }: PolynomialPower,
    { x, nextVariable: u }: Context,
): Term | null {
    const whole = power(base, integer(count));
    const rest = simplify(quotient(quotient(integrand, whole), differentiate(base)));
    // (x + 1)³·(x² + 1) ist ausmultipliziert kürzer, (x + 1)²⁰·(x² + 1) nicht. Exponenten, die sich
    // nicht mehr ausmultiplizieren lassen, brauchen die Substitution immer.
    const isLong = (degree: number): boolean => 2 * degree >= count && isPolynomial(integrand);
    const [above, below] = [rest, base].map(toPolynomialDegree);
    if (above != null && below != null && isLong(above / below)) return null;
    const outer = rewrite(rest, base, u, x);
    const degree = outer === null ? null : toPolynomialDegree(outer);
    if (outer === null || degree === null || isLong(degree)) return null;
    return simplify(product(outer, power(u, integer(count))));
}

/** Produkte wie x·(x² + 1)²⁰ und x·(x + 1)²⁰, die ausmultipliziert unübersichtlich werden */
export const byPowerSubstitution: Strategy = (integrand, context) => {
    const factors = factorsOf(integrand).map(toPolynomialPower);
    if (factors.length < 2 || factors.includes(null)) return null;
    const powers = factors
        .filter((factor) => factor !== null)
        .filter(({ base, count }) => base.type === 'sum' && count > 1)
        .sort((a, b) => b.count - a.count);
    for (const factor of powers) {
        const transformed = transformPower(integrand, factor, context);
        if (transformed === null) continue;
        const result = solveIn('Substitution', integrand, factor.base, transformed, context);
        if (result !== null) return result;
    }
    return null;
};

/**
 * (x + 1)·ln(x + 1): Mit u = x + 1 bleibt ein Integral, das nur noch von u und ln(u) handelt. Bei
 * x·ln(x + 1)² erspart das eine Polynomdivision nach jeder partiellen Integration.
 */
export const byLogarithmShift: Strategy = (integrand, context) => {
    const { x, nextVariable: u } = context;
    const logarithm = subtermsOf(integrand).find((part) => isFunction(part, 'ln'));
    const inner = logarithm?.type === 'function' ? logarithm.argument : null;
    const linear = inner === null ? null : linearCoefficients(inner);
    if (inner?.type !== 'sum' || linear === null) return null;
    const zero = quotient(linear.offset, linear.slope);
    const visit = (part: Term): Term => {
        const own = part.type === 'sum' ? linearCoefficients(part) : null;
        // Auch 2x + 2 ist ein Vielfaches von x + 1.
        const isMultiple = own !== null && equals(quotient(own.offset, own.slope), zero);
        return isMultiple
            ? product(quotient(own.slope, linear.slope), u)
            : mapChildren(part, visit);
    };
    const isRepeated = factorsOf(integrand).some((factor) => {
        const [base, exponent] = splitPower(factor);
        return isFunction(base, 'ln') && isInteger(exponent) && exponent.value.n > 1n;
    });
    const outer = isRepeated ? rewrite(integrand, inner, u, x) : visit(integrand);
    if (outer === null || subtermsOf(outer).some((part) => equals(part, x))) return null;
    const transformed = simplify(product(reciprocal(linear.slope), outer));
    return isPowerTimesLogarithm(transformed, u)
        ? solveIn('Substitution', integrand, inner, transformed, context)
        : null;
};

/** p(u)·ln(u)ⁿ, wofür partielle Integration mit g′ = p(u) der übliche Weg ist */
function isPowerTimesLogarithm(term: Term, u: Term): boolean {
    let others: Term = ONE;
    for (const factor of factorsOf(term)) {
        const [base, exponent] = splitPower(factor);
        const isLogarithm = isFunction(base, 'ln') && isInteger(exponent) && !isNegative(exponent);
        if (!isLogarithm) others = product(others, factor);
    }
    const isPower = equals(splitPower(splitConstant(others)[1])[0], u);
    // Bei ln(x + 1)²/(x + 1) führt dagegen u = ln(x + 1) in einem Schritt zum Ziel.
    const isDerivative = product(others, u).isConstant;
    return (others.isConstant || isPower || isPolynomial(others)) && !isDerivative;
}

/** u = ln x, also x = eᵘ, und ebenso für die Arkusfunktionen */
export const byInverseFunction: Strategy = (integrand, context) => {
    const { x, nextVariable: u } = context;
    const target = subtermsOf(integrand).find(
        (part) =>
            isFunction(part, 'ln', 'asin', 'atan') && linearCoefficients(part.argument) !== null,
    );
    if (target?.type !== 'function') return null;
    const linear = linearCoefficients(target.argument);
    if (linear === null) return null;
    const { slope, offset } = linear;
    const outer = target.name === 'ln' ? exp(u) : call(target.name === 'asin' ? 'sin' : 'tan', u);
    const position = quotient(subtract(outer, offset), slope);
    const visit = (part: Term): Term => {
        if (equals(part, target)) return u;
        if (equals(part, target.argument)) return outer;
        return equals(part, x) ? position : mapChildren(part, visit);
    };
    const transformed = simplify(product(visit(integrand), differentiate(position)));
    return solveIn('Substitution', integrand, target, transformed, context);
};

/** Wurzeln aus einem linearen Term: u = (ax + b)^(1/n) macht alles gebrochen rational. */
export const byRootSubstitution: Strategy = (integrand, context) => {
    const { x, nextVariable: u } = context;
    let index = 1n;
    let radicand: Term | null = null;
    for (const part of subtermsOf(integrand)) {
        const [base, exponent] = splitPower(part);
        if (!isNumber(exponent) || isInteger(exponent) || base.isConstant) continue;
        if (radicand !== null && !equals(radicand, base)) return null;
        radicand = base;
        index = leastCommonMultiple(index, exponent.value.d);
    }
    const linear = radicand === null ? null : linearCoefficients(radicand);
    if (radicand === null || linear === null || index > 12n) return null;
    const base = radicand;
    const count = integer(index);
    const position = quotient(subtract(power(u, count), linear.offset), linear.slope);
    const visit = (part: Term): Term => {
        const [inner, exponent] = splitPower(part);
        if (equals(inner, base) && isNumber(exponent)) return power(u, product(exponent, count));
        return equals(part, x) ? position : mapChildren(part, visit);
    };
    const transformed = simplify(product(visit(integrand), differentiate(position)));
    const target = power(base, reciprocal(count));
    return solveIn('Substitution der Wurzel', integrand, target, transformed, context);
};
