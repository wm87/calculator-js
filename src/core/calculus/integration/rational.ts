import { solve } from '../../matrix/elimination.ts';
import { RATIONALS } from '../../matrix/field.ts';
import { greatestCommonDivisor, rational } from '../../exact/rational.ts';
import {
    degreeOf,
    dividePolynomials,
    factorPolynomial,
    multiplyPolynomials,
    powerOfPolynomial,
    toIntegerPolynomial,
    type PolynomialFactor,
    type RationalPolynomial,
} from '../../exact/rational-polynomial.ts';
import {
    coefficientsOf,
    fromPolynomial,
    toRationalFunction,
    type RationalFunction,
} from '../polynomials.ts';
import {
    call,
    constantValue,
    factorsOf,
    fraction,
    HALF,
    integer,
    isInteger,
    isNegative,
    isZero,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    splitPower,
    squareRoot,
    subtract,
    sum,
    TWO,
    ZERO,
    type Term,
} from '../term.ts';
import {
    operator,
    reduced,
    row,
    solved,
    writeIntegral,
    type Context,
    type Notation,
    type Step,
    type Strategy,
} from './common.ts';

const FOUR = integer(4);
/** Darüber wird die Summe über die Einheitswurzeln unlesbar. */
const MAX_BINOMIAL_DEGREE = 12;

const logarithmOfAbsolute = (u: Term): Term => call('ln', call('abs', u));

/** ∫ dx/(x² + bx + c)ʲ, zurückgeführt bis j = 1 */
function integrateInverseQuadratic(b: Term, c: Term, exponent: number, x: Term): Term {
    const quadratic = sum(power(x, TWO), product(b, x), c);
    const slope = sum(product(TWO, x), b);
    const discriminant = subtract(product(FOUR, c), power(b, TWO));
    if (exponent > 1) {
        const factor = reciprocal(product(integer(exponent - 1), discriminant));
        return sum(
            product(factor, slope, power(quadratic, integer(1 - exponent))),
            product(
                factor,
                integer(2 * (2 * exponent - 3)),
                integrateInverseQuadratic(b, c, exponent - 1, x),
            ),
        );
    }
    if (isZero(discriminant)) return negate(quotient(TWO, slope));
    if (constantValue(discriminant) > 0) {
        const root = squareRoot(discriminant);
        return product(TWO, reciprocal(root), call('atan', quotient(slope, root)));
    }
    const root = squareRoot(negate(discriminant));
    return product(
        reciprocal(root),
        logarithmOfAbsolute(quotient(subtract(slope, root), sum(slope, root))),
    );
}

