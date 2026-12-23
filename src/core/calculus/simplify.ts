import { factorPolynomial } from '../exact/rational-polynomial.ts';
import { add, negate as negateRational, toNumber, type Rational } from '../exact/rational.ts';
import { coefficientsOf, fromPolynomial, toRationalFunction } from './polynomials.ts';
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
/** Darüber dauert Ausmultiplizieren länger, als eine kürzere Schreibweise wert ist. */
const MAX_EXPANDED_COST = 160;
/** Eine Umformung muss die Schreibweise deutlich verkürzen, sonst bleibt die vertraute Form. */
const MIN_GAIN = 1.6;

/** Aufwand, den Term zu lesen: ungefähr die Zahl seiner Zeichen. */
export function costOf(term: Term): number {
    switch (term.type) {
        case 'number': {
            const { n, d } = term.value;
            return String(n < 0n ? -n : n).length + (d === 1n ? 0 : 0.5 + String(d).length);
        }
        case 'constant':
        case 'variable':
            return 1;
        case 'function':
            return 2 + costOf(term.argument);
        case 'power':
            return (
                costOf(term.base) +
                (isNumber(term.exponent) ? 0.7 : 0) +
                0.6 * costOf(term.exponent)
            );
        case 'sum':
            return childrenOf(term).reduce((total, part) => total + costOf(part) + 1, 1);
        case 'product':
            return childrenOf(term).reduce((total, part) => total + costOf(part) + 0.1, 0);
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

/** Klammert aus, was in allen Summanden steckt; fehlende Nenner werden dabei erweitert. */
export function extractCommonFactors(term: SumTerm): Term | null {
    const exponents = term.terms.map((part) => {
        const found = new Map<string, { readonly base: Term; readonly exponent: Rational }>();
        for (const factor of factorsOf(splitCoefficient(part)[1])) {
            const [base, exponent] = isExponential(factor) ? [factor, ONE] : splitPower(factor);
            if (isNumber(exponent) && !isNumber(base)) {
                found.set(base.key, { base, exponent: exponent.value });
            }
        }
        return found;
    });
    const common: Term[] = [];
    const bases = new Map(
        exponents.flatMap((found) => [...found].map(([key, { base }]) => [key, base])),
    );
    for (const [key, base] of bases) {
        if (isOne(base)) continue;
        const values = exponents.map((found) => found.get(key)?.exponent ?? { n: 0n, d: 1n });
        const least = values.reduce((a, b) => (toNumber(b) < toNumber(a) ? b : a));
        if (least.n !== 0n) common.push(power(base, number(least)));
    }
    if (common.length === 0) return null;
    const factor = product(number(contentOf(term)), ...common);
    const inner = expand(sum(...term.terms.map((part) => quotient(part, factor))));
    return product(factor, inner);
}

/** Gekürzter Bruch, wahlweise mit zerlegtem oder ausmultipliziertem Zähler und Nenner */
function rationalForms(term: Term): Term[] {
    if (coefficientsOf(term) !== null) return [];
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

/** sin(u)/cos(u) = tan(u), auch in Potenzen */
function asTangent(term: Term): Term | null {
    const factors = factorsOf(term);
    for (const sine of factors) {
        const [base, exponent] = splitPower(sine);
        if (!isFunction(base, 'sin') || !isInteger(exponent)) continue;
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
const MAX_REMEMBERED = 4000;
const remembered = new Map<string, Term>();

/** Sucht unter gleichwertigen Schreibweisen die kürzeste. */
export function simplify(term: Term): Term {
    if (childrenOf(term).length === 0) return term;
    const known = remembered.get(term.key);
    if (known !== undefined) return known;
    const result = findShortest(term);
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(term.key, result);
    remembered.set(result.key, result);
    return result;
}

function findShortest(term: Term): Term {
    let current = mapChildren(term, simplify);
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
        const cost = costOf(current);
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
