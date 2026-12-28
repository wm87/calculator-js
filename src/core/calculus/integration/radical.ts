import { solve } from '../../matrix/elimination.ts';
import { RATIONALS } from '../../matrix/field.ts';
import { differentiate } from '../differentiate.ts';
import { provenSign } from '../identity.ts';
import {
    coefficientsOf,
    fromCoefficients,
    fromPolynomial,
    toRationalPolynomial,
} from '../polynomials.ts';
import {
    call,
    equals,
    expand,
    factorsOf,
    fraction,
    HALF,
    integer,
    isInteger,
    isNumber,
    isZero,
    mapChildren,
    negate,
    number,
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
import {
    reduced,
    solved,
    solveSummand,
    spendOnStage,
    visibleCoefficients,
    writeIntegral,
    writePartly,
    type Integral,
    type Strategy,
} from './common.ts';

/**
 * Enthält der Radikand eine Wurzel oder π, bleiben die Stufen der Reduktionsformel als Klammern
 * ineinander stehen, und jede steckt in den beiden nächsten. Höher geht es nur mit einer flachen Summe.
 */
const MAX_NESTED = 10;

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
    const coefficients = visibleCoefficients(term);
    if (coefficients?.length !== 3) return null;
    const [c = ZERO, b = ZERO, a = ONE] = coefficients;
    const discriminant = subtract(power(b, TWO), product(integer(4), a, c));
    return { term: fromCoefficients(coefficients, x), a, b, c, discriminant };
}

/** ∫ dx/√Q, wenn Q kein Quadrat ist */
function integrateInverseRoot({ term, a, b, discriminant }: Quadratic, x: Term): Term | null {
    const sign = provenSign(discriminant);
    if (sign === null || sign === 0) return null;
    if (provenSign(a) === -1) {
        if (sign !== 1) return null;
        const position = quotient(negate(sum(product(TWO, a, x), b)), squareRoot(discriminant));
        return product(reciprocal(squareRoot(negate(a))), call('asin', position));
    }
    const root = squareRoot(a);
    const inside = sum(x, quotient(b, product(TWO, a)), quotient(squareRoot(term), root));
    // Ohne reelle Nullstellen ist √Q/√a größer als |x + b/2a|, der Betrag also überflüssig.
    return product(reciprocal(root), call('ln', sign < 0 ? inside : call('abs', inside)));
}

/** ∫ dt/(t·√Q) mit Q = At² + Bt + C ohne doppelte Nullstelle */
function integrateInverseFirst(q: Quadratic, t: Term): Term | null {
    const [sign, kind] = [provenSign(q.c), provenSign(q.discriminant)];
    if (sign === null || sign === 0 || kind === null || kind === 0) return null;
    const numerator = sum(product(q.b, t), product(TWO, q.c));
    if (sign > 0) {
        const height = squareRoot(q.c);
        const inside = quotient(sum(product(TWO, height, squareRoot(q.term)), numerator), t);
        return negate(quotient(call('ln', call('abs', inside)), height));
    }
    if (kind < 0) return null;
    return quotient(
        call('asin', quotient(numerator, product(call('abs', t), squareRoot(q.discriminant)))),
        squareRoot(negate(q.c)),
    );
}

/** Ohne Klammern wäre `expand` nur ein weiteres Kürzen langer Zahlen. */
const multiplyOut = (share: Term): Term =>
    [share, ...factorsOf(share)].some(({ type }) => type === 'sum') ? expand(share) : share;

/**
 * Jₙ = ∫ dt/(tⁿ·√Q) für n ≥ 1, zurückgeführt auf J₁:
 * (k − 1)·C·Jₖ = (2 − k)·A·Jₖ₋₂ + (3/2 − k)·B·Jₖ₋₁ − √Q/tᵏ⁻¹
 */
function integrateInversePower(q: Quadratic, n: number, t: Term): Term | null {
    const first = integrateInverseFirst(q, t);
    if (first === null) return null;
    const root = squareRoot(q.term);
    if (![q.a, q.b, q.c].every(isNumber) && n <= MAX_NESTED) {
        let [lowest, lower]: [Term, Term] = [ZERO, first];
        for (let k = 2; k <= n; k += 1) {
            const above = sum(
                product(integer(2 - k), q.a, lowest),
                product(fraction(3 - 2 * k, 2), q.b, lower),
                negate(product(root, power(t, integer(1 - k)))),
            );
            [lowest, lower] = [lower, quotient(above, product(integer(k - 1), q.c))];
        }
        return lower;
    }
    const terms: Term[] = [];
    // Vorfaktoren von Jₖ und Jₖ₋₁
    let [share, next]: [Term, Term] = [ONE, ZERO];
    for (let k = n; k > 1; k -= 1) {
        const factor = quotient(share, product(integer(1 - k), q.c));
        terms.push(product(factor, root, power(t, integer(1 - k))));
        [share, next] = [
            multiplyOut(sum(next, product(factor, fraction(2 * k - 3, 2), q.b))),
            multiplyOut(product(factor, integer(k - 2), q.a)),
        ];
        [share, next].forEach(spendOnStage);
    }
    return sum(...terms, product(share, first));
}

