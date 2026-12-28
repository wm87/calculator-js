import { affordable, withBudget } from '../budget.ts';
import {
    isNegative,
    isPositive,
    product,
    replace,
    splitPower,
    subtract,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import type { Condition } from '../calculus/parse.ts';
import { commonPeriod, conditionsBeyond, periodOf } from '../calculus/period.ts';
import { certainSign } from '../calculus/precise.ts';
import { costOf, simplify } from '../calculus/simplify.ts';
import { fromTerm, recognize, type Value } from '../calculus/value.ts';
import { mergeZeros, NO_ZEROS, type Zero, type ZeroSearch } from '../calculus/zero.ts';
import { searchQuietly, searchZeros, TooManyZeros, type Interval } from '../calculus/zeros.ts';
import { CalculatorError, inputError } from '../errors.ts';
import type { Gap } from './equation.ts';
import { hullOf, representativeOf } from './families.ts';
import type { HiddenRoot } from './translate.ts';

/**
 * Sucht alle Stellen, an denen die Differenz beider Seiten einer Gleichung null ist: in einer
 * Periode, auf ganz ℝ oder, wenn es zu viele sind, die innersten. Welche davon Lösungen sind, zeigt
 * erst die Probe.
 */

const EVERYWHERE: Interval = { from: -Infinity, to: Infinity };
const SAME_ZERO = 1e-12;
/** Längere exakte Lösungen könnten eine kürzere Schreibweise haben. */
const READABLE_COST = 6;
/**
 * Um diesen Teil der Periode beginnt die Suche vor der Null. Eine Lösung dicht davor steht dann als
 * −10⁻¹³ da und nicht als Zahl, die wie die Periode selbst aussieht, und die Null liegt im Inneren.
 */
const LEAD = 5.7e-10;

/** Reicht der Definitionsbereich über mehr Perioden, steht statt aller Lösungen ihre Schar da. */
const MAX_PERIODS = 20;
/** So viele der innersten Lösungen stehen da, wenn es zu viele sind. */
const MAX_SHOWN = 11;
/** Einige mehr werden gesucht, denn manche Nullstelle ist keine Lösung. */
const WANTED = MAX_SHOWN + 5;
/** Zweierexponenten des Abstands, in dem die innersten Lösungen gesucht werden */
const DISTANCES: Interval = { from: -40, to: 80 };
const MAX_ATTEMPTS = 14;
/** Schritte für die Suche nach den innersten Lösungen und ihr Anteil am Rest */
const INNERMOST_BUDGET = 700_000;
const INNERMOST_SHARE = 0.6;

export const tooMany = (): CalculatorError => inputError('Zu viele Lösungen, um sie zu zeigen');
const flat = (): CalculatorError =>
    inputError('Unendlich viele Lösungen: gilt auf einem ganzen Abschnitt');
const indistinct = (): CalculatorError =>
    inputError('Beide Seiten lassen sich auf einem ganzen Abschnitt nicht unterscheiden');

export interface Findings {
    readonly values: readonly Zero[];
    readonly period: Value | null;
    readonly isComplete: boolean;
    /** Abschnitte, in denen weitere Nullstellen liegen können */
    readonly open: readonly Interval[];
    /** Bedingungen, die nicht für alle Vielfachen der Periode gelten */
    readonly conditions: readonly Condition[];
    /** Mitte, um die herum die Suche endete, weil es zu viele Lösungen gibt */
    readonly center?: number;
}

export const NOTHING_FOUND: Findings = {
    values: [],
    period: null,
    isComplete: false,
    open: [],
    conditions: [],
};

/** Exakter Wert, wenn er sich beweisen lässt, und zwar möglichst kurz: 36 statt 2·arctan(…)·180/π */
function shortest(term: Term, zero: Zero): Zero {
    if (zero.exact === null) {
        const known = recognize(term, zero);
        return known.exact === null ? zero : known;
    }
    if (costOf(zero.exact) <= READABLE_COST || !Number.isFinite(zero.value)) return zero;
    const guess = recognize(term, { value: zero.value, exact: null });
    if (guess.exact === null || costOf(guess.exact) >= costOf(zero.exact)) return zero;
    // Eine andere Nullstelle wie √2 neben √2,0000000000001 verrät sich spätestens nach 100 Stellen.
    const difference = certainSign(subtract(guess.exact, zero.exact), 'quick');
    return difference === 1 || difference === -1 ? zero : guess;
}

/** Womit die Suche arbeitet */
export interface Target {
    /** Linke minus rechte Seite, vereinfacht und mit der Unbekannten x */
    readonly term: Term;
    /** Definitionsbereich beider Seiten */
    readonly conditions: readonly Condition[];
    readonly gaps: readonly Gap[];
}

/** Lücken aller Wurzeln; in ln ∛x ist x = 0 auch für die Eingabe eine, dann bleibt nichts übrig. */
export const gapsOf = (equation: Term, roots: readonly HiddenRoot[]): Gap[] =>
    roots.flatMap(({ vanishing, factor }): readonly Gap[] => {
        try {
            const remainder = simplify(replace(equation, factor, ZERO));
            return [{ inside: vanishing, remainder }];
        } catch (error) {
            if (!(error instanceof CalculatorError)) throw error;
            // Ein zu großer Rest hat einen Wert; erst die Probe zeigt, ob die Gleichung dort gilt.
            return error.code === 'domain' ? [] : [{ inside: vanishing, remainder: null }];
        }
    });

function searchGap({ inside, remainder }: Gap, interval: Interval): ZeroSearch {
    try {
        return searchZeros(inside, interval);
    } catch (error) {
        if (!(error instanceof TooManyZeros) || remainder === null) throw error;
    }
    const search = searchZeros(remainder, interval);
    if (search.isFlat) throw new TooManyZeros();
    return search;
}

/** Nullstellen des Terms und dazu die Lücken */
function searchCandidates({ term, gaps }: Target, interval: Interval): ZeroSearch {
    const searches = [searchZeros(term, interval), ...gaps.map((gap) => searchGap(gap, interval))];
    const [own = NO_ZEROS] = searches;
    return {
        ...own,
        // Eine gerundete Nullstelle neben einer Lücke ist nicht die Lücke; das klärt erst die Probe.
        zeros: searches.flatMap(({ zeros }) => zeros),
        isComplete: searches.every(({ isComplete }) => isComplete),
        open: searches.flatMap(({ open }) => open),
    };
}

/** Steht die Gleichung auf einem ganzen Abschnitt, gibt es keine einzelnen Lösungen zu nennen. */
function requireDistinct({ isFlat, seemsFlat }: ZeroSearch): void {
    if (isFlat) throw flat();
    if (seemsFlat === true) throw indistinct();
}

/** Lösungen in einer Periode, von kurz vor 0 bis ebenso kurz vor p */
function searchPeriod(target: Target, period: Value): Findings {
    const lead = LEAD * period.value;
    const interval = { from: -lead, to: period.value - lead };
    const { zeros, isComplete, isFlat, open } = searchCandidates(target, interval);
    if (isFlat) throw new TooManyZeros();
    const values = zeros.map((zero) => shortest(target.term, zero));
    return { values, period, isComplete, open, conditions: [] };
}

function searchInterval(target: Target, interval: Interval): Findings {
    const search = searchCandidates(target, interval);
    requireDistinct(search);
    const { zeros, isComplete, open } = search;
    const values = zeros.map((zero) => shortest(target.term, zero));
    return { values, period: null, isComplete, open, conditions: [] };
}

/**
 * Sucht den kleinsten Abstand, in dem es genügend Nullstellen gibt. `null`, wenn sie sich an einer
 * Stelle häufen wie die von sin(1/x).
 */
function searchAround(target: Target, center: number, hull: Interval): ZeroSearch | null {
    let { from: low, to: high } = DISTANCES;
    /** Vollständige Listen werden mit dem Abstand länger; von den übrigen zählt die längste. */
    let few = NO_ZEROS;
    let partial = NO_ZEROS;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const exponent = (low + high) / 2;
        const reach = 2 ** exponent;
        const interval = {
            from: Math.max(hull.from, center - reach),
            to: Math.min(hull.to, center + reach),
        };
        const search = searchQuietly(() => searchCandidates(target, interval));
        if (search !== null) requireDistinct(search);
        if (search !== null && search.zeros.length >= WANTED) return search;
        if (search?.isComplete === true) {
            low = exponent;
            few = search;
            continue;
        }
        high = exponent;
        if (search !== null && search.zeros.length > partial.zeros.length) partial = search;
    }
    const best = few.zeros.length > 0 ? few : partial;
    return best.zeros.length > 0 ? best : null;
}

