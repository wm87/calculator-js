import { spend, withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { factorize } from '../exact/factorization.ts';
import {
    absolute,
    add,
    divide,
    greatestCommonDivisor,
    multiply,
    ONE as RATIONAL_ONE,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { toFunction } from './numeric.ts';
import { certainSign } from './precise.ts';
import {
    call,
    contentOf,
    E,
    equals,
    exp,
    expand,
    factorsOf,
    HALF,
    integer,
    isExponential,
    isFunction,
    isNumber,
    isOne,
    mapChildren,
    negate,
    number,
    MINUS_ONE,
    ONE,
    PI,
    power,
    product,
    reciprocal,
    replace,
    splitCoefficient,
    subtermsOf,
    subtract,
    sum,
    termsOf,
    TWO,
    variable,
    type Term,
} from './term.ts';

/**
 * Entscheidet, ob zwei Terme gleich sind. Dazu wird ihre Differenz als Bruch von Polynomen in
 * „Kernen“ geschrieben: eˣ, sin x, cos x, ln x, √x und so weiter. Zwischen Kernen gelten nur
 * bekannte Beziehungen wie sin² + cos² = 1. Verschwindet der Zähler, ist die Gleichheit bewiesen.
 */

/** Exponenten der Kerne, nach Nummer sortiert */
type Monomial = readonly (readonly [kernel: number, exponent: number])[];
interface Entry {
    readonly monomial: Monomial;
    readonly value: Rational;
}
type Polynomial = ReadonlyMap<string, Entry>;

interface Relation {
    readonly degree: number;
    /** Wert der Potenz kern^degree */
    readonly value: Polynomial;
}

interface Waves {
    readonly sine: Polynomial;
    readonly cosine: Polynomial;
}

interface Fraction {
    readonly numerator: Polynomial;
    /** Nenner als Produkt, damit gemeinsame Faktoren nicht ausmultipliziert werden */
    readonly denominator: ReadonlyMap<
        string,
        { readonly factor: Polynomial; readonly exponent: number }
    >;
}

const MAX_MULTIPLE_ANGLE = 24;
/** Rechenschritte je Beweis; ein Schritt ist hier das Produkt zweier Monome. */
const PROOF_BUDGET = 60_000;

/** Der Term enthält etwas, das sich so nicht darstellen lässt. */
class NotRepresentable extends Error {}

function keyOf(monomial: Monomial): string {
    let key = '';
    for (const [kernel, exponent] of monomial) key += `${kernel}^${exponent} `;
    return key;
}

const UNIT: Polynomial = new Map([['', { monomial: [], value: RATIONAL_ONE }]]);

function constantPolynomial(value: Rational): Polynomial {
    return value.n === 0n ? new Map() : new Map([['', { monomial: [], value }]]);
}

function kernelPolynomial(kernel: number, exponent = 1): Polynomial {
    const monomial: Monomial = exponent === 0 ? [] : [[kernel, exponent]];
    return new Map([[keyOf(monomial), { monomial, value: RATIONAL_ONE }]]);
}

/** Beide Listen sind nach Kernen sortiert, das Ergebnis auch. */
function multiplyMonomials(a: Monomial, b: Monomial): Monomial {
    if (a.length === 0) return b;
    if (b.length === 0) return a;
    const result: (readonly [number, number])[] = [];
    let [i, j] = [0, 0];
    for (;;) {
        const [left, right] = [a[i], b[j]];
        if (left === undefined) return [...result, ...b.slice(j)];
        if (right === undefined) return [...result, ...a.slice(i)];
        if (left[0] === right[0]) result.push([left[0], left[1] + right[1]]);
        else result.push(left[0] < right[0] ? left : right);
        if (left[0] <= right[0]) i += 1;
        if (right[0] <= left[0]) j += 1;
    }
}

/** Addiert ein Glied; was sich aufhebt, verschwindet. */
function accumulate(target: Map<string, Entry>, monomial: Monomial, value: Rational): void {
    const key = keyOf(monomial);
    const known = target.get(key);
    const total = known === undefined ? value : add(known.value, value);
    if (total.n === 0n) target.delete(key);
    else target.set(key, { monomial, value: total });
}

function addPolynomials(a: Polynomial, b: Polynomial): Polynomial {
    const result = new Map(a);
    for (const { monomial, value } of b.values()) accumulate(result, monomial, value);
    return result;
}

class KernelRing {
    readonly #kernels = new Map<string, number>();
    readonly #relations = new Map<number, Relation>();
    /** Größte gemeinsame Teiler, damit e^(x/2) und e^x denselben Kern benutzen */
    readonly #units = new Map<string, Rational>();

    constructor(term: Term) {
        for (const part of subtermsOf(term)) this.#collectUnits(part);
    }

    #note(key: string, value: Rational): void {
        const { n, d } = this.#units.get(key) ?? { n: 0n, d: 1n };
        this.#units.set(
            key,
            rational(greatestCommonDivisor(n * value.d, value.n * d), d * value.d),
        );
    }

    /**
     * Gemeinsamer Teiler zu einem Kern. Ist noch keiner bekannt, gilt fortan 1/d: Mit wechselnden
     * Teilern stünde derselbe Kern einmal für √2 und einmal für ∛2.
     */
    #unitOf(key: string, denominator: bigint): Rational {
        const known = this.#units.get(key);
        if (known !== undefined) return known;
        const unit = rational(1n, denominator);
        this.#units.set(key, unit);
        return unit;
    }

    /** Wie oft der gemeinsame Teiler in dem Faktor steckt */
    #countUnits(key: string, value: Rational): number {
        const count = divide(value, this.#unitOf(key, value.d));
        if (count.d !== 1n) throw new NotRepresentable();
        return Number(count.n);
    }

    #collectUnits(term: Term): void {
        const noteAddends = (kind: 'angle' | 'exp', argument: Term): void => {
            for (const part of termsOf(expand(argument))) {
                const value = kind === 'exp' ? algebraicValue(part) : null;
                if (value !== null) {
                    for (const inner of subtermsOf(value)) this.#collectUnits(inner);
                    continue;
                }
                const [coefficient, rest] = splitCoefficient(part);
                this.#note(`${kind} ${rest.key}`, coefficient);
            }
        };
        if (term.type === 'power') {
            const { base, exponent } = term;
            if (!isNumber(exponent)) noteAddends('exp', exponentOf(base, exponent));
            else if (base.type === 'constant' && base.name === 'e') noteAddends('exp', exponent);
            else this.#note(`root ${base.key}`, rational(1n, exponent.value.d));
        } else if (isFunction(term, 'sin', 'cos', 'tan')) {
            noteAddends('angle', term.argument);
        } else if (isFunction(term, 'sinh', 'cosh', 'tanh')) {
            noteAddends('exp', term.argument);
        }
    }

    #kernel(key: string, relation?: () => Relation | null): number {
        const known = this.#kernels.get(key);
        if (known !== undefined) return known;
        const id = this.#kernels.size;
        this.#kernels.set(key, id);
        const rule = relation?.();
        if (rule != null) this.#relations.set(id, rule);
        return id;
    }

    multiply(a: Polynomial, b: Polynomial): Polynomial {
        spend(a.size * b.size);
        const result = new Map<string, Entry>();
        for (const left of a.values()) {
            for (const right of b.values()) {
                accumulate(
                    result,
                    multiplyMonomials(left.monomial, right.monomial),
                    multiply(left.value, right.value),
                );
            }
        }
        return this.#reduce(result);
    }

    power(base: Polynomial, exponent: number): Polynomial {
        let result = UNIT;
        for (let index = 0; index < exponent; index += 1) result = this.multiply(result, base);
        return result;
    }

    /**
     * Ersetzt Potenzen, für die eine Beziehung bekannt ist, etwa sin² durch 1 − cos². Offene
     * Glieder warten gesammelt, damit gleiche zusammenfallen, bevor sie an die Reihe kommen.
     */
    #reduce(polynomial: Map<string, Entry>): Polynomial {
        const result = new Map<string, Entry>();
        for (const [key, { monomial, value }] of polynomial) {
            polynomial.delete(key);
            const replacement = this.#replacePower(monomial);
            if (replacement === null) {
                accumulate(result, monomial, value);
                continue;
            }
            const [rest, substitute] = replacement;
            spend(substitute.size);
            for (const right of substitute.values()) {
                accumulate(
                    polynomial,
                    multiplyMonomials(rest, right.monomial),
                    multiply(value, right.value),
                );
            }
        }
        return result;
    }

    #replacePower(monomial: Monomial): readonly [rest: Monomial, value: Polynomial] | null {
        for (const [index, [kernel, exponent]] of monomial.entries()) {
            const relation = this.#relations.get(kernel);
            if (relation === undefined || exponent < relation.degree) continue;
            const left = exponent - relation.degree;
            return [
                monomial.toSpliced(index, 1, ...(left > 0 ? [[kernel, left] as const] : [])),
                relation.value,
            ];
        }
        return null;
    }

    // --- Brüche ---

    #invert({ numerator, denominator }: Fraction): Fraction {
        if (numerator.size === 0) throw new NotRepresentable();
        const inverted = new Map<string, { factor: Polynomial; exponent: number }>();
        let scale = UNIT;
        const [only] = numerator.values();
        if (numerator.size === 1 && only !== undefined) {
            // Ein einzelnes Monom zerfällt in seine Kerne, so finden sich gemeinsame Nenner.
            scale = constantPolynomial(rational(only.value.d, only.value.n));
            for (const [kernel, exponent] of only.monomial) {
                const factor = kernelPolynomial(kernel);
                inverted.set(polynomialKey(factor), { factor, exponent });
            }
        } else {
            inverted.set(polynomialKey(numerator), { factor: numerator, exponent: 1 });
        }
        return {
            numerator: this.multiply(scale, this.#expandDenominator(denominator)),
            denominator: inverted,
        };
    }

    #expandDenominator(denominator: Fraction['denominator']): Polynomial {
        let result = UNIT;
        for (const { factor, exponent } of denominator.values()) {
            result = this.multiply(result, this.power(factor, exponent));
        }
        return result;
    }

    addFractions(...parts: readonly Fraction[]): Fraction {
        const denominator = new Map<string, { factor: Polynomial; exponent: number }>();
        for (const [key, { factor, exponent }] of parts.flatMap((part) => [...part.denominator])) {
            const present = denominator.get(key)?.exponent ?? 0;
            denominator.set(key, { factor, exponent: Math.max(present, exponent) });
        }
        const numerator = new Map<string, Entry>();
        for (const part of parts) {
            let extended = part.numerator;
            for (const [key, { factor, exponent }] of denominator) {
                const missing = exponent - (part.denominator.get(key)?.exponent ?? 0);
                extended = this.multiply(extended, this.power(factor, missing));
            }
            for (const { monomial, value } of extended.values()) {
                accumulate(numerator, monomial, value);
            }
        }
        return { numerator, denominator };
    }

    multiplyFractions(a: Fraction, b: Fraction): Fraction {
        const denominator = new Map(a.denominator);
        for (const [key, { factor, exponent }] of b.denominator) {
            const present = denominator.get(key)?.exponent ?? 0;
            denominator.set(key, { factor, exponent: present + exponent });
        }
        return { numerator: this.multiply(a.numerator, b.numerator), denominator };
    }

    #powerOfFraction(base: Fraction, exponent: number): Fraction {
        if (Math.abs(exponent) > 60) throw new NotRepresentable();
        const positive = exponent < 0 ? this.#invert(base) : base;
        const count = Math.abs(exponent);
        return {
            numerator: this.power(positive.numerator, count),
            denominator: new Map(
                [...positive.denominator].map(([key, { factor, exponent: inner }]) => [
                    key,
                    { factor, exponent: inner * count },
                ]),
            ),
        };
    }

    // --- Übersetzung ---

    convert(term: Term): Fraction {
        const whole = (numerator: Polynomial): Fraction => ({ numerator, denominator: new Map() });
        switch (term.type) {
            case 'number':
                return whole(constantPolynomial(term.value));
            case 'constant':
                return term.name === 'e'
                    ? this.#exponential(ONE)
                    : whole(kernelPolynomial(this.#kernel(term.key)));
            case 'variable':
                return whole(
                    kernelPolynomial(
                        this.#kernel(term.key, () =>
                            equals(term, SIGN) ? { degree: 2, value: UNIT } : null,
                        ),
                    ),
                );
            case 'sum':
                return this.addFractions(...term.terms.map((part) => this.convert(part)));
            case 'product':
                return term.factors
                    .map((part) => this.convert(part))
                    .reduce((a, b) => this.multiplyFractions(a, b));
            case 'power': {
                const { base, exponent } = term;
                if (!isNumber(exponent)) return this.#exponential(exponentOf(base, exponent));
                if (base.type === 'constant' && base.name === 'e')
                    return this.#exponential(exponent);
                if (exponent.value.d === 1n) {
                    return this.#powerOfFraction(this.convert(base), Number(exponent.value.n));
                }
                return this.#root(base, exponent.value);
            }
            case 'function':
                return this.#function(term.name, term.argument, term);
        }
    }

    /** base^(p/q) als Potenz des Kerns base^(1/Q) mit dem gemeinsamen Nenner Q */
    #root(base: Term, exponent: Rational): Fraction {
        const key = `root ${base.key}`;
        const count = this.#countUnits(key, exponent);
        const index = this.#unitOf(key, exponent.d).d;
        const kernel = this.#kernel(key, () => {
            const { numerator, denominator } = this.convert(base);
            return denominator.size > 0 ? null : { degree: Number(index), value: numerator };
        });
        return this.#powerOfFraction(
            { numerator: kernelPolynomial(kernel), denominator: new Map() },
            count,
        );
    }

    /** e^(3x/2 + ln 2) als Produkt über die Summanden des Exponenten */
    #exponential(exponent: Term): Fraction {
        let result: Fraction = { numerator: UNIT, denominator: new Map() };
        for (const part of termsOf(expand(exponent))) {
            const value = algebraicValue(part);
            if (value !== null) {
                result = this.multiplyFractions(result, this.convert(value));
                continue;
            }
            const [coefficient, rest] = splitCoefficient(part);
            const count = this.#countUnits(`exp ${rest.key}`, coefficient);
            const kernel = this.#kernel(`exp ${rest.key}`);
            result = this.multiplyFractions(
                result,
                this.#powerOfFraction(
                    { numerator: kernelPolynomial(kernel), denominator: new Map() },
                    count,
                ),
            );
        }
        return result;
    }

    /** Sinus und Kosinus eines Winkels, wenn sie sich ohne Winkelfunktion schreiben lassen */
    #knownWaves(angle: Term): Waves | null {
        if (!angle.isConstant) return null;
        const values = [call('sin', angle), call('cos', angle)] as const;
        if (values.some((value) => isFunction(value, 'sin', 'cos'))) return null;
        const [sine, cosine] = [this.convert(values[0]), this.convert(values[1])];
        if (sine.denominator.size + cosine.denominator.size > 0) return null;
        return { sine: sine.numerator, cosine: cosine.numerator };
    }

    /** Sinus und Kosinus eines Winkels als Polynome in denen seiner Bausteine */
    #angle(argument: Term): Waves {
        let sine: Polynomial = new Map();
        let cosine = UNIT;
        const minus = constantPolynomial(rational(-1n));
        const turn = (s: Polynomial, c: Polynomial): void => {
            const nextSine = addPolynomials(this.multiply(sine, c), this.multiply(cosine, s));
            const product = this.multiply(minus, this.multiply(sine, s));
            cosine = addPolynomials(this.multiply(cosine, c), product);
            sine = nextSine;
        };
        const turnBy = (count: number, s: Polynomial, c: Polynomial): void => {
            if (Math.abs(count) > MAX_MULTIPLE_ANGLE) throw new NotRepresentable();
            const signed = count < 0 ? this.multiply(minus, s) : s;
            for (let step = 0; step < Math.abs(count); step += 1) turn(signed, c);
        };
        for (const part of termsOf(expand(argument))) {
            const [coefficient, rest] = splitCoefficient(part);
            // Bekannte Winkel wie π/3 haben exakte Werte, ebenso ganze Vielfache von arctan ½.
            const direct = this.#knownWaves(part);
            const known = direct ?? (coefficient.d === 1n ? this.#knownWaves(rest) : null);
            if (known !== null) {
                turnBy(direct === null ? Number(coefficient.n) : 1, known.sine, known.cosine);
                continue;
            }
            const count = this.#countUnits(`angle ${rest.key}`, coefficient);
            const c = kernelPolynomial(this.#kernel(`cos ${rest.key}`));
            const s = kernelPolynomial(
                this.#kernel(`sin ${rest.key}`, () => ({
                    degree: 2,
                    value: addPolynomials(UNIT, this.multiply(minus, this.multiply(c, c))),
                })),
            );
            turnBy(count, s, c);
        }
        return { sine, cosine };
    }

    #function(name: string, argument: Term, term: Term): Fraction {
        const whole = (numerator: Polynomial): Fraction => ({ numerator, denominator: new Map() });
        switch (name) {
            case 'sin':
                return whole(this.#angle(argument).sine);
            case 'cos':
                return whole(this.#angle(argument).cosine);
            case 'tan': {
                const { sine, cosine } = this.#angle(argument);
                return this.multiplyFractions(whole(sine), this.#invert(whole(cosine)));
            }
            case 'sinh':
            case 'cosh':
            case 'tanh': {
                const rising = this.#exponential(argument);
                const falling = this.#exponential(product(MINUS_ONE, argument));
                const half = whole(constantPolynomial(rational(1n, 2n)));
                const minusFalling = this.multiplyFractions(
                    whole(constantPolynomial(rational(-1n))),
                    falling,
                );
                const sinh = this.multiplyFractions(half, this.addFractions(rising, minusFalling));
                const cosh = this.multiplyFractions(half, this.addFractions(rising, falling));
                if (name === 'sinh') return sinh;
                if (name === 'cosh') return cosh;
                return this.multiplyFractions(sinh, this.#invert(cosh));
            }
            case 'abs': {
                const kernel = this.#kernel(term.key, () => {
                    const { numerator, denominator } = this.convert(argument);
                    return denominator.size > 0
                        ? null
                        : { degree: 2, value: this.multiply(numerator, numerator) };
                });
                return whole(kernelPolynomial(kernel));
            }
            case 'acos':
                return this.convert(subtract(product(HALF, PI), call('asin', argument)));
            default:
                return whole(kernelPolynomial(this.#kernel(term.key)));
        }
    }
}

function polynomialKey(polynomial: Polynomial): string {
    return [...polynomial]
        .map(([key, { value }]) => `${value.n}/${value.d}·${key}`)
        .sort()
        .join('+');
}

/**
 * e^r als Zahl oder Wurzel, etwa e^(ln 2) = 2 und e^(½·ln 2) = √2. `null`, wenn nur die
 * Exponentialform bleibt: e², aber auch 2^√2, das selbst wieder e^(√2·ln 2) hieße.
 */
function algebraicValue(exponent: Term): Term | null {
    if (!exponent.isConstant) return null;
    const value = exp(exponent);
    const isTranscendental = value.type === 'power' && !isNumber(value.exponent);
    return isTranscendental || isExponential(value) || equals(value, E) ? null : value;
}

/** Exponent zur Basis e: aᵛ = e^(v·ln a) */
function exponentOf(base: Term, exponent: Term): Term {
    if (base.type === 'constant' && base.name === 'e') return expand(exponent);
    return expand(product(exponent, splitLogarithms(call('ln', base))));
}

/** ln|tan u| = ln|sin u| − ln|cos u| */
const splitTangent = (factor: Term): readonly Term[] =>
    isFunction(factor, 'tan')
        ? [call('sin', factor.argument), reciprocal(call('cos', factor.argument))]
        : [factor];

/** Zerlegt Logarithmen: ln 6 = ln 2 + ln 3, ln|x·y| = ln|x| + ln|y| und ln(−2x) = ln 2 + ln(−x) */
function splitLogarithms(term: Term): Term {
    if (!isFunction(term, 'ln')) return mapChildren(term, splitLogarithms);
    const { argument } = term;
    if (isNumber(argument)) {
        return sum(
            ...[...factorize(argument.value)].map(([prime, exponent]) =>
                product(integer(exponent), call('ln', integer(prime))),
            ),
        );
    }
    const parts = isFunction(argument, 'abs')
        ? factorsOf(argument.argument)
              .flatMap(splitTangent)
              .map((factor) => call('abs', factor))
        : splitMagnitudes(argument);
    if (parts.length === 1) return mapChildren(term, splitLogarithms);
    return sum(...parts.map((part) => splitLogarithms(call('ln', part))));
}

/**
 * Trennt konstante Faktoren mit ihrem Betrag ab. Ein Minus bleibt bei der Variablen, denn ln(−1)
 * gibt es nicht.
 */
function splitMagnitudes(term: Term): Term[] {
    if (term.type === 'sum') {
        const { n, d } = contentOf(term);
        const content = { n: absolute(n), d };
        if (isOne(number(content))) return [term];
        return [number(content), product(number(divide(RATIONAL_ONE, content)), term)];
    }
    // Ist das Vorzeichen offen, wäre auch offen, ob ln für den Rest noch erklärt ist.
    const constants = factorsOf(term).filter(
        (factor) => factor.isConstant && certainSign(factor) !== null,
    );
    const others = factorsOf(term).filter((factor) => !constants.includes(factor));
    const isNegative = constants.filter((factor) => certainSign(factor) === -1).length % 2 === 1;
    const magnitudes = constants.map((factor) => call('abs', factor));
    const rest = product(isNegative ? MINUS_ONE : ONE, ...others);
    return [...magnitudes, rest].filter((factor) => !isOne(factor));
}

/** Multipliziert Argumente und Radikanden aus, damit gleiche Kerne auch gleich aussehen. */
function normalizeArguments(term: Term): Term {
    const inner = mapChildren(term, normalizeArguments);
    if (isFunction(inner, 'sin', 'tan', 'sinh', 'tanh') && isFunction(inner.argument, 'abs')) {
        // Ungerade Funktionen: sin|u| = |u|/u·sin(u)
        const u = inner.argument.argument;
        return product(inner.argument, reciprocal(u), call(inner.name, u));
    }
    const isKernel =
        inner.type === 'function' ||
        (inner.type === 'power' && isNumber(inner.exponent) && inner.exponent.value.d !== 1n);
    return isKernel ? mapChildren(inner, expand) : inner;
}

/** Vorzeichen des Kosinus; es gilt σ² = 1. */
const SIGN = variable('σ');

/** |σ·u| = |u| */
function dropSigns(term: Term): Term {
    const inner = mapChildren(term, dropSigns);
    if (!isFunction(inner, 'abs')) return inner;
    const factors = factorsOf(inner.argument).filter((factor) => !equals(factor, SIGN));
    return call('abs', product(...factors));
}

/**
 * Steht ein Tangens unter einer Wurzel, wird alles durch T = tan θ ausgedrückt. Dabei ist
 * cos θ = σ/√(1 + T²) mit dem Vorzeichen σ des Kosinus. Bewiesen ist damit nur, was für beide
 * Vorzeichen gilt.
 */
function expressByTangent(term: Term): Term {
    const tangent = subtermsOf(term)
        .filter(
            (part) =>
                part.type === 'power' && isNumber(part.exponent) && part.exponent.value.d !== 1n,
        )
        .flatMap(subtermsOf)
        .find((part) => isFunction(part, 'tan'));
    if (tangent?.type !== 'function') return term;
    const { argument } = tangent;
    const t = variable('T');
    const cosine = product(SIGN, power(sum(power(t, TWO), ONE), negate(HALF)));
    const replaced = [
        [tangent, t],
        [call('sin', argument), product(t, cosine)],
        [call('cos', argument), cosine],
    ].reduce((result, [target = ONE, value = ONE]) => replace(result, target, value), term);
    return dropSigns(replaced);
}

function prove(term: Term): boolean {
    try {
        const prepared = splitLogarithms(expressByTangent(normalizeArguments(term)));
        return new KernelRing(prepared).convert(prepared).numerator.size === 0;
    } catch (error) {
        // Beim Umformen entstand etwas, das sich nicht darstellen lässt oder nicht definiert ist.
        if (error instanceof NotRepresentable || error instanceof CalculatorError) return false;
        throw error;
    }
}

/** Ob der Term nachweislich überall null ist, wo er definiert ist. */
export function isProvablyZero(term: Term): boolean {
    if (isNumber(term)) return term.value.n === 0n;
    return withBudget(
        PROOF_BUDGET,
        () => prove(term),
        () => false,
    );
}

/**
 * Bewiesenes Vorzeichen einer Konstanten, die null auch durch Umformen; sonst `null`. Der Beweis geht
 * den Tausenden von Stellen vor, mit denen sich etwa tan(arctan 2) − 2 doch nie entscheiden ließe.
 */
export function provenSign(term: Term): -1 | 0 | 1 | null {
    const sign = certainSign(term, 'quick');
    if (sign !== null) return sign;
    return isProvablyZero(term) ? 0 : certainSign(term);
}

export type Agreement = 'numeric' | 'proven' | 'refuted';

const SAMPLE_POINTS: readonly number[] = Array.from({ length: 60 }, (_, index) => {
    // Unregelmäßige Stellen in ±0,03 … ±20, damit Sonderfälle nicht zufällig getroffen werden.
    const size = 0.031 * 1.243 ** Math.floor(index / 2);
    return index % 2 === 0 ? size : -size * 1.0713;
});
const MIN_SAMPLES = 4;
const SAMPLE_TOLERANCE = 1e-7;

/** Relative Abweichung an jeder Stelle, an der beide Terme definiert sind */
function differencesOf(a: Term, b: Term): number[] {
    const [f, g] = [toFunction(a), toFunction(b)];
    return SAMPLE_POINTS.flatMap((x) => {
        const [left, right] = [f(x), g(x)];
        if (Number.isNaN(left) || Number.isNaN(right)) return [];
        return [Math.abs(left - right) / Math.max(1e-6, Math.abs(left), Math.abs(right))];
    });
}

/**
 * Vergleicht zwei Terme symbolisch und, wenn kein Beweis gelingt, an vielen Stellen. Der Beweis
 * geht vor: Heben sich in einem Term große Summanden auf, weichen auch gleiche Terme numerisch ab.
 */
export function compareTerms(a: Term, b: Term): Agreement {
    if (isProvablyZero(subtract(a, b))) return 'proven';
    const differences = differencesOf(a, b);
    const isConfirmed = differences.every((difference) => difference <= SAMPLE_TOLERANCE);
    return isConfirmed && differences.length >= MIN_SAMPLES ? 'numeric' : 'refuted';
}
