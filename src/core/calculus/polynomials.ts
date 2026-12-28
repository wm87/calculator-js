import { Memo, spend } from '../budget.ts';
import { ONE as RATIONAL_ONE, type Rational } from '../exact/rational.ts';
import {
    addPolynomials,
    commonDivisor,
    degreeOf,
    dividePolynomials,
    leadingOf,
    multiplyPolynomials,
    powerOfPolynomial,
    scalePolynomial,
    toMonic,
    trim,
    type RationalPolynomial,
} from '../exact/rational-polynomial.ts';
import { divide } from '../exact/rational.ts';
import {
    expand,
    integer,
    isInteger,
    isNumber,
    isOne,
    isZero,
    number,
    ONE,
    power,
    product,
    quotient,
    splitConstant,
    splitPower,
    subtract,
    sum,
    termsOf,
    ZERO,
    type PowerTerm,
    type Term,
} from './term.ts';

/** Höhere Potenzen von Summen werden nicht ausmultipliziert. */
const MAX_EXPONENT = 40;
/** Polynome höheren Grades werden nicht mehr als Liste aller Koeffizienten geführt. */
const MAX_DEGREE = 1000;

/** Ab so vielen Zeichen im Schlüssel wird ein Koeffizient ausmultipliziert. */
const MAX_NESTED_LENGTH = 300;
/** Zeichen, deren Ausmultiplizieren einen Rechenschritt kostet */
const EXPANDED_PER_STEP = 2;

/**
 * Löst die Klammern eines langen Koeffizienten auf. Bei jeder Multiplikation mit x² + πx + e steckt er
 * in den Klammern der drei nächsten; für (x² + πx + e)¹⁸ wären es viele Millionen Zeichen.
 */
export function flatten(coefficient: Term): Term {
    const { length } = coefficient.key;
    if (length <= MAX_NESTED_LENGTH || isNumber(coefficient)) return coefficient;
    spend(Math.ceil(length / EXPANDED_PER_STEP));
    return expand(coefficient);
}

/** Fasst die Beiträge zu jedem Grad zusammen; bei hohen Graden sind die meisten null. */
const collect = (parts: readonly (readonly Term[])[]): Term[] =>
    parts.map(([first = ZERO, ...others]) =>
        others.length === 0 ? first : flatten(sum(first, ...others)),
    );

function convolve(a: readonly Term[], b: readonly Term[]): Term[] {
    if (a.every(isNumber) && b.every(isNumber)) {
        const [left, right] = [a, b].map((part) => part.map(({ value }) => value));
        return multiplyPolynomials(left ?? [], right ?? []).map(number);
    }
    spend(a.length * b.length);
    const parts = Array.from({ length: a.length + b.length - 1 }, (): Term[] => []);
    for (const [i, left] of a.entries()) {
        if (isZero(left)) continue;
        for (const [j, right] of b.entries()) {
            if (!isZero(right)) parts[i + j]?.push(product(left, right));
        }
    }
    return collect(parts);
}

/**
 * Höchstmöglicher Grad, abgelesen ohne auszumultiplizieren; `null`, wenn der Term kein Polynom oder
 * sein Grad zu hoch ist
 */
function degreeLimitOf(term: Term): number | null {
    if (term.isConstant) return 0;
    const all = (parts: readonly Term[], join: (a: number, b: number) => number): number | null =>
        parts.reduce<number | null>((total, part) => {
            const degree = total === null ? null : degreeLimitOf(part);
            if (total === null || degree === null) return null;
            const joined = join(total, degree);
            return joined > MAX_DEGREE ? null : joined;
        }, 0);
    switch (term.type) {
        case 'variable':
            return 1;
        case 'sum':
            return all(term.terms, Math.max);
        case 'product':
            return all(term.factors, (a, b) => a + b);
        case 'power': {
            const { base, exponent } = term;
            if (!isInteger(exponent) || exponent.value.n < 0n) return null;
            const count = Number(exponent.value.n);
            if (count > (base.type === 'variable' ? MAX_DEGREE : MAX_EXPONENT)) return null;
            const degree = degreeLimitOf(base);
            return degree === null || degree * count > MAX_DEGREE ? null : degree * count;
        }
        case 'number':
        case 'constant':
        case 'function':
            return null;
    }
}

export const isPolynomial = (term: Term): boolean => degreeLimitOf(term) !== null;

