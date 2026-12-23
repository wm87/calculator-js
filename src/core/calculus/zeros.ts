import { degreeOf, factorPolynomial, toIntegerPolynomial } from '../exact/rational-polynomial.ts';
import { fromNumber, toNumber } from '../exact/rational.ts';
import { findRoots } from '../exact/polynomial.ts';
import { toFunction, valueOf } from './numeric.ts';
import { coefficientsOf, linearCoefficients } from './polynomials.ts';
import { simplify } from './simplify.ts';
import {
    call,
    childrenOf,
    constantValue,
    exp,
    HALF,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNegative,
    isNumber,
    isZero,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    replace,
    splitConstant,
    squareRoot,
    subtermsOf,
    subtract,
    sum,
    TWO,
    variable,
    X,
    ZERO,
    type FunctionName,
    type SumTerm,
    type Term,
} from './term.ts';

export interface Interval {
    readonly from: number;
    readonly to: number;
}

export interface Zero {
    readonly value: number;
    /** Exakter Wert oder `null`, wenn die Stelle nur numerisch bekannt ist */
    readonly exact: Term | null;
}

/** Mehr Lösungen in einem Intervall werden nicht einzeln verfolgt. */
const MAX_ZEROS = 200;
const SCAN_POINTS = 1200;
const SAME_POINT = 1e-9;

/** Zu viele Stellen, etwa Polstellen des Tangens in einem unendlichen Intervall */
export class TooManyZeros extends Error {}

const zeroAt = (exact: Term): Zero => ({ value: valueOf(exact), exact });

function isInside({ value }: Zero, { from, to }: Interval): boolean {
    const margin = SAME_POINT * Math.max(1, Math.abs(value));
    return value >= from - margin && value <= to + margin;
}

function unique(zeros: readonly Zero[]): Zero[] {
    const sorted = zeros
        .filter(({ value }) => Number.isFinite(value))
        .sort((a, b) => a.value - b.value);
    const result: Zero[] = [];
    for (const zero of sorted) {
        const last = result.at(-1);
        const isRepeated =
            last !== undefined &&
            Math.abs(last.value - zero.value) <= SAME_POINT * Math.max(1, Math.abs(zero.value));
        if (!isRepeated) result.push(zero);
        else if (last.exact === null) result[result.length - 1] = zero;
    }
    if (result.length > MAX_ZEROS) throw new TooManyZeros();
    return result;
}

/** Lösungen von ax² + bx + c = 0 mit beliebigen Konstanten */
function solveQuadratic(c: Term, b: Term, a: Term): Term[] {
    const discriminant = simplify(subtract(power(b, TWO), product(integer(4), a, c)));
    const size = constantValue(discriminant);
    if (size < 0) return [];
    const scale = reciprocal(product(TWO, a));
    if (isZero(discriminant)) return [product(negate(b), scale)];
    const root = squareRoot(discriminant);
    return [sum(negate(b), root), subtract(negate(b), root)].map((part) =>
        simplify(product(part, scale)),
    );
}

/** Reelle Nullstellen eines Polynoms, exakt für Faktoren bis zum Grad zwei und x⁴ + px² + q */
function solvePolynomial(coefficients: readonly Term[]): Zero[] {
    const [c = ZERO, b = ZERO, a = ZERO] = coefficients;
    if (coefficients.length <= 1) return [];
    if (coefficients.length === 2) return [zeroAt(negate(quotient(c, b)))];
    if (coefficients.length === 3) return solveQuadratic(c, b, a).map(zeroAt);
    if (coefficients.length === 5 && isZero(b) && isZero(coefficients[3] ?? ZERO)) {
        return solveQuadratic(c, a, coefficients[4] ?? ONE)
            .filter((square) => constantValue(square) >= 0)
            .flatMap((square) => [squareRoot(square), negate(squareRoot(square))])
            .map(zeroAt);
    }
    if (!coefficients.every(isNumber))
        return scan(fromTerms(coefficients), { from: -1e6, to: 1e6 });
    const factors = factorPolynomial(coefficients.map(({ value }) => value)) ?? [];
    return factors.flatMap(({ factor }) => {
        if (
            degreeOf(factor) <= 2 ||
            (degreeOf(factor) === 4 && factor[1]?.n === 0n && factor[3]?.n === 0n)
        ) {
            return solvePolynomial(factor.map(number));
        }
        return findRoots(toIntegerPolynomial(factor))
            .filter(({ im }) => im === 0)
            .map(({ re }) => ({ value: typeof re === 'number' ? re : toNumber(re), exact: null }));
    });
}

