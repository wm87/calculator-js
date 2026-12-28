import { withBudget } from '../budget.ts';
import type { Side } from './asymptotics.ts';
import { normalizeConditions } from './conditions.ts';
import type { Condition } from './parse.ts';
import { periodOf } from './period.ts';
import { holdsAt } from './probe.ts';
import { hasSpecialFunction, number, numberAt, ONE, subtract, sum, type Term } from './term.ts';
import { zeroAt } from './zero.ts';
import {
    searchQuietly,
    searchSingularPoints,
    searchZeros,
    TooManyZeros,
    type Interval,
    type Zero,
    type ZeroSearch,
} from './zeros.ts';

/**
 * Wo eine eingegebene Funktion erklärt ist. Entschieden wird mit den Bedingungen aus der Eingabe,
 * denn der vereinfachte Term verrät es nicht mehr: √x·√x wird zu x und gilt trotzdem nur für x ≥ 0.
 */

/** Ob die Stelle zum Definitionsbereich gehört; `null`, wenn es sich nicht entscheiden lässt */
export function isDefinedAt(conditions: readonly Condition[], x: Zero): boolean | null {
    const verdicts = conditions.map((condition) => holdsAt(condition, x));
    if (verdicts.includes(false)) return false;
    return verdicts.includes(null) ? null : true;
}

/** Abstand einer Stelle „dicht daneben“; so klein, dass kein anderer Rand dazwischen liegt */
const BESIDE = 1n << 240n;

/** Ob f auf dieser Seite dicht neben der Stelle erklärt ist */
export function isDefinedBeside(
    conditions: readonly Condition[],
    point: Term,
    side: Side,
): boolean | null {
    const exact = sum(point, number({ n: side === 'above' ? 1n : -1n, d: BESIDE }));
    return isDefinedAt(conditions, { value: NaN, exact });
}

/** Definitionsbereich in einem Intervall */
export interface Domain {
    /** Zusammenhängende Stücke, aufsteigend; bei einer einzelnen Stelle ist `from` gleich `to`. */
    readonly parts: readonly Interval[];
    /** Ob alle Ränder bewiesen bekannt sind */
    readonly isComplete: boolean;
}

/** Terme, die am Rand der Bedingung null sind; |u| ≤ 1 hat die Ränder u = 1 und u = −1. */
const bordersOf = ({ kind, term }: Condition): readonly Term[] =>
    kind === 'unit' ? [subtract(term, ONE), sum(term, ONE)] : [term];

/** Eine Stelle im offenen Abschnitt, auch wenn er unbeschränkt ist */
function insideOf({ from, to }: Interval): number {
    if (from === -Infinity) return to === Infinity ? 0 : Math.min(-1, 2 * to, to - 1);
    if (to === Infinity) return Math.max(1, 2 * from, from + 1);
    return from + (to - from) / 2;
}

/** Vereinigt aneinanderstoßende Stücke; `null` steht für eine Lücke. */
function join(pieces: readonly (Interval | null)[]): Interval[] {
    const parts: Interval[] = [];
    pieces.forEach((piece, index) => {
        if (piece === null) return;
        const last = index > 0 && pieces[index - 1] !== null ? parts.pop() : undefined;
        parts.push({ from: last?.from ?? piece.from, to: piece.to });
    });
    return parts;
}

/** Ob die Suche im ganzen Intervall weder etwas gefunden noch etwas ausgeschlossen hat */
const isEmptyHanded = ({ zeros, open }: ZeroSearch, { from, to }: Interval): boolean =>
    zeros.length === 0 && open.some((part) => part.from <= from && part.to >= to);

/**
 * Definitionsbereich im Intervall. Zwischen benachbarten Rändern ändert sich keine Bedingung, dort
 * genügt je eine Probe. Wirft `TooManyZeros`, wo sich die Ränder nicht aufzählen lassen.
 */
export function domainIn(conditions: readonly Condition[], interval: Interval): Domain {
    const searches = conditions.flatMap((condition) =>
        bordersOf(condition).flatMap((term) => {
            const search = searchZeros(term, interval);
            if (isEmptyHanded(search, interval)) throw new TooManyZeros();
            // Bei u > 0 und u ≠ 0 gehört der Rand selbst nie dazu, auch wenn er nur gerundet ist.
            const isOutside = condition.kind === 'nonzero' || condition.kind === 'positive';
            // Wo u auf einem ganzen Abschnitt null ist wie |x| − x, endet er an einem Knick.
            const isFlat = search.isFlat || search.seemsFlat === true;
            const ends = isFlat ? [searchSingularPoints(term, interval)] : [];
            return [
                { isOutside, search },
                ...ends.map((kinks) => ({ isOutside: false, search: kinks })),
            ];
        }),
    );
    const borders = searches
        .flatMap(({ isOutside, search }) => search.zeros.map((zero) => ({ zero, isOutside })))
        .filter(({ zero: { value } }) => value >= interval.from && value <= interval.to)
        .toSorted((a, b) => a.zero.value - b.zero.value);
    const pieces: (Interval | null)[] = [];
    // Eine unentschiedene Stelle bleibt im Bereich, aber dann ist er nicht mehr bewiesen.
    const verdicts: (boolean | null)[] = [];
    const isPossible = (zero: Zero): boolean => {
        const isDefined = isDefinedAt(conditions, zero);
        verdicts.push(isDefined);
        return isDefined !== false;
    };
    const examine = (from: number, to: number): void => {
        const value = insideOf({ from, to });
        if (value <= from || value >= to) return;
        const isInside = isPossible({ value, exact: numberAt(value) });
        pieces.push(isInside ? { from, to } : null);
    };
    let start = interval.from;
    for (const { zero, isOutside } of borders) {
        const { value } = zero;
        examine(start, value);
        const isInside = !isOutside && isPossible(zero);
        pieces.push(isInside ? { from: value, to: value } : null);
        start = value;
    }
    examine(start, interval.to);
    return {
        parts: join(pieces),
        isComplete:
            !verdicts.includes(null) &&
            searches.every(({ search }) => search.isComplete && !search.isFlat),
    };
}

