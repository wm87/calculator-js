import { commonDivisor, degreeOf, factorPolynomial } from '../exact/rational-polynomial.ts';
import {
    greatestCommonDivisor,
    leastCommonMultiple,
    ZERO as RATIONAL_ZERO,
    type Rational,
} from '../exact/rational.ts';
import {
    coefficientsOf,
    fromPolynomial,
    linearCoefficients,
    toRationalPolynomial,
} from './polynomials.ts';
import { certainSign } from './precise.ts';
import { costOf, leastOf, simplify } from './simplify.ts';
import {
    call,
    childrenOf,
    exp,
    expand,
    factorsOf,
    HALF,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNumber,
    isPositive,
    isPositiveConstant,
    isZero,
    mapChildren,
    negate,
    number,
    ONE,
    power,
    primitivePartOf,
    product,
    quotient,
    reciprocal,
    replace,
    splitConstant,
    splitPower,
    subtermsOf,
    subtract,
    sum,
    termsOf,
    TWO,
    variable,
    X,
    ZERO,
    type FunctionName,
    type SumTerm,
    type Term,
} from './term.ts';

/**
 * Umformungen, nach denen sich eine Gleichung f(x) = 0 leichter lösen lässt. Keine verliert eine
 * Nullstelle; manche bringen fremde hinzu, die der Aufrufer durch Einsetzen aussortiert.
 */

/** Längere Gleichungen sind auch nach der Umformung nicht mehr zu lösen. */
const MAX_COST = 900;
const MAX_ROOT = 12;
const MAX_LOGARITHM_FACTOR = 20;

const contains = (term: Term, part: Term): boolean =>
    subtermsOf(term).some(({ key }) => key === part.key);

/** tan u = sin u/cos u; so lassen sich auch die Pole des Tangens wegmultiplizieren. */
function withoutTangents(term: Term): Term {
    const inner = mapChildren(term, withoutTangents);
    if (!isFunction(inner, 'tan')) return inner;
    return product(call('sin', inner.argument), reciprocal(call('cos', inner.argument)));
}

/** Kleinste Potenz jeder Basis über alle Summanden; fehlt sie in einem, zählt sie dort als u⁰. */
function commonPowers(terms: readonly Term[]): Term[] {
    const exponents = terms.map(
        (part) =>
            new Map(
                factorsOf(part).flatMap((factor) => {
                    const [base, exponent] = splitPower(factor);
                    return factor.isConstant || !isNumber(exponent)
                        ? []
                        : [[base.key, { base, exponent: exponent.value }] as const];
                }),
            ),
    );
    const bases = new Map(exponents.flatMap((found) => [...found]));
    return [...bases].map(([key, { base }]) => {
        const values = exponents.map((found) => found.get(key)?.exponent ?? RATIONAL_ZERO);
        return power(base, number(leastOf(values)));
    });
}

/** Kleinste Potenz einer Exponentialfunktion: In e^(2/x) − x·e^(1/x) steckt überall e^(1/x). */
function commonExponential(terms: readonly Term[]): Term {
    const exponents = terms.map((part) =>
        factorsOf(part).flatMap((factor) =>
            factor.type === 'power' ? (exponentOf(factor) ?? []) : [],
        ),
    );
    const reference = exponents.flat()[0];
    if (reference === undefined) return ONE;
    const counts = exponents.map((own) => {
        const ratio = simplify(quotient(sum(...own), reference));
        return isNumber(ratio) ? ratio.value : null;
    });
    // Ein anderer Exponent wie x² neben x lässt sich nicht vergleichen.
    if (counts.includes(null)) return ONE;
    const count = leastOf(counts.flatMap((value) => value ?? []));
    return exp(product(number(count), reference));
}

/** Fasst Summanden mit derselben Exponentialfunktion zusammen: e^(1/x)·(1 − 2x) − (1 + 2x) */
function groupExponentials(terms: readonly Term[]): Term {
    const groups = new Map<string, { readonly growth: Term; readonly parts: Term[] }>();
    for (const part of terms) {
        const isGrowing = (factor: Term): boolean =>
            factor.type === 'power' && exponentOf(factor) !== null;
        const growth = product(...factorsOf(part).filter(isGrowing));
        const group = groups.get(growth.key) ?? { growth, parts: [] };
        group.parts.push(product(...factorsOf(part).filter((factor) => !isGrowing(factor))));
        groups.set(growth.key, group);
    }
    return sum(...[...groups.values()].map(({ growth, parts }) => product(growth, sum(...parts))));
}

