import { affordable, withBudget } from '../budget.ts';
import { normalizeConditions } from '../calculus/conditions.ts';
import { isProvablyZero } from '../calculus/identity.ts';
import type { Condition } from '../calculus/parse.ts';
import { commonPeriod, periodOf } from '../calculus/period.ts';
import { certainSign } from '../calculus/precise.ts';
import { simplify } from '../calculus/simplify.ts';
import { negate, ONE, replace, subtract, sum, X, ZERO, type Term } from '../calculus/term.ts';
import { fromTerm } from '../calculus/value.ts';
import {
    searchQuietly,
    searchSingularPoints,
    searchZeros,
    type Interval,
    type Zero,
} from '../calculus/zeros.ts';
import { GOLDEN_RATIO as GOLDEN } from './curve.ts';
import { domainOf } from './height.ts';
import { constantAt } from './insertion.ts';
import type { ExactFunction } from './plot-function.ts';
import { SignProbe } from './signs.ts';

/**
 * Symmetrie zur y-Achse oder zum Ursprung. `numeric` heißt: Sie stimmt an allen geprüften Stellen,
 * ein Beweis gelang nicht. `refuted` ist durch ein Gegenbeispiel belegt, `open` heißt weder noch.
 */
export interface Symmetry {
    readonly kind: 'even' | 'odd' | null;
    readonly certainty: 'numeric' | 'open' | 'proven' | 'refuted';
}

const EVERYWHERE: Interval = { from: -Infinity, to: Infinity };
/** Schritte für beide Symmetrien zusammen */
const BUDGET = 1_000_000;
/** Unregelmäßige Stellen in allen Größenordnungen, damit keine besondere getroffen wird */
const PROBES = Array.from({ length: 25 }, (_, index) => 0.0317 * 1.7193 ** (index - 6));
/** So viele Stellen müssen stimmen, um eine Symmetrie zu vermuten. */
const ENOUGH_EVIDENCE = 10;

const mirror = (term: Term): Term => simplify(replace(term, X, negate(X)));

/** Alle Stellen auf dem Zahlenstrahl, an denen f oder sein Definitionsbereich sich ändern kann */
function bordersOf({ term, conditions }: ExactFunction): readonly Zero[] | null {
    const equations = conditions.flatMap(({ kind, term: own }) =>
        kind === 'unit' ? [subtract(own, ONE), sum(own, ONE)] : [own],
    );
    const searches = [
        searchQuietly(() => searchSingularPoints(term, EVERYWHERE)),
        ...equations.map((equation) => searchQuietly(() => searchZeros(equation, EVERYWHERE))),
    ];
    const borders: Zero[] = [];
    for (const search of searches) {
        if (search?.isComplete !== true) return null;
        borders.push(...search.zeros);
    }
    return borders.every(({ value }) => Number.isFinite(value)) ? borders : null;
}

/** Positive Stellen, an denen sich beide Hälften des Definitionsbereichs vergleichen lassen */
function comparisonsOf(borders: readonly Zero[]): number[] {
    const sizes = [...new Set(borders.map(({ value }) => Math.abs(value)))]
        .filter((x) => x > 0)
        .sort((a, b) => a - b);
    const largest = sizes.at(-1) ?? 1;
    const inner = sizes.map((x, index) => (x + (sizes[index - 1] ?? 0)) / 2);
    return [...sizes, ...inner, 2 * largest + 1];
}

/**
 * Ob mit x immer auch −x zum Definitionsbereich gehört: x·(x − 1)/(x − 1) ist nicht ungerade.
 * `null`, wenn dafür nur Stichproben sprechen
 */
function isBalanced(exact: ExactFunction, borders: readonly Zero[] | null): boolean | null {
    const domain = domainOf(exact);
    const agrees = (x: number): boolean => {
        const [right, left] = [domain.has(x), domain.has(-x)];
        return right === null || left === null || right === left;
    };
    if (![...PROBES, ...comparisonsOf(borders ?? [])].every(agrees)) return false;
    const mirrorOf = ({ value, exact: own }: Zero): Zero => ({
        value: -value,
        exact: own === null ? null : negate(own),
    });
    // Am Rand selbst zählt die genaue Stelle: (−√2; √2] ist nicht symmetrisch.
    const isEdgeBalanced = (borders ?? []).every(
        (border) => domain.includes(border) === domain.includes(mirrorOf(border)),
    );
    if (!isEdgeBalanced) return false;
    if (exact.conditions.length === 0 || borders !== null) return true;
    return exact.conditions.every((condition) => isMirrored(condition, exact.conditions)) || null;
}

/** Ob die Bedingung gespiegelt wieder eine der Bedingungen ist */
function isMirrored({ kind, term }: Condition, conditions: readonly Condition[]): boolean {
    const mirrored = mirror(term);
    const isSigned = kind === 'positive' || kind === 'nonnegative';
    return conditions.some(
        (other) =>
            other.kind === kind &&
            (isProvablyZero(subtract(mirrored, other.term)) ||
                (!isSigned && isProvablyZero(sum(mirrored, other.term)))),
    );
}