/** ∫ (Bx + C)/(x² + bx + c)ʲ dx */
function integrateOverQuadratic(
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
function integrateOverBiquadratic(
    numerator: readonly Term[],
    [q, p]: readonly [Term, Term],
    x: Term,
): Term {
    const [n0 = ZERO, n1 = ZERO, n2 = ZERO, n3 = ZERO] = numerator;
    const discriminant = subtract(power(p, TWO), product(FOUR, q));
    // Der ungerade Anteil ist nach u = x² ein quadratischer Nenner.
    const square = power(x, TWO);
    const odd = product(HALF, integrateOverQuadratic([n1, n3], [q, p], 1, square));
    if (constantValue(discriminant) >= 0) {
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

/** ∫ xᵐ/(xⁿ + a) dx über die n-ten Wurzeln von −a */
function integrateOverBinomial(m: number, n: number, a: Term, x: Term): Term {
    const isPositive = constantValue(a) > 0;
    const radius = power(isPositive ? a : negate(a), fraction(1, n));
    // Residuum einer Nullstelle α: α^(m+1)/(n·αⁿ)
    const weight = product(
        power(radius, integer(m + 1)),
        reciprocal(product(integer(n), negate(a))),
    );
    const terms: Term[] = [];
    for (let k = 0; k < n; k += 1) {
        const turns = isPositive ? fraction(2 * k + 1, n) : fraction(2 * k, n);
        const angle = product(turns, PI);
        const position = constantValue(turns);
        if (position > 1) break;
        const residueAngle = product(integer(m + 1), angle);
        const cosine = call('cos', angle);
        if (position === 0 || position === 1) {
            const root = product(cosine, radius);
            terms.push(
                product(weight, call('cos', residueAngle), logarithmOfAbsolute(subtract(x, root))),
            );
            continue;
        }
        const center = product(radius, cosine);
        const height = product(radius, call('sin', angle));
        const quadratic = sum(power(x, TWO), product(integer(-2), center, x), power(radius, TWO));
        terms.push(
            product(weight, call('cos', residueAngle), call('ln', quadratic)),
            product(
                integer(-2),
                weight,
                call('sin', residueAngle),
                call('atan', quotient(subtract(x, center), height)),
            ),
        );
    }
    return sum(...terms);
}

interface PartialFraction {
    readonly numerator: RationalPolynomial;
    readonly factor: RationalPolynomial;
    readonly exponent: number;
}

/** Partialbruchzerlegung durch Koeffizientenvergleich; das Gleichungssystem wird exakt gelöst. */
export function decompose(
    { numerator, denominator }: RationalFunction,
    factors: readonly PolynomialFactor[],
): PartialFraction[] {
    const size = degreeOf(denominator);
    const unknowns = factors.flatMap(({ factor, multiplicity }) =>
        Array.from({ length: multiplicity }, (_, index) => index + 1).flatMap((exponent) => {
            const cofactor = dividePolynomials(
                denominator,
                powerOfPolynomial(factor, exponent),
            ).quotient;
            return Array.from({ length: degreeOf(factor) }, (_, degree) => ({
                factor,
                exponent,
                degree,
                column: multiplyPolynomials(cofactor, monomial(degree)),
            }));
        }),
    );
    const matrix = Array.from({ length: size }, (_, degree) =>
        unknowns.map(({ column }) => column[degree] ?? RATIONALS.zero),
    );
    const right = Array.from({ length: size }, (_, degree) => [
        numerator[degree] ?? RATIONALS.zero,
    ]);
    const solution = solve(RATIONALS, matrix, right).particular ?? [];

    const parts = new Map<
        string,
        { numerator: RationalPolynomial[number][] } & Omit<PartialFraction, 'numerator'>
    >();
    for (const [index, { factor, exponent, degree }] of unknowns.entries()) {
        const key = `${factor.map(({ n, d }) => `${n}/${d}`).join()} ${exponent}`;
        const part = parts.get(key) ?? { numerator: [], factor, exponent };
        part.numerator[degree] = solution[index]?.[0] ?? RATIONALS.zero;
        parts.set(key, part);
    }
    return [...parts.values()].filter((part) => part.numerator.some(({ n }) => n !== 0n));
}

function monomial(degree: number): RationalPolynomial {
    return Array.from({ length: degree + 1 }, (_, index) =>
        index === degree ? RATIONALS.one : RATIONALS.zero,
    );
}

/** Ganzzahlig geschriebener Linearfaktor, also 2x + 1 statt x + ½ */
function writePrimitive(factor: RationalPolynomial): {
    readonly scale: bigint;
    readonly polynomial: RationalPolynomial;
} {
    const integers = toIntegerPolynomial(factor);
    const content = integers.reduce(greatestCommonDivisor, 0n);
    const polynomial = integers.map((value) => rational(value / content));
    return { scale: polynomial.at(-1)?.n ?? 1n, polynomial };
}

/** Integriert einen Partialbruch oder meldet, dass seine Nullstellen keine einfache Form haben. */
function integratePartialFraction(
    { numerator, factor, exponent }: PartialFraction,
    { x, report }: Context,
): Term | null {
    const coefficients = numerator.map(number);
    if (degreeOf(factor) === 1) {
        const { scale, polynomial } = writePrimitive(factor);
        const base = fromPolynomial(polynomial, x);
        const [constant = ZERO] = coefficients;
        if (exponent === 1) return product(constant, logarithmOfAbsolute(base));
        return product(
            constant,
            fraction(-1, exponent - 1),
            integer(scale ** BigInt(exponent - 1)),
            power(base, integer(1 - exponent)),
        );
    }
    const terms = factor.map(number);
    const [c = ZERO, b = ZERO, p = ZERO] = terms;
    if (degreeOf(factor) === 2) {
        const [constant = ZERO, linear = ZERO] = coefficients;
        return integrateOverQuadratic([constant, linear], [c, b], exponent, x);
    }
    if (exponent === 1 && isBiquadratic(factor)) {
        return integrateOverBiquadratic(coefficients, [c, p], x);
    }
    report('algebraic-roots');
    return null;
}

/** Nenner xⁿ + a, sofern seine Teiler sonst keine einfachen Nullstellen hätten */
function integrateBinomialDenominator(
    numerator: RationalPolynomial,
    denominator: RationalPolynomial,
    factors: readonly PolynomialFactor[],
    x: Term,
): Term | null {
    const degree = degreeOf(denominator);
    const isBinomial = denominator.slice(1, -1).every(({ n }) => n === 0n);
    const isDifficult = factors.some(
        ({ factor }) => degreeOf(factor) > 2 && !isBiquadratic(factor),
    );
    const [a] = denominator;
    if (!isBinomial || !isDifficult || a === undefined || degree > MAX_BINOMIAL_DEGREE) return null;
    return sum(
        ...numerator.map((value, m) =>
            value.n === 0n
                ? ZERO
                : product(number(value), integrateOverBinomial(m, degree, number(a), x)),
        ),
    );
}

function isBiquadratic(factor: RationalPolynomial): boolean {
    return degreeOf(factor) === 4 && factor[1]?.n === 0n && factor[3]?.n === 0n;
}

/** Summe von Integralen; Minuszeichen stehen davor. */
function writeIntegrals(terms: readonly Term[], x: Term): Notation {
    return row(
        ...terms.flatMap((term, index): Notation[] => {
            const isMinus = isNegative(term);
            const integral = writeIntegral(isMinus ? negate(term) : term, x);
            if (index === 0) return isMinus ? [operator('−'), integral] : [integral];
            return [operator(isMinus ? ' − ' : ' + '), integral];
        }),
    );
}

/** Alle gebrochen rationalen Funktionen mit rationalen Koeffizienten */
export const byPartialFractions: Strategy = (integrand, context) => {
    const { x } = context;
    const rationalFunction = toRationalFunction(integrand);
    if (rationalFunction === null) return null;
    const { numerator, denominator } = rationalFunction;
    if (degreeOf(denominator) < 1) {
        const polynomial = fromPolynomial(numerator, x);
        const result = context.integrate(polynomial);
        if (result === null) return null;
        const step = reduced('Kürzen', integrand, x, writeIntegral(polynomial, x));
        return { term: result.term, steps: [step, ...result.steps] };
    }
    const steps: Step[] = [];
    const { quotient: whole, rest } = dividePolynomials(numerator, denominator);
    const denominatorTerm = fromPolynomial(denominator, x);
    const parts: Term[] = [];
    let current = integrand;
    if (whole.length > 0) {
        const wholeTerm = fromPolynomial(whole, x);
        const restTerm = quotient(fromPolynomial(rest, x), denominatorTerm);
        steps.push(
            reduced('Polynomdivision', integrand, x, writeIntegral(sum(wholeTerm, restTerm), x)),
        );
        parts.push(
            ...whole.map((value, degree) =>
                product(number(value), fraction(1, degree + 1), power(x, integer(degree + 1))),
            ),
        );
        current = restTerm;
    }

    const factors = factorPolynomial(denominator);
    if (factors === null) return null;
    const binomial = integrateBinomialDenominator(rest, denominator, factors, x);
    if (binomial !== null) {
        const source = quotient(fromPolynomial(rest, x), denominatorTerm);
        return {
            term: sum(...parts, binomial),
            steps: [
                ...steps,
                ...solved('Zerlegung über Einheitswurzeln', source, x, binomial).steps,
            ],
        };
    }
    const fractions = decompose({ numerator: rest, denominator }, factors);
    const integrands = fractions.map(({ numerator: n, factor, exponent }) =>
        quotient(fromPolynomial(n, x), power(fromPolynomial(factor, x), integer(exponent))),
    );
    if (integrands.length > 1) {
        steps.push(reduced('Partialbruchzerlegung', current, x, writeIntegrals(integrands, x)));
    }
    for (const [index, part] of fractions.entries()) {
        const result = integratePartialFraction(part, context);
        const source = integrands[index];
        if (result === null || source === undefined) return null;
        parts.push(result);
        steps.push(...solved(describePart(part), source, x, result).steps);
    }
    return { term: sum(...parts), steps };
};

function describePart({ factor, exponent }: PartialFraction): string {
    if (degreeOf(factor) === 1) return exponent === 1 ? 'Grundintegral' : 'Potenzregel';
    return degreeOf(factor) === 2 ? 'Quadratischer Nenner' : 'Reelle Zerlegung des Nenners';
}

/** (Bx + C)/(ax² + bx + c)ʲ mit beliebigen Konstanten wie √2 oder π */
export const byConstantQuadratic: Strategy = (integrand, { x }) => {
    const denominators = factorsOf(integrand).filter((factor) => {
        const exponent = splitPower(factor)[1];
        return isInteger(exponent) && exponent.value.n < 0n;
    });
    const [below] = denominators;
    if (below === undefined || denominators.length > 1) return null;
    const [base, exponent] = splitPower(below);
    const coefficients = coefficientsOf(base);
    const above = coefficientsOf(quotient(integrand, below));
    if (coefficients?.length !== 3 || above === null || above.length > 2) return null;
    const [c = ZERO, b = ZERO, a = ONE] = coefficients;
    const [constant = ZERO, linear = ZERO] = above;
    const count = isInteger(exponent) ? Number(-exponent.value.n) : 1;
    const result = integrateOverQuadratic(
        [constant, linear],
        [quotient(c, a), quotient(b, a)],
        count,
        x,
    );
    return solved('Quadratischer Nenner', integrand, x, product(power(a, integer(-count)), result));
};
