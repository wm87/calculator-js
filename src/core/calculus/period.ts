import { affordable, withBudget } from '../budget.ts';
import { greatestCommonDivisor } from '../exact/rational.ts';
import { compareTerms } from './identity.ts';
import { toFunction } from './numeric.ts';
import type { Condition } from './parse.ts';
import { certainSign } from './precise.ts';
import { linearCoefficients } from './polynomials.ts';
import { simplify } from './simplify.ts';
import {
    call,
    childrenOf,
    fraction,
    integer,
    isFunction,
    isInteger,
    negate,
    PI,
    power,
    product,
    quotient,
    replace,
    sum,
    TWO,
    X,
    type Term,
} from './term.ts';
import { foldOf, toWaveFraction, waveBasisOf, type WaveBasis } from './trigonometric.ts';

/** Teiler, die noch versucht werden, wenn die Frequenzen allein nicht die kleinste Periode ergeben */
const DIVISORS = [2, 3, 5, 7] as const;
/** So oft wird höchstens geteilt; eine versteckte Konstante hätte jede noch so kleine Periode. */
const MAX_DIVISIONS = 8;
/** So viele Perioden werden versucht, wenn sich die Bedingungen erst nach mehreren wiederholen. */
const MULTIPLES = [1, 2, 3, 4] as const;
const PROBES = [0.317, 1.113, 2.671] as const;
/** Für die kleinste Periode werden alle Schwingungen ausmultipliziert; irgendeine genügt auch. */
const BUDGET = 200_000;
const BUDGET_SHARE = 0.25;

/**
 * Größtes g, für das 2π/g in θ bewiesen eine Periode ist; 0 bei Konstanten, `null`, wenn x auch
 * außerhalb von Winkelfunktionen vorkommt. Eine Funktion von periodischen Teilen hat deren
 * gemeinsame Periode. Nur wenn `isThorough` gilt, ist es bei Polynomen in sin und cos das größte.
 */
function foldOfTerm(term: Term, basis: WaveBasis, isThorough: boolean): number | null {
    if (term.isConstant) return 0;
    // |u| und u² haben dieselbe Periode; bei u² zählt auch ein Vorzeichenwechsel.
    const target = isFunction(term, 'abs') ? power(term.argument, TWO) : term;
    const waves = isThorough ? toWaveFraction(target, basis) : null;
    if (waves !== null) return foldOf(waves);
    if (isFunction(term, 'sin', 'cos', 'tan')) {
        const [count] = basis.split(term.argument) ?? [];
        // In sin(cos x) ist das Argument selbst periodisch.
        if (count !== undefined) return Math.abs(count) * (term.name === 'tan' ? 2 : 1);
    }
    const parts = childrenOf(term).map((part) => foldOfTerm(part, basis, isThorough));
    if (parts.length === 0) return null;
    return parts.reduce<number | null>(
        (fold, part) =>
            fold === null || part === null
                ? null
                : Number(greatestCommonDivisor(BigInt(fold), BigInt(part))),
        0,
    );
}

/** Ob bewiesen f(x + p) = g(x) ist; Zahlenproben ersparen die meisten Beweise. */
function becomes(term: Term, shift: Term, target: Term): boolean {
    const shifted = replace(term, X, sum(X, shift));
    const [f, g] = [toFunction(shifted), toFunction(target)];
    const isPlausible = PROBES.every((x) => {
        const [a, b] = [f(x), g(x)];
        if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) === Number.isNaN(b);
        return Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));
    });
    return isPlausible && compareTerms(simplify(shifted), target) === 'proven';
}

/** Ob sich der Term bewiesen mit dieser Periode wiederholt */
export function hasPeriod(term: Term, candidate: Term): boolean {
    if (becomes(term, candidate, term)) return true;
    // Unter einem Betrag genügt, dass sich nur das Vorzeichen ändert: ln|tan(x + π/2)| = −ln|tan x|
    return isFunction(term, 'abs') && becomes(term.argument, candidate, negate(term.argument));
}

