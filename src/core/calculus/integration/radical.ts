import { solve } from '../../matrix/elimination.ts';
import { RATIONALS } from '../../matrix/field.ts';
import { differentiate } from '../differentiate.ts';
import {
    coefficientsOf,
    fromCoefficients,
    fromPolynomial,
    toRationalPolynomial,
} from '../polynomials.ts';
import {
    call,
    constantValue,
    factorsOf,
    fraction,
    HALF,
    integer,
    isInteger,
    isNumber,
    isZero,
    negate,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    replace,
    splitPower,
    squareRoot,
    subtract,
    sum,
    TWO,
    ZERO,
    type Term,
} from '../term.ts';
import { solved, type Strategy } from './common.ts';

/** Quadratischer Radikand ax² + bx + c mit a ≠ 0 */
interface Quadratic {
    readonly term: Term;
    readonly a: Term;
    readonly b: Term;
    readonly c: Term;
    /** b² − 4ac */
    readonly discriminant: Term;
}

function toQuadratic(term: Term, x: Term): Quadratic | null {
    const coefficients = coefficientsOf(term);
    if (coefficients?.length !== 3) return null;
    const [c = ZERO, b = ZERO, a = ONE] = coefficients;
    const discriminant = subtract(power(b, TWO), product(integer(4), a, c));
    return { term: fromCoefficients(coefficients, x), a, b, c, discriminant };
}

/** ∫ dx/√Q */
function integrateInverseRoot({ term, a, b, discriminant }: Quadratic, x: Term): Term | null {
    if (constantValue(a) < 0) {
        if (constantValue(discriminant) <= 0) return null;
        const position = quotient(negate(sum(product(TWO, a, x), b)), squareRoot(discriminant));
        return product(reciprocal(squareRoot(negate(a))), call('asin', position));
    }
    const root = squareRoot(a);
    const inside = sum(x, quotient(b, product(TWO, a)), quotient(squareRoot(term), root));
    // Ohne reelle Nullstellen ist √Q/√a größer als |x + b/2a|, der Betrag also überflüssig.
    const isPositive = constantValue(discriminant) < 0;
    return product(reciprocal(root), call('ln', isPositive ? inside : call('abs', inside)));
}

/** ∫ dt/(tⁿ·√Q) für n ≥ 1 mit Q = At² + Bt + C, zurückgeführt auf n = 1 und n = 0 */
function integrateInversePower(q: Quadratic, n: number, t: Term): Term | null {
    if (n === 0) return integrateInverseRoot(q, t);
    if (isZero(q.c)) return null;
    const root = squareRoot(q.term);
    if (n === 1) {
        const numerator = sum(product(q.b, t), product(TWO, q.c));
        if (constantValue(q.c) > 0) {
            const height = squareRoot(q.c);
            const inside = quotient(sum(product(TWO, height, root), numerator), t);
            return negate(quotient(call('ln', call('abs', inside)), height));
        }
        if (constantValue(q.discriminant) <= 0) return null;
        return quotient(
            call('asin', quotient(numerator, product(call('abs', t), squareRoot(q.discriminant)))),
            squareRoot(negate(q.c)),
        );
    }
    const lower = integrateInversePower(q, n - 1, t);
    const lowest = n === 2 ? ZERO : integrateInversePower(q, n - 2, t);
    if (lower === null || lowest === null) return null;
    return quotient(
        sum(
            product(integer(2 - n), q.a, lowest),
            product(subtract(fraction(3, 2), integer(n)), q.b, lower),
            negate(product(root, power(t, integer(1 - n)))),
        ),
        product(integer(n - 1), q.c),
    );
}

/** ∫ N/√Q dx = S·√Q + λ·∫ dx/√Q mit einem Polynom S; Koeffizientenvergleich von oben */
function integratePolynomialOverRoot(numerator: Term, q: Quadratic, x: Term): Term | null {
    let remainder = numerator;
    const solution: Term[] = [];
    for (;;) {
        const coefficients = coefficientsOf(remainder) ?? [];
        const degree = coefficients.length - 2;
        if (degree < 0) break;
        const term = product(
            coefficients.at(-1) ?? ZERO,
            reciprocal(product(integer(degree + 1), q.a)),
            power(x, integer(degree)),
        );
        solution.push(term);
        const effect = sum(
            product(differentiate(term), q.term),
            product(HALF, term, differentiate(q.term)),
        );
        remainder = fromCoefficients(coefficientsOf(subtract(remainder, effect)) ?? [], x);
    }
    const rest = isZero(remainder) ? ZERO : integrateInverseRoot(q, x);
    if (rest === null) return null;
    return sum(product(sum(...solution), squareRoot(q.term)), product(remainder, rest));
}