/**
 * Teilt durch alles, was in jedem Summanden steckt, und erweitert dabei fehlende Nenner. Zurück
 * kommen nur die Faktoren, die null werden können; an den Nennern selbst kann f unerklärt sein.
 */
export function clearDenominators(term: SumTerm): Term | null {
    const prepared = withoutTangents(term);
    const terms = termsOf(prepared);
    const common = [...commonPowers(terms), commonExponential(terms)];
    const divisor = product(...common);
    const rest = groupExponentials(terms.flatMap((part) => termsOf(quotient(part, divisor))));
    const vanishing = common.filter((factor) => {
        const [, exponent] = splitPower(factor);
        return !factor.isConstant && isNumber(exponent) && exponent.value.n > 0n;
    });
    const result = product(...vanishing, rest);
    return result.key === term.key ? null : result;
}

const isEvenCount = (count: number): boolean => count % 2 === 0;

/** Funktionen, die bei u = 0 und nur dort verschwinden */
export const VANISHING_AT_ZERO: ReadonlySet<FunctionName> = new Set<FunctionName>([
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

/**
 * Teile, mit denen auch f null wird, wo es erklärt ist: u bei u², |u|, u·v und arctan u. An ihnen ist
 * eine Nullstelle zu beweisen, an der f selbst das Vorzeichen nicht wechselt.
 */
export function vanishingParts(term: Term): readonly Term[] {
    switch (term.type) {
        case 'product':
            return term.factors.filter((factor) => !factor.isConstant).flatMap(vanishingParts);
        case 'power':
            return isPositiveConstant(term.exponent) ? vanishingParts(term.base) : [];
        case 'function':
            return VANISHING_AT_ZERO.has(term.name) ? vanishingParts(term.argument) : [term];
        default:
            return [term];
    }
}

/** Zerlegung u = v·w² mit w ≠ const und v > 0; `null`, wenn es keine gibt */
function splitSquare(term: Term): { readonly rest: Term; readonly root: Term } | null {
    const coefficients = coefficientsOf(term);
    if (coefficients === null || coefficients.length < 3) return null;
    const [c = ZERO, b = ZERO, a = ZERO] = coefficients;
    if (coefficients.length === 3) {
        const discriminant = subtract(power(b, TWO), product(integer(4), a, c));
        if (certainSign(discriminant) !== 0) return null;
        // Mit v < 0 wäre die Wurzel nur bei w = 0 erklärt, und diese Stelle ginge verloren.
        if (!isPositiveConstant(a)) return null;
        return { rest: a, root: sum(X, simplify(quotient(b, product(TWO, a)))) };
    }
    const polynomial = toRationalPolynomial(term);
    const factors = polynomial === null ? null : factorPolynomial(polynomial);
    const lead = coefficients.at(-1);
    if (factors === null || lead === undefined) return null;
    const powerOf = (count: (multiplicity: number) => number): Term =>
        product(
            ...factors.map(({ factor, multiplicity }) =>
                power(fromPolynomial(factor, X), integer(count(multiplicity))),
            ),
        );
    const root = powerOf((multiplicity) => Math.floor(multiplicity / 2));
    const rest = product(
        lead,
        powerOf((multiplicity) => (isEvenCount(multiplicity) ? 0 : 1)),
    );
    return root.isConstant || !isPositive(rest) ? null : { rest, root };
}

/** √(x² + 2x + 1) = |x + 1|: holt Quadrate aus Wurzeln, auch wenn sie ausmultipliziert sind. */
export function revealAbsolute(term: Term): Term {
    if (term.isConstant) return term;
    const inner = mapChildren(term, revealAbsolute);
    if (!isRadical(inner)) return inner;
    const [base, exponent] = splitPower(inner);
    const square = splitSquare(base);
    if (square === null) return inner;
    const size = power(call('abs', square.root), product(TWO, exponent));
    return product(power(square.rest, exponent), size);
}

/** Faktoren eines Produkts; aus x³ − x² werden dabei x² und x − 1. */
const looseFactorsOf = (term: Term): readonly Term[] =>
    factorsOf(term).flatMap((factor) => {
        const inner =
            factor.type === 'sum' && !factor.isConstant ? splitCommonFactor(factor) : null;
        return inner === null ? [factor] : [power(inner.factor, inner.count), inner.rest];
    });

/** Zerlegung in factorᶜᵒᵘⁿᵗ·rest */
interface CommonFactor {
    readonly factor: Term;
    readonly count: Term;
    readonly rest: Term;
}

/** Gemeinsamer Faktor aller Summanden und was ohne ihn bleibt: x²·eˣ − (x² − x)·3ˣ hat den Faktor x. */
export function splitCommonFactor(term: SumTerm): CommonFactor | null {
    const parts = term.terms.map(looseFactorsOf);
    // (1 + x/5000)^5000 und (x + 5000)^10 sind Potenzen von Vielfachen derselben Summe.
    const keyOf = (base: Term): string =>
        base.type === 'sum' ? primitivePartOf(base).key : base.key;
    const summands = parts.map((factors) => factors.map(splitPower));
    for (const [base] of summands[0] ?? []) {
        if (base.isConstant) continue;
        const counts = summands.map((factors) => {
            const exponent = factors.find(([own]) => keyOf(own) === keyOf(base))?.[1];
            return exponent !== undefined && isInteger(exponent) ? exponent.value.n : 0n;
        });
        const count = counts.reduce((least, own) => (own < least ? own : least));
        if (count <= 0n) continue;
        const inverse = power(base, integer(-count));
        const rest = sum(...parts.map((part) => product(...part, inverse)));
        return { factor: base, count: integer(count), rest };
    }
    return null;
}

export interface AbsoluteCases {
    /** Term im Betrag */
    readonly inner: Term;
    readonly positive: Term;
    readonly negative: Term;
}

/** Löst einen Betrag |u| in die Fälle u ≥ 0 und u ≤ 0 auf. */
export function splitAbsolute(term: Term): AbsoluteCases | null {
    const absolute = subtermsOf(term).find((part) => isFunction(part, 'abs') && !part.isConstant);
    if (absolute === undefined || !isFunction(absolute, 'abs')) return null;
    const inner = absolute.argument;
    return {
        inner,
        positive: simplify(replace(term, absolute, inner)),
        negative: simplify(replace(term, absolute, negate(inner))),
    };
}

export interface Substitution {
    /** Term in der neuen Unbekannten, die wieder x heißt */
    readonly term: Term;
    /** Die neue Unbekannte als Funktion der alten */
    readonly kernel: Term;
    /** Werte, die der Kern annehmen kann */
    readonly isNonNegative: boolean;
}

/** Exponent zur Basis e, falls die Potenz eine Exponentialfunktion mit konstanter Basis ist */
function exponentOf(term: Term): Term | null {
    if (term.isConstant) return null;
    if (isExponential(term)) return term.exponent;
    if (term.type === 'power' && term.base.isConstant) {
        return product(term.exponent, call('ln', term.base));
    }
    return isFunction(term, 'sinh', 'cosh', 'tanh') ? term.argument : null;
}

/** Größter gemeinsamer Teiler von Brüchen */
function commonStep(ratios: readonly Rational[]): Rational {
    const d = ratios.reduce((lcm, ratio) => leastCommonMultiple(lcm, ratio.d), 1n);
    const n = ratios.reduce(
        (gcd, ratio) => greatestCommonDivisor(gcd, (ratio.n * d) / ratio.d),
        0n,
    );
    return { n, d };
}

/** Verhältnis jedes Exponenten zum ersten; `null`, wenn eines kein Bruch ist */
function ratiosTo(
    reference: Term,
    exponents: ReadonlyMap<string, Term>,
): Map<string, Rational> | null {
    const ratios = new Map<string, Rational>();
    for (const [key, exponent] of exponents) {
        const ratio = simplify(quotient(exponent, reference));
        if (!isNumber(ratio)) return null;
        ratios.set(key, ratio.value);
    }
    return ratios;
}

/** 4^x − 3·2^x + 2 mit t = 2^x, auch mit sinh, cosh und tanh */
function substituteExponential(term: Term): Substitution | null {
    const exponents = new Map(
        subtermsOf(term).flatMap((part) => {
            const exponent = exponentOf(part);
            return exponent === null ? [] : [[part.key, exponent] as const];
        }),
    );
    const [reference] = exponents.values();
    if (reference === undefined) return null;
    const ratios = ratiosTo(reference, exponents);
    if (ratios === null) return null;
    const step = commonStep([...ratios.values()]);
    const visit = (part: Term): Term => {
        const ratio = ratios.get(part.key);
        if (ratio === undefined) return part.isConstant ? part : mapChildren(part, visit);
        const count = (ratio.n * step.d) / (ratio.d * step.n);
        const [rising, falling] = [power(X, integer(count)), power(X, integer(-count))];
        if (isFunction(part, 'sinh')) return product(HALF, subtract(rising, falling));
        if (isFunction(part, 'cosh')) return product(HALF, sum(rising, falling));
        if (!isFunction(part, 'tanh')) return rising;
        return quotient(subtract(rising, falling), sum(rising, falling));
    };
    if (hasUnknownOutside(term, ratios)) return null;
    return {
        term: visit(term),
        kernel: exp(product(number(step), reference)),
        isNonNegative: true,
    };
}

/** Ob x noch außerhalb der ersetzten Teile vorkommt */
function hasUnknownOutside(term: Term, replaced: ReadonlyMap<string, unknown>): boolean {
    if (term.isConstant || replaced.has(term.key)) return false;
    return (
        term.type === 'variable' ||
        childrenOf(term).some((part) => hasUnknownOutside(part, replaced))
    );
}

const isRadical = (term: Term): boolean =>
    term.type === 'power' &&
    !term.base.isConstant &&
    isNumber(term.exponent) &&
    term.exponent.value.d !== 1n;

/** Kleinster Wurzelexponent, mit dem sich alle Wurzeln einer Basis als Potenzen schreiben lassen */
const commonRootOf = (radicals: readonly Term[]): bigint =>
    radicals.reduce((lcm, part) => {
        const [, exponent] = splitPower(part);
        return isNumber(exponent) ? leastCommonMultiple(lcm, exponent.value.d) : lcm;
    }, 1n);

/** x³⁰⁰⁰ − 2x¹⁵⁰⁰ + 1 mit t = x¹⁵⁰⁰, auch mit irrationalen Exponenten */
function substitutePower(term: Term): Substitution | null {
    const powers = new Map<string, Term>();
    const collect = (part: Term): void => {
        const [base, exponent] = splitPower(part);
        if (base.key === X.key && exponent.isConstant) powers.set(part.key, exponent);
        else childrenOf(part).forEach(collect);
    };
    collect(term);
    const [reference] = powers.values();
    if (reference === undefined) return null;
    const ratios = ratiosTo(reference, powers);
    if (ratios === null) return null;
    const step = commonStep([...ratios.values()]);
    const unit = simplify(product(number(step), reference));
    if (isNumber(unit) && (unit.value.n === 1n || unit.value.n === -1n)) return null;
    const visit = (part: Term): Term => {
        const ratio = ratios.get(part.key);
        if (ratio === undefined) return part.isConstant ? part : mapChildren(part, visit);
        return power(X, integer((ratio.n * step.d) / (ratio.d * step.n)));
    };
    return { term: visit(term), kernel: power(X, unit), isNonNegative: !isInteger(unit) };
}

/** √(x − 1) = x − 3 mit t = √(x − 1), also x = t² + 1 */
function substituteRoot(term: Term): Substitution | null {
    const radicals = subtermsOf(term).filter(isRadical);
    const [base] = radicals.map((part) => splitPower(part)[0]);
    const linear = base === undefined ? null : linearCoefficients(base);
    if (base === undefined || linear === null) return null;
    if (radicals.some((part) => splitPower(part)[0].key !== base.key)) return null;
    const degree = commonRootOf(radicals);
    if (degree > BigInt(MAX_ROOT)) return null;
    const visit = (part: Term): Term => {
        if (part.isConstant) return part;
        const [own, exponent] = splitPower(part);
        if (own.key === base.key && isNumber(exponent)) {
            return power(X, product(exponent, integer(degree)));
        }
        if (part.key === X.key) {
            return quotient(subtract(power(X, integer(degree)), linear.offset), linear.slope);
        }
        return mapChildren(part, visit);
    };
    return {
        term: visit(term),
        kernel: power(base, reciprocal(integer(degree))),
        isNonNegative: true,
    };
}

/** Jede Funktion von x, die als einzige vorkommt, taugt als neue Unbekannte. */
function* substituteFunctions(term: Term): Generator<Substitution> {
    const kernels = new Map(
        subtermsOf(term)
            .filter(
                (part) => !part.isConstant && (part.type === 'function' || part.type === 'power'),
            )
            .map((part) => [part.key, part]),
    );
    const t = variable('t');
    for (const kernel of kernels.values()) {
        const replaced = replace(term, kernel, t);
        if (contains(replaced, X)) continue;
        yield { term: replace(replaced, t, X), kernel, isNonNegative: false };
    }
}

/** Ersetzungen, nach denen die neue Gleichung nur noch die neue Unbekannte enthält */
export function* substitutionsOf(term: Term): Generator<Substitution> {
    const special = [substituteExponential(term), substitutePower(term), substituteRoot(term)];
    for (const substitution of special) if (substitution !== null) yield substitution;
    yield* substituteFunctions(term);
}

/** Koeffizienten von r = u^(1/q); `null`, wenn die Wurzel auch an anderer Stelle vorkommt */
function radicalCoefficients(term: Term, base: Term, degree: bigint): Term[] | null {
    const coefficients = Array.from({ length: Number(degree) }, (): Term[] => []);
    for (const part of termsOf(term)) {
        let exponent: Rational = { n: 0n, d: 1n };
        const others: Term[] = [];
        for (const factor of factorsOf(part)) {
            const [own, power_] = splitPower(factor);
            if (own.key === base.key && isRadical(factor) && isNumber(power_)) {
                exponent = power_.value;
            } else {
                others.push(factor);
            }
        }
        const hasHidden = others.some((factor) =>
            subtermsOf(factor).some(
                (inner) => isRadical(inner) && splitPower(inner)[0].key === base.key,
            ),
        );
        if (hasHidden) return null;
        // u^(7/2) = u³·√u
        const count = (exponent.n * degree) / exponent.d;
        const rest = ((count % degree) + degree) % degree;
        const whole = power(base, integer((count - rest) / degree));
        coefficients[Number(rest)]?.push(product(...others, whole));
    }
    return coefficients.map((parts) => sum(...parts));
}

/**
 * Beseitigt eine Wurzel r = u^(1/q): Aus a + b·√u = 0 wird a² − b²·u = 0. Das Produkt über alle
 * Vorzeichen der Wurzel enthält die gesuchten Nullstellen, aber auch fremde.
 */
export function eliminateRadical(term: Term): Term | null {
    const expanded = expand(term);
    const bases = new Map(
        subtermsOf(expanded)
            .filter(isRadical)
            .map((part) => splitPower(part)[0])
            .map((base) => [base.key, base]),
    );
    for (const base of bases.values()) {
        const degree = commonRootOf(
            subtermsOf(expanded).filter(
                (part) => isRadical(part) && splitPower(part)[0].key === base.key,
            ),
        );
        if (degree > BigInt(MAX_ROOT)) continue;
        const coefficients = radicalCoefficients(expanded, base, degree);
        const norm = coefficients === null ? null : normOf(coefficients, base);
        if (norm === null) continue;
        const result = simplify(expand(norm));
        if (!isZero(result) && costOf(result) <= MAX_COST) return result;
    }
    return null;
}

function normOf(coefficients: readonly Term[], base: Term): Term | null {
    const degree = coefficients.length;
    const [a = ZERO, b = ZERO, c = ZERO] = coefficients;
    const present = coefficients.flatMap((value, index) => (isZero(value) ? [] : [index]));
    const [first = 0, second] = present;
    if (degree === 3 && present.length === 3) {
        const three = integer(3);
        return sum(
            power(a, three),
            product(power(b, three), base),
            product(power(c, three), power(base, TWO)),
            product(integer(-3), a, b, c, base),
        );
    }
    if (present.length !== 2 || second === undefined) return null;
    // A·rⁱ + B·rʲ = 0 heißt A^q·uⁱ = (−B)^q·uʲ.
    const count = integer(degree);
    const [left = ZERO, right = ZERO] = [coefficients[first], coefficients[second]];
    return subtract(
        product(power(left, count), power(base, integer(first))),
        product(power(negate(right), count), power(base, integer(second))),
    );
}

/** ln x + ln(x − 3) = 1 wird zu x·(x − 3) = e. */
export function combineLogarithms(term: SumTerm): Term | null {
    const constant = sum(...term.terms.filter((part) => part.isConstant));
    const logarithms = term.terms
        .filter((part) => !part.isConstant)
        .map((part) => splitConstant(part));
    const [reference] = logarithms;
    if (reference === undefined || logarithms.length < 2) return null;
    const factors: { readonly argument: Term; readonly ratio: Rational }[] = [];
    for (const [factor, rest] of logarithms) {
        const ratio = simplify(quotient(factor, reference[0]));
        if (!isFunction(rest, 'ln') || !isNumber(ratio)) return null;
        factors.push({ argument: rest.argument, ratio: ratio.value });
    }
    const step = commonStep(factors.map(({ ratio }) => ratio));
    const counts = factors.map(({ ratio }) => (ratio.n * step.d) / (ratio.d * step.n));
    if (counts.some((count) => Math.abs(Number(count)) > MAX_LOGARITHM_FACTOR)) return null;
    const powers = factors.map(({ argument }, index) =>
        power(argument, integer(counts[index] ?? 0n)),
    );
    const target = exp(simplify(negate(quotient(constant, product(number(step), reference[0])))));
    return simplify(subtract(product(...powers), target));
}

const isNeverZero = (factor: Term): boolean =>
    isExponential(factor) || isPositive(factor) || isPositive(negate(factor));

/** Teilerfremde Polynome wie x² und x³ + 1/2 haben keine gemeinsame Nullstelle. */
function areCoprime(left: Term, right: Term): boolean {
    const a = toRationalPolynomial(splitPower(left)[0]);
    const b = toRationalPolynomial(splitPower(right)[0]);
    return a !== null && b !== null && degreeOf(commonDivisor(a, b)) === 0;
}

/** Ob zwei Produkte nachweislich nie zugleich null sind */
function neverVanishTogether(left: Term, right: Term): boolean {
    const others = factorsOf(right).filter((factor) => !isNeverZero(factor));
    return factorsOf(left).every(
        (factor) => isNeverZero(factor) || others.every((other) => areCoprime(factor, other)),
    );
}

/**
 * Aus 3^x = 5·2^x wird x·ln 3 = ln 5 + x·ln 2. Logarithmiert werden die Beträge beider Seiten; ob
 * auch die Vorzeichen stimmen, zeigt erst das Einsetzen. Können beide Seiten zugleich null sein,
 * ginge diese Lösung verloren, etwa π/2 bei eˣ·ln(sin x) = −cot x.
 */
export function compareExponentials(term: SumTerm): Term | null {
    const [left, right] = term.terms;
    if (left === undefined || right === undefined || term.terms.length !== 2) return null;
    if (!neverVanishTogether(left, right)) return null;
    const isGrowing = (factor: Term): boolean =>
        factor.type === 'power' && !factor.exponent.isConstant;
    const factors = factorsOf(quotient(left, right));
    if (!factors.some(isGrowing)) return null;
    const logarithmOf = (factor: Term): Term => {
        if (factor.type === 'power') {
            const { base, exponent } = factor;
            const inner = exponent.isConstant ? call('abs', base) : base;
            return product(exponent, call('ln', inner));
        }
        return call('ln', call('abs', factor));
    };
    const result = simplify(expand(sum(...factors.map(logarithmOf))));
    return result.isConstant ? null : result;
}
