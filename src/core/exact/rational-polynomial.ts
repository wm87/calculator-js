import { spend } from '../budget.ts';
import { commonIntegerDivisor } from './modular.ts';
import { findRoots, primitive } from './polynomial.ts';
import {
    add,
    bitLength,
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

/** Kürzere Brüche sind mit einem Schritt je Glied abgegolten. */
const LONG_FRACTION_BITS = 256;

/**
 * Zählt, wie lange es dauert, einen Bruch mit `count` anderen zu verrechnen. Bei x⁹⁹⁹ : (7x² + x/365 + 3)
 * bekommt der Quotient Zähler und Nenner mit tausenden Ziffern. Ganze Zahlen sind nicht zu kürzen.
 */
function spendOnFraction({ n, d }: Rational, count: number): void {
    const bits = d === 1n ? 0 : bitLength(n) + bitLength(d);
    if (bits > LONG_FRACTION_BITS) spend(Math.ceil(count * (bits / 17 + (bits / 460) ** 2)));
}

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
    spend(a.length * b.length);
    const result = Array.from({ length: a.length + b.length - 1 }, () => ZERO);
    for (const [i, left] of a.entries()) {
        if (isNull(left)) continue;
        for (const [j, right] of b.entries()) {
            if (isNull(right)) continue;
            result[i + j] = add(result[i + j] ?? ZERO, multiply(left, right));
        }
    }
    return result;
}

/** Potenz mit ganzem Exponenten ab 0; ein Faktor xᵏ wird dabei nur verschoben. */
export function powerOfPolynomial(
    polynomial: RationalPolynomial,
    exponent: number,
): RationalPolynomial {
    const shift = Math.max(
        0,
        polynomial.findIndex((value) => !isNull(value)),
    );
    const factor = polynomial.slice(shift);
    let result: RationalPolynomial = [ONE];
    for (let index = 0; index < exponent; index += 1) {
        result = multiplyPolynomials(result, factor);
    }
    return result.length === 0
        ? []
        : [...Array.from({ length: shift * exponent }, () => ZERO), ...result];
}

export function dividePolynomials(
    dividend: RationalPolynomial,
    divisor: RationalPolynomial,
): { readonly quotient: RationalPolynomial; readonly rest: RationalPolynomial } {
    const lead = leadingOf(divisor);
    const offset = degreeOf(divisor);
    const rest = [...dividend];
    const quotient = Array.from({ length: Math.max(0, dividend.length - offset) }, () => ZERO);
    spend(quotient.length * divisor.length);
    for (let shift = quotient.length - 1; shift >= 0; shift -= 1) {
        const current = rest[shift + offset] ?? ZERO;
        if (isNull(current)) continue;
        const factor = divide(current, lead);
        quotient[shift] = factor;
        spendOnFraction(factor, divisor.length);
        for (const [index, value] of divisor.entries()) {
            if (isNull(value)) continue;
            const subtrahend = multiply(factor, value);
            rest[shift + index] = add(rest[shift + index] ?? ZERO, negate(subtrahend));
        }
    }
    return { quotient, rest: trim(rest.slice(0, offset)) };
}

export function toMonic(polynomial: RationalPolynomial): RationalPolynomial {
    return scalePolynomial(polynomial, divide(ONE, leadingOf(polynomial)));
}

/** Größter gemeinsamer Teiler mit Leitkoeffizient 1; zweier Nullpolynome ist er null. */
export function commonDivisor(a: RationalPolynomial, b: RationalPolynomial): RationalPolynomial {
    if (a.length === 0 || b.length === 0) {
        const other = a.length === 0 ? b : a;
        return other.length === 0 ? [] : toMonic(other);
    }
    // Über den Brüchen wüchsen die Koeffizienten der Reste ins Uferlose.
    const divisor = commonIntegerDivisor(
        primitive(toIntegerPolynomial(a)),
        primitive(toIntegerPolynomial(b)),
    );
    return toMonic(divisor.map((value) => rational(value)));
}

export function derivativeOf(polynomial: RationalPolynomial): RationalPolynomial {
    return polynomial.slice(1).map((value, index) => multiply(value, rational(BigInt(index + 1))));
}

/** Ganzzahliges Vielfaches, wie es die Nullstellensuche erwartet. */
export function toIntegerPolynomial(polynomial: RationalPolynomial): bigint[] {
    const denominator = polynomial.reduce((lcm, { d }) => leastCommonMultiple(lcm, d), 1n);
    return polynomial.map(({ n, d }) => (n * denominator) / d);
}

type Complex = readonly [re: number, im: number];

/**
 * Polynom mit den angegebenen Nullstellen, auf ganze Vielfache von 1/lead gerundet; `null`, wenn die
 * Koeffizienten zu groß für Gleitkommazahlen sind.
 */
function fromRoots(roots: readonly Complex[], lead: bigint): RationalPolynomial | null {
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
    if (!coefficients.every(([re]) => Number.isFinite(re))) return null;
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
        .map(({ re, im }): Block =>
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
        const found = findFactor(blocks, count, rest, lead);
        if (found === null) {
            count += 1;
            continue;
        }
        const { factor, selection } = found;
        factors.push(factor);
        rest = dividePolynomials(rest, factor).quotient;
        blocks = blocks.filter((block) => !selection.includes(block));
    }
    if (degreeOf(rest) > 0) factors.push(toMonic(rest));
    return factors;
}

/** Eine Nullstelle, bei komplexen zusammen mit ihrer konjugierten */
type Block = readonly Complex[];

/** Ein Teiler und die Nullstellen, aus denen er besteht */
interface FoundFactor {
    readonly selection: readonly Block[];
    readonly factor: RationalPolynomial;
}

const valueAt = (polynomial: readonly bigint[], x: bigint): bigint =>
    polynomial.reduceRight((value, coefficient) => value * x + coefficient, 0n);

/**
 * Nach Gauß teilt ein Teiler auch die ganzzahligen Vielfachen ohne gemeinsamen Faktor, sein Wert also
 * an jeder ganzen Stelle den des Polynoms. Fast alle Vorschläge scheiden so ohne Division aus.
 */
function mayDivide(divisor: readonly bigint[], dividend: readonly bigint[]): boolean {
    return [0n, 1n, -1n].every((x) => {
        const [part, whole] = [valueAt(divisor, x), valueAt(dividend, x)];
        return part === 0n ? whole === 0n : whole % part === 0n;
    });
}

function findFactor(
    blocks: readonly Block[],
    count: number,
    polynomial: RationalPolynomial,
    lead: bigint,
): FoundFactor | null {
    const integers = primitive(toIntegerPolynomial(polynomial));
    for (let start = 0; start + count <= blocks.length; start += 1) {
        for (const selection of selections(blocks.slice(start), count)) {
            const factor = fromRoots(selection.flat(), lead);
            if (factor === null || !mayDivide(primitive(toIntegerPolynomial(factor)), integers)) {
                continue;
            }
            if (dividePolynomials(polynomial, factor).rest.length === 0) {
                return { selection, factor };
            }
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
