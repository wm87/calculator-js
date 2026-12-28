import { provenSign } from '../identity.ts';
import { coefficientsOf, linearCoefficients } from '../polynomials.ts';
import { simplify } from '../simplify.ts';
import {
    call,
    expand,
    factorsOf,
    HALF,
    integer,
    isFunction,
    isInteger,
    isNumber,
    isOne,
    isZero,
    negate,
    ONE,
    power,
    product,
    quotient,
    replace,
    splitConstant,
    splitPower,
    subtract,
    sum,
    termsOf,
    TWO,
    ZERO,
    type Term,
} from '../term.ts';

/**
 * Nach einer Substitution t = tan θ springt die Stammfunktion an den Polen des Tangens, obwohl der
 * Integrand dort stetig ist. Diese Umformungen beseitigen die Sprünge.
 */
interface Angle {
    readonly t: Term;
    readonly theta: Term;
}

/** arctan(pt + q) = θ + arctan(…) mit einem Nenner, der für q² < 4p nie null wird */
function smoothArctangent(argument: Term, { t, theta }: Angle): Term | null {
    const linear = linearCoefficients(argument);
    if (linear === null) return null;
    const { slope: p, offset: q } = linear;
    const sign = provenSign(p);
    if (sign === -1) {
        const mirrored = smoothArctangent(negate(argument), { t, theta });
        return mirrored === null ? null : negate(mirrored);
    }
    const gap = subtract(power(q, TWO), product(integer(4), p));
    if (sign !== 1 || provenSign(gap) !== -1) return null;
    const double = product(TWO, theta);
    const [s, c] = [call('sin', double), call('cos', double)];
    if (isZero(q)) {
        const square = power(p, TWO);
        if (isOne(p)) return theta;
        const shift = quotient(sum(square, ONE, product(TWO, p)), subtract(ONE, square));
        return subtract(theta, call('atan', quotient(s, sum(c, expand(shift)))));
    }
    const numerator = sum(product(subtract(p, ONE), s), product(q, sum(ONE, c)));
    const denominator = sum(p, ONE, product(subtract(ONE, p), c), product(q, s));
    return sum(theta, call('atan', quotient(simplify(numerator), simplify(denominator))));
}

/** P(tan θ)·cosⁿ θ als Polynom in sin θ und cos θ, bei Grad 2 mit dem doppelten Winkel */
function homogenize(polynomial: readonly Term[], { theta }: Angle): Term {
    const [constant = ZERO, linear = ZERO, square = ZERO] = polynomial;
    if (polynomial.length === 3) {
        const double = product(TWO, theta);
        return simplify(
            product(
                HALF,
                sum(
                    constant,
                    square,
                    product(subtract(constant, square), call('cos', double)),
                    product(linear, call('sin', double)),
                ),
            ),
        );
    }
    const degree = polynomial.length - 1;
    const part = (name: 'cos' | 'sin', exponent: number): Term =>
        exponent === 0 ? ONE : power(call(name, theta), integer(exponent));
    return simplify(
        sum(
            ...polynomial.map((value, index) =>
                product(value, part('sin', index), part('cos', degree - index)),
            ),
        ),
    );
}

function smoothLogarithm(argument: Term, angle: Angle): Term | null {
    const inner = isFunction(argument, 'abs') ? argument.argument : argument;
    const cosine = call('ln', call('abs', call('cos', angle.theta)));
    const terms: Term[] = [];
    for (const factor of factorsOf(inner)) {
        const [base, exponent] = splitPower(factor);
        const polynomial = coefficientsOf(base);
        if (polynomial === null || !isInteger(exponent)) return null;
        terms.push(
            product(exponent, call('ln', call('abs', homogenize(polynomial, angle)))),
            product(exponent, integer(1 - polynomial.length), cosine),
        );
    }
    return sum(...terms);
}

/** Gebrochen rationale Summanden: Jeder Faktor wird für sich mit cos θ erweitert. */
function smoothRational(term: Term, angle: Angle): Term | null {
    const factors: Term[] = [];
    for (const factor of factorsOf(term)) {
        const [base, exponent] = splitPower(factor);
        const polynomial = coefficientsOf(base);
        if (polynomial === null || !isNumber(exponent)) return null;
        factors.push(
            power(homogenize(polynomial, angle), exponent),
            power(call('cos', angle.theta), product(integer(1 - polynomial.length), exponent)),
        );
    }
    return simplify(product(...factors));
}

/** Schreibt eine Stammfunktion in t = tan θ so in θ um, dass sie möglichst nicht springt. */
export function smoothTangents(antiderivative: Term, t: Term, theta: Term): Term {
    const angle: Angle = { t, theta };
    return sum(
        ...termsOf(antiderivative).map((term) => {
            const [constant, rest] = splitConstant(term);
            if (rest.isConstant) return term;
            const smooth = isFunction(rest, 'atan')
                ? smoothArctangent(rest.argument, angle)
                : isFunction(rest, 'ln')
                  ? smoothLogarithm(rest.argument, angle)
                  : smoothRational(rest, angle);
            return product(constant, smooth ?? replace(rest, t, call('tan', theta)));
        }),
    );
}
