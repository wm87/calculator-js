import { solve } from '../../matrix/elimination.ts';
import { RATIONALS } from '../../matrix/field.ts';
import {
    absolute,
    add,
    divide,
    multiply,
    negate as negateRational,
    rational,
    toNumber,
    type Rational,
} from '../../exact/rational.ts';
import {
    addPolynomials,
    degreeOf,
    derivativeOf,
    dividePolynomials,
    leadingOf,
    multiplyPolynomials,
    powerOfPolynomial,
    scalePolynomial,
    toIntegerPolynomial,
    trim,
    type RationalPolynomial,
} from '../../exact/rational-polynomial.ts';
import { fromPolynomial } from '../polynomials.ts';
import {
    call,
    constantValue,
    fraction,
    integer,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    squareRoot,
    subtract,
    sum,
    TWO,
    type Term,
} from '../term.ts';
import { integrateOverBiquadratic, logarithmOfAbsolute } from './quadratic.ts';

/**
 * Brüche N/vᵏ mit einem über ℚ unzerlegbaren Nenner v vom Grad > 2. Die Hermite-Reduktion macht
 * daraus einen Bruch und ∫ N/v dx. Was davon bleibt, ist nach Rothstein und Trager die Summe
 * Σ c·ln(…) über die Residuen c = N(α)/v′(α) an den Nullstellen α von v.
 */

/** Darüber wird die Summe über die Einheitswurzeln unlesbar. */
const MAX_BINOMIAL_DEGREE = 12;
/** Bis hier trennt die Gleitkommarechnung Nullstellen sicher von den übrigen Einheitswurzeln. */
const ROOT_TOLERANCE = 1e-7;
/** Darüber hängt die Unzerlegbarkeit von v an gerundeten Nullstellen und ist kein Beweis mehr. */
const MAX_PROVEN_COEFFICIENT = 10n ** 6n;

const ONE_POLYNOMIAL: RationalPolynomial = [RATIONALS.one];

const subtractPolynomials = (a: RationalPolynomial, b: RationalPolynomial): RationalPolynomial =>
    addPolynomials(a, scalePolynomial(b, rational(-1n)));

const restOf = (a: RationalPolynomial, modulus: RationalPolynomial): RationalPolynomial =>
    dividePolynomials(a, modulus).rest;

/** Erweiterter euklidischer Algorithmus: s·a + t·b = g */
function extendedDivisor(a: RationalPolynomial, b: RationalPolynomial) {
    let [current, next] = [
        { g: a, s: ONE_POLYNOMIAL, t: [] as RationalPolynomial },
        { g: b, s: [] as RationalPolynomial, t: ONE_POLYNOMIAL },
    ];
    while (next.g.length > 0) {
        const { quotient: factor } = dividePolynomials(current.g, next.g);
        const reduce = (left: RationalPolynomial, right: RationalPolynomial): RationalPolynomial =>
            subtractPolynomials(left, multiplyPolynomials(factor, right));
        [current, next] = [
            next,
            {
                g: reduce(current.g, next.g),
                s: reduce(current.s, next.s),
                t: reduce(current.t, next.t),
            },
        ];
    }
    return current;
}

/** Kehrwert modulo v; v ist teilerfremd zu a. */
function inverseModulo(a: RationalPolynomial, v: RationalPolynomial): RationalPolynomial {
    const { g, s } = extendedDivisor(a, v);
    return restOf(scalePolynomial(s, divide(RATIONALS.one, leadingOf(g))), v);
}

// --- Hermite-Reduktion ---------------------------------------------------------------------------

export interface HermiteReduction {
    /** Zähler Bⱼ der Brüche Bⱼ/vʲ für j = 1, 2, … */
    readonly fractions: readonly RationalPolynomial[];
    /** Zähler des Restintegrals über v; leer, wenn es verschwindet */
    readonly rest: RationalPolynomial;
}