/** Ob die Frequenzen der Winkelfunktionen zeigen, dass sich der Term nach p wiederholt */
function isMultipleOf(period: Term, term: Term): boolean {
    const own = periodOf(term);
    return own !== null && isInteger(simplify(quotient(period, own)));
}

/**
 * Bedingungen, die sich nicht mit der Periode wiederholen. Sie dürfen dabei ihre Rollen tauschen: Um
 * π/2 verschoben wird aus sin x ≠ 0 die Bedingung cos x ≠ 0, und beide zusammen bleiben dieselben.
 */
export function conditionsBeyond(conditions: readonly Condition[], period: Term): Condition[] {
    const images = new Map(
        conditions.map((condition) => {
            const { kind, term } = condition;
            const isUnsigned = kind === 'nonzero' || kind === 'unit';
            const isImage = (other: Condition): boolean =>
                other.kind === kind &&
                (becomes(term, period, other.term) ||
                    (isUnsigned && becomes(term, period, negate(other.term))));
            const isAlone =
                term.isConstant ||
                isImage(condition) ||
                isMultipleOf(period, isUnsigned ? power(term, TWO) : term);
            return [condition, isAlone ? condition : conditions.find(isImage)];
        }),
    );
    // Führt die Kette der Bilder aus der Liste hinaus, wiederholt sich keines ihrer Glieder.
    let repeating = conditions;
    for (;;) {
        const rest = repeating.filter((condition) => {
            const image = images.get(condition);
            return image !== undefined && repeating.includes(image);
        });
        if (rest.length === repeating.length) break;
        repeating = rest;
    }
    return conditions.filter((condition) => !repeating.includes(condition));
}

/** Teilt die Periode, solange sich das beweisen lässt und das Budget reicht. */
function shorten(term: Term, period: Term): Term {
    let shortest = period;
    const divide = (): void => {
        for (let count = 0; count < MAX_DIVISIONS; count += 1) {
            const part = DIVISORS.map((divisor) =>
                simplify(product(shortest, fraction(1, divisor))),
            ).find((candidate) => hasPeriod(term, candidate));
            if (part === undefined) return;
            shortest = part;
        }
    };
    withBudget(affordable(BUDGET, BUDGET_SHARE), divide, () => undefined);
    return shortest;
}

/**
 * Bewiesene Periode aus den Frequenzen aller Winkelfunktionen; `null` ohne Periode und bei
 * Konstanten, die jede hätten. Bei Brüchen aus sin, cos und tan ist es die kleinste, solange sie sich
 * ausmultiplizieren lassen, sonst die kleinste, für die ein Beweis gelingt.
 */
export function periodOf(term: Term): Term | null {
    const basis = waveBasisOf(term, (argument) => linearCoefficients(argument) !== null);
    const slope = basis === null ? undefined : linearCoefficients(basis.angle)?.slope;
    if (basis === null || slope === undefined) return null;
    const thorough = withBudget(
        affordable(BUDGET, BUDGET_SHARE),
        () => ({
            fold: foldOfTerm(term, basis, true),
            isSmallest: toWaveFraction(term, basis) !== null,
        }),
        () => null,
    );
    const { fold, isSmallest } = thorough ?? {
        fold: foldOfTerm(term, basis, false),
        isSmallest: false,
    };
    if (fold === null || fold === 0) return null;
    const rate = product(integer(fold), certainSign(slope) === -1 ? call('abs', slope) : slope);
    const period = simplify(quotient(product(TWO, PI), rate));
    return isSmallest ? period : shorten(term, period);
}

/**
 * Kleinstes Vielfaches der Periode, nach dem sich auch die Bedingungen bewiesen wiederholen; `null`,
 * wenn keines zu finden ist
 */
export function commonPeriod(period: Term, conditions: readonly Condition[]): Term | null {
    const periods = MULTIPLES.map((count) => simplify(product(integer(count), period)));
    return periods.find((each) => conditionsBeyond(conditions, each).length === 0) ?? null;
}