function fromTerms(coefficients: readonly Term[]): Term {
    return sum(
        ...coefficients.map((value, degree) =>
            degree === 0 ? value : product(value, power(X, integer(degree))),
        ),
    );
}

/** Vorzeichenwechsel und Berührstellen auf einem Raster, danach Bisektion */
function scan(term: Term, { from, to }: Interval): Zero[] {
    if (!Number.isFinite(from) || !Number.isFinite(to)) throw new TooManyZeros();
    const f = toFunction(term);
    const step = (to - from) / SCAN_POINTS;
    const zeros: Zero[] = [];
    let previous = f(from);
    for (let index = 1; index <= SCAN_POINTS; index += 1) {
        const right = from + index * step;
        const value = f(right);
        if (value === 0) {
            zeros.push({ value: right, exact: null });
        } else if (previous * value < 0) {
            let [low, high] = [right - step, right];
            const sign = Math.sign(previous);
            for (let iteration = 0; iteration < 60; iteration += 1) {
                const middle = 0.5 * (low + high);
                if (Math.sign(f(middle)) === sign) low = middle;
                else high = middle;
            }
            zeros.push({ value: 0.5 * (low + high), exact: null });
        }
        previous = value;
    }
    return zeros;
}

/** Wertebereich eines Terms auf dem Intervall, abgetastet; nur zum Begrenzen der Perioden */
function rangeOf(term: Term, { from, to }: Interval): Interval {
    const linear = linearCoefficients(term);
    if (linear !== null) {
        const ends = [from, to].map(
            (x) => constantValue(linear.slope) * x + constantValue(linear.offset),
        );
        return { from: Math.min(...ends), to: Math.max(...ends) };
    }
    if (!Number.isFinite(from) || !Number.isFinite(to)) return { from: -Infinity, to: Infinity };
    const f = toFunction(term);
    const values = Array.from({ length: 400 }, (_, index) => f(from + ((to - from) * index) / 399));
    const known = values.filter((value) => !Number.isNaN(value));
    return { from: Math.min(...known) - 1, to: Math.max(...known) + 1 };
}

/** Lösungen u = start + k·period innerhalb des Wertebereichs von u */
function periodic(inner: Term, starts: readonly Term[], period: Term, interval: Interval): Zero[] {
    const { from, to } = rangeOf(inner, interval);
    const width = constantValue(period);
    if ((to - from) / width > MAX_ZEROS || !Number.isFinite(to - from)) throw new TooManyZeros();
    return starts.flatMap((start) => {
        const zeros: Zero[] = [];
        const offset = valueOf(start);
        const first = Math.ceil((from - offset) / width - SAME_POINT);
        for (let k = first; offset + k * width <= to + SAME_POINT; k += 1) {
            zeros.push(...solveFor(inner, sum(start, product(integer(k), period)), interval));
        }
        return zeros;
    });
}

/** Funktionen, die nur bei u = 0 verschwinden */
const VANISHING_AT_ZERO: ReadonlySet<FunctionName> = new Set<FunctionName>([
    'C',
    'S',
    'Si',
    'abs',
    'asin',
    'atan',
    'erf',
    'erfi',
    'sinh',
    'tanh',
]);