/** Rechenschritte für die Suche nach allen Rändern; üblich sind weniger als 2000. */
const SEARCH_STEPS = 250_000;
/** Schmalere Lücken entstehen beim Runden der Grenzen. */
const MIN_GAP = 1e-12;
const PROBES = 200;
const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;
/** So weit reichen die Proben in einem unbeschränkten Intervall. */
const REACH = 1e3;

/** `null`, wo sich die Ränder nicht oder nur mit zu viel Aufwand aufzählen lassen */
function tryDomainIn(conditions: readonly Condition[], interval: Interval): Domain | null {
    // |cos(u)| ≤ 1 gilt immer; die Suche nach den Stellen mit cos(u) = 1 wäre umsonst.
    const relevant = conditions.filter((entry) => normalizeConditions([entry]).length > 0);
    return withBudget(
        SEARCH_STEPS,
        () => searchQuietly(() => domainIn(relevant, interval)),
        () => null,
    );
}

/** Eine einzige Periode, wenn die Bedingung sich wiederholt; darin gibt es nur wenige Ränder. */
function withinPeriod({ term }: Condition, interval: Interval): Interval {
    const period = periodOf(term);
    if (period === null) return interval;
    const { from, to } = interval;
    const { value: length } = zeroAt(period);
    if (!(length > 0) || to - from <= length) return interval;
    const start = Number.isFinite(from) ? from : Number.isFinite(to) ? to - length : 0;
    return { from: start, to: start + length };
}

/** Stichproben, wo es keine Liste der Ränder gibt */
function findGapByProbing(condition: Condition, { from, to }: Interval): number | null {
    const start = Number.isFinite(from) ? from : Math.min(-REACH, to - REACH);
    const end = Number.isFinite(to) ? to : Math.max(REACH, start + REACH);
    const places = Array.from(
        { length: PROBES },
        (_, index) => start + (end - start) * (((index + 1) * GOLDEN_RATIO) % 1),
    );
    const isOutside = (value: number): boolean =>
        holdsAt(condition, { value, exact: numberAt(value) }) === false;
    return places.find(isOutside) ?? null;
}

function findGapOf(condition: Condition, whole: Interval): number | null {
    const interval = withinPeriod(condition, whole);
    const domain = tryDomainIn([condition], interval);
    if (domain === null) return findGapByProbing(condition, interval);
    let start = interval.from;
    for (const { from, to } of [...domain.parts, { from: interval.to, to: interval.to }]) {
        const size = Number.isFinite(from) ? Math.max(1, Math.abs(from)) : 1;
        if (from - start > MIN_GAP * size) return insideOf({ from: start, to: from });
        start = to;
    }
    return null;
}

/**
 * Eine Stelle aus einem Abschnitt des Intervalls, auf dem f nicht erklärt ist; `null`, wenn keiner
 * gefunden wurde. Einzelne ausgenommene Stellen zählen nicht, deshalb darf jede Bedingung für sich
 * stehen: Die unendlich vielen Lücken von cos(x) ≠ 0 versperren dann nicht den Blick auf x > 1.
 */
export function findGap(conditions: readonly Condition[], interval: Interval): number | null {
    for (const condition of conditions) {
        const gap = findGapOf(condition, interval);
        if (gap !== null) return gap;
    }
    return null;
}

export const EVERYWHERE: Interval = { from: -Infinity, to: Infinity };
/** Ein Ausschnitt genügt, wenn sich der Definitionsbereich periodisch wiederholt. */
export const NEARBY: Interval = { from: -10, to: 10 };

/**
 * Der ganze Definitionsbereich oder nur der um null, wenn sich nicht alle Ränder aufzählen lassen;
 * `null`, wenn auch der offen bleibt
 */
export function domainOf(conditions: readonly Condition[]): Domain | null {
    const everywhere = (): Domain | null => tryDomainIn(conditions, EVERYWHERE);
    const nearby = (): Domain | null => {
        const domain = tryDomainIn(conditions, NEARBY);
        return domain === null ? null : { ...domain, isComplete: false };
    };
    if (!conditions.some(({ term }) => hasSpecialFunction(term))) return everywhere() ?? nearby();
    // Si und Ei sind weit draußen teuer; dort wird nur gesucht, wenn f um null nirgends erklärt ist.
    const near = nearby();
    return near !== null && near.parts.length > 0 ? near : (everywhere() ?? near);
}
