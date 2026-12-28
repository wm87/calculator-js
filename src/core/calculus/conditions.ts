import {
    operator,
    row,
    toText,
    writeTerm,
    type Notation,
    type OperatorSymbol,
} from './notation.ts';
import type { Condition } from './parse.ts';
import { coefficientsOf, linearCoefficients, toPolynomialDegree } from './polynomials.ts';
import { certainSign } from './precise.ts';
import {
    call,
    contentOf,
    equals,
    expand,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNonNegative,
    isPositive,
    isPositiveConstant,
    isZero,
    MINUS_ONE,
    negate,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    splitConstant,
    squareRoot,
    subtermsOf,
    subtract,
    sum,
    TWO,
    variableOf,
    X,
    ZERO,
    type ProductTerm,
    type Term,
} from './term.ts';
import { provenSignAt } from './value.ts';
import { searchZeros } from './zeros.ts';

/** Höhere Grade haben meist zu viele Nullstellen, um sie einzeln aufzuzählen. */
const MAX_LISTED_DEGREE = 4;
const EVERYWHERE = { from: -Infinity, to: Infinity };

/** Richtung eines festen Faktors; `null`, wenn er null ist oder sein könnte wie ln 6 − ln 2 − ln 3 */
function directionOf(factor: Term): -1 | 1 | null {
    const sign = certainSign(factor);
    return sign === 0 ? null : sign;
}

/**
 * Teilt durch die Steigung oder den Zahlenfaktor, damit 2x > 0 und x > 0 gleich aussehen. Wo es
 * auf das Vorzeichen ankommt, bleibt es stehen.
 */
function normalizeScale(term: Term, isSignRelevant: boolean): Term {
    const linear = linearCoefficients(term);
    const scale = linear?.slope ?? (term.type === 'sum' ? number(contentOf(term)) : ONE);
    const direction = directionOf(scale);
    if (direction === null) return term;
    const divisor = isSignRelevant && direction === -1 ? negate(scale) : scale;
    if (linear === null) return product(reciprocal(divisor), term);
    return sum(
        product(quotient(linear.slope, divisor), variableOf(term)),
        quotient(linear.offset, divisor),
    );
}

const hasOpenFactor = ({ factors }: ProductTerm): boolean =>
    factors.some((factor) => factor.isConstant && directionOf(factor) === null);

/** x²·(x − 1) ≠ 0 heißt x ≠ 0 und x ≠ 1. */
function reduceNonzero(term: Term): Condition[] {
    const kind = 'nonzero';
    if (isPositive(term) || isExponential(term) || isPositive(negate(term))) return [];
    // Ein fester Faktor, der null sein könnte, darf nicht verschwinden.
    if (term.type === 'product' && !hasOpenFactor(term)) {
        return term.factors.flatMap((factor) => reduce({ kind, term: factor }));
    }
    if (term.type === 'power') {
        // Mit x im Exponenten hat uᵛ nur für u > 0 einen Wert, und der ist nie null.
        const isWhole = term.exponent.isConstant && isInteger(term.exponent);
        return reduce({ kind: isWhole ? kind : 'positive', term: term.base });
    }
    // Diese Funktionen sind nur bei u = 0 null, der Tangens zugleich mit dem Sinus, ln u bei u = 1.
    if (isFunction(term, 'abs', 'asin', 'atan', 'sinh', 'tanh')) {
        return reduce({ kind, term: term.argument });
    }
    if (isFunction(term, 'tan')) return reduce({ kind, term: call('sin', term.argument) });
    if (isFunction(term, 'ln')) return reduce({ kind, term: subtract(term.argument, ONE) });
    return [{ kind, term: normalizeScale(term, false) }];
}

