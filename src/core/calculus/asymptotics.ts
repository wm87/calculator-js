import { spend, withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { add as addRationals } from '../exact/rational.ts';
import { differentiate } from './differentiate.ts';
import { isProvablyZero } from './identity.ts';
import { certainSign } from './precise.ts';
import { simplify } from './simplify.ts';
import {
    call,
    exp,
    fraction,
    GAMMA,
    HALF,
    integer,
    isInteger,
    isNonNegative,
    isNumber,
    isOne,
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
    splitPower,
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

/** Größenordnung sᵃ·(ln s)ᵇ·e^(P(s)) mit beliebigen Konstanten a und b; P wächst unbeschränkt. */
interface Order {
    readonly power: Term;
    readonly log: Term;
    readonly exponent: readonly { readonly power: Term; readonly coefficient: Term }[];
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
/**
 * So viele Glieder einer Taylorreihe werden mitgeführt. Meist genügt das erste; mehr sind nur
 * nötig, wenn sich die führenden Glieder aufheben.
 */
const TAYLOR_COUNTS = [1, 2, 4, 8] as const;
const MAX_TERMS = 24;
/** Rechenschritte je Grenzwert */
const EXPANSION_BUDGET = 150_000;

const UNIT: Order = { power: ZERO, log: ZERO, exponent: [] };
/** Kleiner als jede Potenz von s, die in Rechnungen vorkommt */
const NEGLIGIBLE: Order = { power: integer(-400), log: ZERO, exponent: [] };

/** Die Entwicklung gelingt nicht, eine Aussage ist damit nicht möglich. */
class Undecided extends Error {}
/** Der Term ist in der Umgebung der Stelle nicht reell. */
class NotReal extends Error {}

// --- Ordnungen -----------------------------------------------------------------------------------

/** Vorzeichen einer Konstanten; wirft, wenn es sich nicht sicher bestimmen lässt. */
function signOf(constant: Term): number {
    switch (constant.type) {
        case 'number':
            return constant.value.n === 0n ? 0 : constant.value.n > 0n ? 1 : -1;
        case 'constant':
            return 1;
        case 'product':
            return constant.factors.reduce((sign, factor) => sign * signOf(factor), 1);
        case 'power': {
            const sign = signOf(constant.base);
            if (sign === 0) throw new Undecided();
            return sign > 0 ||
                !isInteger(constant.exponent) ||
                constant.exponent.value.n % 2n === 0n
                ? 1
                : -1;
        }
        case 'function':
        case 'sum': {
            const sign = certainSign(constant);
            if (sign !== null) return sign;
            // Bei e^(√2)·e^(−√2) − 1 und Ähnlichem hilft nur die Algebra.
            if (isProvablyZero(constant)) return 0;
            throw new Undecided();
        }
        case 'variable':
            throw new Undecided();
    }
}

const addConstants = (a: Term, b: Term): Term =>
    isNumber(a) && isNumber(b) ? number(addRationals(a.value, b.value)) : sum(a, b);

const compareConstants = (a: Term, b: Term): number => signOf(addConstants(a, negate(b)));

function addExponents(
    a: Order['exponent'],
    b: Order['exponent'],
    factor: Term = ONE,
): Order['exponent'] {
    const collected = a.map((entry) => ({ ...entry }));
    for (const { power: degree, coefficient } of b) {
        const scaled = product(factor, coefficient);
        const known = collected.find((entry) => compareConstants(entry.power, degree) === 0);
        if (known === undefined) collected.push({ power: degree, coefficient: scaled });
        else known.coefficient = sum(known.coefficient, scaled);
    }
    return collected
        .filter(({ coefficient }) => signOf(coefficient) !== 0)
        .sort((left, right) => compareConstants(right.power, left.power));
}

/** Positiv, wenn `a` für s → ∞ schneller wächst als `b` */
function compareOrders(a: Order, b: Order): number {
    const [leading] = addExponents(a.exponent, b.exponent, MINUS_ONE);
    if (leading !== undefined) return signOf(leading.coefficient);
    return compareConstants(a.power, b.power) || compareConstants(a.log, b.log);
}

function multiplyOrders(a: Order, b: Order): Order {
    return {
        power: addConstants(a.power, b.power),
        log: addConstants(a.log, b.log),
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
    spend(10 * terms.length);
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

function powerOfOrder(order: Order, exponent: Term): Order {
    return {
        power: product(order.power, exponent),
        log: product(order.log, exponent),
        exponent: addExponents([], order.exponent, exponent),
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
    const rest = powerOfOrder(lead, integer(coefficients.length));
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
        terms: [{ ...powerOfOrder(lead, MINUS_ONE), coefficient: reciprocal(lead.coefficient) }],
        error: null,
    };
    const rest: Series = { terms: series.terms.slice(1), error: series.error };
    return { lead, delta: multiplySeries(rest, inverse) };
}

/** Potenz mit konstantem Exponenten */
function powerOfSeries(base: Series, exponent: Term, count: number): Series {
    if (isInteger(exponent) && exponent.value.n >= 0n && exponent.value.n <= 12n) {
        let result = constantSeries(ONE);
        for (let index = 0n; index < exponent.value.n; index += 1n) {
            result = multiplySeries(result, base);
        }
        return result;
    }
    if (base.terms.length === 0) {
        if (signOf(exponent) < 0) throw new Undecided();
        return base.error === null ? base : errorSeries(powerOfOrder(base.error, exponent));
    }
    const { lead, delta } = splitLeading(base);
    if (!isInteger(exponent) && signOf(lead.coefficient) < 0) throw new NotReal();
    const binomials: Term[] = [ONE];
    for (let k = 1; k < count; k += 1) {
        const factor = quotient(sum(exponent, integer(1 - k)), integer(k));
        binomials.push(product(binomials[k - 1] ?? ONE, factor));
    }
    const outside: Series = {
        terms: [
            { ...powerOfOrder(lead, exponent), coefficient: power(lead.coefficient, exponent) },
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

function exponentialOfSeries(series: Series, count: number): Series {
    const { growing, constant, small, isPrecise } = splitByGrowth(series);
    const exponent: { power: Term; coefficient: Term }[] = [];
    let degree: Term = ZERO;
    for (const term of growing) {
        if (term.exponent.length > 0) throw new Undecided();
        if (isZero(term.log)) {
            exponent.push({ power: term.power, coefficient: term.coefficient });
        } else if (isZero(term.power) && isOne(term.log)) {
            // e^(c·ln s) = sᶜ
            degree = addConstants(degree, term.coefficient);
        } else {
            throw new Undecided();
        }
    }
    const order: Order = { power: degree, log: ZERO, exponent };
    if (!isPrecise) {
        if (series.error !== null && compareOrders(series.error, UNIT) > 0) throw new Undecided();
        return errorSeries(order);
    }
    const factorials = Array.from({ length: count }, (_, k) => fraction(1, factorial(k)));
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

function logarithmOfSeries(series: Series, count: number): Series {
    const { lead, delta } = splitLeading(series);
    if (signOf(lead.coefficient) < 0) throw new NotReal();
    if (!isZero(lead.log)) throw new Undecided();
    const terms: Monomial[] = lead.exponent.map(({ power: degree, coefficient }) => ({
        ...UNIT,
        power: degree,
        coefficient,
    }));
    if (!isZero(lead.power)) terms.push({ ...UNIT, log: ONE, coefficient: lead.power });
    const coefficients = Array.from({ length: count }, (_, k) =>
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
function functionAtPoint(name: FunctionName, point: Term, delta: Series, count: number): Series {
    let derivative = call(name, X);
    const coefficients = [call(name, point)];
    for (let k = 1; k < count; k += 1) {
        derivative = simplify(differentiate(derivative));
        const value = replace(derivative, X, point);
        coefficients.push(product(fraction(1, factorial(k)), value));
    }
    return composeTaylor(coefficients, delta);
}

/** Schneller als √(ln s) wächst jedes u, für das e^(−u²) schneller fällt als alle Potenzen von s. */
const ROOT_OF_LOGARITHM: Order = { ...UNIT, log: HALF };

/** erf u − (±1) = −e^(−u²)/(u·√π)·(1 − 1/(2·u²) + …) für unbeschränkt wachsendes u */
function errorFunctionTail(u: Series, inverse: Series, count: number): Series {
    try {
        const square = scaleSeries(multiplySeries(u, u), MINUS_ONE);
        const envelope = multiplySeries(exponentialOfSeries(square, count), inverse);
        return multiplySeries(
            scaleSeries(envelope, negate(power(PI, negate(HALF)))),
            composeTaylor([ONE, negate(HALF)], multiplySeries(inverse, inverse)),
        );
    } catch (error) {
        if (!(error instanceof Undecided)) throw error;
        // Für u = ln s oder u = eˢ gibt es keine Reihe; dass der Rest unerheblich ist, steht fest.
        const [lead] = u.terms;
        if (lead === undefined || compareOrders(lead, ROOT_OF_LOGARITHM) <= 0) throw error;
        return errorSeries(NEGLIGIBLE);
    }
}

/** Funktionen, deren Argument unbeschränkt wächst; `u` ist das Argument, `sign` sein Vorzeichen */
function functionAtInfinity(name: FunctionName, u: Series, sign: number, count: number): Series {
    const inverse = powerOfSeries(u, MINUS_ONE, count);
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
            return addSeries(constantSeries(signTerm), errorFunctionTail(u, inverse, count));
        case 'Si':
            return addSeries(constantSeries(product(HALF, signTerm, PI)), decay(inverse));
        case 'S':
        case 'C':
            return addSeries(constantSeries(product(HALF, signTerm)), decay(inverse));
        case 'Ci':
            if (sign < 0) throw new NotReal();
            return decay(inverse);
        case 'Ei': {
            const envelope = multiplySeries(exponentialOfSeries(u, count), inverse);
            return multiplySeries(envelope, composeTaylor([ONE, ONE], inverse));
        }
        case 'erfi': {
            const square = multiplySeries(u, u);
            const envelope = multiplySeries(exponentialOfSeries(square, count), inverse);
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

/** sinh, cosh und tanh über Exponentialreihen, für unbeschränkte Argumente */
function hyperbolicAtInfinity(
    name: 'cosh' | 'sinh' | 'tanh',
    argument: Series,
    count: number,
): Series {
    const rising = exponentialOfSeries(argument, count);
    const falling = exponentialOfSeries(scaleSeries(argument, MINUS_ONE), count);
    const cosh = scaleSeries(addSeries(rising, falling), HALF);
    if (name === 'cosh') return cosh;
    const sinh = scaleSeries(addSeries(rising, scaleSeries(falling, MINUS_ONE)), HALF);
    return name === 'sinh' ? sinh : multiplySeries(sinh, powerOfSeries(cosh, MINUS_ONE, count));
}

function functionOfSeries(name: FunctionName, argument: Series, count: number): Series {
    switch (name) {
        case 'abs':
            return absoluteOfSeries(argument);
        case 'ln':
            return logarithmOfSeries(argument, count);
        case 'tan':
            return multiplySeries(
                functionOfSeries('sin', argument, count),
                powerOfSeries(functionOfSeries('cos', argument, count), MINUS_ONE, count),
            );
        default:
            break;
    }
    const { growing, constant, small, isPrecise } = splitByGrowth(argument);
    const [first] = growing;
    if (name === 'sinh' || name === 'cosh' || name === 'tanh') {
        return first === undefined && isPrecise
            ? functionAtPoint(name, constant, small, count)
            : hyperbolicAtInfinity(name, argument, count);
    }
    if (first !== undefined) {
        return functionAtInfinity(name, argument, signOf(first.coefficient), count);
    }
    if (!isPrecise) {
        const isBounded = name === 'sin' || name === 'cos' || name === 'atan' || name === 'erf';
        if (isBounded) return errorSeries(UNIT);
        throw new Undecided();
    }
    return functionNear(name, constant, small, argument, count);
}

/** Funktionen an einer endlichen Stelle einschließlich ihrer eigenen Randpunkte */
function functionNear(
    name: FunctionName,
    point: Term,
    delta: Series,
    argument: Series,
    count: number,
): Series {
    if (name === 'asin' || name === 'acos') {
        const distance = signOf(subtract(ONE, call('abs', point)));
        if (distance < 0) throw new NotReal();
        if (distance === 0) {
            const value = constantSeries(call(name, point));
            const [lead] = delta.terms;
            if (lead === undefined) {
                if (delta.error !== null) throw new Undecided();
                return value;
            }
            const isOutside = signOf(lead.coefficient) * signOf(point) > 0;
            if (isOutside) throw new NotReal();
            return addSeries(value, errorSeries(powerOfOrder(lead, HALF)));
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
                count,
            );
            return addSeries(logarithm, composeTaylor(coefficients, argument));
        }
    }
    return functionAtPoint(name, point, delta, count);
}

/** Entwickelt einen Term in s; `count` ist die Zahl der Glieder jeder Taylorreihe. */
function toSeries(term: Term, count: number): Series {
    if (term.isConstant) return constantSeries(term);
    const convert = (part: Term): Series => toSeries(part, count);
    switch (term.type) {
        case 'variable':
            return { terms: [{ ...UNIT, power: ONE, coefficient: ONE }], error: null };
        case 'sum':
            return term.terms.map(convert).reduce(addSeries);
        case 'product':
            return term.factors.map(convert).reduce(multiplySeries);
        case 'power': {
            const { base, exponent } = term;
            if (exponent.isConstant) {
                const series = convert(base);
                // Ohne führendes Glied bleibt offen, ob die Wurzel überhaupt reell ist.
                const isOpen = series.terms.length === 0 && series.error !== null;
                if (isOpen && !isInteger(exponent) && !isNonNegative(base)) throw new Undecided();
                return powerOfSeries(series, exponent, count);
            }
            const logarithm = base.isConstant
                ? constantSeries(call('ln', base))
                : logarithmOfSeries(convert(base), count);
            return exponentialOfSeries(multiplySeries(convert(exponent), logarithm), count);
        }
        case 'function':
            return functionOfSeries(term.name, convert(term.argument), count);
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

/**
 * Rechnet erst mit kurzen, dann mit längeren Reihen, bis das Ergebnis feststeht. Reicht keine
 * Reihe oder das Rechenbudget nicht aus, gilt das beste vorläufige Ergebnis.
 */
function refine<T>(
    expand: (count: number) => T,
    rate: (result: T) => 'final' | 'partial' | 'useless',
    onUndefined: T,
    onUnknown: T,
): T {
    let best = onUnknown;
    return withBudget(
        EXPANSION_BUDGET,
        () => {
            for (const count of TAYLOR_COUNTS) {
                const result = attempt(() => expand(count), onUndefined, onUnknown);
                const rating = rate(result);
                if (rating !== 'useless') best = result;
                if (rating === 'final') break;
            }
            return best;
        },
        () => best,
    );
}

function limitOfSeries({ terms, error }: Series): Limit {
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
}

/**
 * Grenzwert eines Produkts von Potenzen über seinen Logarithmus. Für xˣ = e^(x·ln x) gibt es keine
 * Größenordnung sᵃ·(ln s)ᵇ·e^(P(s)), aber x·ln x wächst, und damit auch xˣ. Bei (1 + x/5000)^5000
 * wäre nur der Koeffizient zu groß, deshalb kommt x erst in Basis und Exponent einzeln an die Stelle.
 */
function limitByLogarithm(term: Term, location: Location, count: number): Limit {
    const expandPart = (part: Term): Series => toSeries(moveToInfinity(part, location), count);
    let sign = 1;
    const logarithms = (term.type === 'product' ? term.factors : [term]).map((factor) => {
        const [base, exponent] = splitPower(factor);
        const series = expandPart(base);
        const [lead] = series.terms;
        if (lead === undefined) throw new Undecided();
        if (!isInteger(exponent)) {
            const logarithm = logarithmOfSeries(series, count);
            return multiplySeries(expandPart(exponent), logarithm);
        }
        if (exponent.value.n % 2n !== 0n) sign *= signOf(lead.coefficient);
        return scaleSeries(logarithmOfSeries(absoluteOfSeries(series), count), exponent);
    });
    const growth = limitOfSeries(logarithms.reduce(addSeries));
    if (growth.type !== 'infinite') return { type: 'unknown' };
    if (growth.sign < 0) return { type: 'finite', value: ZERO };
    return { type: 'infinite', sign: sign > 0 ? 1 : -1 };
}

function expandLimit(term: Term, location: Location, count: number): Limit {
    try {
        return limitOfSeries(toSeries(moveToInfinity(term, location), count));
    } catch (error) {
        const isTooLarge = error instanceof CalculatorError && error.code === 'overflow';
        if (!(error instanceof Undecided || isTooLarge)) throw error;
        return limitByLogarithm(term, location, count);
    }
}

/** Exakter Grenzwert an einer Stelle oder im Unendlichen */
export function limitOf(term: Term, location: Location): Limit {
    return refine<Limit>(
        (count) => expandLimit(term, location, count),
        ({ type }) => (type === 'unknown' ? 'useless' : 'final'),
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
    const powerOfScale = (degree: Term): Term =>
        power(distance, isInfinite ? degree : negate(degree));
    const logarithm = call('ln', distance);
    return product(
        lead.coefficient,
        powerOfScale(lead.power),
        isZero(lead.log) ? ONE : power(isInfinite ? logarithm : negate(logarithm), lead.log),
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
    const comparison = compareConstants(order.power, isInfinite ? MINUS_ONE : ONE);
    return comparison < 0 || (comparison === 0 && compareConstants(order.log, MINUS_ONE) < 0);
}

/** Entscheidet über die Konvergenz des Integrals an einem Rand anhand der führenden Ordnung. */
export function convergenceAt(integrand: Term, location: Location): Convergence {
    return refine<Convergence>(
        (count) => {
            const isInfinite = location.type === 'infinity';
            const { terms, error } = toSeries(moveToInfinity(integrand, location), count);
            const [lead] = terms;
            if (lead === undefined) {
                const isBounded = error === null || isIntegrable(error, isInfinite);
                return isBounded ? { type: 'converges', leading: null } : { type: 'unknown' };
            }
            const leading = writeLeading(lead, location);
            return isIntegrable(lead, isInfinite)
                ? { type: 'converges', leading }
                : { type: 'diverges', leading, sign: signOf(lead.coefficient) > 0 ? 1 : -1 };
        },
        (result) => {
            if (result.type === 'unknown') return 'useless';
            // Mit mehr Gliedern findet sich vielleicht noch die führende Ordnung.
            return result.type === 'converges' && result.leading === null ? 'partial' : 'final';
        },
        { type: 'undefined' },
        { type: 'unknown' },
    );
}
