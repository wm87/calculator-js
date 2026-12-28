import { differentiate } from '../differentiate.ts';
import { toPolynomialDegree } from '../polynomials.ts';
import { simplify } from '../simplify.ts';
import {
    factorsOf,
    hasSpecialFunction,
    isFunction,
    isInteger,
    isZero,
    negate,
    product,
    quotient,
    splitPower,
    sum,
    ZERO,
    type FunctionName,
    type Term,
} from '../term.ts';
import {
    equation,
    operator,
    reduced,
    solveSummand,
    symbol,
    writePartly,
    writeTerm,
    type Context,
    type Integral,
    type Strategy,
} from './common.ts';

/** Diese Funktionen werden durch Ableiten einfacher und deshalb als u gewählt. */
const PREFERRED: readonly FunctionName[] = [
    'ln',
    'asin',
    'acos',
    'atan',
    'erf',
    'erfi',
    'Si',
    'Ci',
    'Ei',
    'S',
    'C',
];

/** Höhere Grade bräuchten entsprechend viele Wiederholungen. */
const MAX_DEGREE = 4;

function isPreferred(factor: Term): boolean {
    const [base, exponent] = splitPower(factor);
    return isFunction(base, ...PREFERRED) && isInteger(exponent) && exponent.value.n > 0n;
}

/** ∫ u·g′ dx = u·g − ∫ u′·g dx mit u = Logarithmus, Arkus- oder Integralfunktion */
export const byParts: Strategy = (integrand, context) =>
    integrateByParts(integrand, factorsOf(integrand).filter(isPreferred), context);

/** Dasselbe mit u = Polynom, etwa für x/cos²(x) */
export const byPolynomialParts: Strategy = (integrand, context) =>
    integrateByParts(
        integrand,
        factorsOf(integrand).filter((factor) => {
            const degree = factor.isConstant ? null : toPolynomialDegree(factor);
            return degree !== null && degree <= MAX_DEGREE;
        }),
        context,
    );

function integrateByParts(
    integrand: Term,
    candidates: readonly Term[],
    { x, integrate }: Context,
): Integral | null {
    for (const u of candidates) {
        const slope = quotient(integrand, u);
        const g = integrate(slope);
        if (g === null || hasSpecialFunction(g.term)) continue;
        const primitive = simplify(g.term);
        const known = product(u, primitive);
        const remaining = negate(simplify(product(differentiate(u), primitive)));
        const rest = isZero(remaining)
            ? { term: ZERO, steps: [] }
            : solveSummand(remaining, integrate);
        if (rest === null) continue;
        const step = reduced(
            'Partielle Integration',
            integrand,
            x,
            () => (isZero(remaining) ? writeTerm(known) : writePartly(known, remaining, x)),
            operator('  mit  '),
            () => equation(symbol('g′'), writeTerm(slope)),
            operator(',  '),
            () => equation(symbol('g'), writeTerm(primitive)),
        );
        // Woher g kommt, zeigt der Rechenweg nur, wenn es mehr als ein Grundintegral war.
        const origin = g.steps.length > 1 ? g.steps : [];
        return { term: sum(known, rest.term), steps: [step, ...origin, ...rest.steps] };
    }
    return null;
}