/** Ob der Definitionsbereich rechts der Null ein zusammenhängendes Stück ist, das an sie grenzt */
function isConnected(exact: ExactFunction, borders: readonly Zero[]): boolean {
    const domain = domainOf(exact);
    const sizes = [...new Set(borders.map(({ value }) => value))]
        .filter((x) => x > 0)
        .sort((a, b) => a - b);
    const places = sizes.flatMap((x, index) => [(x + (sizes[index - 1] ?? 0)) / 2, x]);
    const members = [...places, 2 * (sizes.at(-1) ?? 1)].map((x) => domain.has(x));
    if (members.includes(null) || members[0] !== true) return false;
    const end = members.indexOf(false);
    return end < 0 || !members.slice(end).includes(true);
}

/**
 * f(−x) = ±f(x) folgt aus derselben Eigenschaft der Ableitung, wenn sie an einer Stelle jedes
 * zusammenhängenden Stücks gilt. Damit lassen sich Logarithmen und Arkusfunktionen vergleichen, etwa
 * ln(x + √(x² + 1)), dessen Ableitung nur noch eine Wurzel enthält.
 */
function isProvenByDerivative(
    exact: ExactFunction,
    kind: 'even' | 'odd',
    borders: readonly Zero[] | null,
): boolean {
    if (borders === null || domainOf(exact).has(0) !== true) return false;
    const { term, first } = exact;
    const mirrored = mirror(first);
    const isDerivativeFitting = isProvablyZero(
        kind === 'even' ? sum(mirrored, first) : subtract(mirrored, first),
    );
    if (!isDerivativeFitting || !isConnected(exact, borders)) return false;
    const start = constantAt(term, ZERO);
    return kind === 'even' || (start !== null && certainSign(start) === 0);
}

/**
 * Prüft f(−x) ∓ f(x) an vielen Stellen. Ein einziges bewiesenes Vorzeichen widerlegt die Symmetrie;
 * nur wo der Unterschied überall in der Rechnung verschwindet, ist sie zu vermuten.
 */
function certaintyOf(
    exact: ExactFunction,
    difference: Term,
    places: readonly number[],
): Symmetry['certainty'] {
    const domain = domainOf(exact);
    const probe = new SignProbe(difference);
    let evidence = 0;
    for (const x of places) {
        if (domain.has(x) !== true || domain.has(-x) !== true) continue;
        const sign = probe.at(x);
        if (sign === 1 || sign === -1) return 'refuted';
        evidence += 1;
        if (evidence === ENOUGH_EVIDENCE) return 'numeric';
    }
    return 'open';
}

/** Mischt kleine und große Stellen, damit schon wenige alle Größenordnungen vertreten. */
const scatter = (places: readonly number[]): number[] =>
    places
        .map((x, index) => ({ x, rank: (index * GOLDEN) % 1 }))
        .toSorted((a, b) => a.rank - b.rank)
        .map(({ x }) => x);

function examineSymmetry(exact: ExactFunction, { from, to }: Interval): Symmetry {
    const { term } = exact;
    const borders = bordersOf(exact);
    const balance = isBalanced(exact, borders);
    if (balance === false) return { kind: null, certainty: 'refuted' };
    const mirrored = mirror(term);
    // Auch ein sehr schmaler Definitionsbereich soll genug Stellen haben.
    const sizes = [...comparisonsOf(borders ?? []), Math.max(Math.abs(from), Math.abs(to))];
    const places = scatter([
        ...PROBES,
        ...sizes.flatMap((x) => [0.317 * x, 0.0713 * x, 0.6137 * x]),
    ]);
    const certainties = (['even', 'odd'] as const).map((kind) => {
        const difference = kind === 'even' ? subtract(mirrored, term) : sum(mirrored, term);
        const isProven =
            balance === true &&
            (isProvablyZero(difference) || isProvenByDerivative(exact, kind, borders));
        return {
            kind,
            certainty: isProven ? 'proven' : certaintyOf(exact, difference, places),
        } as const;
    });
    const found =
        certainties.find(({ certainty }) => certainty === 'proven') ??
        certainties.find(({ certainty }) => certainty === 'numeric');
    if (found !== undefined) return found;
    const isRefuted = certainties.every(({ certainty }) => certainty === 'refuted');
    return { kind: null, certainty: isRefuted ? 'refuted' : 'open' };
}

export const symmetryOf = (exact: ExactFunction, interval: Interval): Symmetry =>
    withBudget(
        affordable(BUDGET, 0.5),
        () => examineSymmetry(exact, interval),
        () => ({ kind: null, certainty: 'open' }),
    );

/** Periode der eingegebenen Funktion; auch ihr Definitionsbereich muss sich wiederholen. */
export function periodOfFunction({ term, conditions }: ExactFunction): Term | null {
    const period = periodOf(term);
    if (period === null || fromTerm(period).value <= 0) return null;
    // Vereinfacht stehen in |ln|tan x|| nur sin x ≠ 0 und cos x ≠ 0, die sich gegenseitig ersetzen.
    return commonPeriod(period, normalizeConditions(conditions));
}