/** Löst term = value nach x auf, indem die äußerste Funktion schrittweise umgekehrt wird. */
function solveFor(term: Term, value: Term, interval: Interval): Zero[] {
    if (isZero(value)) return findZeros(term, interval);
    const target = constantValue(value);
    if (Number.isNaN(target)) return findZeros(subtract(term, value), interval);
    if (coefficientsOf(term) !== null) return findZeros(subtract(term, value), interval);
    const [scale, rest] = splitConstant(term);
    if (scale.key !== ONE.key) return solveFor(rest, quotient(value, scale), interval);
    if (term.type === 'power') {
        const { base, exponent } = term;
        if (isExponential(term)) {
            return target > 0 ? solveFor(exponent, call('ln', value), interval) : [];
        }
        if (base.isConstant) {
            if (target <= 0) return [];
            return solveFor(exponent, quotient(call('ln', value), call('ln', base)), interval);
        }
        if (!isNumber(exponent)) return scan(subtract(term, value), interval);
        const isEven = isInteger(exponent) && exponent.value.n % 2n === 0n;
        if (target < 0 && (isEven || !isInteger(exponent))) return [];
        const size = power(target < 0 ? negate(value) : value, reciprocal(exponent));
        const root = target < 0 ? negate(size) : size;
        return isEven
            ? [...solveFor(base, root, interval), ...solveFor(base, negate(root), interval)]
            : solveFor(base, root, interval);
    }
    if (term.type === 'function') {
        const { name, argument } = term;
        const double = product(TWO, PI);
        switch (name) {
            case 'ln':
                return solveFor(argument, exp(value), interval);
            case 'abs':
                if (target < 0) return [];
                return [
                    ...solveFor(argument, value, interval),
                    ...solveFor(argument, negate(value), interval),
                ];
            case 'sin': {
                if (Math.abs(target) > 1) return [];
                const angle = call('asin', value);
                return periodic(argument, [angle, subtract(PI, angle)], double, interval);
            }
            case 'cos': {
                if (Math.abs(target) > 1) return [];
                const angle = call('acos', value);
                return periodic(argument, [angle, negate(angle)], double, interval);
            }
            case 'tan':
                return periodic(argument, [call('atan', value)], PI, interval);
            case 'atan':
                if (Math.abs(target) >= Math.PI / 2) return [];
                return solveFor(argument, call('tan', value), interval);
            default:
                break;
        }
    }
    return scan(subtract(term, value), interval);
}

/** a·sin u + b·cos u + c = 0 über t = tan(u/2) */
function solveHarmonic(term: SumTerm, interval: Interval): Zero[] | null {
    const parts = { sin: ZERO as Term, cos: ZERO as Term, constant: ZERO as Term };
    let argument: Term | null = null;
    for (const part of term.terms) {
        const [coefficient, rest] = splitConstant(part);
        if (rest.isConstant) {
            parts.constant = sum(parts.constant, part);
        } else if (isFunction(rest, 'sin', 'cos')) {
            if (argument !== null && argument.key !== rest.argument.key) return null;
            argument = rest.argument;
            parts[rest.name] = sum(parts[rest.name], coefficient);
        } else {
            return null;
        }
    }
    if (argument === null) return null;
    const { sin: a, cos: b, constant: c } = parts;
    if (isZero(c)) {
        return periodic(argument, [call('atan', negate(quotient(b, a)))], PI, interval);
    }
    const square = simplify(subtract(c, b));
    const starts = isZero(square)
        ? [PI, product(integer(-2), call('atan', quotient(sum(b, c), product(TWO, a))))]
        : solveQuadratic(sum(b, c), product(TWO, a), square).map((t) =>
              product(TWO, call('atan', t)),
          );
    return periodic(argument, starts, product(TWO, PI), interval);
}

