import { ONE as RATIONAL_ONE, type Rational } from '../exact/rational.ts';
import {
    addPolynomials,
    commonDivisor,
    dividePolynomials,
    leadingOf,
    multiplyPolynomials,
    powerOfPolynomial,
    scalePolynomial,
    trim,
    type RationalPolynomial,
} from '../exact/rational-polynomial.ts';
import { divide } from '../exact/rational.ts';
import {
    integer,
    isInteger,
    isNumber,
    isZero,
    number,
    ONE,
    power,
    product,
    sum,
    ZERO,
    type Term,
} from './term.ts';

/** Höhere Potenzen von Summen werden nicht ausmultipliziert. */
const MAX_EXPONENT = 40;

function convolve(a: readonly Term[], b: readonly Term[]): Term[] {
    return Array.from({ length: a.length + b.length - 1 }, (_, degree) =>
        sum(
            ...a.flatMap((left, index) => {
                const right = b[degree - index];
                return right === undefined ? [] : [product(left, right)];
            }),
        ),
    );
}

/**
 * Koeffizienten eines Polynoms in der Variablen, der konstante zuerst. Sie dürfen Konstanten wie
 * √2 oder π enthalten. `null`, wenn der Term kein Polynom ist.
 */
export function coefficientsOf(term: Term): readonly Term[] | null {
    if (term.isConstant) return isZero(term) ? [] : [term];
    switch (term.type) {
        case 'variable':
            return [ZERO, ONE];
        case 'sum': {
            const parts = term.terms.map(coefficientsOf);
            const result: Term[] = [];
            for (const part of parts) {
                if (part === null) return null;
                for (const [degree, value] of part.entries()) {
                    result[degree] = sum(result[degree] ?? ZERO, value);
                }
            }
            return dropLeadingZeros(result);
        }
        case 'product': {
            let result: readonly Term[] = [ONE];
            for (const factor of term.factors) {
                const part = coefficientsOf(factor);
                if (part === null) return null;
                result = convolve(result, part);
            }
            return result;
        }
        case 'power': {
            const { base, exponent } = term;
            if (!isInteger(exponent) || exponent.value.n < 0n) return null;
            const count = Number(exponent.value.n);
            const part = coefficientsOf(base);
            if (part === null || (count > MAX_EXPONENT && base.type !== 'variable')) return null;
            if (base.type === 'variable') {
                return Array.from({ length: count + 1 }, (_, degree) =>
                    degree === count ? ONE : ZERO,
                );
            }
            let result: readonly Term[] = [ONE];
            for (let index = 0; index < count; index += 1) result = convolve(result, part);
            return result;
        }
        case 'number':
        case 'constant':
        case 'function':
            return null;
    }
}

function dropLeadingZeros(coefficients: readonly Term[]): Term[] {
    return coefficients.slice(0, coefficients.findLastIndex((value) => !isZero(value)) + 1);
}

export function toPolynomialDegree(term: Term): number | null {
    const coefficients = coefficientsOf(term);
    return coefficients === null ? null : coefficients.length - 1;
}

/** Koeffizienten b und a eines linearen Terms ax + b mit a ≠ 0. */
export function linearCoefficients(
    term: Term,
): { readonly slope: Term; readonly offset: Term } | null {
    const coefficients = coefficientsOf(term);
    const [offset, slope] = coefficients ?? [];
    return coefficients?.length === 2 && offset !== undefined && slope !== undefined
        ? { slope, offset }
        : null;
}

export function toRationalPolynomial(term: Term): RationalPolynomial | null {
    const coefficients = coefficientsOf(term);
    if (!coefficients?.every(isNumber)) return null;
    return trim(coefficients.map(({ value }) => value));
}

/** Term aus Koeffizienten, zum Beispiel 3x² − 1. */
export function fromCoefficients(coefficients: readonly Term[], x: Term): Term {
    return sum(
        ...coefficients.map((value, degree) =>
            degree === 0 ? value : product(value, power(x, integer(degree))),
        ),
    );
}

export function fromPolynomial(polynomial: RationalPolynomial, x: Term): Term {
    return fromCoefficients(polynomial.map(number), x);
}

export interface RationalFunction {
    readonly numerator: RationalPolynomial;
    /** Leitkoeffizient 1 */
    readonly denominator: RationalPolynomial;
}

/** Kürzt und macht den Leitkoeffizienten des Nenners zu 1. */
export function reduceFraction(
    numerator: RationalPolynomial,
    denominator: RationalPolynomial,
): RationalFunction {
    const divisor = commonDivisor(numerator, denominator);
    const [n, d] =
        divisor.length > 1
            ? [
                  dividePolynomials(numerator, divisor).quotient,
                  dividePolynomials(denominator, divisor).quotient,
              ]
            : [numerator, denominator];
    const scale: Rational = divide(RATIONAL_ONE, leadingOf(d));
    return { numerator: scalePolynomial(n, scale), denominator: scalePolynomial(d, scale) };
}

function combine(term: Term): RationalFunction | null {
    const polynomial = toRationalPolynomial(term);
    if (polynomial !== null) return { numerator: polynomial, denominator: [RATIONAL_ONE] };
    switch (term.type) {
        case 'sum':
        case 'product': {
            const isSum = term.type === 'sum';
            let result: RationalFunction = {
                numerator: isSum ? [] : [RATIONAL_ONE],
                denominator: [RATIONAL_ONE],
            };
            for (const child of isSum ? term.terms : term.factors) {
                const part = combine(child);
                if (part === null) return null;
                const denominator = multiplyPolynomials(result.denominator, part.denominator);
                const numerator = isSum
                    ? addPolynomials(
                          multiplyPolynomials(result.numerator, part.denominator),
                          multiplyPolynomials(part.numerator, result.denominator),
                      )
                    : multiplyPolynomials(result.numerator, part.numerator);
                result = reduceFraction(numerator, denominator);
            }
            return result;
        }
        case 'power': {
            if (!isInteger(term.exponent)) return null;
            const exponent = Number(term.exponent.value.n);
            const base = combine(term.base);
            if (base === null || Math.abs(exponent) > MAX_EXPONENT) return null;
            const numerator = powerOfPolynomial(base.numerator, Math.abs(exponent));
            const denominator = powerOfPolynomial(base.denominator, Math.abs(exponent));
            return exponent < 0
                ? reduceFraction(denominator, numerator)
                : { numerator, denominator };
        }
        default:
            return null;
    }
}

/** Gekürzter Bruch zweier Polynome mit rationalen Koeffizienten oder `null`. */
export function toRationalFunction(term: Term): RationalFunction | null {
    return combine(term);
}
