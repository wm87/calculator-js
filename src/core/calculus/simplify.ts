import { Memo, spend } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { factorPolynomial } from '../exact/rational-polynomial.ts';
import {
    add,
    isLess,
    negate as negateRational,
    toNumber,
    ZERO as RATIONAL_ZERO,
    type Rational,
} from '../exact/rational.ts';
import { coefficientsOf, fromPolynomial, isPolynomial, toRationalFunction } from './polynomials.ts';
import {
    call,
    childrenOf,
    contentOf,
    equals,
    expand,
    factorsOf,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNegative,
    isNumber,
    isOne,
    mapChildren,
    negate,
    number,
    ONE,
    power,
    primitivePartOf,
    product,
    quotient,
    splitCoefficient,
    splitPower,
    sum,
    TWO,
    variableOf,
    type SumTerm,
    type Term,
} from './term.ts';

const MAX_PASSES = 6;
/** Längere Zahlen stehen selten ausgeschrieben da. */
const MAX_READ_DIGITS = 100;
/** Darüber dauert Ausmultiplizieren länger, als eine kürzere Schreibweise wert ist. */
const MAX_EXPANDED_COST = 160;
/** Eine Umformung muss die Schreibweise deutlich verkürzen, sonst bleibt die vertraute Form. */
const MIN_GAIN = 1.6;
/**
 * Über mehr Summanden wird kein gemeinsamer Nenner gebildet. Für das Polynom vor eˣ in
 * ∫(x + 1)²⁰·eˣ dx sind es 231.
 */
const MAX_COMBINED_SUMMANDS = 250;

/**
 * Aufwand, den Term zu lesen: ungefähr die Zahl seiner Zeichen. Den Zahlenfaktor einer hohen Potenz
 * nimmt die Schreibweise in die Klammer, und einen Bruch wie 1,01^3650 schreibt sie als Potenz.
 */
export const readingCostOf = (term: Term): number => costOf(term, MAX_READ_DIGITS);

/** Aufwand der ausgeschriebenen Form, wahlweise mit höchstens so vielen Ziffern je Zahl */
export function costOf(term: Term, maxDigits = Infinity): number {
    switch (term.type) {
        case 'number': {
            const { n, d } = term.value;
            const above = Math.min(maxDigits, String(n < 0n ? -n : n).length);
            return above + (d === 1n ? 0 : 0.5 + Math.min(maxDigits, String(d).length));
        }
        case 'constant':
        case 'variable':
            return 1;
        case 'function':
            return 2 + costOf(term.argument, maxDigits);
        case 'power':
            return (
                costOf(term.base, maxDigits) +
                (isNumber(term.exponent) ? 0.7 : 0) +
                0.6 * costOf(term.exponent, maxDigits)
            );
        case 'sum':
            return childrenOf(term).reduce((total, part) => total + costOf(part, maxDigits) + 1, 1);
        case 'product':
            return childrenOf(term).reduce(
                (total, part) => total + costOf(part, maxDigits) + 0.1,
                0,
            );
    }
}

/** sin²(u) + cos²(u) = 1 und 1 − sin²(u) = cos²(u), auch mit gemeinsamen Faktoren */
function applyPythagoras(term: SumTerm): Term | null {
    const entries = term.terms.map((part) => {
        const [coefficient, rest] = splitCoefficient(part);
        return { part, coefficient, rest };
    });
    const isOpposite = (a: Rational, b: Rational): boolean => add(a, b).n === 0n;
    const isSame = (a: Rational, b: Rational): boolean => isOpposite(a, negateRational(b));

    for (const { part, coefficient, rest } of entries) {
        for (const factor of factorsOf(rest)) {
            const [base, exponent] = splitPower(factor);
            if (!isFunction(base, 'sin', 'cos') || !isInteger(exponent) || exponent.value.n < 2n) {
                continue;
            }
            const square = power(base, TWO);
            const others = quotient(rest, square);
            const partner = power(call(base.name === 'sin' ? 'cos' : 'sin', base.argument), TWO);
            const without = entries.filter((entry) => entry.part !== part);
            const match = without.find((entry) => equals(entry.rest, product(others, partner)));
            if (match !== undefined && isSame(match.coefficient, coefficient)) {
                const remaining = without
                    .filter((entry) => entry !== match)
                    .map((entry) => entry.part);
                return sum(...remaining, product(number(coefficient), others));
            }
            const whole = without.find((entry) =>
                equals(isOne(entry.rest) ? ONE : entry.rest, others),
            );
            if (whole !== undefined && isOpposite(whole.coefficient, coefficient)) {
                const remaining = without
                    .filter((entry) => entry !== whole)
                    .map((entry) => entry.part);
                return sum(...remaining, product(number(whole.coefficient), others, partner));
            }
        }
    }
    return null;
}

