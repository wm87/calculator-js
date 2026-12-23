import { CalculatorError } from '../errors.ts';
import {
    add as addRationals,
    multiply as multiplyRationals,
    negate as negateRational,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { differentiate } from './differentiate.ts';
import { isProvablyZero } from './identity.ts';
import { valueOf } from './numeric.ts';
import { simplify } from './simplify.ts';
import {
    call,
    exp,
    fraction,
    GAMMA,
    HALF,
    integer,
    isNumber,
    isZero,
    MINUS_ONE,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    replace,
    subtract,
    sum,
    variable,
    X,
    ZERO,
    type FunctionName,
    type Term,
} from './term.ts';

/**
 * Verhalten eines Terms am Rand: Er wird in eine Reihe aus Gliedern c·sᵃ·(ln s)ᵇ·e^(P(s)) für
 * s → ∞ entwickelt. Daraus folgen exakte Grenzwerte und nach dem Grenzwertkriterium, ob ein
 * uneigentliches Integral konvergiert.
 */

/** Größenordnung sᵃ·(ln s)ᵇ·e^(P(s)); P hat nur positive Exponenten */
interface Order {
    readonly power: Rational;
    readonly log: Rational;
    readonly exponent: readonly { readonly power: Rational; readonly coefficient: Term }[];
}

interface Monomial extends Order {
    readonly coefficient: Term;
}

/** Nach fallender Ordnung sortierte Glieder und die Ordnung des Fehlers; ohne Fehler exakt */
interface Series {
    readonly terms: readonly Monomial[];
    readonly error: Order | null;
}

export type Side = 'above' | 'below';

/** Stelle, an der ein Grenzwert gebildet wird */
export type Location =
    | { readonly type: 'infinity'; readonly sign: -1 | 1 }
    | { readonly type: 'point'; readonly point: Term; readonly side: Side };

export type Limit =
    | { readonly type: 'finite'; readonly value: Term }
    | { readonly type: 'infinite'; readonly sign: -1 | 1 }
    | { readonly type: 'undefined' }
    | { readonly type: 'unknown' };

export type Convergence =
    | { readonly type: 'converges'; readonly leading: Term | null }
    | { readonly type: 'diverges'; readonly leading: Term; readonly sign: -1 | 1 }
    | { readonly type: 'undefined' }
    | { readonly type: 'unknown' };

const S = variable('s');
const NONE = rational(0n);
const WHOLE = rational(1n);
/** So viele Glieder einer Taylorreihe werden mitgeführt; sie gleichen Auslöschung aus. */
const TAYLOR_ORDER = 6;
const MAX_TERMS = 24;
const NUMERIC_ZERO = 1e-10;

const UNIT: Order = { power: NONE, log: NONE, exponent: [] };
/** Kleiner als jede Potenz von s, die in Rechnungen vorkommt */
const NEGLIGIBLE: Order = { power: rational(-400n), log: NONE, exponent: [] };

/** Die Entwicklung gelingt nicht, eine Aussage ist damit nicht möglich. */
class Undecided extends Error {}
/** Der Term ist in der Umgebung der Stelle nicht reell. */
class NotReal extends Error {}

// --- Ordnungen -----------------------------------------------------------------------------------

function signOf(constant: Term): number {
    const value = valueOf(constant);
    if (Number.isNaN(value)) throw new Undecided();
    if (Math.abs(value) > NUMERIC_ZERO) return Math.sign(value);
    if (isProvablyZero(constant)) return 0;
    throw new Undecided();
}

const compareRationals = (a: Rational, b: Rational): number => {
    const difference = a.n * b.d - b.n * a.d;
    return difference === 0n ? 0 : difference > 0n ? 1 : -1;
};

function addExponents(
    a: Order['exponent'],
    b: Order['exponent'],
    factor: Term = ONE,
): Order['exponent'] {
    const collected = new Map<string, { readonly power: Rational; coefficient: Term }>();
    for (const [list, scale] of [
        [a, ONE],
        [b, factor],
    ] as const) {
        for (const { power: degree, coefficient } of list) {
            const key = number(degree).key;
            const present = collected.get(key)?.coefficient ?? ZERO;
            collected.set(key, {
                power: degree,
                coefficient: sum(present, product(scale, coefficient)),
            });
        }
    }
    return [...collected.values()]
        .filter(({ coefficient }) => !isZero(coefficient) && signOf(coefficient) !== 0)
        .sort((left, right) => compareRationals(right.power, left.power));
}

/** Positiv, wenn `a` für s → ∞ schneller wächst als `b` */
function compareOrders(a: Order, b: Order): number {
    const [leading] = addExponents(a.exponent, b.exponent, MINUS_ONE);
    if (leading !== undefined) return signOf(leading.coefficient);
    return compareRationals(a.power, b.power) || compareRationals(a.log, b.log);
}

function multiplyOrders(a: Order, b: Order): Order {
    return {
        power: addRationals(a.power, b.power),
        log: addRationals(a.log, b.log),
        exponent: addExponents(a.exponent, b.exponent),
    };
}

function largerOrder(...orders: readonly (Order | null)[]): Order | null {
    return orders.reduce<Order | null>((largest, order) => {
        if (order === null) return largest;
        return largest === null || compareOrders(order, largest) > 0 ? order : largest;
    }, null);
}

// --- Rechnen mit Reihen --------------------------------------------------------------------------

function normalize(terms: readonly Monomial[], error: Order | null): Series {
    const merged: Monomial[] = [];
    for (const term of terms) {
        const index = merged.findIndex((other) => compareOrders(other, term) === 0);
        const other = merged[index];
        if (other === undefined) merged.push(term);
        else merged[index] = { ...other, coefficient: sum(other.coefficient, term.coefficient) };
    }
    const visible = merged
        .map((term) => ({ ...term, coefficient: simplify(term.coefficient) }))
        .filter((term) => signOf(term.coefficient) !== 0)
        .filter((term) => error === null || compareOrders(term, error) > 0)
        .sort((a, b) => compareOrders(b, a));
    const [dropped] = visible.slice(MAX_TERMS);
    return { terms: visible.slice(0, MAX_TERMS), error: largerOrder(error, dropped ?? null) };
}

const constantSeries = (value: Term): Series =>
    normalize(isZero(value) ? [] : [{ ...UNIT, coefficient: value }], null);

const errorSeries = (error: Order): Series => ({ terms: [], error });

function addSeries(a: Series, b: Series): Series {
    return normalize([...a.terms, ...b.terms], largerOrder(a.error, b.error));
}

function multiplySeries(a: Series, b: Series): Series {
    const terms = a.terms.flatMap((left) =>
        b.terms.map((right) => ({
            ...multiplyOrders(left, right),
            coefficient: product(left.coefficient, right.coefficient),
        })),
    );
    const [leadA, leadB] = [a.terms[0] ?? a.error, b.terms[0] ?? b.error];
    const errors = [
        a.error === null || leadB == null ? null : multiplyOrders(a.error, leadB),
        b.error === null || leadA == null ? null : multiplyOrders(b.error, leadA),
    ];
    return normalize(terms, largerOrder(...errors));
}

const scaleSeries = (series: Series, factor: Term): Series =>
    multiplySeries(series, constantSeries(factor));

function powerOfOrder(order: Order, exponent: Rational): Order {
    return {
        power: multiplyRationals(order.power, exponent),
        log: multiplyRationals(order.log, exponent),
        exponent: addExponents([], order.exponent, number(exponent)),
    };
}

/** Σ cₖ·δᵏ für eine Reihe δ, die gegen null geht */
function composeTaylor(coefficients: readonly Term[], delta: Series): Series {
    let result = constantSeries(coefficients[0] ?? ZERO);
    let current = constantSeries(ONE);
    for (const coefficient of coefficients.slice(1)) {
        current = multiplySeries(current, delta);
        result = addSeries(result, scaleSeries(current, coefficient));
    }
    const lead = delta.terms[0] ?? delta.error;
    if (lead === null) return result;
    const rest = powerOfOrder(lead, rational(BigInt(coefficients.length)));
    return addSeries(result, errorSeries(rest));
}

interface Split {
    readonly lead: Monomial;
    /** Rest geteilt durch das führende Glied */
    readonly delta: Series;
}

function splitLeading(series: Series): Split {
    const [lead] = series.terms;
    if (lead === undefined) throw new Undecided();
    const inverse: Series = {
        terms: [
            { ...powerOfOrder(lead, rational(-1n)), coefficient: reciprocal(lead.coefficient) },
        ],
        error: null,
    };
    const rest: Series = { terms: series.terms.slice(1), error: series.error };
    return { lead, delta: multiplySeries(rest, inverse) };
}

function powerOfSeries(base: Series, exponent: Rational): Series {
    if (exponent.d === 1n && exponent.n >= 0n && exponent.n <= 12n) {
        let result = constantSeries(ONE);
        for (let index = 0n; index < exponent.n; index += 1n) result = multiplySeries(result, base);
        return result;
    }
    if (base.terms.length === 0) {
        if (exponent.n < 0n) throw new Undecided();
        return base.error === null ? base : errorSeries(powerOfOrder(base.error, exponent));
    }
    const { lead, delta } = splitLeading(base);
    if (exponent.d !== 1n && signOf(lead.coefficient) < 0) throw new NotReal();
    const binomials: Term[] = [ONE];
    for (let k = 1; k < TAYLOR_ORDER; k += 1) {
        const factor = quotient(sum(number(exponent), integer(1 - k)), integer(k));
        binomials.push(product(binomials[k - 1] ?? ONE, factor));
    }
    const outside: Series = {
        terms: [
            {
                ...powerOfOrder(lead, exponent),
                coefficient: power(lead.coefficient, number(exponent)),
            },
        ],
        error: null,
    };
    return multiplySeries(outside, composeTaylor(binomials, delta));
}

/** Zerlegt in unbeschränkte Glieder, Konstante und Rest, der gegen null geht. */
function splitByGrowth(series: Series) {
    const growing = series.terms.filter((term) => compareOrders(term, UNIT) > 0);
    const constant = series.terms.find((term) => compareOrders(term, UNIT) === 0);
    const small: Series = {
        terms: series.terms.filter((term) => compareOrders(term, UNIT) < 0),
        error: series.error,
    };
    const isPrecise = series.error === null || compareOrders(series.error, UNIT) < 0;
    return { growing, constant: constant?.coefficient ?? ZERO, small, isPrecise };
}

function exponentialOfSeries(series: Series): Series {
    const { growing, constant, small, isPrecise } = splitByGrowth(series);
    const exponent: { power: Rational; coefficient: Term }[] = [];
    let degree = NONE;
    for (const term of growing) {
        const isPlain = term.exponent.length === 0;
        if (isPlain && term.log.n === 0n) {
            exponent.push({ power: term.power, coefficient: term.coefficient });
        } else if (
            isPlain &&
            term.power.n === 0n &&
            compareRationals(term.log, WHOLE) === 0 &&
            isNumber(term.coefficient)
        ) {
            // e^(c·ln s) = sᶜ
            degree = addRationals(degree, term.coefficient.value);
        } else {
            throw new Undecided();
        }
    }
    const order: Order = { power: degree, log: NONE, exponent };
    if (!isPrecise) {
        if (series.error !== null && compareOrders(series.error, UNIT) > 0) throw new Undecided();
        return errorSeries(order);
    }
    const factorials = Array.from({ length: TAYLOR_ORDER }, (_, k) => fraction(1, factorial(k)));
    return multiplySeries(
        { terms: [{ ...order, coefficient: exp(constant) }], error: null },
        composeTaylor(factorials, small),
    );
}

function factorial(k: number): bigint {
    let result = 1n;
    for (let factor = 2n; factor <= BigInt(k); factor += 1n) result *= factor;
    return result;
}

function logarithmOfSeries(series: Series): Series {
    const { lead, delta } = splitLeading(series);
    if (signOf(lead.coefficient) < 0) throw new NotReal();
    if (lead.log.n !== 0n) throw new Undecided();
    const terms: Monomial[] = lead.exponent.map(({ power: degree, coefficient }) => ({
        ...UNIT,
        power: degree,
        coefficient,
    }));
    if (lead.power.n !== 0n) {
        terms.push({ ...UNIT, log: WHOLE, coefficient: number(lead.power) });
    }
    const coefficients = Array.from({ length: TAYLOR_ORDER }, (_, k) =>
        k === 0 ? call('ln', lead.coefficient) : fraction(k % 2 === 0 ? -1 : 1, k),
    );
    return addSeries({ terms, error: null }, composeTaylor(coefficients, delta));
}

function absoluteOfSeries(series: Series): Series {
    const [lead] = series.terms;
    if (lead === undefined) return series;
    return signOf(lead.coefficient) < 0 ? scaleSeries(series, MINUS_ONE) : series;
}

/** Taylorreihe einer Funktion um eine Stelle, an der sie glatt ist */
function functionAtPoint(name: FunctionName, point: Term, delta: Series): Series {
    const coefficients: Term[] = [];
    let derivative = call(name, X);
    for (let k = 0; k < TAYLOR_ORDER; k += 1) {
        const value = replace(derivative, X, point);
        coefficients.push(product(fraction(1, factorial(k)), value));
        derivative = simplify(differentiate(derivative));
    }
    return composeTaylor(coefficients, delta);
}

/** Funktionen, deren Argument unbeschränkt wächst; `u` ist das Argument, `sign` sein Vorzeichen */
function functionAtInfinity(name: FunctionName, u: Series, sign: number): Series {
    const inverse = powerOfSeries(u, rational(-1n));
    const signTerm = integer(sign);
    const decay = (order: Series): Series => errorSeries(order.terms[0] ?? UNIT);
    switch (name) {
        case 'cos':
        case 'sin':
            return errorSeries(UNIT);
        case 'atan':
            return addSeries(
                constantSeries(product(HALF, signTerm, PI)),
                composeTaylor(
                    [ZERO, MINUS_ONE, ZERO, fraction(1, 3), ZERO, fraction(-1, 5)],
                    inverse,
                ),
            );
        case 'erf':
            return addSeries(constantSeries(signTerm), errorSeries(NEGLIGIBLE));
        case 'Si':
            return addSeries(constantSeries(product(HALF, signTerm, PI)), decay(inverse));
        case 'S':
        case 'C':
            return addSeries(constantSeries(product(HALF, signTerm)), decay(inverse));
        case 'Ci':
            if (sign < 0) throw new NotReal();
            return decay(inverse);
        case 'Ei': {
            const envelope = multiplySeries(exponentialOfSeries(u), inverse);
            return multiplySeries(envelope, composeTaylor([ONE, ONE], inverse));
        }
        case 'erfi': {
            const square = multiplySeries(u, u);
            const envelope = multiplySeries(exponentialOfSeries(square), inverse);
            const scale = power(PI, negate(HALF));
            return multiplySeries(
                scaleSeries(envelope, scale),
                composeTaylor([ONE, HALF], multiplySeries(inverse, inverse)),
            );
        }
        default:
            throw new Undecided();
    }
}

function functionOfSeries(name: FunctionName, argument: Series): Series {
    switch (name) {
        case 'abs':
            return absoluteOfSeries(argument);
        case 'ln':
            return logarithmOfSeries(argument);
        case 'tan':
            return multiplySeries(
                functionOfSeries('sin', argument),
                powerOfSeries(functionOfSeries('cos', argument), rational(-1n)),
            );
        case 'sinh':
        case 'cosh': {
            const falling = exponentialOfSeries(scaleSeries(argument, MINUS_ONE));
            const second = name === 'sinh' ? scaleSeries(falling, MINUS_ONE) : falling;
            return scaleSeries(addSeries(exponentialOfSeries(argument), second), HALF);
        }
        case 'tanh':
            return multiplySeries(
                functionOfSeries('sinh', argument),
                powerOfSeries(functionOfSeries('cosh', argument), rational(-1n)),
            );
        default:
            break;
    }
    const { growing, constant, small, isPrecise } = splitByGrowth(argument);
    const [first] = growing;
    if (first !== undefined) {
        return functionAtInfinity(name, argument, signOf(first.coefficient));
    }
    if (!isPrecise) {
        const isBounded = name === 'sin' || name === 'cos' || name === 'atan' || name === 'erf';
        if (isBounded) return errorSeries(UNIT);
        throw new Undecided();
    }
    return functionNear(name, constant, small, argument);
}

/** Funktionen an einer endlichen Stelle einschließlich ihrer eigenen Randpunkte */
function functionNear(name: FunctionName, point: Term, delta: Series, argument: Series): Series {
    if (name === 'asin' || name === 'acos') {
        const distance = 1 - Math.abs(valueOf(point));
        if (distance < -NUMERIC_ZERO) throw new NotReal();
        if (distance < NUMERIC_ZERO) {
            const inward = signOf(delta.terms[0]?.coefficient ?? ZERO) * signOf(point);
            if (inward > 0) throw new NotReal();
            const lead = delta.terms[0] ?? delta.error;
            const value = constantSeries(call(name, point));
            return lead === null
                ? value
                : addSeries(value, errorSeries(powerOfOrder(lead, rational(1n, 2n))));
        }
    }
    if (signOf(point) === 0) {
        if (name === 'Si') {
            return composeTaylor(
                [ZERO, ONE, ZERO, fraction(-1, 18), ZERO, fraction(1, 600)],
                argument,
            );
        }
        if (name === 'Ci' || name === 'Ei') {
            const coefficients =
                name === 'Ci'
                    ? [GAMMA, ZERO, fraction(-1, 4), ZERO, fraction(1, 96), ZERO]
                    : [
                          GAMMA,
                          ONE,
                          fraction(1, 4),
                          fraction(1, 18),
                          fraction(1, 96),
                          fraction(1, 600),
                      ];
            const logarithm = logarithmOfSeries(
                name === 'Ci' ? argument : absoluteOfSeries(argument),
            );
            return addSeries(logarithm, composeTaylor(coefficients, argument));
        }
    }
    return functionAtPoint(name, point, delta);
}

function toSeries(term: Term): Series {
    if (term.isConstant) return constantSeries(term);
    switch (term.type) {
        case 'variable':
            return { terms: [{ ...UNIT, power: WHOLE, coefficient: ONE }], error: null };
        case 'sum':
            return term.terms.map(toSeries).reduce(addSeries);
        case 'product':
            return term.factors.map(toSeries).reduce(multiplySeries);
        case 'power': {
            const { base, exponent } = term;
            if (isNumber(exponent)) return powerOfSeries(toSeries(base), exponent.value);
            const logarithm = base.isConstant
                ? constantSeries(call('ln', base))
                : logarithmOfSeries(toSeries(base));
            return exponentialOfSeries(multiplySeries(toSeries(exponent), logarithm));
        }
        case 'function':
            return functionOfSeries(term.name, toSeries(term.argument));
        case 'number':
        case 'constant':
            return constantSeries(term);
    }
}

/** Setzt x = ±s oder x = p ± 1/s ein, sodass die Stelle für s → ∞ erreicht wird. */
function moveToInfinity(term: Term, location: Location): Term {
    if (location.type === 'infinity') {
        return replace(term, X, location.sign > 0 ? S : negate(S));
    }
    const step = location.side === 'above' ? reciprocal(S) : negate(reciprocal(S));
    return replace(term, X, sum(location.point, step));
}

function attempt<T>(compute: () => T, onUndefined: T, onUnknown: T): T {
    try {
        return compute();
    } catch (error) {
        if (error instanceof NotReal) return onUndefined;
        if (error instanceof Undecided || error instanceof CalculatorError) return onUnknown;
        throw error;
    }
}

/** Exakter Grenzwert an einer Stelle oder im Unendlichen */
export function limitOf(term: Term, location: Location): Limit {
    return attempt<Limit>(
        () => {
            const { terms, error } = toSeries(moveToInfinity(term, location));
            const isPrecise = error === null || compareOrders(error, UNIT) < 0;
            const [lead] = terms;
            if (lead === undefined) {
                return isPrecise ? { type: 'finite', value: ZERO } : { type: 'unknown' };
            }
            const growth = compareOrders(lead, UNIT);
            if (growth > 0) {
                return { type: 'infinite', sign: signOf(lead.coefficient) > 0 ? 1 : -1 };
            }
            if (!isPrecise) return { type: 'unknown' };
            return { type: 'finite', value: growth === 0 ? lead.coefficient : ZERO };
        },
        { type: 'undefined' },
        { type: 'unknown' },
    );
}

/** Schreibt die führende Ordnung wieder in x, zum Beispiel 1/√(x − 1) oder x^(−2). */
function writeLeading(lead: Monomial, location: Location): Term {
    // s ist |x| im Unendlichen und 1/|x − p| an einer endlichen Stelle.
    const isInfinite = location.type === 'infinity';
    const isRight = isInfinite ? location.sign > 0 : location.side === 'above';
    const offset = isInfinite ? X : subtract(X, location.point);
    const distance = isRight ? offset : negate(offset);
    const powerOfScale = (degree: Rational): Term =>
        power(distance, number(isInfinite ? degree : negateRational(degree)));
    const logarithm = call('ln', distance);
    return product(
        lead.coefficient,
        powerOfScale(lead.power),
        lead.log.n === 0n
            ? ONE
            : power(isInfinite ? logarithm : negate(logarithm), number(lead.log)),
        exp(
            sum(
                ...lead.exponent.map(({ power: degree, coefficient }) =>
                    product(coefficient, powerOfScale(degree)),
                ),
            ),
        ),
    );
}

/** ∫^∞ sᵃ·(ln s)ᵇ·e^P ds konvergiert für P → −∞, für a < −1 und für a = −1 mit b < −1. */
function isIntegrable(order: Order, isInfinite: boolean): boolean {
    const [growth] = order.exponent;
    if (growth !== undefined) return signOf(growth.coefficient) < 0;
    // Bei x = p ± 1/s kommt dx = ds/s² hinzu.
    const degree = isInfinite ? order.power : addRationals(order.power, rational(-2n));
    const comparison = compareRationals(degree, rational(-1n));
    return comparison < 0 || (comparison === 0 && compareRationals(order.log, rational(-1n)) < 0);
}

/** Entscheidet über die Konvergenz des Integrals an einem Rand anhand der führenden Ordnung. */
export function convergenceAt(integrand: Term, location: Location): Convergence {
    return attempt<Convergence>(
        () => {
            const isInfinite = location.type === 'infinity';
            const { terms, error } = toSeries(moveToInfinity(integrand, location));
            const [lead] = terms;
            if (lead === undefined) {
                const isBounded = error === null || isIntegrable(error, isInfinite);
                return isBounded ? { type: 'converges', leading: null } : { type: 'unknown' };
            }
            const leading = writeLeading(lead, location);
            return isIntegrable(lead, isInfinite)
                ? { type: 'converges', leading }
                : {
                      type: 'diverges',
                      leading,
                      sign: signOf(lead.coefficient) > 0 ? 1 : -1,
                  };
        },
        { type: 'undefined' },
        { type: 'unknown' },
    );
}