/** x³ ≥ 0 heißt x ≥ 0, x² > 0 heißt x ≠ 0, und positive Faktoren spielen keine Rolle. */
function reduceSign(kind: 'nonnegative' | 'positive', term: Term): Condition[] {
    if (isPositive(term) || isExponential(term)) return [];
    if (kind === 'nonnegative' && isNonNegative(term)) return [];
    if (isFunction(term, 'abs')) return reduce({ kind: 'nonzero', term: term.argument });
    if (term.type === 'power' && !term.exponent.isConstant) {
        return reduce({ kind: 'positive', term: term.base });
    }
    if (term.type === 'power') {
        const { base, exponent } = term;
        if (isInteger(exponent) && exponent.value.n % 2n === 0n) {
            return reduce({ kind: 'nonzero', term: base });
        }
        return reduce({ kind: isPositiveConstant(exponent) ? kind : 'positive', term: base });
    }
    if (term.type === 'product') {
        const [constant] = splitConstant(term);
        const sign = certainSign(constant);
        if (sign === 0) return kind === 'nonnegative' ? [] : [{ kind, term }];
        const relevant = term.factors.filter(
            (factor) => !isPositive(factor) && (sign === null || !factor.isConstant),
        );
        const reduced = product(sign === -1 ? MINUS_ONE : ONE, ...relevant);
        // Bleibt nur −1 übrig, ist die Bedingung nirgends erfüllt und muss sichtbar bleiben.
        if (!reduced.isConstant && !equals(reduced, term)) return reduce({ kind, term: reduced });
    }
    return [{ kind, term: normalizeScale(term, true) }];
}

/** e^x ≤ 1 heißt x ≤ 0; für beschränkte Funktionen wie den Sinus ist |u| ≤ 1 immer erfüllt. */
function reduceUnit(term: Term): Condition[] {
    if (isFunction(term, 'sin', 'cos', 'tanh', 'erf')) return [];
    if (term.type === 'power' && term.base.isConstant) {
        const growth = certainSign(subtract(term.base, ONE));
        if (growth !== null)
            return reduceSign('nonnegative', product(integer(-growth), term.exponent));
    }
    return [{ kind: 'unit', term }];
}

/** Führt eine Bedingung auf einfachere zurück; ohne Bedeutung für x entfällt sie. */
function reduce({ kind, term }: Condition): Condition[] {
    if (term.isConstant) return [];
    if (kind === 'unit') return reduceUnit(term);
    return kind === 'nonzero' ? reduceNonzero(term) : reduceSign(kind, term);
}

/** Bedingungen, die ein Term selbst an x stellt */
export function conditionsOf(term: Term): Condition[] {
    return subtermsOf(term).flatMap((part): Condition[] => {
        if (part.type === 'power' && part.exponent.isConstant) {
            const isBelow = !isPositiveConstant(part.exponent);
            if (isInteger(part.exponent)) {
                return isBelow ? [{ kind: 'nonzero', term: part.base }] : [];
            }
            return [{ kind: isBelow ? 'positive' : 'nonnegative', term: part.base }];
        }
        if (part.type === 'power' && !part.base.isConstant) {
            return [{ kind: 'positive', term: part.base }];
        }
        if (isFunction(part, 'ln', 'Ci')) return [{ kind: 'positive', term: part.argument }];
        if (isFunction(part, 'Ei')) return [{ kind: 'nonzero', term: part.argument }];
        if (isFunction(part, 'tan')) return [{ kind: 'nonzero', term: call('cos', part.argument) }];
        if (isFunction(part, 'asin', 'acos')) return [{ kind: 'unit', term: part.argument }];
        return [];
    });
}

/** Alle reellen Nullstellen eines Polynoms oder `null`, wenn sie nicht exakt bekannt sind */
function zerosOf(term: Term): readonly Term[] | null {
    const coefficients = coefficientsOf(term);
    if (coefficients === null || coefficients.length > MAX_LISTED_DEGREE + 1) return null;
    const { zeros, isComplete } = searchZeros(term, EVERYWHERE);
    const exact = zeros.flatMap((zero) => (zero.exact === null ? [] : [zero.exact]));
    return isComplete && exact.length === zeros.length ? exact : null;
}