const distanceTo = ({ from, to }: Interval, center: number): number =>
    Math.max(0, from - center, center - to);

/** Die innersten Lösungen einer Gleichung, die zu viele hat: x = 0, ±√π, ±√(2π), … bei sin x² = 0 */
function searchInnermost(target: Target): Findings | null {
    const hull = hullOf(target.conditions);
    if (hull === null) return { ...NOTHING_FOUND, isComplete: true };
    if (Number.isFinite(hull.to - hull.from)) {
        const all = searchQuietly(() => searchInterval(target, hull));
        if (all !== null) return all;
    }
    const center = Math.max(hull.from, Math.min(0, hull.to));
    const search = searchAround(target, center, hull);
    if (search === null) return null;
    const distanceOf = ({ value }: Value): number => Math.abs(value - center);
    // Hinter der ersten offenen Stelle ist nicht mehr zu sagen, welche die innersten sind.
    const reach = Math.min(...search.open.map((part) => distanceTo(part, center)));
    const { zeros, merged } = mergeZeros(search.zeros);
    const values = zeros
        .filter((zero) => distanceOf(zero) < reach)
        .toSorted((a, b) => distanceOf(a) - distanceOf(b))
        .slice(0, WANTED + 1)
        .map((zero) => shortest(target.term, zero));
    const isComplete = search.isComplete && merged.length === 0;
    return { values, period: null, isComplete, open: search.open, conditions: [], center };
}

