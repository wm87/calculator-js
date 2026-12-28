import type { Condition } from '../calculus/parse.ts';
import { holdsAt } from '../calculus/probe.ts';
import { simplify } from '../calculus/simplify.ts';
import { integer, numberAt, ONE, power, product, subtract, sum, TWO } from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import {
    searchSingularPoints,
    searchZeros,
    TooManyZeros,
    type Interval,
    type Zero,
} from '../calculus/zeros.ts';

/**
 * Lösungen x + k·p einer periodischen Gleichung, deren Definitionsbereich nicht periodisch ist:
 * cos x = x/x gilt für alle Vielfachen von 2π außer 0, und in sin x + √(100 − x²) = √(100 − x²)
 * kommen überhaupt nur sieben infrage.
 */

const EVERYWHERE: Interval = { from: -Infinity, to: Infinity };
/** So viele Vielfache der Periode werden versucht, bis eines im Definitionsbereich liegt. */
const MAX_SHIFTS = 60;

/** Stellen, an denen eine Bedingung beginnen oder aufhören kann zu gelten; `null`, wenn unbekannt */
function bordersOf({ kind, term }: Condition): readonly number[] | null {
    const limit = kind === 'unit' ? subtract(ONE, power(term, TWO)) : term;
    try {
        const searches = [searchZeros(limit, EVERYWHERE), searchSingularPoints(limit, EVERYWHERE)];
        if (searches.some(({ isComplete, isFlat }) => !isComplete || isFlat)) return null;
        const borders = searches.flatMap(({ zeros }) => zeros.map(({ value }) => value));
        return borders.every(Number.isFinite) ? borders : null;
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

/**
 * Kleinstes bekanntes Intervall, außerhalb dessen eine der Bedingungen verletzt ist; `null`, wenn
 * sie nirgends alle gelten
 */
export function hullOf(conditions: readonly Condition[]): Interval | null {
    let { from, to } = EVERYWHERE;
    for (const condition of conditions) {
        const borders = bordersOf(condition);
        if (borders === null) continue;
        const failsAt = (value: number): boolean =>
            holdsAt(condition, { value, exact: null }) === false;
        if (borders.length === 0) {
            if (failsAt(1)) return null;
            continue;
        }
        const [first, last] = [Math.min(...borders), Math.max(...borders)];
        const reach = 1 + Math.max(Math.abs(first), Math.abs(last));
        if (failsAt(first - reach)) from = Math.max(from, first);
        if (failsAt(last + reach)) to = Math.min(to, last);
    }
    return from <= to ? { from, to } : null;
}

/** Ob die Bedingungen einander ausschließen wie x > 0 in ln x und x < 0 für x^x */
export function isImpossible(conditions: readonly Condition[]): boolean {
    if (conditions.length < 2) return false;
    const hull = hullOf(conditions);
    if (hull === null) return true;
    if (hull.from !== hull.to) return false;
    const point = fromTerm(numberAt(hull.from));
    return conditions.some((condition) => holdsAt(condition, point) === false);
}

/** Reihenfolge, in der Vertreter gesucht werden: 0, 1, −1, 2, … oder vom Rand des Bereichs weg */
function shiftsWithin({ from, to }: Interval, value: number, period: number): number[] {
    const counts = Array.from({ length: MAX_SHIFTS }, (_, index) => index);
    if (from > -Infinity) {
        const first = Math.max(0, Math.ceil((from - value) / period));
        return counts.map((index) => first + index);
    }
    if (to < Infinity) {
        const last = Math.min(0, Math.floor((to - value) / period));
        return counts.map((index) => last - index);
    }
    return counts.flatMap((index) => (index === 0 ? [0] : [index, -index]));
}

function shift({ value, exact }: Zero, period: Value, count: number): Zero {
    if (exact === null || period.exact === null) {
        return { value: value + count * period.value, exact: null };
    }
    return fromTerm(simplify(sum(exact, product(integer(count), period.exact))));
}

/** Vertreter einer Schar x + k·p, der alle Bedingungen erfüllt; `null`, wenn keiner zu finden ist */
export function representativeOf(
    zero: Zero,
    period: Value,
    conditions: readonly Condition[],
    hull: Interval,
): Zero | null {
    for (const count of shiftsWithin(hull, zero.value, period.value)) {
        const candidate = shift(zero, period, count);
        if (conditions.every((condition) => holdsAt(condition, candidate) === true)) {
            return candidate;
        }
    }
    return null;
}