/** Zahl der Summanden, die beim Ausmultiplizieren aller Faktoren höchstens entstehen */
function expandedSize(term: Term): number {
    // Polynome mit rationalen Koeffizienten verschmelzen: Es bleibt höchstens ein Glied je Potenz.
    let degree = 0;
    let [polynomial, other] = [1, 1];
    for (const factor of factorsOf(term)) {
        const [base, exponent] = splitPower(factor);
        if (base.type !== 'sum' || !isInteger(exponent) || isNegative(exponent)) continue;
        const count = Number(exponent.value.n);
        // Kombinationen mit Wiederholung: (a + b)³ hat vier Summanden, (a + b + c)² sechs.
        let size = 1;
        for (let k = 1; k < base.terms.length; k += 1) size *= (count + k) / k;
        const coefficients = coefficientsOf(base);
        if (coefficients?.every(isNumber) === true) {
            degree += (coefficients.length - 1) * count;
            polynomial *= size;
        } else {
            other *= size;
        }
    }
    return other * Math.min(polynomial, degree + 1);
}

/** Kleinster Bruch, genau verglichen: Als Gleitkommazahlen wären 0 und 10⁻⁴⁰⁰ gleich. */
export const leastOf = ([first = RATIONAL_ZERO, ...others]: readonly Rational[]): Rational =>
    others.reduce((a, b) => (isLess(b, a) ? b : a), first);

/** `null`, wenn unterwegs eine zu lange Zahl entstünde; dann bleibt der Term, wie er ist. */
function withoutOverflow<T>(compute: () => T): T | null {
    try {
        return compute();
    } catch (error) {
        if (error instanceof CalculatorError && error.code === 'overflow') return null;
        throw error;
    }
}

/** Klammert aus, was in allen Summanden steckt; fehlende Nenner werden dabei erweitert. */
function extractCommonFactors(term: SumTerm): Term | null {
    // (1 + x/5000)^5000 und (x + 5000)^10 haben x + 5000 gemeinsam. Ausgeklammert wird die Basis der
    // höchsten Potenz, denn ihr Zahlenfaktor wäre in der anderen Schreibweise zu lang.
    const bases = new Map<string, { base: Term; height: number }>();
    const exponents = term.terms.map((part) => {
        const found = new Map<string, Rational>();
        for (const factor of factorsOf(splitCoefficient(part)[1])) {
            const [base, exponent] = isExponential(factor) ? [factor, ONE] : splitPower(factor);
            if (!isNumber(exponent) || isNumber(base)) continue;
            const { key } = base.type === 'sum' ? primitivePartOf(base) : base;
            const height = Math.abs(toNumber(exponent.value));
            found.set(key, exponent.value);
            if (height > (bases.get(key)?.height ?? -1)) bases.set(key, { base, height });
        }
        return found;
    });
    const common: Term[] = [];
    for (const [key, { base }] of bases) {
        if (isOne(base)) continue;
        const least = leastOf(exponents.map((found) => found.get(key) ?? RATIONAL_ZERO));
        if (least.n !== 0n) common.push(power(base, number(least)));
    }
    if (common.length === 0) return null;
    const factor = product(number(contentOf(term)), ...common);
    const parts = withoutOverflow(() => term.terms.map((part) => quotient(part, factor)));
    if (parts === null) return null;
    // Bei n verschiedenen Nennern mit je zwei Summanden wären es n·2ⁿ⁻¹.
    const size = parts.reduce((total, part) => total + expandedSize(part), 0);
    return size > MAX_COMBINED_SUMMANDS ? null : product(factor, expand(sum(...parts)));
}

