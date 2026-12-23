import {
    greatestCommonDivisor,
    leastCommonMultiple,
    rational,
    type Rational,
} from '../../exact/rational.ts';
import { CalculatorError } from '../../errors.ts';
import { differentiate } from '../differentiate.ts';
import { coefficientsOf, fromCoefficients, linearCoefficients } from '../polynomials.ts';
import { costOf, simplify } from '../simplify.ts';
import {
    call,
    equals,
    exp,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNumber,
    isZero,
    mapChildren,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    replace,
    splitCoefficient,
    splitPower,
    subtermsOf,
    subtract,
    sum,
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

/** Schreibt ein Polynom als Polynom in g, etwa x⁴ + x² + 1 als u² − u + 1 mit u = x² + 1. */
function composePolynomial(
    coefficients: readonly Term[],
    inner: readonly Term[],
    u: Term,
    x: Term,
): Term | null {
    if (coefficients.length < inner.length) {
        return coefficients.length <= 1 ? (coefficients[0] ?? ZERO) : null;
    }
    // Wiederholte Division durch g; jeder Rest muss konstant sein.
    const lead = inner.at(-1) ?? ONE;
    let rest = coefficients;
    let whole: Term = ZERO;
    while (rest.length >= inner.length) {
        const degree = rest.length - inner.length;
        const factor = quotient(rest.at(-1) ?? ZERO, lead);
        const term = product(factor, power(x, integer(degree)));
        whole = sum(whole, degree === 0 ? factor : term);
        const next = subtract(
            fromCoefficients(rest, x),
            product(degree === 0 ? factor : term, fromCoefficients(inner, x)),
        );
        rest = coefficientsOf(next) ?? [];
    }
    if (rest.length > 1) return null;
    const outer = composePolynomial(coefficientsOf(whole) ?? [], inner, u, x);
    return outer === null ? null : sum(product(outer, u), rest[0] ?? ZERO);
}

/** Drückt den Term ganz durch u = g(x) aus oder liefert `null`. */
function rewrite(term: Term, target: Term, u: Term, x: Term): Term | null {
    const [targetBase, targetExponent] = splitPower(target);
    const inner = coefficientsOf(target);
    const visit = (part: Term): Term => {
        if (equals(part, target)) return u;
        if (part.isConstant) return part;
        if (part.type === 'variable') {
            const linear = inner === null ? null : composePolynomial([ZERO, ONE], inner, u, x);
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
        const coefficients = inner === null ? null : coefficientsOf(part);
        if (coefficients !== null && inner !== null) {
            const composed = composePolynomial(coefficients, inner, u, x);
            if (composed !== null) return composed;
        }
        return mapChildren(part, visit);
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
        .sort((a, b) => costOf(b) - costOf(a));
}

function solveIn(
    rule: string,
    integrand: Term,
    target: Term,
    transformed: Term,
    { x, substitute }: Context,
): Integral | null {
    return substitute(target, (inner) => {
        const result = inner.integrate(transformed);
        if (result === null) return null;
        const step = reduced(
            rule,
            integrand,
            x,
            writeIntegral(transformed, inner.x),
            operator('  mit  '),
            writeAssignment(inner.x, target),
        );
        return { term: result.term, steps: [step, ...result.steps] };
    });
}

/** f(g(x))·g′(x): Die innere Ableitung kürzt sich weg. */
export const byDerivativeDivides: Strategy = (integrand, context) => {
    const { x, nextVariable: u } = context;
    for (const target of candidatesOf(integrand, x)) {
        const derivative = simplify(differentiate(target));
        if (isZero(derivative)) continue;
        const ratio = simplify(quotient(integrand, derivative));
        const transformed = rewrite(ratio, target, u, x);
        if (transformed === null) continue;
        const simplified = simplify(transformed);
        if (costOf(simplified) > 2 * costOf(integrand) + 6) continue;
        const result = solveIn('Substitution', integrand, target, simplified, context);
        if (result !== null) return result;
    }
    return null;
};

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

/**
 * Funktionen von |ax + b|, etwa e^(−|x|): Mit G′ = g ist sgn(x)·(G(|x|) − G(0)) eine
 * Stammfunktion von g(|x|), die auch bei 0 stetig ist.
 */
export const byAbsoluteValue: Strategy = (integrand, context) => {
    const { x, nextVariable: u, substitute } = context;
    const target = subtermsOf(integrand).find((part) => isFunction(part, 'abs'));
    const linear = target?.type === 'function' ? linearCoefficients(target.argument) : null;
    if (target?.type !== 'function' || linear === null) return null;
    const outer = replace(integrand, target, u);
    if (subtermsOf(outer).some((part) => equals(part, x))) return null;
    const { argument } = target;
    return substitute(target, (inner) => {
        const result = inner.integrate(outer);
        if (result === null) return null;
        const start = valueAtZero(result.term, u);
        const sign = quotient(argument, u);
        const step = reduced(
            'Fallunterscheidung nach dem Vorzeichen',
            integrand,
            x,
            writeIntegral(outer, u),
            operator('  mit  '),
            writeAssignment(u, target),
        );
        return {
            term: product(reciprocal(linear.slope), sign, subtract(result.term, start)),
            steps: [step, ...result.steps],
        };
    });
};

/** G(0), falls G dort definiert ist, sonst 0 */
function valueAtZero(term: Term, u: Term): Term {
    try {
        return replace(term, u, ZERO);
    } catch (error) {
        if (error instanceof CalculatorError) return ZERO;
        throw error;
    }
}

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
