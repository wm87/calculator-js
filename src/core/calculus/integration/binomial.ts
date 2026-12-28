import { add, multiply, rational, toNumber, type Rational } from '../../exact/rational.ts';
import { certainSign } from '../precise.ts';
import { simplify } from '../simplify.ts';
import {
    equals,
    factorsOf,
    integer,
    isNumber,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    splitConstant,
    splitPower,
    subtract,
    sum,
    termsOf,
    type Term,
} from '../term.ts';
import { operator, reduced, writeAssignment, writeIntegral, type Strategy } from './common.ts';

/** xᵐ·(a + b·xⁿ)ᵖ mit rationalen Exponenten */
interface Binomial {
    readonly m: Rational;
    readonly n: Rational;
    readonly p: Rational;
    readonly a: Term;
    readonly b: Term;
}

const isWhole = ({ d }: Rational): boolean => d === 1n;

/** Exponent von x, falls der Term eine reine Potenz von x ist */
function exponentOfVariable(term: Term, x: Term): Rational | null {
    const [base, exponent] = splitPower(term);
    return equals(base, x) && isNumber(exponent) ? exponent.value : null;
}

function matchBinomial(integrand: Term, x: Term): Binomial | null {
    let m: Rational = rational(0n);
    let found: Omit<Binomial, 'm'> | null = null;
    for (const factor of factorsOf(integrand)) {
        const own = exponentOfVariable(factor, x);
        if (own !== null) {
            m = add(m, own);
            continue;
        }
        const [base, exponent] = splitPower(factor);
        const terms = termsOf(base);
        if (found !== null || !isNumber(exponent) || terms.length !== 2) return null;
        const [variable, constant] = terms;
        if (variable === undefined || constant?.isConstant !== true) return null;
        const [b, rest] = splitConstant(variable);
        const n = exponentOfVariable(rest, x);
        if (n === null) return null;
        found = { n, p: exponent.value, a: constant, b };
    }
    return found === null ? null : { m, ...found };
}

/**
 * Satz von Tschebyscheff: ∫ xᵐ(a + bxⁿ)ᵖ dx ist genau dann elementar, wenn p, (m+1)/n oder
 * p + (m+1)/n eine ganze Zahl ist. Die beiden letzten Fälle löst eine Substitution, die alles
 * gebrochen rational macht; sonst steht fest, dass es keine elementare Stammfunktion gibt.
 */
export const byChebyshev: Strategy = (integrand, context) => {
    const { x, nextVariable: u, report, substitute } = context;
    const match = matchBinomial(integrand, x);
    if (match === null || isWhole(match.p)) return null;
    const { m, n, p, a, b } = match;
    const s = multiply(add(m, rational(1n)), rational(n.d, n.n));
    const total = add(s, p);
    if (!isWhole(s) && !isWhole(total)) {
        // Verschwindet a oder b in Wahrheit, bleibt eine Potenz von x übrig.
        if ([a, b].every((value) => (certainSign(value) ?? 0) !== 0)) report('chebyshev');
        return null;
    }
    const q = integer(p.d);
    const uToQ = power(u, q);
    const inner = sum(product(b, power(x, number(n))), a);
    // Fall 1: u^q = a + bxⁿ, Fall 2: u^q = b + a·x⁻ⁿ
    const isFirst = isWhole(s);
    // Als (a + bxⁿ)^(1/q)/x^(n/q) geschrieben gilt der zweite Fall auch für negative x.
    const root = power(inner, reciprocal(q));
    const target = isFirst ? root : quotient(root, power(x, quotient(number(n), q)));
    const powerOfX = isFirst ? quotient(subtract(uToQ, a), b) : quotient(a, subtract(uToQ, b));
    // d(xⁿ)/du, denn xᵐ dx = (1/n)·(xⁿ)^(s−1) d(xⁿ)
    const change = isFirst
        ? quotient(product(q, power(u, subtract(q, ONE))), b)
        : product(
              integer(-1),
              a,
              q,
              power(u, subtract(q, ONE)),
              power(subtract(uToQ, b), integer(-2)),
          );
    const exponent = isFirst ? add(s, rational(-1n)) : add(total, rational(-1n));
    const transformed = simplify(
        product(
            number(rational(n.d, n.n)),
            power(powerOfX, number(exponent)),
            power(u, integer(p.n)),
            change,
        ),
    );
    if (Math.abs(toNumber(exponent)) > 12) return null;
    return substitute(integrand, target, (context) => {
        const result = context.integrate(transformed);
        if (result === null) return null;
        const step = reduced(
            'Substitution nach Tschebyscheff',
            integrand,
            x,
            writeIntegral(transformed, context.x),
            operator('  mit  '),
            writeAssignment(context.x, target),
        );
        return { term: result.term, steps: [step, ...result.steps] };
    });
};