/** ∫ N/vᵏ dx = Σ Bⱼ/vʲ + ∫ R/v dx, denn mit N = A·v + B·v′ lässt sich B·v′/vᵏ partiell integrieren. */
export function reduceHermite(
    numerator: RationalPolynomial,
    v: RationalPolynomial,
    exponent: number,
): HermiteReduction {
    const slope = derivativeOf(v);
    const inverse = inverseModulo(slope, v);
    const fractions: RationalPolynomial[] = [];
    let rest = numerator;
    for (let k = exponent; k > 1; k -= 1) {
        const factor = restOf(multiplyPolynomials(rest, inverse), v);
        const remaining = subtractPolynomials(rest, multiplyPolynomials(factor, slope));
        const share = rational(1n, BigInt(k - 1));
        fractions.unshift(scalePolynomial(factor, negateRational(share)));
        rest = addPolynomials(
            dividePolynomials(remaining, v).quotient,
            scalePolynomial(derivativeOf(factor), share),
        );
    }
    return { fractions, rest: trim(rest) };
}

// --- Residuen ------------------------------------------------------------------------------------

/** Minimalpolynom von c in ℚ[x]/(v): die erste lineare Abhängigkeit zwischen 1, c, c², … */
function minimalPolynomial(c: RationalPolynomial, v: RationalPolynomial): RationalPolynomial {
    const powers: RationalPolynomial[] = [ONE_POLYNOMIAL];
    for (;;) {
        const next = restOf(multiplyPolynomials(powers.at(-1) ?? ONE_POLYNOMIAL, c), v);
        const rows = Array.from({ length: degreeOf(v) }, (_, index) => index);
        const { particular } = solve(
            RATIONALS,
            rows.map((row) => powers.map((entry) => entry[row] ?? RATIONALS.zero)),
            rows.map((row) => [next[row] ?? RATIONALS.zero]),
        );
        if (particular !== null) {
            const lower = particular.map(([value]) => negateRational(value ?? RATIONALS.zero));
            return [...lower, RATIONALS.one];
        }
        powers.push(next);
    }
}

/** a + b·δ mit δ² = D */
type Quadratic = readonly [Rational, Rational];
type QuadraticPolynomial = readonly Quadratic[];

const isNull = ([a, b]: Quadratic): boolean => a.n === 0n && b.n === 0n;

/** Normierter größter gemeinsamer Teiler über ℚ(δ) */
function commonDivisor(
    a: QuadraticPolynomial,
    b: QuadraticPolynomial,
    square: Rational,
): QuadraticPolynomial {
    const times = ([a0, a1]: Quadratic, [b0, b1]: Quadratic): Quadratic => [
        add(multiply(a0, b0), multiply(square, multiply(a1, b1))),
        add(multiply(a0, b1), multiply(a1, b0)),
    ];
    const minus = ([a0, a1]: Quadratic, [b0, b1]: Quadratic): Quadratic => [
        add(a0, negateRational(b0)),
        add(a1, negateRational(b1)),
    ];
    const normalize = (polynomial: QuadraticPolynomial): Quadratic[] => {
        const trimmed = polynomial.slice(
            0,
            polynomial.findLastIndex((value) => !isNull(value)) + 1,
        );
        const lead = trimmed.at(-1);
        if (lead === undefined) return [];
        const [p, q] = lead;
        const norm = add(multiply(p, p), negateRational(multiply(square, multiply(q, q))));
        const inverse: Quadratic = [divide(p, norm), divide(negateRational(q), norm)];
        return trimmed.map((value) => times(value, inverse));
    };
    let [current, next] = [normalize(a), normalize(b)];
    while (next.length > 0) {
        const rest = [...current];
        while (rest.length >= next.length) {
            const lead = rest.at(-1);
            const shift = rest.length - next.length;
            if (lead !== undefined && !isNull(lead)) {
                for (const [index, value] of next.entries()) {
                    const known = rest[shift + index];
                    if (known !== undefined) rest[shift + index] = minus(known, times(lead, value));
                }
            }
            rest.pop();
        }
        [current, next] = [next, normalize(rest)];
    }
    return current;
}

/**
 * Winkel von A + ρB·i als Summe von Arkustangenswerten ohne Sprünge (Rioboo): Ist B kein Teiler
 * von A, senkt der erweiterte euklidische Algorithmus den Grad. `square` ist ρ².
 */
function sumOfArctangents(
    a: RationalPolynomial,
    b: RationalPolynomial,
    square: Rational,
    x: Term,
): Term {
    const root = squareRoot(number(square));
    if (degreeOf(a) < degreeOf(b)) {
        return sumOfArctangents(scalePolynomial(b, negateRational(square)), a, square, x);
    }
    const { quotient: whole, rest } = dividePolynomials(a, b);
    if (rest.length === 0) return call('atan', quotient(fromPolynomial(whole, x), root));
    const { g, s, t } = extendedDivisor(b, scalePolynomial(a, rational(-1n)));
    const above = addPolynomials(
        multiplyPolynomials(a, s),
        scalePolynomial(multiplyPolynomials(b, t), square),
    );
    const argument = fromPolynomial(dividePolynomials(above, g).quotient, x);
    return sum(call('atan', quotient(argument, root)), sumOfArctangents(s, t, square, x));
}

