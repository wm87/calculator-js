import { differentiate } from '../differentiate.ts';
import { toPolynomialDegree } from '../polynomials.ts';
import { simplify } from '../simplify.ts';
import {
    factorsOf,
    hasSpecialFunction,
    isFunction,
    isInteger,
    isZero,
    product,
    quotient,
    splitPower,
    subtract,
    type FunctionName,
    type Term,
} from '../term.ts';
import {
    operator,
    reduced,
    writeIntegral,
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

/** ∫ u·v′ dx = u·v − ∫ u′·v dx mit u = Logarithmus, Arkus- oder Integralfunktion */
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
        const inner = quotient(integrand, u);
        const v = integrate(inner);
        if (v === null || hasSpecialFunction(v.term)) continue;
        const primitive = simplify(v.term);
        const remaining = simplify(product(differentiate(u), primitive));
        const rest = isZero(remaining) ? { term: remaining, steps: [] } : integrate(remaining);
        if (rest === null) continue;
        const step = reduced(
            'Partielle Integration',
            integrand,
            x,
            writeTerm(product(u, primitive)),
            operator(' − '),
            writeIntegral(remaining, x),
        );
        return {
            term: subtract(product(u, primitive), rest.term),
            steps: [step, ...rest.steps],
        };
    }
    return null;
}