/** Ob eine andere Bedingung die Stelle schon ausschließt, etwa −1 durch x > 0 */
function isExcluded(x: Term, others: readonly Condition[]): boolean {
    return others.some(({ kind, term }) => {
        if (kind === 'nonzero') return false;
        const sign = provenSignAt(kind === 'unit' ? subtract(ONE, call('abs', term)) : term, x);
        return sign === undefined || sign === -1 || (sign === 0 && kind === 'positive');
    });
}

/** Ob die Stelle nach den Bedingungen nicht zum Definitionsbereich gehört */
function isGap(x: Term, conditions: readonly Condition[]): boolean {
    return (
        isExcluded(x, conditions) ||
        conditions.some(({ kind, term }) => kind === 'nonzero' && provenSignAt(term, x) === 0)
    );
}

/** Gleicher Schlüssel für gleiche Aussagen, ob x·(x − 1) > 0 oder x² − x > 0 */
function keyOf({ kind, term }: Condition): string {
    // |u| ≤ 1 und |−u| ≤ 1 sind dasselbe.
    const shapes =
        kind === 'unit' ? [term, negate(term)] : [normalizeScale(expand(term), kind !== 'nonzero')];
    return [kind, ...shapes.map(({ key }) => key).toSorted()].join(' ');
}

const distinct = (conditions: readonly Condition[]): Condition[] => [
    ...new Map(conditions.map((entry) => [keyOf(entry), entry])).values(),
];

/** Ob beide Bedingungen x auf derselben Seite begrenzen und die andere Grenze enger ist */
function isLooserBound(condition: Condition, other: Condition): boolean {
    if ([condition, other].some(({ kind }) => kind === 'nonzero' || kind === 'unit')) return false;
    const [own, limit] = [condition, other].map(({ term }) => linearCoefficients(term));
    if (own == null || limit == null) return false;
    const direction = directionOf(own.slope);
    if (direction === null || direction !== directionOf(limit.slope)) return false;
    const [ownBound, bound] = [own, limit].map(({ slope, offset }) => quotient(offset, slope));
    if (ownBound === undefined || bound === undefined) return false;
    return certainSign(subtract(ownBound, bound)) === direction;
}

/** Ob eine der anderen Bedingungen dasselbe oder mehr verlangt: u > 0 enthält u ≥ 0 und u ≠ 0. */
function isImplied(condition: Condition, others: readonly Condition[]): boolean {
    const key = keyOf(condition);
    return others.some((other) => {
        if (keyOf(other) === key || isLooserBound(condition, other)) return true;
        if (other.kind !== 'positive') return false;
        const { term } = other;
        const weaker = [{ kind: 'nonnegative' as const, term }, ...reduceNonzero(term)];
        return weaker.some((entry) => keyOf(entry) === key);
    });
}

/** Ob die anderen Bedingungen alle Nullstellen des Terms ausschließen: x ≥ 0 heißt dann x > 0. */
function isNeverZero(term: Term, others: readonly Condition[]): boolean {
    const factors = reduceNonzero(term);
    if (factors.length > 0 && factors.every((entry) => isImplied(entry, others))) return true;
    const zeros = zerosOf(term) ?? [];
    return zeros.length > 0 && zeros.every((zero) => isGap(zero, others));
}

/** Zieht zusammen, was sich zusammen kürzer sagen lässt, und entfernt, was schon folgt. */
export function normalizeConditions(conditions: readonly Condition[]): Condition[] {
    const reduced = distinct(conditions.flatMap(reduce));
    const othersOf = (entry: Condition, all: readonly Condition[]): Condition[] =>
        all.filter((other) => other !== entry);
    const sharpened = distinct(
        reduced.map((entry): Condition => {
            const isStrict =
                entry.kind === 'nonnegative' && isNeverZero(entry.term, othersOf(entry, reduced));
            return isStrict ? { kind: 'positive', term: entry.term } : entry;
        }),
    );
    return sharpened.filter((entry) => !isImplied(entry, othersOf(entry, sharpened)));
}

