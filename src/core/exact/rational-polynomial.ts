import { findRoots } from './polynomial.ts';
import {
    add,
    divide,
    fromNumber,
    leastCommonMultiple,
    multiply,
    negate,
    ONE,
    rational,
    round,
    toNumber,
    ZERO,
    type Rational,
} from './rational.ts';

/** Polynom über den rationalen Zahlen, der konstante Koeffizient zuerst; das Nullpolynom ist leer. */
export type RationalPolynomial = readonly Rational[];

export interface PolynomialFactor {
    /** Über den rationalen Zahlen unzerlegbar, Leitkoeffizient 1. */
    readonly factor: RationalPolynomial;
    readonly multiplicity: number;
}

/** Mehr Nullstellen würden beim Suchen nach Teilern zu viele Kombinationen ergeben. */
const MAX_DEGREE = 14;

const isNull = ({ n }: Rational): boolean => n === 0n;

export function trim(polynomial: RationalPolynomial): RationalPolynomial {
    return polynomial.slice(0, polynomial.findLastIndex((value) => !isNull(value)) + 1);
}

export function degreeOf(polynomial: RationalPolynomial): number {
    return polynomial.length - 1;
}

export function leadingOf(polynomial: RationalPolynomial): Rational {
    return polynomial.at(-1) ?? ZERO;
}

export function addPolynomials(a: RationalPolynomial, b: RationalPolynomial): RationalPolynomial {
    const length = Math.max(a.length, b.length);
    return trim(Array.from({ length }, (_, index) => add(a[index] ?? ZERO, b[index] ?? ZERO)));
}

export function scalePolynomial(
    polynomial: RationalPolynomial,
    factor: Rational,
): RationalPolynomial {
    return isNull(factor) ? [] : polynomial.map((value) => multiply(value, factor));
}

export function multiplyPolynomials(
    a: RationalPolynomial,
    b: RationalPolynomial,
): RationalPolynomial {
    if (a.length === 0 || b.length === 0) return [];
    const result = Array.from({ length: a.length + b.length - 1 }, () => ZERO);
    for (const [i, left] of a.entries()) {
        for (const [j, right] of b.entries()) {
            result[i + j] = add(result[i + j] ?? ZERO, multiply(left, right));
        }
    }
    return result;
}

export function powerOfPolynomial(
    polynomial: RationalPolynomial,
    exponent: number,
): RationalPolynomial {
    let result: RationalPolynomial = [ONE];
    for (let index = 0; index < exponent; index += 1) {
        result = multiplyPolynomials(result, polynomial);
    }
    return result;
}

export function dividePolynomials(
    dividend: RationalPolynomial,
    divisor: RationalPolynomial,
): { readonly quotient: RationalPolynomial; readonly rest: RationalPolynomial } {
    const lead = leadingOf(divisor);
    let rest = dividend;
    const quotient = Array.from(
        { length: Math.max(0, dividend.length - divisor.length + 1) },
        () => ZERO,
    );
    while (rest.length >= divisor.length) {
        const shift = rest.length - divisor.length;
        const factor = divide(leadingOf(rest), lead);
        quotient[shift] = factor;
        const subtrahend = [
            ...Array.from({ length: shift }, () => ZERO),
            ...scalePolynomial(divisor, negate(factor)),
        ];
        // Der Leitkoeffizient fällt exakt weg, der Grad sinkt also in jedem Schritt.
        rest = addPolynomials(rest, subtrahend);
    }
    return { quotient, rest };
}

export function toMonic(polynomial: RationalPolynomial): RationalPolynomial {
    return scalePolynomial(polynomial, divide(ONE, leadingOf(polynomial)));
}

/** Größter gemeinsamer Teiler mit Leitkoeffizient 1 (euklidischer Algorithmus). */
export function commonDivisor(a: RationalPolynomial, b: RationalPolynomial): RationalPolynomial {
    let [x, y] = [a, b];
    while (y.length > 0) [x, y] = [y, dividePolynomials(x, y).rest];
    return x.length === 0 ? x : toMonic(x);
}

export function derivativeOf(polynomial: RationalPolynomial): RationalPolynomial {
    return polynomial.slice(1).map((value, index) => multiply(value, rational(BigInt(index + 1))));
}

export function evaluateAt(polynomial: RationalPolynomial, x: Rational): Rational {
    return polynomial.reduceRight(
        (value, coefficient) => add(multiply(value, x), coefficient),
        ZERO,
    );
}

/** Ganzzahliges Vielfaches, wie es die Nullstellensuche erwartet. */
export function toIntegerPolynomial(polynomial: RationalPolynomial): bigint[] {
    const denominator = polynomial.reduce((lcm, { d }) => leastCommonMultiple(lcm, d), 1n);
    return polynomial.map(({ n, d }) => (n * denominator) / d);
}