/** Σ c·ln(ggT(N − c·v′, v)) über die beiden Nullstellen c von z² + pz + q */
function integrateWithQuadraticResidues(
    numerator: RationalPolynomial,
    v: RationalPolynomial,
    [q, p]: readonly [Rational, Rational],
    x: Term,
): Term {
    const square = add(multiply(p, p), multiply(rational(-4n), q));
    const half = rational(1n, 2n);
    const center = multiply(negateRational(p), half);
    const slope = derivativeOf(v);
    const shifted = Array.from({ length: degreeOf(v) }, (_, index): Quadratic => {
        const [n, d] = [numerator[index] ?? RATIONALS.zero, slope[index] ?? RATIONALS.zero];
        return [add(n, negateRational(multiply(center, d))), negateRational(multiply(half, d))];
    });
    const divisor = commonDivisor(
        v.map((value): Quadratic => [value, RATIONALS.zero]),
        shifted,
        square,
    );
    const [a, b] = [trim(divisor.map(([value]) => value)), trim(divisor.map(([, value]) => value))];
    if (square.n < 0n) {
        const height = negateRational(square);
        return sum(
            product(number(center), logarithmOfAbsolute(fromPolynomial(v, x))),
            product(squareRoot(number(height)), sumOfArctangents(a, b, height, x)),
        );
    }
    const root = squareRoot(number(square));
    const share = (sign: Term): Term =>
        product(
            sum(number(center), product(sign, number(half), root)),
            logarithmOfAbsolute(
                sum(fromPolynomial(a, x), product(sign, root, fromPolynomial(b, x))),
            ),
        );
    return sum(share(ONE), share(negate(ONE)));
}

// --- Einheitswurzeln -----------------------------------------------------------------------------

/** v(x + h) */
function shiftPolynomial(v: RationalPolynomial, h: Rational): RationalPolynomial {
    return v.reduceRight<RationalPolynomial>(
        (result, value) => addPolynomials(multiplyPolynomials(result, [h, RATIONALS.one]), [value]),
        [],
    );
}

/** Kleinstes n, für das v ein Teiler von xⁿ + a ist */
function findBinomial(
    v: RationalPolynomial,
): { readonly degree: number; readonly constant: Rational } | null {
    for (let degree = degreeOf(v); degree <= MAX_BINOMIAL_DEGREE; degree += 1) {
        const monomial = powerOfPolynomial([RATIONALS.zero, RATIONALS.one], degree);
        const rest = restOf(monomial, v);
        const [value] = rest;
        if (rest.length === 1 && value !== undefined) {
            return { degree, constant: negateRational(value) };
        }
    }
    return null;
}

/** ∫ N/v dx, wenn alle Nullstellen von v auch Nullstellen von xⁿ + a sind */
function integrateOverUnityRoots(
    numerator: RationalPolynomial,
    v: RationalPolynomial,
    { degree: n, constant }: { readonly degree: number; readonly constant: Rational },
    x: Term,
): Term {
    const binomial: RationalPolynomial = [
        constant,
        ...Array.from({ length: n - 1 }, () => RATIONALS.zero),
        RATIONALS.one,
    ];
    const above = multiplyPolynomials(numerator, dividePolynomials(binomial, v).quotient);
    const isPositive = constant.n > 0n;
    const radius = power(number(isPositive ? constant : negateRational(constant)), fraction(1, n));
    // Residuum einer Nullstelle α: Σ pₘ·α^(m+1)/(n·αⁿ)
    const residue = (name: 'cos' | 'sin', angle: Term): Term =>
        sum(
            ...above.map((value, m) =>
                product(
                    number(divide(value, multiply(rational(BigInt(-n)), constant))),
                    power(radius, integer(m + 1)),
                    call(name, product(integer(m + 1), angle)),
                ),
            ),
        );
    const terms: Term[] = [];
    for (let k = 0; k < n; k += 1) {
        const turns = isPositive ? fraction(2 * k + 1, n) : fraction(2 * k, n);
        const position = constantValue(turns);
        if (position > 1) break;
        if (!isRootOf(v, constantValue(radius), position * Math.PI)) continue;
        const angle = product(turns, PI);
        const center = product(radius, call('cos', angle));
        if (position === 0 || position === 1) {
            terms.push(product(residue('cos', angle), logarithmOfAbsolute(subtract(x, center))));
            continue;
        }
        const height = product(radius, call('sin', angle));
        const quadratic = sum(power(x, TWO), product(integer(-2), center, x), power(radius, TWO));
        terms.push(
            product(residue('cos', angle), call('ln', quadratic)),
            product(
                integer(-2),
                residue('sin', angle),
                call('atan', quotient(subtract(x, center), height)),
            ),
        );
    }
    return sum(...terms);
}