/**
 * Koeffizienten eines Polynoms in der Variablen, der konstante zuerst. Sie dürfen Konstanten wie
 * √2 oder π enthalten. `null`, wenn der Term kein Polynom oder sein Grad zu hoch ist.
 */
export const coefficientsOf = (term: Term): readonly Term[] | null =>
    isPolynomial(term) ? multiplyOutTerm(term) : null;

/** Ob ein Polynom schon als Summe von Potenzen dasteht und nichts auszumultiplizieren ist */
export const isMultipliedOut = (polynomial: Term): boolean =>
    termsOf(polynomial).every((part) => {
        const [, rest] = splitConstant(part);
        return isOne(rest) || splitPower(rest)[0].type === 'variable';
    });

/** Dieselbe Potenz kommt bei jeder Umformung eines Integranden wieder vor. */
const knownPowers = new Memo<readonly Term[]>(100);

function multiplyOutPower({ base, key }: PowerTerm, count: number): readonly Term[] {
    const known = knownPowers.get(key);
    if (known !== undefined) return known;
    const part = multiplyOutTerm(base);
    const result = Array.from({ length: count }, () => part).reduce(convolve);
    knownPowers.set(key, result);
    return result;
}

/** Koeffizienten eines Terms, der bekanntermaßen ein Polynom ist */
function multiplyOutTerm(term: Term): readonly Term[] {
    if (term.isConstant) return isZero(term) ? [] : [term];
    switch (term.type) {
        case 'variable':
            return [ZERO, ONE];
        case 'sum': {
            const parts: Term[][] = [];
            for (const coefficients of term.terms.map(multiplyOutTerm)) {
                while (parts.length < coefficients.length) parts.push([]);
                for (const [degree, value] of coefficients.entries()) {
                    if (!isZero(value)) parts[degree]?.push(value);
                }
            }
            return dropLeadingZeros(collect(parts));
        }
        case 'product':
            return term.factors.map(multiplyOutTerm).reduce(convolve);
        case 'power': {
            const count = isInteger(term.exponent) ? Number(term.exponent.value.n) : 0;
            if (term.base.type === 'variable') {
                return Array.from({ length: count + 1 }, (_, degree) =>
                    degree === count ? ONE : ZERO,
                );
            }
            return multiplyOutPower(term, count);
        }
        default:
            throw new TypeError(`Kein Polynom: ${term.key}`);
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

/** Polynomdivision mit Koeffizienten, die auch √2 oder π enthalten dürfen */
export function divideCoefficients(
    dividend: readonly Term[],
    divisor: readonly Term[],
): { readonly whole: readonly Term[]; readonly rest: readonly Term[] } {
    const lead = divisor.at(-1) ?? ONE;
    const rest = [...dividend];
    const whole: Term[] = [];
    while (rest.length >= divisor.length) {
        spend(divisor.length);
        const factor = quotient(rest.at(-1) ?? ZERO, lead);
        const offset = rest.length - divisor.length;
        for (const [index, value] of divisor.entries()) {
            const position = offset + index;
            rest[position] = flatten(subtract(rest[position] ?? ZERO, product(factor, value)));
        }
        rest.pop();
        whole.unshift(factor);
    }
    return { whole, rest };
}

export interface RationalFunction {
    readonly numerator: RationalPolynomial;
    /** Leitkoeffizient 1 */
    readonly denominator: RationalPolynomial;
}

/** Kürzt und macht den Leitkoeffizienten des Nenners zu 1. */
function reduceFraction(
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

/** Bruch, dessen Nenner in Potenzen zerlegt bleibt; so finden sich gemeinsame Nenner von selbst. */
interface FactoredFraction {
    readonly numerator: RationalPolynomial;
    readonly denominator: readonly Divisor[];
}

interface Divisor {
    /** Leitkoeffizient 1 */
    readonly base: RationalPolynomial;
    readonly exponent: number;
}

const whole = (numerator: RationalPolynomial): FactoredFraction => ({ numerator, denominator: [] });

const isSamePolynomial = (a: RationalPolynomial, b: RationalPolynomial): boolean =>
    a.length === b.length && a.every(({ n, d }, index) => n === b[index]?.n && d === b[index].d);

/** Vereinigt zwei Nenner; `join` bestimmt den Exponenten gemeinsamer Faktoren. */
function joinDivisors(
    a: readonly Divisor[],
    b: readonly Divisor[],
    join: (left: number, right: number) => number,
): Divisor[] {
    const result = [...a];
    for (const { base, exponent } of b) {
        const index = result.findIndex((other) => isSamePolynomial(other.base, base));
        const known = result[index];
        if (known === undefined) result.push({ base, exponent });
        else result[index] = { base, exponent: join(known.exponent, exponent) };
    }
    return result;
}

const multiplyOut = (divisors: readonly Divisor[]): RationalPolynomial =>
    divisors.reduce<RationalPolynomial>(
        (result, { base, exponent }) =>
            multiplyPolynomials(result, powerOfPolynomial(base, exponent)),
        [RATIONAL_ONE],
    );

const degreeOfDivisors = (divisors: readonly Divisor[]): number =>
    divisors.reduce((total, { base, exponent }) => total + degreeOf(base) * exponent, 0);

function addFractions(parts: readonly FactoredFraction[]): FactoredFraction | null {
    const denominator = parts.reduce<Divisor[]>(
        (result, part) => joinDivisors(result, part.denominator, Math.max),
        [],
    );
    if (degreeOfDivisors(denominator) > MAX_DEGREE) return null;
    const numerator = parts.reduce<RationalPolynomial>((total, part) => {
        // Was dem Nenner des Summanden zum Hauptnenner fehlt
        const missing = denominator.map(({ base, exponent }) => {
            const own = part.denominator.find((other) => isSamePolynomial(other.base, base));
            return { base, exponent: exponent - (own?.exponent ?? 0) };
        });
        return addPolynomials(total, multiplyPolynomials(part.numerator, multiplyOut(missing)));
    }, []);
    return { numerator, denominator };
}

function multiplyFractions(parts: readonly FactoredFraction[]): FactoredFraction | null {
    const degree = parts.reduce((total, { numerator }) => total + degreeOf(numerator), 0);
    if (degree > MAX_DEGREE) return null;
    return {
        numerator: parts.reduce<RationalPolynomial>(
            (result, { numerator }) => multiplyPolynomials(result, numerator),
            [RATIONAL_ONE],
        ),
        denominator: parts.reduce<Divisor[]>(
            (result, part) => joinDivisors(result, part.denominator, (a, b) => a + b),
            [],
        ),
    };
}

function invertFraction({ numerator, denominator }: FactoredFraction): FactoredFraction {
    const scale = divide(RATIONAL_ONE, leadingOf(numerator));
    return {
        numerator: scalePolynomial(multiplyOut(denominator), scale),
        denominator: degreeOf(numerator) > 0 ? [{ base: toMonic(numerator), exponent: 1 }] : [],
    };
}

function combineAll(terms: readonly Term[]): FactoredFraction[] | null {
    const parts: FactoredFraction[] = [];
    for (const term of terms) {
        const part = combine(term);
        if (part === null) return null;
        parts.push(part);
    }
    return parts;
}

function combine(term: Term): FactoredFraction | null {
    const polynomial = toRationalPolynomial(term);
    if (polynomial !== null) return whole(polynomial);
    switch (term.type) {
        case 'sum': {
            const parts = combineAll(term.terms);
            return parts === null ? null : addFractions(parts);
        }
        case 'product': {
            const parts = combineAll(term.factors);
            return parts === null ? null : multiplyFractions(parts);
        }
        case 'power': {
            if (!isInteger(term.exponent)) return null;
            const exponent = Number(term.exponent.value.n);
            const count = Math.abs(exponent);
            if (count > (term.base.type === 'variable' ? MAX_DEGREE : MAX_EXPONENT)) return null;
            const inner = combine(term.base);
            if (inner === null || inner.numerator.length === 0) return null;
            const base = exponent < 0 ? invertFraction(inner) : inner;
            const degree = Math.max(degreeOf(base.numerator), degreeOfDivisors(base.denominator));
            if (degree * count > MAX_DEGREE) return null;
            return {
                numerator: powerOfPolynomial(base.numerator, count),
                denominator: base.denominator.map((divisor) => ({
                    base: divisor.base,
                    exponent: divisor.exponent * count,
                })),
            };
        }
        default:
            return null;
    }
}

/** Gekürzter Bruch zweier Polynome mit rationalen Koeffizienten oder `null`. */
export function toRationalFunction(term: Term): RationalFunction | null {
    const fraction = combine(term);
    return fraction === null
        ? null
        : reduceFraction(fraction.numerator, multiplyOut(fraction.denominator));
}