/** |u| ≤ 1 heißt auch 1 − u² ≥ 0; in dieser Form steht es unter den Wurzeln der Ableitung. */
function withRadicand(condition: Condition): Condition[] {
    if (condition.kind !== 'unit') return [condition];
    return [condition, { kind: 'nonnegative', term: subtract(ONE, power(condition.term, TWO)) }];
}

/** Bedingungen aus `additional`, die aus `known` noch nicht folgen */
export function newConditions(
    additional: readonly Condition[],
    known: readonly Condition[],
): Condition[] {
    const present = normalizeConditions(known.flatMap(withRadicand));
    return normalizeConditions(additional).flatMap((condition) => {
        if (isImplied(condition, present)) return [];
        const zeros = condition.kind === 'nonzero' ? zerosOf(condition.term) : null;
        const gaps = zeros?.filter((zero) => !isGap(zero, present));
        if (gaps === undefined || gaps.length === zeros?.length) return [condition];
        return gaps.map((zero): Condition => ({ kind: 'nonzero', term: subtract(X, zero) }));
    });
}

const RELATIONS = { positive: ' > ', nonnegative: ' ≥ ', nonzero: ' ≠ ' } as const;
const REVERSED = { positive: ' < ', nonnegative: ' ≤ ', nonzero: ' ≠ ' } as const;

/** Schreibweise eines Terms, etwa mit Winkeln in Grad */
type Write = (term: Term) => Notation;

/** Schreibt eine Bedingung nach x aufgelöst, soweit das übersichtlich möglich ist. */
function writeCondition(
    { kind, term }: Condition,
    others: readonly Condition[],
    write: Write,
): Notation[] {
    const compare = (left: Term, relation: OperatorSymbol, right: Term): Notation =>
        row(write(left), operator(relation), write(right));
    if (kind === 'unit') {
        const upper = compare(term, ' ≤ ', ONE);
        if (isNonNegative(term)) return [upper];
        return [row(writeTerm(integer(-1)), operator(' ≤ '), upper)];
    }
    const linear = linearCoefficients(term);
    if (linear !== null) {
        const direction = directionOf(linear.slope);
        if (direction === null) return [compare(term, RELATIONS[kind], ZERO)];
        const bound = negate(quotient(linear.offset, linear.slope));
        if (kind === 'nonzero' && isExcluded(bound, others)) return [];
        return [compare(X, (direction === 1 ? RELATIONS : REVERSED)[kind], bound)];
    }
    const [c, b, a] = coefficientsOf(term) ?? [];
    const degree = toPolynomialDegree(term);
    if (
        degree === 2 &&
        kind !== 'nonzero' &&
        b !== undefined &&
        isZero(b) &&
        c !== undefined &&
        a !== undefined
    ) {
        // x² − 1 > 0 heißt |x| > 1.
        const direction = directionOf(a);
        const square = direction === null ? ZERO : negate(quotient(c, a));
        if (certainSign(square) === 1) {
            const relations = direction === 1 ? RELATIONS : REVERSED;
            return [compare(call('abs', X), relations[kind], squareRoot(square))];
        }
    }
    const zeros = kind === 'nonzero' ? zerosOf(term) : null;
    if (zeros !== null) {
        return zeros
            .filter((zero) => !isExcluded(zero, others))
            .map((zero) => compare(X, ' ≠ ', zero));
    }
    return [compare(term, RELATIONS[kind], ZERO)];
}

/** Alle Bedingungen, durch Kommas getrennt; `null`, wenn es keine gibt */
export function writeConditions(
    conditions: readonly Condition[],
    write: Write = writeTerm,
): Notation | null {
    const normalized = normalizeConditions(conditions);
    // x³ − x ≠ 0 und x² − 1 ≠ 0 schließen beide x = 1 aus; einmal genügt.
    const written = [
        ...new Map(
            normalized
                .flatMap((condition) => writeCondition(condition, normalized, write))
                .map((part) => [toText(part), part]),
        ).values(),
    ];
    if (written.length === 0) return null;
    return row(
        ...written.flatMap((part, index) => (index === 0 ? [part] : [operator(', '), part])),
    );
}