/** Summe, die ein Polynom in einer einzigen Funktion von x ist, etwa e^(2x) − 3eˣ + 2 */
function solveByKernel(term: SumTerm, interval: Interval): Zero[] | null {
    const kernels = new Map(
        subtermsOf(term)
            .filter(
                (part) => !part.isConstant && (part.type === 'function' || part.type === 'power'),
            )
            .map((part) => [part.key, part]),
    );
    const t = variable('t');
    for (const candidate of kernels.values()) {
        const replaced = replacePowers(term, candidate, t);
        if (subtermsOf(replaced).some((part) => part.key === X.key)) continue;
        const coefficients = coefficientsOf(replaced);
        if (coefficients === null) continue;
        return solvePolynomial(coefficients).flatMap(({ value, exact }) =>
            exact === null
                ? scan(subtract(candidate, number(fromNumber(value))), interval)
                : solveFor(candidate, exact, interval),
        );
    }
    return null;
}

function replacePowers(term: Term, kernel: Term, t: Term): Term {
    if (isExponential(kernel)) {
        const visit = (part: Term): Term => {
            if (isExponential(part) && !part.isConstant) {
                const ratio = quotient(part.exponent, kernel.exponent);
                if (isInteger(ratio) && !isNegative(ratio)) return power(t, ratio);
            }
            if (childrenOf(part).length === 0) return part;
            return part.type === 'sum'
                ? sum(...part.terms.map(visit))
                : part.type === 'product'
                  ? product(...part.factors.map(visit))
                  : part;
        };
        return visit(term);
    }
    return replace(term, kernel, t);
}

function findZeros(term: Term, interval: Interval): Zero[] {
    if (term.isConstant) return [];
    switch (term.type) {
        case 'variable':
            return [zeroAt(ZERO)];
        case 'product':
            return term.factors.flatMap((factor) => findZeros(factor, interval));
        case 'power':
            // Potenzen mit negativem Exponenten und Exponentialfunktionen werden nie null.
            return isNumber(term.exponent) && !isNegative(term.exponent)
                ? findZeros(term.base, interval)
                : [];
        case 'function': {
            const { name, argument } = term;
            if (name === 'sin') return periodic(argument, [ZERO], PI, interval);
            if (name === 'tan') return periodic(argument, [ZERO], PI, interval);
            if (name === 'cos') return periodic(argument, [product(HALF, PI)], PI, interval);
            if (name === 'ln' || name === 'acos') return solveFor(argument, ONE, interval);
            if (name === 'cosh') return [];
            return VANISHING_AT_ZERO.has(name)
                ? findZeros(argument, interval)
                : scan(term, interval);
        }
        case 'sum': {
            const coefficients = coefficientsOf(term);
            if (coefficients !== null) return solvePolynomial(coefficients);
            return (
                solveByKernel(term, interval) ??
                solveHarmonic(term, interval) ??
                scan(term, interval)
            );
        }
        case 'number':
        case 'constant':
            return [];
    }
}

/** Nullstellen im abgeschlossenen Intervall, exakt, soweit sich die Gleichung auflösen lässt */
export function zerosIn(term: Term, interval: Interval): Zero[] {
    return unique(findZeros(term, interval).filter((zero) => isInside(zero, interval)));
}

/**
 * Stellen, an denen der Term nicht glatt oder nicht definiert sein kann: Nullstellen von Nennern
 * und Radikanden, Randpunkte von Logarithmen und Arkusfunktionen sowie Pole des Tangens.
 */
export function singularPointsIn(term: Term, interval: Interval): Zero[] {
    const zeros: Zero[] = [];
    for (const part of subtermsOf(term)) {
        if (part.isConstant) continue;
        if (part.type === 'power') {
            const { base, exponent } = part;
            const isSmooth = isInteger(exponent) && !isNegative(exponent);
            if (!base.isConstant && !isSmooth) zeros.push(...findZeros(base, interval));
        } else if (isFunction(part, 'ln', 'Ei', 'Ci')) {
            zeros.push(...findZeros(part.argument, interval));
        } else if (isFunction(part, 'tan')) {
            zeros.push(...findZeros(call('cos', part.argument), interval));
        } else if (isFunction(part, 'asin', 'acos')) {
            zeros.push(
                ...solveFor(part.argument, ONE, interval),
                ...solveFor(part.argument, integer(-1), interval),
            );
        }
    }
    return unique(zeros.filter((zero) => isInside(zero, interval)));
}