/** ∫ P/Q^(m + ½) dx = T/Q^(m − ½) + λ·∫ dx/√Q, als lineares Gleichungssystem für T und λ */
function integrateOverRootPower(numerator: Term, q: Quadratic, m: number, x: Term): Term | null {
    const target = toRationalPolynomial(numerator);
    if (target === null || toRationalPolynomial(q.term) === null) return null;
    const degree = Math.max(target.length, 2 * m - 1);
    const slope = differentiate(q.term);
    const columns = Array.from({ length: degree + 1 }, (_, index) => {
        const term = power(x, integer(index));
        return toRationalPolynomial(
            subtract(
                product(differentiate(index === 0 ? ONE : term), q.term),
                product(fraction(2 * m - 1, 2), index === 0 ? ONE : term, slope),
            ),
        );
    });
    columns.push(toRationalPolynomial(power(q.term, integer(m))));
    const height = Math.max(target.length, ...columns.map((column) => column?.length ?? 0));
    const matrix = Array.from({ length: height }, (_, row) =>
        columns.map((column) => column?.[row] ?? RATIONALS.zero),
    );
    const right = Array.from({ length: height }, (_, row) => [target[row] ?? RATIONALS.zero]);
    const solution = solve(RATIONALS, matrix, right).particular;
    if (solution === null) return null;
    const values = solution.map(([value]) => value ?? RATIONALS.zero);
    const factor = values.at(-1) ?? RATIONALS.zero;
    const rest = factor.n === 0n ? ZERO : integrateInverseRoot(q, x);
    if (rest === null) return null;
    return sum(
        product(fromPolynomial(values.slice(0, -1), x), power(q.term, fraction(1 - 2 * m, 2))),
        product(fromPolynomial([factor], x), rest),
    );
}

/** Polynome und Potenzen von 1/(x − p), multipliziert mit einer Wurzel aus einem quadratischen Term */
export const byQuadraticRadical: Strategy = (integrand, { x }) => {
    const roots = factorsOf(integrand).filter((factor) => {
        const exponent = splitPower(factor)[1];
        return !factor.isConstant && isNumber(exponent) && exponent.value.d === 2n;
    });
    const [root] = roots;
    if (root === undefined || roots.length > 1) return null;
    const [radicand, exponent] = splitPower(root);
    const q = toQuadratic(radicand, x);
    if (q === null || !isNumber(exponent)) return null;
    const rest = quotient(integrand, root);
    const k = Number(exponent.value.n);

    const finish = (result: Term | null) =>
        result === null
            ? null
            : solved('Wurzel aus einem quadratischen Term', integrand, x, result);
    if (coefficientsOf(rest) !== null) {
        return finish(
            k >= -1
                ? integratePolynomialOverRoot(
                      product(rest, power(q.term, integer((k + 1) / 2))),
                      q,
                      x,
                  )
                : integrateOverRootPower(rest, q, (-k - 1) / 2, x),
        );
    }

    // Übrig bleibt P(x)/(x − p)ⁿ; mit t = x − p wird daraus eine Summe von Potenzen von t.
    const below = factorsOf(rest).filter((factor) => {
        const power = splitPower(factor)[1];
        return isInteger(power) && power.value.n < 0n;
    });
    const [pole] = below;
    if (pole === undefined || below.length > 1 || k < -1) return null;
    const [base, order] = splitPower(pole);
    const linear = coefficientsOf(base);
    const [offset = ZERO, slope = ONE] = linear ?? [];
    if (linear?.length !== 2 || !isInteger(order)) return null;
    const p = negate(quotient(offset, slope));
    const shifted = toQuadratic(replace(q.term, x, sum(x, p)), x);
    if (shifted === null) return null;
    const n = Number(-order.value.n);
    const numerator = coefficientsOf(
        product(
            power(slope, integer(-n)),
            replace(
                product(quotient(rest, pole), power(q.term, integer((k + 1) / 2))),
                x,
                sum(x, p),
            ),
        ),
    );
    if (numerator === null) return null;
    const high = fromCoefficients(numerator.slice(n), x);
    const terms: (Term | null)[] = [
        isZero(high) ? ZERO : integratePolynomialOverRoot(high, shifted, x),
        ...numerator.slice(0, n).map((value, degree) => {
            if (isZero(value)) return ZERO;
            const part = integrateInversePower(shifted, n - degree, x);
            return part === null ? null : product(value, part);
        }),
    ];
    const known = terms.filter((term) => term !== null);
    if (known.length < terms.length) return null;
    return finish(replace(sum(...known), x, subtract(x, p)));
};