/** Gekürzter Bruch, wahlweise mit zerlegtem oder ausmultipliziertem Zähler und Nenner */
function rationalForms(term: Term): Term[] {
    if (isPolynomial(term)) return [];
    const fraction = toRationalFunction(term);
    if (fraction === null) return [];
    const x = variableOf(term);
    const forms = [fraction.numerator, fraction.denominator].map((polynomial) => {
        const expanded = fromPolynomial(polynomial, x);
        const factors = polynomial.length > 2 ? factorPolynomial(polynomial) : null;
        if (factors === null) return [expanded];
        const lead = polynomial.at(-1);
        const factored = product(
            lead === undefined ? ONE : number(lead),
            ...factors.map(({ factor, multiplicity }) =>
                power(fromPolynomial(factor, x), integer(multiplicity)),
            ),
        );
        return [expanded, factored];
    });
    const [numerators = [], denominators = []] = forms;
    return numerators.flatMap((n) => denominators.map((d) => quotient(n, d)));
}

/**
 * sin(u)/cos(u) = tan(u), auch in Potenzen. Der Kehrwert cos(u)/sin(u) bleibt stehen, denn
 * 1/tan(u) wäre bei u = π/2 nicht definiert.
 */
function asTangent(term: Term): Term | null {
    const factors = factorsOf(term);
    for (const sine of factors) {
        const [base, exponent] = splitPower(sine);
        if (!isFunction(base, 'sin') || !isInteger(exponent) || isNegative(exponent)) continue;
        const cosine = power(call('cos', base.argument), negate(exponent));
        if (!factors.some((factor) => equals(factor, cosine))) continue;
        const rest = factors.filter((factor) => factor !== sine && !equals(factor, cosine));
        return product(...rest, power(call('tan', base.argument), exponent));
    }
    return null;
}

/** Zieht aus Summenfaktoren Nenner heraus, damit sie sich kürzen: (x/√Q + 1)/(x + √Q) = 1/√Q */
function withoutInnerFractions(term: Term): Term {
    return product(
        ...factorsOf(term).map((factor) => {
            const [base, exponent] = splitPower(factor);
            const inner = base.type === 'sum' ? extractCommonFactors(base) : null;
            return inner === null ? factor : power(inner, exponent);
        }),
    );
}

interface Alternative {
    readonly term: Term;
    /** Nachlass auf den Aufwand, wenn die Form unabhängig von ihrer Länge üblicher ist */
    readonly bonus: number;
}

function alternativesOf(term: Term): Alternative[] {
    const alternatives: Term[] = [];
    const preferred: Term[] = [];
    if (term.type === 'product') {
        const tangent = asTangent(term);
        if (tangent !== null) alternatives.push(tangent);
        alternatives.push(withoutInnerFractions(term));
    }
    if (term.type === 'sum') {
        const reduced = applyPythagoras(term);
        if (reduced !== null) alternatives.push(reduced);
        const factored = extractCommonFactors(term);
        if (factored !== null) {
            // Ein gemeinsamer Nenner ist üblich, auch wenn er nichts verkürzt.
            const [common = ONE] = factorsOf(factored).filter((factor) =>
                isNegative(splitPower(factor)[1]),
            );
            (isOne(common) ? alternatives : preferred).push(factored);
        }
    }
    if (term.type === 'sum' || term.type === 'product') {
        alternatives.push(...rationalForms(term));
        if (costOf(term) < MAX_EXPANDED_COST) alternatives.push(expand(term));
    }
    return [
        ...alternatives.map((alternative) => ({ term: alternative, bonus: 0 })),
        ...preferred.map((alternative) => ({ term: alternative, bonus: MIN_GAIN })),
    ];
}

/** Bei der Suche nach Stammfunktionen kehren dieselben Teilterme ständig wieder. */
const remembered = new Memo<Term>(4000);

/** Sucht unter gleichwertigen Schreibweisen die kürzeste. */
export function simplify(term: Term): Term {
    if (childrenOf(term).length === 0) return term;
    const known = remembered.get(term.key);
    if (known !== undefined) return known;
    const result = findShortest(term);
    remembered.set(term.key, result);
    remembered.set(result.key, result);
    return result;
}

function findShortest(term: Term): Term {
    let current = mapChildren(term, simplify);
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
        const cost = costOf(current);
        spend(Math.ceil(cost));
        const best = alternativesOf(current)
            .map(({ term: candidate, bonus }) => ({
                candidate,
                cost: costOf(candidate) - bonus,
            }))
            .reduce<{ candidate: Term; cost: number } | null>(
                (least, entry) => (least === null || entry.cost < least.cost ? entry : least),
                null,
            );
        if (best === null || best.cost > cost - MIN_GAIN) return current;
        current = mapChildren(best.candidate, simplify);
    }
    return current;
}