/** Stammfunktion bis auf ein Vielfaches von ∫ dx/√Q, gefunden durch Vergleich der Koeffizienten */
interface Reduction {
    readonly form: 'Polynom durch Wurzel' | 'Polynom mal Wurzel';
    readonly known: Term;
    readonly factor: Term;
}

/** ∫ N/√Q dx = S·√Q + λ·∫ dx/√Q mit einem Polynom S; Koeffizientenvergleich von oben */
function reducePolynomialOverRoot(numerator: Term, q: Quadratic, x: Term): Reduction {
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
    const known = product(sum(...solution), squareRoot(q.term));
    return { form: 'Polynom mal Wurzel', known, factor: remainder };
}

function integratePolynomialOverRoot(numerator: Term, q: Quadratic, x: Term): Term | null {
    const { known, factor } = reducePolynomialOverRoot(numerator, q, x);
    const rest = isZero(factor) ? ZERO : integrateInverseRoot(q, x);
    return rest === null ? null : sum(known, product(factor, rest));
}

/** ∫ P/Q^(m + ½) dx = T/Q^(m − ½) + λ·∫ dx/√Q, als lineares Gleichungssystem für T und λ */
function reduceOverRootPower(numerator: Term, q: Quadratic, m: number, x: Term): Reduction | null {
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
    const polynomial = fromPolynomial(values.slice(0, -1), x);
    return {
        form: 'Polynom durch Wurzel',
        known: product(polynomial, power(q.term, fraction(1 - 2 * m, 2))),
        factor: number(values.at(-1) ?? RATIONALS.zero),
    };
}

/** |√a·x + b/(2√a)|, falls Q = a·(x + b/2a)² ist */
function rootOfSquare(term: Term, x: Term): Term | null {
    const q = toQuadratic(term, x);
    if (q === null || provenSign(q.discriminant) !== 0 || provenSign(q.a) !== 1) return null;
    const root = squareRoot(q.a);
    const half = quotient(q.b, product(TWO, root));
    return isNumber(root)
        ? call('abs', sum(product(root, x), half))
        : product(root, call('abs', sum(x, quotient(half, root))));
}

/**
 * Schreibt |x − 2| für √(x² − 4x + 4). Mit der Wurzel stünde im Ergebnis auf einer Seite der
 * Nullstelle ln 0.
 */
export function withoutSquareRoots(term: Term, x: Term): Term {
    const [base, exponent] = splitPower(term);
    if (!term.isConstant && isNumber(exponent) && !isInteger(exponent)) {
        const root = rootOfSquare(base, x);
        if (root !== null) return power(root, product(TWO, exponent));
    }
    return mapChildren(term, (part) => withoutSquareRoots(part, x));
}

/** Wurzeln aus Quadraten */
export const bySquareRoot: Strategy = (integrand, { x, integrate }) => {
    const plain = withoutSquareRoots(integrand, x);
    const result = equals(plain, integrand) ? null : integrate(plain);
    if (result === null) return null;
    const step = reduced('Quadrat unter der Wurzel', integrand, x, writeIntegral(plain, x));
    return { term: result.term, steps: [step, ...result.steps] };
};

const RULE = 'Wurzel aus einem quadratischen Term';

/** Erst der Ansatz, der ∫ dx/√Q übrig lässt, dann dieses Integral */
function solveReduction(
    integrand: Term,
    { form, known, factor }: Reduction,
    q: Quadratic,
    x: Term,
): Integral | null {
    if (isZero(factor)) return solved(RULE, integrand, x, known);
    const inverse = integrateInverseRoot(q, x);
    if (inverse === null) return null;
    if (isZero(known)) return solved(RULE, integrand, x, product(factor, inverse));
    const remaining = quotient(factor, squareRoot(q.term));
    const rest = solveSummand(remaining, (part, isNegated) =>
        solved(RULE, part, x, product(isNegated ? negate(factor) : factor, inverse)),
    );
    if (rest === null) return null;
    const step = reduced(
        `Ansatz „${form}“ mit Koeffizientenvergleich`,
        integrand,
        x,
        writePartly(known, remaining, x),
    );
    return { term: sum(known, rest.term), steps: [step, ...rest.steps] };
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

    if (coefficientsOf(rest) !== null) {
        const reduction =
            k >= -1
                ? reducePolynomialOverRoot(product(rest, power(q.term, integer((k + 1) / 2))), q, x)
                : reduceOverRootPower(rest, q, (-k - 1) / 2, x);
        return reduction === null ? null : solveReduction(integrand, reduction, q, x);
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
    return solved(RULE, integrand, x, replace(sum(...known), x, subtract(x, p)));
};
