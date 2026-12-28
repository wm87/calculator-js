import { provenSign } from '../identity.ts';
import { undecidable } from '../precise.ts';
import {
    call,
    fraction,
    HALF,
    integer,
    isNumber,
    isZero,
    negate,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    squareRoot,
    subtract,
    sum,
    TWO,
    ZERO,
    type Term,
} from '../term.ts';
import { spendOnStage } from './common.ts';

const FOUR = integer(4);
/**
 * Enthält D eine Wurzel oder π, bleiben die Stufen als Klammern ineinander stehen. So tief geschachtelt
 * lässt sich die Summe nicht mehr in vertretbarer Zeit vereinfachen.
 */
const MAX_NESTED = 30;

export const logarithmOfAbsolute = (u: Term): Term => call('ln', call('abs', u));

/** ∫ dx/Q mit der Ableitung Q′ und der Diskriminante D = 4c − b² ≠ 0 */
function integrateSimpleInverse(slope: Term, discriminant: Term, sign: -1 | 1): Term {
    if (sign > 0) {
        const root = squareRoot(discriminant);
        return product(TWO, reciprocal(root), call('atan', quotient(slope, root)));
    }
    const root = squareRoot(negate(discriminant));
    return product(
        reciprocal(root),
        logarithmOfAbsolute(quotient(subtract(slope, root), sum(slope, root))),
    );
}

/**
 * ∫ dx/Qⁿ mit Q = x² + bx + c und D = 4c − b², zurückgeführt bis n = 1:
 * (j − 1)·D·∫ dx/Qʲ = Q′/Qʲ⁻¹ + (4j − 6)·∫ dx/Qʲ⁻¹
 */
function integrateInverseQuadratic(b: Term, c: Term, exponent: number, x: Term): Term {
    const quadratic = sum(power(x, TWO), product(b, x), c);
    const slope = sum(product(TWO, x), b);
    const discriminant = subtract(product(FOUR, c), power(b, TWO));
    const sign = provenSign(discriminant);
    if (sign === null) throw undecidable();
    if (sign === 0) {
        // Der Nenner ist (x + b/2)²ʲ.
        const order = 2 * exponent - 1;
        return product(fraction(-1, order), power(product(HALF, slope), integer(-order)));
    }
    const last = integrateSimpleInverse(slope, discriminant, sign);
    const known = (j: number): Term => product(slope, power(quadratic, integer(1 - j)));
    if (!isNumber(discriminant) && exponent <= MAX_NESTED) {
        let result = last;
        for (let j = 2; j <= exponent; j += 1) {
            const factor = reciprocal(product(integer(j - 1), discriminant));
            result = sum(product(factor, known(j)), product(factor, integer(4 * j - 6), result));
        }
        return result;
    }
    // Die Summe entsteht erst am Schluss: Auf jeder Stufe neu gebildet kostete sie n² lange Brüche.
    const terms: Term[] = [];
    let share: Term = ONE;
    for (let j = exponent; j > 1; j -= 1) {
        const factor = quotient(share, product(integer(j - 1), discriminant));
        terms.push(product(factor, known(j)));
        share = product(factor, integer(4 * j - 6));
        spendOnStage(share);
    }
    return sum(...terms, product(share, last));
}

/** ∫ (Bx + C)/(x² + bx + c)ʲ dx */
export function integrateOverQuadratic(
    [constant, linear]: readonly [Term, Term],
    [c, b]: readonly [Term, Term],
    exponent: number,
    x: Term,
): Term {
    const quadratic = sum(power(x, TWO), product(b, x), c);
    const half = product(HALF, linear);
    const fromSlope =
        exponent === 1
            ? product(half, logarithmOfAbsolute(quadratic))
            : product(half, fraction(-1, exponent - 1), power(quadratic, integer(1 - exponent)));
    const rest = subtract(constant, product(half, b));
    if (isZero(rest)) return fromSlope;
    return sum(fromSlope, product(rest, integrateInverseQuadratic(b, c, exponent, x)));
}

/** Nenner x⁴ + px² + q ohne rationalen Teiler: reelle Zerlegung in zwei quadratische Faktoren */
export function integrateOverBiquadratic(
    numerator: readonly Term[],
    [q, p]: readonly [Term, Term],
    x: Term,
): Term {
    const [n0 = ZERO, n1 = ZERO, n2 = ZERO, n3 = ZERO] = numerator;
    const discriminant = subtract(power(p, TWO), product(FOUR, q));
    // Der ungerade Anteil ist nach u = x² ein quadratischer Nenner.
    const square = power(x, TWO);
    const odd = product(HALF, integrateOverQuadratic([n1, n3], [q, p], 1, square));
    if (provenSign(discriminant) !== -1) {
        const root = squareRoot(discriminant);
        const [y1, y2] = [root, negate(root)].map((part) => product(HALF, subtract(part, p)));
        if (y1 === undefined || y2 === undefined) return odd;
        const share = (y: Term, sign: Term): Term =>
            product(sign, sum(product(n2, y), n0), reciprocal(root));
        return sum(
            odd,
            integrateOverQuadratic([share(y1, ONE), ZERO], [negate(y1), ZERO], 1, x),
            integrateOverQuadratic([share(y2, integer(-1)), ZERO], [negate(y2), ZERO], 1, x),
        );
    }
    // x⁴ + px² + q = (x² + cx + s)(x² − cx + s) mit s = √q und c = √(2s − p)
    const s = squareRoot(q);
    const c = squareRoot(subtract(product(TWO, s), p));
    const constant = quotient(n0, product(TWO, s));
    const linear = quotient(subtract(product(TWO, constant), n2), product(TWO, c));
    return sum(
        odd,
        integrateOverQuadratic([constant, linear], [s, c], 1, x),
        integrateOverQuadratic([constant, negate(linear)], [s, negate(c)], 1, x),
    );
}
