import { CalculatorError } from '../errors.ts';
import {
    absolute,
    add,
    divide,
    greatestCommonDivisor,
    leastCommonMultiple,
    multiply,
    negate as negateRational,
    ONE as RATIONAL_ONE,
    rational,
    squareRoot as exactRoot,
    toNumber,
    ZERO as RATIONAL_ZERO,
    type Rational,
} from '../exact/rational.ts';
import { factorize, pullRoot } from '../exact/factorization.ts';

export type ConstantName = 'e' | 'γ' | 'π';

/** Elementare Funktionen und darunter die Integralfunktionen, die keine elementare Form haben. */
export type FunctionName =
    | 'abs'
    | 'acos'
    | 'asin'
    | 'atan'
    | 'cos'
    | 'cosh'
    | 'ln'
    | 'sin'
    | 'sinh'
    | 'tan'
    | 'tanh'
    | SpecialFunctionName;

export type SpecialFunctionName = 'C' | 'Ci' | 'Ei' | 'S' | 'Si' | 'erf' | 'erfi';

const SPECIAL_FUNCTIONS: ReadonlySet<string> = new Set<SpecialFunctionName>([
    'C',
    'Ci',
    'Ei',
    'S',
    'Si',
    'erf',
    'erfi',
]);

interface Node {
    /** Eindeutige Schreibweise: Gleiche Schlüssel bedeuten gleiche Terme. */
    readonly key: string;
    /** Enthält keine Variable. */
    readonly isConstant: boolean;
}

export interface NumberTerm extends Node {
    readonly type: 'number';
    readonly value: Rational;
}
export interface ConstantTerm extends Node {
    readonly type: 'constant';
    readonly name: ConstantName;
}
export interface VariableTerm extends Node {
    readonly type: 'variable';
    readonly name: string;
}
export interface SumTerm extends Node {
    readonly type: 'sum';
    readonly terms: readonly Term[];
}
export interface ProductTerm extends Node {
    readonly type: 'product';
    readonly factors: readonly Term[];
}
export interface PowerTerm extends Node {
    readonly type: 'power';
    readonly base: Term;
    readonly exponent: Term;
}
export interface FunctionTerm extends Node {
    readonly type: 'function';
    readonly name: FunctionName;
    readonly argument: Term;
}

/**
 * Exakter Term in kanonischer Form. Erzeugt wird er nur über die Funktionen dieses Moduls. Sie
 * fassen gleichartige Summanden und Faktoren zusammen und werten bekannte Werte wie sin(π/6) aus,
 * wenden aber nur Umformungen an, die überall gelten, wo der Ausgangsterm definiert ist.
 */
export type Term =
    ConstantTerm | FunctionTerm | NumberTerm | PowerTerm | ProductTerm | SumTerm | VariableTerm;

/** Größere Potenzen wären weder lesbar noch in vertretbarer Zeit exakt zu berechnen. */
const MAX_POWER_BITS = 20_000;

function undefinedValue(message: string): CalculatorError {
    return new CalculatorError('domain', message);
}

// --- Bausteine -----------------------------------------------------------------------------------

export function number(value: Rational): NumberTerm {
    return { type: 'number', value, key: `${value.n}/${value.d}`, isConstant: true };
}

export function integer(value: number | bigint): NumberTerm {
    return number(rational(BigInt(value)));
}

export function fraction(n: number | bigint, d: number | bigint): NumberTerm {
    return number(rational(BigInt(n), BigInt(d)));
}

function constant(name: ConstantName): ConstantTerm {
    return { type: 'constant', name, key: name, isConstant: true };
}

export function variable(name: string): VariableTerm {
    return { type: 'variable', name, key: `$${name}`, isConstant: false };
}

export const ZERO = integer(0);
export const ONE = integer(1);
export const TWO = integer(2);
export const MINUS_ONE = integer(-1);
export const HALF = fraction(1, 2);
export const PI = constant('π');
export const E = constant('e');
export const GAMMA = constant('γ');
export const X = variable('x');

function rawSum(terms: readonly Term[]): Term {
    const [first] = terms;
    if (first === undefined) return ZERO;
    if (terms.length === 1) return first;
    return {
        type: 'sum',
        terms,
        key: `(+ ${terms.map(({ key }) => key).join(' ')})`,
        isConstant: terms.every((term) => term.isConstant),
    };
}

function rawProduct(factors: readonly Term[]): Term {
    const [first] = factors;
    if (first === undefined) return ONE;
    if (factors.length === 1) return first;
    return {
        type: 'product',
        factors,
        key: `(* ${factors.map(({ key }) => key).join(' ')})`,
        isConstant: factors.every((factor) => factor.isConstant),
    };
}

function rawPower(base: Term, exponent: Term): Term {
    return {
        type: 'power',
        base,
        exponent,
        key: `(^ ${base.key} ${exponent.key})`,
        isConstant: base.isConstant && exponent.isConstant,
    };
}

