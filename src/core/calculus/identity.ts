import { factorize } from '../exact/factorization.ts';
import {
    add,
    divide,
    greatestCommonDivisor,
    multiply,
    ONE as RATIONAL_ONE,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { toFunction } from './numeric.ts';
import {
    call,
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
    mapChildren,
    negate,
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
type Polynomial = ReadonlyMap<string, { readonly monomial: Monomial; readonly value: Rational }>;

interface Relation {
    readonly degree: number;
    /** Wert der Potenz kern^degree */
    readonly value: Polynomial;
}

interface Fraction {
    readonly numerator: Polynomial;
    /** Nenner als Produkt, damit gemeinsame Faktoren nicht ausmultipliziert werden */
    readonly denominator: ReadonlyMap<
        string,
        { readonly factor: Polynomial; readonly exponent: number }
    >;
}

const MAX_MONOMIALS = 4000;
const MAX_MULTIPLE_ANGLE = 24;

/** Der Term ist zu umfangreich oder enthält etwas, das sich so nicht darstellen lässt. */
class NotRepresentable extends Error {}

const keyOf = (monomial: Monomial): string =>
    monomial.map(([kernel, exponent]) => `${kernel}^${exponent}`).join(' ');

const UNIT: Polynomial = new Map([['', { monomial: [], value: RATIONAL_ONE }]]);

function constantPolynomial(value: Rational): Polynomial {
    return value.n === 0n ? new Map() : new Map([['', { monomial: [], value }]]);
}

function kernelPolynomial(kernel: number, exponent = 1): Polynomial {
    const monomial: Monomial = exponent === 0 ? [] : [[kernel, exponent]];
    return new Map([[keyOf(monomial), { monomial, value: RATIONAL_ONE }]]);
}

function multiplyMonomials(a: Monomial, b: Monomial): Monomial {
    const exponents = new Map(a);
    for (const [kernel, exponent] of b) {
        exponents.set(kernel, (exponents.get(kernel) ?? 0) + exponent);
    }
    return [...exponents].sort(([left], [right]) => left - right);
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

    /** Wie oft der gemeinsame Teiler in dem Faktor steckt */
    #countUnits(key: string, value: Rational): number {
        const unit = this.#units.get(key) ?? rational(1n, value.d);
        const count = divide(value, unit);
        if (count.d !== 1n) throw new NotRepresentable();
        return Number(count.n);
    }

    #collectUnits(term: Term): void {
        const noteAddends = (kind: string, argument: Term): void => {
            for (const part of termsOf(expand(argument))) {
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

    add(a: Polynomial, b: Polynomial): Polynomial {
        const result = new Map(a);
        for (const [key, { monomial, value }] of b) {
            const total = add(result.get(key)?.value ?? { n: 0n, d: 1n }, value);
            if (total.n === 0n) result.delete(key);
            else result.set(key, { monomial, value: total });
        }
        return result;
    }

    multiply(a: Polynomial, b: Polynomial): Polynomial {
        if (a.size * b.size > MAX_MONOMIALS * 10) throw new NotRepresentable();
        let result: Polynomial = new Map();
        for (const left of a.values()) {
            const row = new Map<string, { monomial: Monomial; value: Rational }>();
            for (const right of b.values()) {
                const monomial = multiplyMonomials(left.monomial, right.monomial);
                row.set(keyOf(monomial), { monomial, value: multiply(left.value, right.value) });
            }
            result = this.add(result, row);
        }
        return this.#reduce(result);
    }

    power(base: Polynomial, exponent: number): Polynomial {
        let result = UNIT;
        for (let index = 0; index < exponent; index += 1) result = this.multiply(result, base);
        return result;
    }

    /** Ersetzt Potenzen, für die eine Beziehung bekannt ist, etwa sin² durch 1 − cos². */
    #reduce(polynomial: Polynomial): Polynomial {
        let current = polynomial;
        for (;;) {
            if (current.size > MAX_MONOMIALS) throw new NotRepresentable();
            const found = this.#findReducible(current);
            if (found === null) return current;
            const { key, monomial, value, index, relation } = found;
            const rest = monomial.flatMap((entry, position): Monomial => {
                const [kernel, exponent] = entry;
                if (position !== index) return [entry];
                return exponent === relation.degree ? [] : [[kernel, exponent - relation.degree]];
            });
            const next = new Map(current);
            next.delete(key);
            const factor: Polynomial = new Map([[keyOf(rest), { monomial: rest, value }]]);
            current = this.add(next, this.multiply(factor, relation.value));
        }
    }

    #findReducible(polynomial: Polynomial) {
        for (const [key, { monomial, value }] of polynomial) {
            for (const [index, [kernel, exponent]] of monomial.entries()) {
                const relation = this.#relations.get(kernel);
                if (relation !== undefined && exponent >= relation.degree) {
                    return { key, monomial, value, index, relation };
                }
            }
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

    addFractions(a: Fraction, b: Fraction): Fraction {
        const denominator = new Map(a.denominator);
        for (const [key, { factor, exponent }] of b.denominator) {
            const present = denominator.get(key)?.exponent ?? 0;
            denominator.set(key, { factor, exponent: Math.max(present, exponent) });
        }
        const extend = (fraction: Fraction): Polynomial => {
            let { numerator } = fraction;
            for (const [key, { factor, exponent }] of denominator) {
                const missing = exponent - (fraction.denominator.get(key)?.exponent ?? 0);
                numerator = this.multiply(numerator, this.power(factor, missing));
            }
            return numerator;
        };
        return { numerator: this.add(extend(a), extend(b)), denominator };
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
                return whole(kernelPolynomial(this.#kernel(term.key)));
            case 'sum':
                return term.terms
                    .map((part) => this.convert(part))
                    .reduce((a, b) => this.addFractions(a, b));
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
        const index = this.#units.get(`root ${base.key}`)?.d ?? exponent.d;
        const kernel = this.#kernel(`root ${base.key}`, () => {
            const { numerator, denominator } = this.convert(base);
            return denominator.size > 0 ? null : { degree: Number(index), value: numerator };
        });
        const count = Number((exponent.n * index) / exponent.d);
        return this.#powerOfFraction(
            { numerator: kernelPolynomial(kernel), denominator: new Map() },
            count,
        );
    }

    /** e^(3x/2 + ln 2) als Produkt über die Summanden des Exponenten */
    #exponential(exponent: Term): Fraction {
        let result: Fraction = { numerator: UNIT, denominator: new Map() };
        for (const part of termsOf(expand(exponent))) {
            const value = part.isConstant ? exp(part) : part;
            if (part.isConstant && !isExponential(value) && !equals(value, E)) {
                // e^(ln 2) ist einfach 2.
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

    #whole(term: Term): Polynomial {
        const { numerator, denominator } = this.convert(term);
        if (denominator.size > 0) throw new NotRepresentable();
        return numerator;
    }

    /** Sinus und Kosinus eines Winkels als Polynome in denen seiner Bausteine */
    #angle(argument: Term): { readonly sine: Polynomial; readonly cosine: Polynomial } {
        let sine: Polynomial = new Map();
        let cosine = UNIT;
        const minus = constantPolynomial(rational(-1n));
        const turn = (s: Polynomial, c: Polynomial): void => {
            const nextSine = this.add(this.multiply(sine, c), this.multiply(cosine, s));
            const product = this.multiply(minus, this.multiply(sine, s));
            cosine = this.add(this.multiply(cosine, c), product);
            sine = nextSine;
        };
        for (const part of termsOf(expand(argument))) {
            if (part.isConstant) {
                // Bekannte Winkel wie π/3 haben exakte Werte.
                const known = [call('sin', part), call('cos', part)] as const;
                if (known.every((value) => !isFunction(value, 'sin', 'cos'))) {
                    turn(this.#whole(known[0]), this.#whole(known[1]));
                    continue;
                }
            }
            const [coefficient, rest] = splitCoefficient(part);
            const count = this.#countUnits(`angle ${rest.key}`, coefficient);
            if (Math.abs(count) > MAX_MULTIPLE_ANGLE) throw new NotRepresentable();
            const c = kernelPolynomial(this.#kernel(`cos ${rest.key}`));
            const s = kernelPolynomial(
                this.#kernel(`sin ${rest.key}`, () => ({
                    degree: 2,
                    value: this.add(UNIT, this.multiply(minus, this.multiply(c, c))),
                })),
            );
            const signed = count < 0 ? this.multiply(minus, s) : s;
            for (let step = 0; step < Math.abs(count); step += 1) turn(signed, c);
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

/** Exponent zur Basis e: aᵛ = e^(v·ln a) */
function exponentOf(base: Term, exponent: Term): Term {
    if (base.type === 'constant' && base.name === 'e') return expand(exponent);
    return expand(product(exponent, splitLogarithms(call('ln', base))));
}

/** Zerlegt Logarithmen von Zahlen in die von Primzahlen: ln 6 = ln 2 + ln 3. */
function splitLogarithms(term: Term): Term {
    if (isFunction(term, 'ln')) {
        const { argument } = term;
        if (isNumber(argument)) {
            return sum(
                ...[...factorize(argument.value)].map(([prime, exponent]) =>
                    product(integer(exponent), call('ln', integer(prime))),
                ),
            );
        }
        const factors = factorsOf(isFunction(argument, 'abs') ? argument.argument : argument);
        if (factors.length > 1) {
            const isAbsolute = isFunction(argument, 'abs');
            const constants = factors.filter((factor) => factor.isConstant);
            const others = factors.filter((factor) => !factor.isConstant);
            if (isAbsolute || constants.length > 0) {
                const wrap = (factor: Term): Term => (isAbsolute ? call('abs', factor) : factor);
                const groups = isAbsolute ? factors.map(wrap) : [...constants, product(...others)];
                return sum(...groups.map((factor) => splitLogarithms(call('ln', factor))));
            }
        }
    }
    return mapChildren(term, splitLogarithms);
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

/**
 * Steht ein Tangens unter einer Wurzel, wird alles durch T = tan θ ausgedrückt. Mit der Wurzel aus
 * 1 + T² gilt das für beide Vorzeichen des Kosinus, denn beide erfüllen dieselbe Beziehung.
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
    const cosine = power(sum(power(t, TWO), ONE), negate(HALF));
    return [
        [tangent, t],
        [call('sin', argument), product(t, cosine)],
        [call('cos', argument), cosine],
    ].reduce((result, [target = ONE, value = ONE]) => replace(result, target, value), term);
}

/** Ob der Term nachweislich überall null ist, wo er definiert ist. */
export function isProvablyZero(term: Term): boolean {
    if (isNumber(term)) return term.value.n === 0n;
    try {
        const prepared = splitLogarithms(expressByTangent(normalizeArguments(term)));
        return new KernelRing(prepared).convert(prepared).numerator.size === 0;
    } catch (error) {
        if (error instanceof NotRepresentable) return false;
        throw error;
    }
}

export type Agreement = 'numeric' | 'proven' | 'refuted';

const SAMPLE_POINTS: readonly number[] = Array.from({ length: 60 }, (_, index) => {
    // Unregelmäßige Stellen in ±0,03 … ±20, damit Sonderfälle nicht zufällig getroffen werden.
    const size = 0.031 * 1.243 ** Math.floor(index / 2);
    return index % 2 === 0 ? size : -size * 1.0713;
});
const MIN_SAMPLES = 4;
const SAMPLE_TOLERANCE = 1e-7;

/** Vergleicht zwei Terme erst symbolisch, dann an vielen Stellen. */
export function compareTerms(a: Term, b: Term): Agreement {
    if (isProvablyZero(subtract(a, b))) return 'proven';
    const [f, g] = [toFunction(a), toFunction(b)];
    let count = 0;
    for (const x of SAMPLE_POINTS) {
        const [left, right] = [f(x), g(x)];
        // Nur wo beide definiert sind, lässt sich vergleichen.
        if (Number.isNaN(left) || Number.isNaN(right)) continue;
        const scale = Math.max(1e-6, Math.abs(left), Math.abs(right));
        if (Math.abs(left - right) > SAMPLE_TOLERANCE * scale) return 'refuted';
        count += 1;
    }
    return count >= MIN_SAMPLES ? 'numeric' : 'refuted';
}