type Complex = readonly [re: number, im: number];

/** Polynom mit den angegebenen Nullstellen, auf ganze Vielfache von 1/lead gerundet. */
function fromRoots(roots: readonly Complex[], lead: bigint): RationalPolynomial {
    let coefficients: Complex[] = [[1, 0]];
    for (const [re, im] of roots) {
        const next: Complex[] = Array.from({ length: coefficients.length + 1 }, () => [0, 0]);
        for (const [index, [a, b]] of coefficients.entries()) {
            const [ha = 0, hb = 0] = next[index + 1] ?? [];
            next[index + 1] = [ha + a, hb + b];
            const [la = 0, lb = 0] = next[index] ?? [];
            next[index] = [la - (a * re - b * im), lb - (a * im + b * re)];
        }
        coefficients = next;
    }
    return coefficients.map(([re]) =>
        rational(round(multiply(fromNumber(re), rational(lead))), lead),
    );
}

/** Alle Auswahlen von `count` Einträgen, die den ersten enthalten. */
function* selections<T>(items: readonly T[], count: number): Generator<readonly T[]> {
    const [first, ...rest] = items;
    if (first === undefined) return;
    if (count === 1) {
        yield [first];
        return;
    }
    for (let start = 0; start <= rest.length - count + 1; start += 1) {
        for (const tail of selections(rest.slice(start), count - 1)) yield [first, ...tail];
    }
}

/**
 * Zerlegt ein Polynom ohne mehrfache Nullstellen. Jeder rationale Teiler ist das Produkt der
 * Linearfaktoren einer Auswahl der komplexen Nullstellen. Die Näherungen schlagen Teiler vor,
 * entschieden wird durch exakte Division.
 */
function splitDistinct(polynomial: RationalPolynomial): RationalPolynomial[] {
    if (degreeOf(polynomial) <= 1) return [toMonic(polynomial)];
    const integers = toIntegerPolynomial(polynomial);
    const lead = integers.at(-1) ?? 1n;
    const roots = findRoots(integers).map(({ re, im }) => ({
        im,
        re: typeof re === 'number' ? re : toNumber(re),
    }));
    // Konjugierte Paare gehören zusammen, sonst wären die Koeffizienten nicht reell.
    let blocks = roots
        .filter(({ im }) => im >= 0)
        .map(({ re, im }): readonly Complex[] =>
            im === 0
                ? [[re, 0]]
                : [
                      [re, im],
                      [re, -im],
                  ],
        );
    let rest = toMonic(polynomial);
    const factors: RationalPolynomial[] = [];
    // Von zwei Teilern enthält einer höchstens die Hälfte der Blöcke.
    for (let count = 1; count <= blocks.length / 2;) {
        const selection = findSelection(blocks, count, rest, lead);
        if (selection === null) {
            count += 1;
            continue;
        }
        const factor = fromRoots(selection.flat(), lead);
        factors.push(factor);
        rest = dividePolynomials(rest, factor).quotient;
        blocks = blocks.filter((block) => !selection.includes(block));
    }
    if (degreeOf(rest) > 0) factors.push(toMonic(rest));
    return factors;
}

function findSelection(
    blocks: readonly (readonly Complex[])[],
    count: number,
    polynomial: RationalPolynomial,
    lead: bigint,
): readonly (readonly Complex[])[] | null {
    for (let start = 0; start + count <= blocks.length; start += 1) {
        for (const selection of selections(blocks.slice(start), count)) {
            const candidate = fromRoots(selection.flat(), lead);
            if (dividePolynomials(polynomial, candidate).rest.length === 0) return selection;
        }
    }
    return null;
}

/** Vollständige Zerlegung über den rationalen Zahlen oder `null` bei zu hohem Grad. */
export function factorPolynomial(polynomial: RationalPolynomial): PolynomialFactor[] | null {
    if (degreeOf(polynomial) > MAX_DEGREE) return null;
    const factors: PolynomialFactor[] = [];
    // Nach Yun: mehrfache Nullstellen über den größten gemeinsamen Teiler mit der Ableitung.
    let repeated = commonDivisor(polynomial, derivativeOf(polynomial));
    let distinct = dividePolynomials(polynomial, repeated).quotient;
    for (let multiplicity = 1; degreeOf(distinct) > 0; multiplicity += 1) {
        const higher = commonDivisor(distinct, repeated);
        const { quotient } = dividePolynomials(distinct, higher);
        if (degreeOf(quotient) > 0) {
            factors.push(...splitDistinct(quotient).map((factor) => ({ factor, multiplicity })));
        }
        repeated = dividePolynomials(repeated, higher).quotient;
        distinct = higher;
    }
    return factors;
}