function rawCall(name: FunctionName, argument: Term): Term {
    return {
        type: 'function',
        name,
        argument,
        key: `(${name} ${argument.key})`,
        isConstant: argument.isConstant,
    };
}

// --- Abfragen ------------------------------------------------------------------------------------

export function equals(a: Term, b: Term): boolean {
    return a.key === b.key;
}

export function isNumber(term: Term): term is NumberTerm {
    return term.type === 'number';
}

export function isZero(term: Term): boolean {
    return isNumber(term) && term.value.n === 0n;
}

export function isOne(term: Term): boolean {
    return isNumber(term) && term.value.n === 1n && term.value.d === 1n;
}

/** Die genauen Typen sorgen dafür, dass auch der verneinte Fall richtig eingeschränkt wird. */
type IntegerTerm = NumberTerm & { readonly value: { readonly d: 1n } };
type ExponentialTerm = PowerTerm & { readonly base: { readonly name: 'e' } };

export function isInteger(term: Term): term is IntegerTerm {
    return isNumber(term) && term.value.d === 1n;
}

function isEvenInteger(term: Term): boolean {
    return isInteger(term) && term.value.n % 2n === 0n;
}

export function isFunction<N extends FunctionName>(
    term: Term,
    ...names: readonly N[]
): term is FunctionTerm & { readonly name: N } {
    return term.type === 'function' && (names as readonly FunctionName[]).includes(term.name);
}

export function isExponential(term: Term): term is ExponentialTerm {
    return term.type === 'power' && equals(term.base, E);
}

export function childrenOf(term: Term): readonly Term[] {
    switch (term.type) {
        case 'number':
        case 'constant':
        case 'variable':
            return [];
        case 'sum':
            return term.terms;
        case 'product':
            return term.factors;
        case 'power':
            return [term.base, term.exponent];
        case 'function':
            return [term.argument];
    }
}

/** Der Term selbst und alle Teilterme, von außen nach innen. */
export function subtermsOf(term: Term): Term[] {
    return [term, ...childrenOf(term).flatMap(subtermsOf)];
}

export function hasSpecialFunction(term: Term): boolean {
    return subtermsOf(term).some(
        (part) => part.type === 'function' && SPECIAL_FUNCTIONS.has(part.name),
    );
}

/** Die im Term vorkommende Variable; ohne Variable gilt x. */
export function variableOf(term: Term): Term {
    return subtermsOf(term).find((part) => part.type === 'variable') ?? X;
}

export function termsOf(term: Term): readonly Term[] {
    return term.type === 'sum' ? term.terms : [term];
}

export function factorsOf(term: Term): readonly Term[] {
    return term.type === 'product' ? term.factors : [term];
}

/** Zerlegt in Zahlenfaktor und Rest, zum Beispiel 3x² in 3 und x². */
export function splitCoefficient(term: Term): readonly [coefficient: Rational, rest: Term] {
    if (isNumber(term)) return [term.value, ONE];
    if (term.type !== 'product') return [RATIONAL_ONE, term];
    const [first, ...rest] = term.factors;
    return first !== undefined && isNumber(first)
        ? [first.value, rawProduct(rest)]
        : [RATIONAL_ONE, term];
}

/** Zerlegt in Faktoren ohne und mit Variable. */
export function splitConstant(term: Term): readonly [constant: Term, rest: Term] {
    if (term.isConstant) return [term, ONE];
    if (term.type !== 'product') return [ONE, term];
    return [
        rawProduct(term.factors.filter((factor) => factor.isConstant)),
        rawProduct(term.factors.filter((factor) => !factor.isConstant)),
    ];
}

/** Basis und Exponent; ein gewöhnlicher Faktor hat den Exponenten 1. */
export function splitPower(term: Term): readonly [base: Term, exponent: Term] {
    return term.type === 'power' ? [term.base, term.exponent] : [term, ONE];
}

// --- Reihenfolge ---------------------------------------------------------------------------------

/** Grad in der Variablen, soweit er sich ablesen lässt; nur für die Reihenfolge der Anzeige. */
function displayDegree(term: Term): number {
    switch (term.type) {
        case 'number':
        case 'constant':
        case 'function':
            return 0;
        case 'variable':
            return 1;
        case 'sum':
            return Math.max(...term.terms.map(displayDegree));
        case 'product':
            return term.factors.reduce((sum, factor) => sum + displayDegree(factor), 0);
        case 'power':
            return isNumber(term.exponent)
                ? displayDegree(term.base) * toNumber(term.exponent.value)
                : 0;
    }
}