/** Was von den innersten Lösungen gezeigt wird; zwei gleich weit entfernte bleiben zusammen. */
export function limitTo(center: number, solutions: readonly Value[]): readonly Value[] {
    const distances = solutions.map(({ value }) => Math.abs(value - center));
    const limit = distances.toSorted((a, b) => a - b)[MAX_SHOWN - 1] ?? Infinity;
    return solutions.filter((_, index) => (distances[index] ?? 0) <= limit * (1 + SAME_ZERO));
}

/** Lösungen einer Gleichung mit Periode p, deren Definitionsbereich sich nicht mit p wiederholt */
function searchWithin(target: Target, period: Value, conditions: readonly Condition[]): Findings {
    const hull = hullOf(conditions);
    if (hull === null) return { ...NOTHING_FOUND, isComplete: true };
    if ((hull.to - hull.from) / period.value < MAX_PERIODS) return searchInterval(target, hull);
    const family = searchPeriod(target, period);
    const members = family.values.map((zero) => representativeOf(zero, period, conditions, hull));
    return {
        ...family,
        values: members.flatMap((zero) => zero ?? []),
        isComplete: family.isComplete && !members.includes(null),
        conditions,
    };
}

/** Ein Nenner, eˣ und andere Faktoren ohne Nullstellen ändern nichts: sin(x)/x = 0 ist sin x = 0. */
export function withoutNonzeroFactors(term: Term): Term {
    if (term.type !== 'product') return term;
    return product(
        ...term.factors.filter(
            (factor) => !isNegative(splitPower(factor)[1]) && !isPositive(factor),
        ),
    );
}

function findSolutions(problem: Target): Findings {
    const own = periodOf(problem.term);
    const term = own === null ? withoutNonzeroFactors(problem.term) : problem.term;
    const target = { ...problem, term };
    const shortest = own ?? periodOf(term);
    if (shortest === null) return searchInterval(target, EVERYWHERE);
    const exact = commonPeriod(shortest, problem.conditions) ?? shortest;
    const period = fromTerm(exact);
    const beyond = conditionsBeyond(problem.conditions, exact);
    return beyond.length === 0
        ? searchPeriod(target, period)
        : searchWithin(target, period, beyond);
}

/** Alle Lösungen, höchstens eine Periode davon oder, wenn es zu viele sind, die innersten */
export function findOrExplain(problem: Target): Findings {
    const findings = searchQuietly(() => findSolutions(problem));
    if (findings !== null) return findings;
    const innermost = withBudget(
        affordable(INNERMOST_BUDGET, INNERMOST_SHARE),
        () => searchInnermost(problem),
        () => null,
    );
    if (innermost === null) throw tooMany();
    return innermost;
}
