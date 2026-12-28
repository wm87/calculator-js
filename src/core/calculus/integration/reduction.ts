import { linearCoefficients } from '../polynomials.ts';
import {
    call,
    factorsOf,
    fraction,
    integer,
    isInteger,
    ONE,
    power,
    product,
    quotient,
    splitPower,
    sum,
    type FunctionName,
    type Term,
} from '../term.ts';
import {
    reduced,
    solveSummand,
    writePartly,
    type Context,
    type Integral,
    type Strategy,
} from './common.ts';

/**
 * Potenzen von Winkel- und Hyperbelfunktionen mit linearem Argument ax + b, die eine
 * Reduktionsformel auf den um 2 kleineren Exponenten zurückführt. So bleiben Weg und Ergebnis bei
 * den Funktionen, die im Integranden stehen.
 */

/** Darüber werden es zu viele Zeilen. */
const MAX_EXPONENT = 16;

/** ∫ f dx = F₁ + ∫ r dx */
function reduceTo(
    integrand: Term,
    known: Term,
    remaining: Term,
    { x, integrate }: Context,
): Integral | null {
    const rest = solveSummand(remaining, integrate);
    if (rest === null) return null;
    const step = reduced('Reduktionsformel', integrand, x, writePartly(known, remaining, x));
    return { term: sum(known, rest.term), steps: [step, ...rest.steps] };
}

/** qⁿ mit q = f(u)/g(u); eine der beiden Funktionen darf fehlen. */
interface Quotient {
    readonly names: string;
    readonly q: Term;
    readonly argument: Term;
    readonly count: number;
}

function matchQuotient(integrand: Term): Quotient | null {
    let [above, below, argument]: [Term | null, Term | null, Term | null] = [null, null, null];
    let count = 0;
    for (const factor of factorsOf(integrand)) {
        const [base, exponent] = splitPower(factor);
        if (base.type !== 'function' || !isInteger(exponent)) return null;
        const size = Math.abs(Number(exponent.value.n));
        const isOther = argument !== null && (argument.key !== base.argument.key || size !== count);
        const isAbove = exponent.value.n > 0n;
        if (isOther || (isAbove ? above : below) !== null) return null;
        if (isAbove) above = base;
        else below = base;
        [argument, count] = [base.argument, size];
    }
    if (argument === null) return null;
    const nameOf = (part: Term | null): string => (part?.type === 'function' ? part.name : '1');
    return {
        names: `${nameOf(above)}/${nameOf(below)}`,
        q: quotient(above ?? ONE, below ?? ONE),
        argument,
        count,
    };
}

/** Tangens und Kotangens, auch die hyperbolischen, erfüllen q′ = α + β·q². */
const TANGENTS: Readonly<Partial<Record<string, readonly [alpha: -1 | 1, beta: -1 | 1]>>> = {
    'tan/1': [1, 1],
    'sin/cos': [1, 1],
    '1/tan': [-1, -1],
    'cos/sin': [-1, -1],
    'tanh/1': [1, -1],
    'sinh/cosh': [1, -1],
    '1/tanh': [1, -1],
    'cosh/sinh': [1, -1],
};

/** g = f′ bis aufs Vorzeichen und die Vorzeichen in (n − 1)·∫ f⁻ⁿ = σ·g/fⁿ⁻¹ + τ·(n − 2)·∫ f²⁻ⁿ */
const SECANTS: Readonly<
    Partial<Record<string, readonly [name: FunctionName, sigma: -1 | 1, tau: -1 | 1]>>
> = {
    '1/cos': ['sin', 1, 1],
    '1/sin': ['cos', -1, 1],
    '1/cosh': ['sinh', 1, 1],
    '1/sinh': ['cosh', -1, -1],
};

/** ∫ tanⁿ, ∫ tanhⁿ und die Kehrwerte; ebenso 1/sinⁿ, 1/cosⁿ, 1/sinhⁿ und 1/coshⁿ ab n = 3 */
export const byReduction: Strategy = (integrand, context) => {
    const match = matchQuotient(integrand);
    if (match === null || match.count < 2 || match.count > MAX_EXPONENT) return null;
    const { names, q, argument, count } = match;
    const linear = linearCoefficients(argument);
    if (linear === null) return null;
    const lowered = power(q, integer(count - 1));
    const known = quotient(lowered, product(integer(count - 1), linear.slope));
    const rest = power(q, integer(count - 2));

    const tangent = TANGENTS[names];
    if (tangent !== undefined) {
        const [alpha, beta] = tangent;
        const remaining = product(integer(-alpha * beta), rest);
        return reduceTo(integrand, product(integer(beta), known), remaining, context);
    }
    const secant = SECANTS[names];
    // Gerade Potenzen von 1/cos und 1/sin löst u = tan x mit einem Polynom.
    const isEasier = names === '1/cos' || names === '1/sin' ? count % 2 === 0 : count === 2;
    if (secant === undefined || isEasier) return null;
    const [name, sigma, tau] = secant;
    const remaining = product(fraction(tau * (count - 2), count - 1), rest);
    const first = product(integer(sigma), call(name, argument), known);
    return reduceTo(integrand, first, remaining, context);
};
