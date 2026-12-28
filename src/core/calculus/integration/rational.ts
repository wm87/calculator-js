import { solve } from '../../matrix/elimination.ts';
import { RATIONALS } from '../../matrix/field.ts';
import { greatestCommonDivisor, negate as negateRational, rational } from '../../exact/rational.ts';
import {
    addPolynomials,
    degreeOf,
    derivativeOf,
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
import { certainSign } from '../precise.ts';
import { simplify } from '../simplify.ts';
import {
    factorsOf,
    fraction,
    integer,
    isInteger,
    isZero,
    negate,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    splitPower,
    subtract,
    sum,
    ZERO,
    type Term,
} from '../term.ts';
import {
    looksLike,
    reduced,
    solved,
    solveSummand,
    visibleCoefficients,
    writeIntegral,
    writeIntegrals,
    writePartly,
    type Context,
    type Integral,
    type Step,
    type Strategy,
} from './common.ts';
import { integrateOverIrreducible, LOGARITHMIC_RULE, reduceHermite } from './irreducible.ts';
import { integrateOverQuadratic, logarithmOfAbsolute } from './quadratic.ts';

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

/** Brüche über Potenzen eines Faktors vom Grad > 2 bleiben zusammen, dort kürzt sich oft viel weg. */
function joinPowers(fractions: readonly PartialFraction[]): PartialFraction[] {
    const joined: PartialFraction[] = [];
    for (const part of fractions) {
        const index = joined.findIndex(
            ({ factor }) => factor === part.factor && degreeOf(factor) > 2,
        );
        const known = joined[index];
        if (known === undefined) {
            joined.push(part);
            continue;
        }
        const exponent = Math.max(known.exponent, part.exponent);
        const lift = ({ numerator, exponent: own }: PartialFraction): RationalPolynomial =>
            multiplyPolynomials(numerator, powerOfPolynomial(part.factor, exponent - own));
        joined[index] = {
            numerator: addPolynomials(lift(known), lift(part)),
            factor: part.factor,
            exponent,
        };
    }
    return joined;
}

const negatePolynomial = (polynomial: RationalPolynomial): RationalPolynomial =>
    polynomial.map(negateRational);

const writeFraction = ({ numerator, factor, exponent }: PartialFraction, x: Term): Term =>
    quotient(fromPolynomial(numerator, x), power(fromPolynomial(factor, x), integer(exponent)));

/** Integriert einen Partialbruch mit linearem Nenner */
function integrateOverLinear({ numerator, factor, exponent }: PartialFraction, x: Term): Term {
    const { scale, polynomial } = writePrimitive(factor);
    const base = fromPolynomial(polynomial, x);
    const constant = number(numerator[0] ?? RATIONALS.zero);
    if (exponent === 1) return product(constant, logarithmOfAbsolute(base));
    return product(
        constant,
        fraction(-1, exponent - 1),
        integer(scale ** BigInt(exponent - 1)),
        power(base, integer(1 - exponent)),
    );
}

/** Nenner vom Grad > 2: erst die Hermite-Reduktion, dann die Logarithmen */
function integrateOverHigher(
    { numerator, factor, exponent }: PartialFraction,
    source: Term,
    { x, report }: Context,
): Integral | null {
    const { fractions, rest } = reduceHermite(numerator, factor, exponent);
    const algebraic = sum(
        ...fractions.map((above, index) =>
            writeFraction({ numerator: above, factor, exponent: index + 1 }, x),
        ),
    );
    if (rest.length === 0) return solved('Hermite-Reduktion', source, x, algebraic);
    const remaining = writeFraction({ numerator: rest, factor, exponent: 1 }, x);
    const logarithms = integrateOverIrreducible(rest, factor, x);
    if (logarithms === 'unsolvable') report('algebraic-roots');
    if (typeof logarithms === 'string') return null;
    const { rule, term } = logarithms;
    if (exponent === 1) return solved(rule, source, x, term);
    const result = solveSummand(remaining, (integrand, isNegated) =>
        solved(rule, integrand, x, isNegated ? negate(term) : term),
    );
    const step = reduced('Hermite-Reduktion', source, x, writePartly(algebraic, remaining, x));
    return { term: sum(algebraic, term), steps: [step, ...(result?.steps ?? [])] };
}

/** `source` ist der Bruch, wie er im Rechenweg angekündigt wurde. */
function integratePartialFraction(
    part: PartialFraction,
    source: Term,
    context: Context,
): Integral | null {
    const { numerator, factor, exponent } = part;
    const { x } = context;
    if (degreeOf(factor) === 1) {
        const rule = exponent === 1 ? 'Grundintegral' : 'Potenzregel';
        return solved(rule, source, x, integrateOverLinear(part, x));
    }
    if (degreeOf(factor) > 2) return integrateOverHigher(part, source, context);
    const [constant = ZERO, linear = ZERO] = numerator.map(number);
    const [c = ZERO, b = ZERO] = factor.map(number);
    return solved(
        'Quadratischer Nenner',
        source,
        x,
        integrateOverQuadratic([constant, linear], [c, b], exponent, x),
    );
}

/** c·D′/D wie 2x/(x² − 1): Dann ist c·ln|D| die Stammfunktion, ohne dass D zerlegt werden muss. */
function integrateLogarithmically(
    { numerator, denominator }: RationalFunction,
    source: Term,
    x: Term,
): Integral | null {
    const { quotient: whole, rest } = dividePolynomials(numerator, derivativeOf(denominator));
    const [factor] = whole;
    if (factor === undefined || whole.length > 1 || rest.length > 0) return null;
    const logarithm = logarithmOfAbsolute(
        fromPolynomial(writePrimitive(denominator).polynomial, x),
    );
    return solved(LOGARITHMIC_RULE, source, x, product(number(factor), logarithm));
}

/** Echter Bruch: Partialbruchzerlegung, danach jeder Partialbruch für sich */
function integrateProperFraction(
    { numerator, denominator }: RationalFunction,
    source: Term,
    context: Context,
): Integral | null {
    const logarithm =
        degreeOf(denominator) > 1
            ? integrateLogarithmically({ numerator, denominator }, source, context.x)
            : null;
    if (logarithm !== null) return logarithm;
    const factors = factorPolynomial(denominator);
    if (factors === null) return null;
    const fractions = joinPowers(decompose({ numerator, denominator }, factors));
    const [first] = fractions;
    if (first !== undefined && fractions.length === 1) {
        return integratePartialFraction(first, source, context);
    }
    const { x } = context;
    const sources = fractions.map((part) => writeFraction(part, x));
    const terms: Term[] = [];
    const steps: Step[] = [reduced('Partialbruchzerlegung', source, x, writeIntegrals(sources, x))];
    for (const [index, part] of fractions.entries()) {
        const opposite = { ...part, numerator: negatePolynomial(part.numerator) };
        const result = solveSummand(sources[index] ?? ZERO, (integrand, isNegated) =>
            integratePartialFraction(isNegated ? opposite : part, integrand, context),
        );
        if (result === null) return null;
        terms.push(result.term);
        steps.push(...result.steps);
    }
    return { term: sum(...terms), steps };
}

/** Ganzrationaler Teil, gliedweise nach der Potenzregel */
function integratePolynomial(polynomial: RationalPolynomial, source: Term, x: Term): Integral {
    const terms = polynomial.map((value, degree) =>
        product(number(value), fraction(1, degree + 1), power(x, integer(degree + 1))),
    );
    return solved('Potenzregel', source, x, sum(...terms));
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
    const { quotient: whole, rest } = dividePolynomials(numerator, denominator);
    if (whole.length === 0) {
        return integrateProperFraction(rationalFunction, integrand, context);
    }
    const parts = [
        fromPolynomial(whole, x),
        quotient(fromPolynomial(rest, x), fromPolynomial(denominator, x)),
    ] as const;
    const polynomial = solveSummand(parts[0], (source, isNegated) =>
        integratePolynomial(isNegated ? negatePolynomial(whole) : whole, source, x),
    );
    const proper = solveSummand(parts[1], (source, isNegated) =>
        integrateProperFraction(
            { numerator: isNegated ? negatePolynomial(rest) : rest, denominator },
            source,
            context,
        ),
    );
    if (polynomial === null || proper === null) return null;
    const isDivided = !looksLike(sum(...parts), integrand);
    return {
        term: sum(polynomial.term, proper.term),
        steps: [
            reduced(
                isDivided ? 'Polynomdivision' : 'Summenregel',
                integrand,
                x,
                writeIntegrals(parts, x),
            ),
            ...polynomial.steps,
            ...proper.steps,
        ],
    };
};

/**
 * (Bx + C)/((ax + b)·(cx + d)) mit beliebigen Konstanten, etwa 1/((x − √2)·(x − √3)); über den
 * rationalen Zahlen zerlegt schon die Partialbruchzerlegung solche Nenner.
 */
export const byLinearFactors: Strategy = (integrand, { x, integrate }) => {
    const linear = factorsOf(integrand).flatMap((factor) => {
        const coefficients = visibleCoefficients(reciprocal(factor));
        return coefficients?.length === 2 ? [{ factor, coefficients }] : [];
    });
    const [first, second] = linear;
    if (first === undefined || second === undefined || linear.length > 2) return null;
    const above = coefficientsOf(quotient(integrand, product(first.factor, second.factor)));
    if (above === null || above.length > 2) return null;
    const [n0 = ZERO, n1 = ZERO] = above;
    const [[b = ZERO, a = ONE], [d = ZERO, c = ONE]] = [first.coefficients, second.coefficients];
    const determinant = simplify(subtract(product(a, d), product(b, c)));
    if ((certainSign(determinant) ?? 0) === 0) return null;
    const share = (slope: Term, offset: Term): Term =>
        quotient(subtract(product(n0, slope), product(n1, offset)), determinant);
    const parts = [
        product(simplify(share(a, b)), first.factor),
        product(simplify(negate(share(c, d))), second.factor),
    ].filter((part) => !isZero(part));
    const solutions = parts.map((part) => solveSummand(part, integrate));
    const found = solutions.filter((solution) => solution !== null);
    if (found.length < solutions.length) return null;
    return {
        term: sum(...found.map(({ term }) => term)),
        steps: [
            reduced('Partialbruchzerlegung', integrand, x, writeIntegrals(parts, x)),
            ...found.flatMap(({ steps }) => steps),
        ],
    };
};

/** (Bx + C)/(ax² + bx + c)ʲ mit beliebigen Konstanten wie √2 oder π */
export const byConstantQuadratic: Strategy = (integrand, { x }) => {
    const denominators = factorsOf(integrand).filter((factor) => {
        const exponent = splitPower(factor)[1];
        return isInteger(exponent) && exponent.value.n < 0n;
    });
    const [below] = denominators;
    if (below === undefined || denominators.length > 1) return null;
    const [base, exponent] = splitPower(below);
    const coefficients = visibleCoefficients(base);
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