function compareKeys(a: Term, b: Term): number {
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** Summanden nach fallendem Grad, Konstanten zuletzt. */
function compareSummands(a: Term, b: Term): number {
    return (
        Number(a.isConstant) - Number(b.isConstant) ||
        displayDegree(b) - displayDegree(a) ||
        compareKeys(a, b)
    );
}

/** Faktoren wie von Hand geschrieben: Zahl, Konstanten, x, Summen, Exponentialterme, Funktionen. */
function factorRank(factor: Term): number {
    if (isNumber(factor)) return 0;
    // Konstanten wie ln 2 stehen hinten: x·ln 2 und 2^x·ln 2
    if (factor.isConstant && splitPower(factor)[0].type === 'function') return 7;
    if (factor.isConstant) return factor.type === 'power' ? 1 : 2;
    const [base, exponent] = splitPower(factor);
    if (!exponent.isConstant) return 5;
    return { variable: 3, sum: 4, function: 6, power: 5, product: 5, number: 1, constant: 2 }[
        base.type
    ];
}

function compareFactors(a: Term, b: Term): number {
    return factorRank(a) - factorRank(b) || compareKeys(a, b);
}

// --- Summe ---------------------------------------------------------------------------------------

export function sum(...summands: readonly Term[]): Term {
    let total = RATIONAL_ZERO;
    const collected = new Map<string, { readonly rest: Term; coefficient: Rational }>();
    const collect = (term: Term): void => {
        if (term.type === 'sum') {
            term.terms.forEach(collect);
        } else if (isNumber(term)) {
            total = add(total, term.value);
        } else {
            const [coefficient, rest] = splitCoefficient(term);
            const entry = collected.get(rest.key);
            if (entry === undefined) collected.set(rest.key, { rest, coefficient });
            else entry.coefficient = add(entry.coefficient, coefficient);
        }
    };
    summands.forEach(collect);

    // Sortiert wird ohne die Zahlenfaktoren, damit die Reihenfolge nicht vom Vorzeichen abhängt.
    const terms = [...collected.values()]
        .filter(({ coefficient }) => coefficient.n !== 0n)
        .sort((a, b) => compareSummands(a.rest, b.rest))
        .map(({ rest, coefficient }) => scale(coefficient, rest));
    if (total.n !== 0n) terms.push(number(total));
    return rawSum(terms);
}

/** Zahl mal Term ohne Zahlenfaktor. */
function scale(coefficient: Rational, rest: Term): Term {
    if (coefficient.n === 1n && coefficient.d === 1n) return rest;
    if (isOne(rest)) return number(coefficient);
    return rawProduct([number(coefficient), ...factorsOf(rest)]);
}

export function negate(term: Term): Term {
    return product(MINUS_ONE, term);
}

export function subtract(a: Term, b: Term): Term {
    return sum(a, negate(b));
}

// --- Produkt -------------------------------------------------------------------------------------

interface Factor {
    readonly base: Term;
    readonly exponents: Term[];
}

/** x²/|x| = |x|: Gerade Potenzen des Arguments gehen im Betrag auf, wenn sich etwas kürzt. */
function absorbIntoAbsoluteValues(collected: Map<string, Factor>): boolean {
    let changed = false;
    for (const { base, exponents } of collected.values()) {
        if (!isFunction(base, 'abs')) continue;
        const inner = collected.get(base.argument.key);
        const outerExponent = sum(...exponents);
        const innerExponent = inner === undefined ? ZERO : sum(...inner.exponents);
        if (!isInteger(outerExponent) || !isInteger(innerExponent)) continue;
        const [outside, inside] = [outerExponent.value.n, innerExponent.value.n];
        const even = inside - (inside % 2n);
        if (outside * even >= 0n) continue;
        exponents.push(integer(even));
        inner?.exponents.push(integer(-even));
        changed = true;
    }
    return changed;
}

export function product(...factors: readonly Term[]): Term {
    let coefficient = RATIONAL_ONE;
    const collected = new Map<string, Factor>();
    const collect = (factor: Term): void => {
        if (factor.type === 'product') {
            factor.factors.forEach(collect);
        } else if (isNumber(factor)) {
            coefficient = multiply(coefficient, factor.value);
        } else {
            const [base, exponent] = splitPower(factor);
            // Summen stehen in Produkten ohne gemeinsamen Zahlenfaktor: x·(2x + 2) = 2·x·(x + 1)
            if (factor.type === 'sum' && !hasUnitContent(factor)) {
                coefficient = multiply(coefficient, contentOf(factor));
                collect(divideSum(factor, contentOf(factor)));
                return;
            }
            const entry = collected.get(base.key);
            if (entry === undefined) collected.set(base.key, { base, exponents: [exponent] });
            else entry.exponents.push(exponent);
        }
    };
    factors.forEach(collect);
    if (coefficient.n === 0n) return ZERO;

    const isMerged =
        absorbIntoAbsoluteValues(collected) ||
        [...collected.values()].some(({ exponents }) => exponents.length > 1);
    const parts = [...collected.values()].map(({ base, exponents }) =>
        power(base, sum(...exponents)),
    );
    // Beim Zusammenfassen können Zahlen und neue Produkte entstehen, etwa √2·√2 = 2.
    if (isMerged) return product(number(coefficient), ...parts);

    const [only] = parts;
    if (parts.length === 1 && only?.type === 'sum') {
        return sum(...only.terms.map((term) => product(number(coefficient), term)));
    }
    return scale(coefficient, rawProduct(parts.sort(compareFactors)));
}

export function reciprocal(term: Term): Term {
    return power(term, MINUS_ONE);
}

export function quotient(a: Term, b: Term): Term {
    return product(a, reciprocal(b));
}

// --- Potenz --------------------------------------------------------------------------------------

function integerPower(value: Rational, exponent: bigint): Rational {
    const size = absolute(exponent);
    const bits = Math.max(value.n.toString(2).length, value.d.toString(2).length);
    if (size * BigInt(bits) > BigInt(MAX_POWER_BITS) && absolute(value.n) !== value.d) {
        throw new CalculatorError('overflow', 'Zahl zu groß');
    }
    if (exponent >= 0n) return { n: value.n ** size, d: value.d ** size };
    if (value.n === 0n) throw undefinedValue('Division durch null');
    return rational(value.d ** size, value.n ** size);
}

/** Zahl hoch Bruch, zum Beispiel √12 = 2·√3 oder 1/√2 = ½·√2. Der Rest besteht aus Primzahlen. */
function numericPower(value: Rational, exponent: Rational): Term {
    if (exponent.d === 1n) return number(integerPower(value, exponent.n));
    if (value.n === 0n) {
        if (exponent.n < 0n) throw undefinedValue('Division durch null');
        return ZERO;
    }
    if (value.n < 0n) throw undefinedValue('Wurzel aus einer negativen Zahl');

    let outside = RATIONAL_ONE;
    const roots: Term[] = [];
    for (const [prime, multiplicity] of factorize(value)) {
        const total = multiply(rational(multiplicity), exponent);
        const remainder = ((total.n % total.d) + total.d) % total.d;
        const whole = (total.n - remainder) / total.d;
        outside = multiply(outside, integerPower(rational(prime), whole));
        if (remainder !== 0n) {
            roots.push(rawPower(integer(prime), number(rational(remainder, total.d))));
        }
    }
    return scale(outside, rawProduct(roots.sort(compareFactors)));
}

/** Größter gemeinsamer Zahlenfaktor aller Summanden; das Vorzeichen folgt dem ersten. */
export function contentOf(term: SumTerm): Rational {
    const coefficients = term.terms.map((summand) => splitCoefficient(summand)[0]);
    const n = coefficients.reduce((gcd, value) => greatestCommonDivisor(gcd, value.n), 0n);
    const d = coefficients.reduce((lcm, value) => leastCommonMultiple(lcm, value.d), 1n);
    const isNegative = (coefficients[0]?.n ?? 1n) < 0n;
    return { n: isNegative ? -n : n, d };
}

function hasUnitContent(term: SumTerm): boolean {
    const { n, d } = contentOf(term);
    return n === 1n && d === 1n;
}

function divideSum(term: SumTerm, divisor: Rational): Term {
    return sum(...term.terms.map((part) => product(number(divide(RATIONAL_ONE, divisor)), part)));
}

function powerOfSum(base: SumTerm, exponent: Term): Term {
    const content = contentOf(base);
    const isWhole = isInteger(exponent);
    const factor = isWhole || content.n > 0n ? content : negateRational(content);
    if (factor.n === 1n && factor.d === 1n) return rawPower(base, exponent);
    return product(power(number(factor), exponent), rawPower(divideSum(base, factor), exponent));
}

/** Zieht aus einer nicht ganzzahligen Potenz heraus, was sicher nicht negativ ist. */
function powerOfProduct(base: ProductTerm, exponent: Term): Term {
    if (isInteger(exponent)) return product(...base.factors.map((part) => power(part, exponent)));
    const [coefficient] = splitCoefficient(base);
    const outside = base.factors.filter((part) => !isNumber(part) && isNonNegative(part));
    const inside = base.factors.filter((part) => !isNumber(part) && !isNonNegative(part));
    const magnitude = number({ n: absolute(coefficient.n), d: coefficient.d });
    const signed = product(coefficient.n < 0n ? MINUS_ONE : ONE, ...inside);
    if (isOne(magnitude) && outside.length === 0) return rawPower(base, exponent);
    return product(
        power(magnitude, exponent),
        ...outside.map((part) => power(part, exponent)),
        signed.type === 'product' ? rawPower(signed, exponent) : power(signed, exponent),
    );
}

/** e^(3·ln x + 1) = x³·e und e^(x·ln 2) = 2^x */
function exponential(exponent: Term): Term {
    const factors: Term[] = [];
    const rest: Term[] = [];
    for (const term of termsOf(exponent)) {
        const logarithms = factorsOf(term).filter((part) => isFunction(part, 'ln'));
        const [logarithm] = logarithms;
        const others = factorsOf(term).filter((part) => part !== logarithm);
        if (logarithms.length === 1 && logarithm !== undefined && isFunction(logarithm, 'ln')) {
            factors.push(power(logarithm.argument, product(...others)));
        } else {
            rest.push(term);
        }
    }
    if (factors.length === 0) return rawPower(E, exponent);
    return product(...factors, power(E, sum(...rest)));
}

export function power(base: Term, exponent: Term): Term {
    if (isZero(exponent)) {
        if (isZero(base)) throw undefinedValue('0⁰ ist nicht definiert');
        return ONE;
    }
    if (isOne(exponent)) return base;
    if (isNumber(base)) {
        if (isNumber(exponent)) return numericPower(base.value, exponent.value);
        if (isOne(base)) return ONE;
        if (base.value.n <= 0n) throw undefinedValue('Basis muss positiv sein');
    }
    if (base.isConstant && isNumber(exponent) && !isInteger(exponent)) {
        if (constantValue(base) < 0) throw undefinedValue('Wurzel aus einer negativen Zahl');
        const denested = exponent.value.d === 2n ? denest(base) : null;
        if (denested !== null) return power(denested, product(TWO, exponent));
    }
    switch (base.type) {
        case 'constant':
            return base.name === 'e' ? exponential(exponent) : rawPower(base, exponent);
        case 'power': {
            const inner = product(base.exponent, exponent);
            // √(x²) = |x|, aber (√x)² = x: Dort ist der Radikand ohnehin nicht negativ.
            const needsAbsolute = !isInteger(exponent) && isEvenInteger(base.exponent);
            return power(needsAbsolute ? call('abs', base.base) : base.base, inner);
        }
        case 'product':
            return powerOfProduct(base, exponent);
        case 'sum':
            return powerOfSum(base, exponent);
        case 'function':
            return base.name === 'abs' && isEvenInteger(exponent)
                ? power(base.argument, exponent)
                : rawPower(base, exponent);
        case 'number':
        case 'variable':
            return rawPower(base, exponent);
    }
}

/** Zieht geschachtelte Wurzeln auseinander: √(5 + 2·√6) = √2 + √3 */
function denest(radicand: Term): Term | null {
    const [root, whole] = termsOf(radicand);
    if (root === undefined || whole === undefined || termsOf(radicand).length !== 2) return null;
    const square = power(root, TWO);
    if (!isNumber(whole) || !isNumber(square) || isNumber(root)) return null;
    const difference = add(multiply(whole.value, whole.value), negateRational(square.value));
    const distance = exactRoot(difference);
    if (distance === null) return null;
    const half = (value: Rational): Term =>
        squareRoot(number(divide(add(whole.value, value), rational(2n))));
    const [larger, smaller] = [half(distance), half(negateRational(distance))];
    return constantValue(root) > 0 ? sum(larger, smaller) : subtract(larger, smaller);
}

export function squareRoot(term: Term): Term {
    return power(term, HALF);
}

export function exp(term: Term): Term {
    return power(E, term);
}

// --- Vorzeichen ----------------------------------------------------------------------------------

/** Zahlenwerte der Koeffizienten c, b, a eines quadratischen Terms */
function quadraticCoefficients(term: SumTerm): readonly [number, number, number] | null {
    const coefficients = [0, 0, 0];
    let name: string | null = null;
    for (const part of term.terms) {
        const [coefficient, rest] = splitConstant(part);
        const [base, exponent] = isOne(rest) ? [null, ZERO] : splitPower(rest);
        if (!isInteger(exponent) || exponent.value.n > 2n || exponent.value.n < 0n) return null;
        if (base !== null) {
            if (base.type !== 'variable' || (name !== null && name !== base.name)) return null;
            name = base.name;
        }
        const degree = Number(exponent.value.n);
        coefficients[degree] = (coefficients[degree] ?? 0) + constantValue(coefficient);
    }
    const [c = 0, b = 0, a = 0] = coefficients;
    return a === 0 ? null : [c, b, a];
}

/** Untere Schranke einer Summe aus beschränkten Summanden, etwa 3 − 2 = 1 für 3 + 2·sin x */
function lowerBound(term: SumTerm): number {
    return term.terms.reduce((total, part) => {
        if (part.isConstant) return total + constantValue(part);
        if (hasSign(part, false)) return total;
        const [factor, rest] = splitConstant(part);
        const isBounded = isFunction(rest, 'sin', 'cos', 'tanh', 'erf');
        return isBounded ? total - Math.abs(constantValue(factor)) : -Infinity;
    }, 0);
}

function hasSign(term: Term, isStrict: boolean): boolean {
    if (term.isConstant) {
        const value = constantValue(term);
        return isStrict ? value > 0 : value >= 0;
    }
    switch (term.type) {
        case 'number':
        case 'constant':
        case 'variable':
            return false;
        case 'function':
            return term.name === 'cosh' || (term.name === 'abs' && !isStrict);
        case 'power':
            if (hasSign(term.base, true)) return true;
            // Nicht ganzzahlige Potenzen sind nur für nicht negative Basen erklärt.
            return !isStrict && (isEvenInteger(term.exponent) || !isInteger(term.exponent));
        case 'product':
            return term.factors.every((factor) => hasSign(factor, isStrict));
        case 'sum': {
            if (
                term.terms.every((part) => hasSign(part, false)) &&
                (!isStrict || term.terms.some((part) => hasSign(part, true)))
            ) {
                return true;
            }
            const bound = lowerBound(term);
            if (isStrict ? bound > 0 : bound >= 0) return true;
            const quadratic = quadraticCoefficients(term);
            if (quadratic === null) return false;
            const [c, b, a] = quadratic;
            // Rundungsreste dürfen eine doppelte Nullstelle nicht als positiv erscheinen lassen.
            const discriminant = b * b - 4 * a * c;
            const margin = isStrict ? 1e-12 * (b * b + Math.abs(4 * a * c)) : 0;
            return a > 0 && (isStrict ? discriminant < -margin : discriminant <= 0);
        }
    }
}

/** Sicher nicht negativ, wo immer der Term definiert ist. */
export function isNonNegative(term: Term): boolean {
    return hasSign(term, false);
}

/** Sicher positiv, wo immer der Term definiert ist. */
export function isPositive(term: Term): boolean {
    return hasSign(term, true);
}

const CONSTANTS: Readonly<Record<ConstantName, number>> = {
    e: Math.E,
    π: Math.PI,
    γ: 0.577_215_664_901_532_9,
};

/** Gleitkommawert eines Terms ohne Variable; `NaN`, falls er Integralfunktionen enthält. */
export function constantValue(term: Term): number {
    switch (term.type) {
        case 'number':
            return toNumber(term.value);
        case 'constant':
            return CONSTANTS[term.name];
        case 'variable':
            return NaN;
        case 'sum':
            return term.terms.reduce((total, part) => total + constantValue(part), 0);
        case 'product':
            return term.factors.reduce((total, part) => total * constantValue(part), 1);
        case 'power':
            return constantValue(term.base) ** constantValue(term.exponent);
        case 'function': {
            const argument = constantValue(term.argument);
            switch (term.name) {
                case 'abs':
                case 'acos':
                case 'asin':
                case 'atan':
                case 'cos':
                case 'cosh':
                case 'sin':
                case 'sinh':
                case 'tan':
                case 'tanh':
                    return Math[term.name](argument);
                case 'ln':
                    return Math.log(argument);
                default:
                    return NaN;
            }
        }
    }
}

// --- Funktionen ----------------------------------------------------------------------------------

const ROOT_2 = numericPower(rational(2n), rational(1n, 2n));
const ROOT_3 = numericPower(rational(3n), rational(1n, 2n));
const ROOT_5 = numericPower(rational(5n), rational(1n, 2n));
const ROOT_6 = product(ROOT_2, ROOT_3);
/** ¼·√(10 ± 2·√5) */
const pentagonRoot = (sign: Term): Term =>
    product(fraction(1, 4), rawPower(sum(integer(10), product(sign, TWO, ROOT_5)), HALF));

/** sin(r·π) für r von 0 bis ½ */
const SINES: ReadonlyMap<string, Term> = new Map(
    (
        [
            [0, 1, ZERO],
            [1, 12, product(fraction(1, 4), sum(ROOT_6, negate(ROOT_2)))],
            [1, 10, product(fraction(1, 4), sum(ROOT_5, MINUS_ONE))],
            [1, 6, HALF],
            [1, 5, pentagonRoot(MINUS_ONE)],
            [1, 4, product(HALF, ROOT_2)],
            [3, 10, product(fraction(1, 4), sum(ROOT_5, ONE))],
            [1, 3, product(HALF, ROOT_3)],
            [2, 5, pentagonRoot(ONE)],
            [5, 12, product(fraction(1, 4), sum(ROOT_6, ROOT_2))],
            [1, 2, ONE],
        ] as const
    ).map(([n, d, value]) => [fraction(n, d).key, value]),
);
/** tan(r·π) für r zwischen 0 und ½ */
const TANGENTS: ReadonlyMap<string, Term> = new Map(
    (
        [
            [1, 12, sum(TWO, negate(ROOT_3))],
            [1, 6, product(fraction(1, 3), ROOT_3)],
            [1, 4, ONE],
            [1, 3, ROOT_3],
            [5, 12, sum(TWO, ROOT_3)],
        ] as const
    ).map(([n, d, value]) => [fraction(n, d).key, value]),
);

/** Umkehrung einer Wertetabelle: vom Funktionswert zum Winkel. */
function anglesOf(values: ReadonlyMap<string, Term>): ReadonlyMap<string, Term> {
    return new Map(
        [...values].map(([key, value]) => {
            const [n = '0', d = '1'] = key.split('/');
            return [value.key, product(fraction(BigInt(n), BigInt(d)), PI)];
        }),
    );
}
const ARCSINES = anglesOf(SINES);
const ARCTANGENTS = anglesOf(TANGENTS);

/** Faktor r, wenn das Argument r·π ist. */
function multipleOfPi(term: Term): Rational | null {
    if (isZero(term)) return RATIONAL_ZERO;
    const [coefficient, rest] = splitCoefficient(term);
    return equals(rest, PI) ? coefficient : null;
}

/** sin(r·π), zurückgeführt auf den ersten Quadranten. */
function sineOfPi(multiple: Rational): Term {
    const turn = ((multiple.n % (2n * multiple.d)) + 2n * multiple.d) % (2n * multiple.d);
    if (turn >= multiple.d) return negate(sineOfPi({ n: turn - multiple.d, d: multiple.d }));
    const reduced = 2n * turn > multiple.d ? multiple.d - turn : turn;
    const position = number(rational(reduced, multiple.d));
    return SINES.get(position.key) ?? rawCall('sin', product(position, PI));
}

/** tan(r·π) mit der Periode π, zurückgeführt auf Winkel unter π/2. */
function tangentOfPi({ n, d }: Rational): Term {
    const turn = ((n % d) + d) % d;
    if (turn === 0n) return ZERO;
    if (2n * turn === d) throw undefinedValue('Tangens nicht definiert');
    if (2n * turn > d) return negate(tangentOfPi({ n: d - turn, d }));
    const position = number(rational(turn, d));
    return TANGENTS.get(position.key) ?? rawCall('tan', product(position, PI));
}

/** Ob die übliche Schreibweise ein Minus vor den Term setzt. */
export function isNegative(term: Term): boolean {
    const [leading = ZERO] = termsOf(term);
    return splitCoefficient(leading)[0].n < 0n;
}

function absoluteValue(argument: Term): Term {
    if (isNonNegative(argument)) return argument;
    if (argument.isConstant && constantValue(argument) < 0) return negate(argument);
    switch (argument.type) {
        case 'product': {
            const outside = argument.factors.filter(isNonNegative);
            const inside = argument.factors.filter(
                (factor) => !isNonNegative(factor) && !factor.isConstant,
            );
            const constants = argument.factors.filter(
                (factor) => !isNonNegative(factor) && factor.isConstant,
            );
            const inner = rawProduct(inside);
            return product(
                ...outside,
                ...constants.map(absoluteValue),
                inner.type === 'product' ? rawCall('abs', inner) : absoluteValue(inner),
            );
        }
        case 'power':
            return isInteger(argument.exponent)
                ? power(absoluteValue(argument.base), argument.exponent)
                : rawCall('abs', argument);
        case 'sum': {
            const content = contentOf(argument);
            const inner = divideSum(argument, content);
            const magnitude = number({ n: absolute(content.n), d: content.d });
            return product(magnitude, rawCall('abs', inner));
        }
        default:
            return rawCall('abs', argument);
    }
}

function logarithm(argument: Term): Term {
    if (isNumber(argument)) {
        if (argument.value.n <= 0n) throw undefinedValue('Logarithmus nur für Werte > 0');
        if (isOne(argument)) return ZERO;
        const { base, exponent } = pullRoot(argument.value);
        return product(integer(exponent), rawCall('ln', number(base)));
    }
    if (equals(argument, E)) return ONE;
    if (argument.type === 'power') {
        const { base, exponent } = argument;
        if (equals(base, E)) return exponent;
        if (isNumber(exponent)) {
            const inner = isEvenInteger(exponent) ? call('abs', base) : base;
            return product(exponent, call('ln', inner));
        }
        if (isPositive(base)) return product(exponent, call('ln', base));
    }
    if (argument.isConstant && constantValue(argument) <= 0) {
        throw undefinedValue('Logarithmus nur für Werte > 0');
    }
    return rawCall('ln', argument);
}

function arcsine(argument: Term): Term {
    const known = ARCSINES.get(argument.key);
    if (known !== undefined) return known;
    if (argument.isConstant && Math.abs(constantValue(argument)) > 1) {
        throw undefinedValue('Arkussinus nur für Werte von −1 bis 1');
    }
    return rawCall('asin', argument);
}

const ODD_FUNCTIONS: ReadonlySet<FunctionName> = new Set<FunctionName>([
    'C',
    'S',
    'Si',
    'asin',
    'atan',
    'erf',
    'erfi',
    'sin',
    'sinh',
    'tan',
    'tanh',
]);
const INVERSES: Partial<Readonly<Record<FunctionName, FunctionName>>> = {
    sin: 'asin',
    cos: 'acos',
    tan: 'atan',
};

/** cos(asin u) = √(1 − u²) und verwandte Umformungen, wie sie beim Rücksubstituieren entstehen. */
function composeWithInverse(name: FunctionName, argument: Term): Term | null {
    if (argument.type !== 'function') return null;
    const { name: inner, argument: u } = argument;
    if (INVERSES[name] === inner) return u;
    const square = power(u, TWO);
    if (inner === 'atan' && (name === 'sin' || name === 'cos')) {
        const hypotenuse = power(sum(ONE, square), negate(HALF));
        return name === 'cos' ? hypotenuse : product(u, hypotenuse);
    }
    if ((inner === 'asin' && name === 'cos') || (inner === 'acos' && name === 'sin')) {
        return squareRoot(subtract(ONE, square));
    }
    return null;
}

export function call(name: FunctionName, argument: Term): Term {
    if (name === 'abs') return absoluteValue(argument);
    if (name === 'cos' || name === 'cosh') return evenCall(name, argument);
    return generalCall(name, argument);
}

/** Gerade Funktionen brauchen keinen Betrag im Argument: cos|x| = cos x */
function evenCall(name: 'cos' | 'cosh', argument: Term): Term {
    return generalCall(
        name,
        product(
            ...factorsOf(argument).map((factor) =>
                isFunction(factor, 'abs') ? factor.argument : factor,
            ),
        ),
    );
}

/** Entfernt Vielfache von π/2 aus einem Winkel: sin(x + π/2) = cos(x), tan(x + π) = tan(x) */
function shiftByQuarterTurns(name: FunctionName, argument: Term): Term | null {
    if (argument.type !== 'sum' || (name !== 'sin' && name !== 'cos' && name !== 'tan'))
        return null;
    const shift = argument.terms.find((part) => {
        const multiple = multipleOfPi(part);
        return multiple !== null && 2n % multiple.d === 0n;
    });
    const multiple = shift === undefined ? null : multipleOfPi(shift);
    if (shift === undefined || multiple === null) return null;
    const quarters = Number((((2n * multiple.n) / multiple.d) % 4n) + 4n) % 4;
    const rest = subtract(argument, shift);
    const [s, c] = [call('sin', rest), call('cos', rest)];
    if (name === 'tan') return quarters % 2 === 0 ? call('tan', rest) : negate(quotient(c, s));
    const sines = [s, c, negate(s), negate(c)] as const;
    return sines[(quarters + (name === 'cos' ? 1 : 0)) % 4] ?? null;
}

function generalCall(name: Exclude<FunctionName, 'abs'>, argument: Term): Term {
    if (name === 'ln') return logarithm(argument);
    const shifted = shiftByQuarterTurns(name, argument);
    if (shifted !== null) return shifted;

    if (isZero(argument)) {
        if (name === 'cos' || name === 'cosh') return ONE;
        if (name === 'acos') return product(HALF, PI);
        if (name === 'Ei' || name === 'Ci') throw undefinedValue(`${name}(0) ist nicht definiert`);
        return ZERO;
    }
    if (isNegative(argument)) {
        const positive = negate(argument);
        if (ODD_FUNCTIONS.has(name)) return negate(call(name, positive));
        if (name === 'cos' || name === 'cosh') return call(name, positive);
        if (name === 'acos') return subtract(PI, call(name, positive));
    }
    const composed = composeWithInverse(name, argument);
    if (composed !== null) return composed;

    const multiple = multipleOfPi(argument);
    switch (name) {
        case 'sin':
            return multiple === null ? rawCall(name, argument) : sineOfPi(multiple);
        case 'cos':
            return multiple === null
                ? rawCall(name, argument)
                : sineOfPi(add(multiple, rational(1n, 2n)));
        case 'tan':
            return multiple === null ? rawCall(name, argument) : tangentOfPi(multiple);
        case 'asin':
            return arcsine(argument);
        case 'acos': {
            const complement = arcsine(argument);
            return isFunction(complement, 'asin')
                ? rawCall(name, argument)
                : subtract(product(HALF, PI), complement);
        }
        case 'atan':
            return ARCTANGENTS.get(argument.key) ?? rawCall(name, argument);
        default:
            return rawCall(name, argument);
    }
}

// --- Umbau ---------------------------------------------------------------------------------------

/** Baut den Term mit veränderten Teilen neu auf und bringt ihn dabei in kanonische Form. */
export function mapChildren(term: Term, change: (child: Term) => Term): Term {
    switch (term.type) {
        case 'number':
        case 'constant':
        case 'variable':
            return term;
        case 'sum':
            return sum(...term.terms.map(change));
        case 'product':
            return product(...term.factors.map(change));
        case 'power':
            return power(change(term.base), change(term.exponent));
        case 'function':
            return call(term.name, change(term.argument));
    }
}

/** Ersetzt jeden Teilterm mit dem Schlüssel von `target`. */
export function replace(term: Term, target: Term, replacement: Term): Term {
    if (equals(term, target)) return replacement;
    if (term.isConstant && !target.isConstant) return term;
    return mapChildren(term, (child) => replace(child, target, replacement));
}

/** Ausmultipliziertes Produkt; Potenzen von Summen nur bis zu einer lesbaren Größe. */
export function expand(term: Term): Term {
    const inner = mapChildren(term, expand);
    if (inner.type === 'power' && inner.base.type === 'sum' && isInteger(inner.exponent)) {
        const exponent = Number(inner.exponent.value.n);
        if (exponent > 1 && exponent * inner.base.terms.length <= 40) {
            let result: Term = ONE;
            for (let index = 0; index < exponent; index += 1) {
                result = distribute(termsOf(result), inner.base.terms);
            }
            return result;
        }
        return inner;
    }
    if (inner.type !== 'product') return inner;
    return inner.factors
        .map(termsOf)
        .reduce<Term>((result, terms) => distribute(termsOf(result), terms), ONE);
}

function distribute(a: readonly Term[], b: readonly Term[]): Term {
    return sum(...a.flatMap((left) => b.map((right) => product(left, right))));
}