/** Ob r·e^(iθ) eine Nullstelle ist; gefragt wird nur nach Nullstellen von xⁿ + a. */
function isRootOf(v: RationalPolynomial, radius: number, angle: number): boolean {
    let [re, im, size] = [0, 0, 0];
    for (const [degree, value] of v.entries()) {
        const length = toNumber(value) * radius ** degree;
        re += length * Math.cos(degree * angle);
        im += length * Math.sin(degree * angle);
        size += Math.abs(length);
    }
    return Math.hypot(re, im) < ROOT_TOLERANCE * size;
}

// --- Auswahl -------------------------------------------------------------------------------------

export interface Logarithms {
    readonly rule: string;
    readonly term: Term;
}

export const LOGARITHMIC_RULE = 'Zähler als Vielfaches der Ableitung des Nenners';

const isBiquadratic = (v: RationalPolynomial): boolean =>
    degreeOf(v) === 4 && v[1]?.n === 0n && v[3]?.n === 0n;

/**
 * ∫ N/v dx für ein normiertes, unzerlegbares v mit Grad > 2. `unsolvable` heißt bewiesen: Die
 * Residuen sind Nullstellen eines unzerlegbaren Polynoms vom Grad 3 oder höher.
 */
export function integrateOverIrreducible(
    numerator: RationalPolynomial,
    v: RationalPolynomial,
    x: Term,
): Logarithms | 'unknown' | 'unsolvable' {
    const residue = restOf(multiplyPolynomials(numerator, inverseModulo(derivativeOf(v), v)), v);
    const [constant = RATIONALS.zero] = residue;
    if (residue.length <= 1) {
        return {
            rule: LOGARITHMIC_RULE,
            term: product(number(constant), logarithmOfAbsolute(fromPolynomial(v, x))),
        };
    }
    // Ohne das Glied vom Grad n − 1 liegt der Schwerpunkt der Nullstellen bei null.
    const n = degreeOf(v);
    const center = divide(v[n - 1] ?? RATIONALS.zero, rational(BigInt(-n)));
    const shifts = center.n === 0n ? [center] : [RATIONALS.zero, center];
    for (const h of shifts) {
        const moved = shiftPolynomial(v, h);
        if (!isBiquadratic(moved)) continue;
        const [q = RATIONALS.zero, , p = RATIONALS.zero] = moved;
        return {
            rule: 'Reelle Zerlegung des Nenners',
            term: integrateOverBiquadratic(
                shiftPolynomial(numerator, h).map(number),
                [number(q), number(p)],
                subtract(x, number(h)),
            ),
        };
    }
    const minimal = minimalPolynomial(residue, v);
    const [q, p] = minimal;
    if (degreeOf(minimal) === 2 && q !== undefined && p !== undefined) {
        return {
            rule: 'Residuen nach Rothstein und Trager',
            term: integrateWithQuadraticResidues(numerator, v, [q, p], x),
        };
    }
    for (const h of shifts) {
        const moved = shiftPolynomial(v, h);
        const binomial = findBinomial(moved);
        if (binomial === null) continue;
        return {
            rule: 'Zerlegung über Einheitswurzeln',
            term: integrateOverUnityRoots(
                shiftPolynomial(numerator, h),
                moved,
                binomial,
                subtract(x, number(h)),
            ),
        };
    }
    const isProven = toIntegerPolynomial(v).every(
        (value) => absolute(value) <= MAX_PROVEN_COEFFICIENT,
    );
    return isProven && degreeOf(minimal) > 2 ? 'unsolvable' : 'unknown';
}
