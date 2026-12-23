import { operator, row, writeTerm, type Notation } from './notation.ts';
import { toFunction } from './numeric.ts';
import type { Condition } from './parse.ts';
import { coefficientsOf, linearCoefficients, toPolynomialDegree } from './polynomials.ts';
import {
    call,
    constantValue,
    factorsOf,
    integer,
    isExponential,
    isFunction,
    isInteger,
    isNegative,
    isNonNegative,
    isNumber,
    isPositive,
    isZero,
    negate,
    ONE,
    quotient,
    squareRoot,
    subtermsOf,
    X,
    type Term,
} from './term.ts';
import { zerosIn } from './zeros.ts';

/** Höhere Grade haben meist zu viele Nullstellen, um sie einzeln aufzuzählen. */
const MAX_LISTED_DEGREE = 4;

/** Führt eine Bedingung auf einfachere zurück: x²·(x − 1) ≠ 0 heißt x ≠ 0 und x ≠ 1. */
function reduce({ kind, term }: Condition): Condition[] {
    if (term.isConstant || isPositive(term) || isExponential(term)) return [];
    if (kind === 'nonzero' && isPositive(negate(term))) return [];
    if (kind === 'nonnegative' && isNonNegative(term)) return [];
    if (kind === 'nonzero' && term.type === 'product') {
        return factorsOf(term).flatMap((factor) => reduce({ kind, term: factor }));
    }
    if (kind === 'nonzero' && term.type === 'power' && isNumber(term.exponent)) {
        return isInteger(term.exponent)
            ? reduce({ kind, term: term.base })
            : reduce({ kind: 'positive', term: term.base });
    }
    if ((kind === 'positive' || kind === 'nonzero') && isFunction(term, 'abs')) {
        return reduce({ kind: 'nonzero', term: term.argument });
    }
    return [{ kind, term }];
}

/** Bedingungen, die ein Term selbst an x stellt */
export function conditionsOf(term: Term): Condition[] {
    return subtermsOf(term).flatMap((part): Condition[] => {
        if (part.type === 'power' && isNumber(part.exponent)) {
            const isBelow = isNegative(part.exponent);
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

const keyOf = ({ kind, term }: Condition): string => `${kind} ${term.key}`;

/** Entfernt Doppeltes und alles, was aus einer strengeren Bedingung schon folgt. */
export function normalizeConditions(conditions: readonly Condition[]): Condition[] {
    const reduced = new Map(conditions.flatMap(reduce).map((entry) => [keyOf(entry), entry]));
    return [...reduced.values()].filter(
        ({ kind, term }) =>
            kind === 'positive' ||
            kind === 'unit' ||
            !reduced.has(keyOf({ kind: 'positive', term })),
    );
}

/** Bedingungen aus `additional`, die in `known` noch nicht enthalten sind */
export function newConditions(
    additional: readonly Condition[],
    known: readonly Condition[],
): Condition[] {
    const present = normalizeConditions(known);
    const all = new Set(present.map(keyOf));
    const isImplied = ({ kind, term }: Condition): boolean =>
        all.has(keyOf({ kind, term })) ||
        ((kind === 'nonzero' || kind === 'nonnegative') &&
            all.has(keyOf({ kind: 'positive', term })));
    return normalizeConditions(additional).filter((condition) => !isImplied(condition));
}

const RELATIONS = { positive: ' > ', nonnegative: ' ≥ ', nonzero: ' ≠ ' } as const;
const REVERSED = { positive: ' < ', nonnegative: ' ≤ ', nonzero: ' ≠ ' } as const;
const EVERYWHERE = { from: -1e6, to: 1e6 };

function compare(left: Term, relation: string, right: Term): Notation {
    return row(writeTerm(left), operator(relation), writeTerm(right));
}

/** Ob die Stelle schon durch eine andere Bedingung ausgeschlossen ist, etwa −1 durch x > 0 */
function isExcluded(x: number, others: readonly Condition[]): boolean {
    return others.some(({ kind, term }) => {
        if (kind === 'nonzero') return false;
        const value = toFunction(term)(x);
        if (Number.isNaN(value)) return true;
        if (kind === 'unit') return Math.abs(value) > 1;
        return kind === 'positive' ? value <= 0 : value < 0;
    });
}

/** Schreibt eine Bedingung nach x aufgelöst, soweit das übersichtlich möglich ist. */
function writeCondition({ kind, term }: Condition, others: readonly Condition[]): Notation[] {
    if (kind === 'unit') {
        return [row(writeTerm(integer(-1)), operator(' ≤ '), compare(term, ' ≤ ', ONE))];
    }
    const linear = linearCoefficients(term);
    if (linear !== null) {
        const bound = negate(quotient(linear.offset, linear.slope));
        if (kind === 'nonzero' && isExcluded(constantValue(bound), others)) return [];
        const relations = constantValue(linear.slope) > 0 ? RELATIONS : REVERSED;
        return [compare(X, relations[kind], bound)];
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
        const square = negate(quotient(c, a));
        const relations = constantValue(a) > 0 ? RELATIONS : REVERSED;
        if (constantValue(square) > 0) {
            return [compare(call('abs', X), relations[kind], squareRoot(square))];
        }
    }
    if (kind === 'nonzero' && degree !== null && degree <= MAX_LISTED_DEGREE) {
        const zeros = zerosIn(term, EVERYWHERE);
        const exact = zeros.flatMap((zero) => (zero.exact === null ? [] : [zero.exact]));
        if (exact.length === zeros.length) {
            return exact
                .filter((zero) => !isExcluded(constantValue(zero), others))
                .map((zero) => compare(X, ' ≠ ', zero));
        }
    }
    return [compare(term, RELATIONS[kind], integer(0))];
}

/** Alle Bedingungen, durch Kommas getrennt; `null`, wenn es keine gibt */
export function writeConditions(conditions: readonly Condition[]): Notation | null {
    const normalized = normalizeConditions(conditions);
    const written = normalized.flatMap((condition) => writeCondition(condition, normalized));
    if (written.length === 0) return null;
    return row(
        ...written.flatMap((part, index) => (index === 0 ? [part] : [operator(', '), part])),
    );
}
