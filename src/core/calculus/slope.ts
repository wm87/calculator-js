import { withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { displayRational } from '../exact/decimal.ts';
import { limitOf, type Limit, type Side } from './asymptotics.ts';
import { conditionsOf, newConditions } from './conditions.ts';
import {
    domainIn,
    EVERYWHERE,
    isDefinedAt,
    isDefinedBeside,
    NEARBY,
    type Domain,
} from './existence.ts';
import type { Condition } from './parse.ts';
import { hasPeriod, periodOf } from './period.ts';
import { certainSign, isUndefined, preciseDecimal, undecidable } from './precise.ts';
import { simplify } from './simplify.ts';
import {
    factorsOf,
    hasSpecialFunction,
    ONE,
    splitPower,
    subtract,
    sum,
    X,
    type Term,
} from './term.ts';
import { fromTerm, replaceX } from './value.ts';
import { zeroAt } from './zero.ts';
import { searchQuietly, searchZeros, TooManyZeros, type Interval } from './zeros.ts';

/**
 * Steigungen an einzelnen Stellen. Die Formel für f′ ist oft an weniger Stellen erklärt als f′
 * selbst: Bei |x|·sin(x) steht darin eine Division durch |x|, und trotzdem ist f′(0) = 0.
 */

// --- Werte ---------------------------------------------------------------------------------------

/** Den Wert gibt es, nur eine Tangente lässt sich damit weder rechnen noch zeichnen. */
function tooLargeAt(name: string, term: Term, position: Term): CalculatorError {
    const [x, y] = [preciseDecimal(position, 6), preciseDecimal(term, 12, position)];
    const known =
        x === null || y === null
            ? ''
            : `: ${name}(${displayRational(x, 6)}) ≈ ${displayRational(y, 12)}`;
    return new CalculatorError('overflow', `Zahlen zu groß für eine exakte Tangente${known}`);
}

/** Wert des Terms; `null`, wo er nicht definiert ist, etwa an hebbaren Lücken */
export function evaluateAt(name: string, term: Term, position: Term): Term | null {
    try {
        const height = simplify(replaceX(term, position));
        const { value } = fromTerm(height);
        if (Number.isNaN(value) && !isUndefined(height)) throw undecidable();
        if (Math.abs(value) === Infinity) throw tooLargeAt(name, term, position);
        return Number.isNaN(value) ? null : height;
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
        if (error.code === 'overflow') throw tooLargeAt(name, term, position);
        if (error.code === 'undecided') throw error;
        return null;
    }
}

// --- Steigung an einer Stelle --------------------------------------------------------------------

export type Slope =
    /** `side` ist am Rand des Definitionsbereichs die Seite, auf der f erklärt ist, sonst `null`. */
    | { readonly type: 'finite'; readonly value: Term; readonly side: Side | null }
    | { readonly type: 'infinite'; readonly sign: -1 | 1; readonly side: Side | null }
    /** Knick, Spitze oder Sprung von f′ */
    | { readonly type: 'different'; readonly below: Limit; readonly above: Limit }
    /** f ist nur an der Stelle selbst erklärt. */
    | { readonly type: 'isolated' }
    /** Kein Grenzwert gefunden; ob es die Ableitung gibt, bleibt offen. */
    | { readonly type: 'unknown' };

const UNKNOWN: Slope = { type: 'unknown' };
const SIDES = ['below', 'above'] as const;

function compareLimits(below: Limit, above: Limit): Slope {
    const isKnown = ({ type }: Limit): boolean => type === 'finite' || type === 'infinite';
    if (!isKnown(below) || !isKnown(above)) return UNKNOWN;
    if (below.type === 'infinite' && above.type === 'infinite' && below.sign === above.sign) {
        return { type: 'infinite', sign: below.sign, side: null };
    }
    if (below.type !== 'finite' || above.type !== 'finite') {
        return { type: 'different', below, above };
    }
    const [a, b] = [simplify(below.value), simplify(above.value)];
    const difference = certainSign(simplify(subtract(a, b)));
    if (difference === null) return UNKNOWN;
    if (difference === 0) return { type: 'finite', value: a, side: null };
    return {
        type: 'different',
        below: { type: 'finite', value: a },
        above: { type: 'finite', value: b },
    };
}

/** Wert der Formel für f′; `null`, wo sie nicht definiert ist oder keinen sicheren Wert liefert */
function evaluateFormula(derivative: Term, position: Term): Term | null {
    // Bei |2^x − 3| ist der Nenner für x = ln 3/ln 2 null, sieht als Term aber nicht danach aus.
    if (isDefinedAt(conditionsOf(derivative), zeroAt(position)) === false) return null;
    try {
        return evaluateAt('f′', derivative, position);
    } catch (error) {
        if (error instanceof CalculatorError && error.code === 'undecided') return null;
        throw error;
    }
}

/**
 * Wert der Ableitung an einer Stelle, an der f erklärt ist. Ist ihre Formel dort nicht definiert,
 * entscheiden die einseitigen Grenzwerte: Für stetiges f sind sie nach dem Mittelwertsatz die
 * einseitigen Ableitungen. Am Rand zählt nur die Seite, auf der f erklärt ist.
 */
export function slopeAt(derivative: Term, conditions: readonly Condition[], position: Term): Slope {
    const sides = SIDES.filter((side) => isDefinedBeside(conditions, position, side) !== false);
    const [first, second] = sides;
    if (first === undefined) return { type: 'isolated' };
    const side = second === undefined ? first : null;
    const direct = evaluateFormula(derivative, position);
    if (direct !== null) return { type: 'finite', value: direct, side };
    const limitFrom = (from: Side): Limit =>
        limitOf(derivative, { type: 'point', point: position, side: from });
    if (second !== undefined) return compareLimits(limitFrom(first), limitFrom(second));
    const limit = limitFrom(first);
    switch (limit.type) {
        case 'finite':
            return { type: 'finite', value: simplify(limit.value), side };
        case 'infinite':
            return { type: 'infinite', sign: limit.sign, side };
        case 'undefined':
        case 'unknown':
            return UNKNOWN;
    }
}

// --- Definitionsbereich der Ableitungen ----------------------------------------------------------

/** Stellen, an denen die Formel versagt, die Ableitung aber als Grenzwert existiert */
export interface Continuation {
    /** Bedingung der Formel, die dort verletzt ist */
    readonly condition: Condition;
    readonly values: readonly { readonly point: Term; readonly value: Term }[];
    /** Es sind nur die Stellen einer Periode. */
    readonly isPeriodic: boolean;
}

/** Was die Formel einer Ableitung über den Definitionsbereich von f hinaus verlangt */
export interface Restrictions {
    /** Wo diese Bedingungen verletzt sind, gibt es die Ableitung nicht. */
    readonly missing: readonly Condition[];
    /** Dort gilt nur die Formel nicht; ob es die Ableitung gibt, ist offen. */
    readonly open: readonly Condition[];
    readonly continued: readonly Continuation[];
}

/** Mehr Stellen werden nicht einzeln untersucht. */
const MAX_POINTS = 8;
/** Rechenschritte für die Untersuchung einer Ableitung; üblich sind weniger als 5000. */
const EXAMINATION_STEPS = 150_000;

interface Places {
    readonly points: readonly Term[];
    readonly isPeriodic: boolean;
}

/** Alle Nullstellen im Intervall, wenn sie bewiesen und exakt bekannt sind */
function exactZerosIn(term: Term, interval: Interval): readonly Term[] | null {
    try {
        const { zeros, isComplete, isFlat } = searchZeros(term, interval);
        const points = zeros.flatMap(({ exact }) => (exact === null ? [] : [exact]));
        const isKnown = isComplete && !isFlat && points.length === zeros.length;
        return isKnown && points.length <= MAX_POINTS ? points : null;
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

/** Stellen, an denen die Bedingung verletzt ist; bei einer Periode genügen die darin. */
function placesOf(
    { kind, term }: Condition,
    derivative: Term,
    conditions: readonly Condition[],
): Places | null {
    // Eine Ableitungsformel verlangt nur an einzelnen Stellen mehr als f, nie auf einem Abschnitt.
    if (kind === 'nonnegative' || kind === 'unit') return null;
    // Si und Ei sind weit draußen teuer; exakt bekannt sind ihre Nullstellen dort nur, wenn sie es
    // auch in der Nähe sind.
    const isHopeless = hasSpecialFunction(term) && exactZerosIn(term, NEARBY) === null;
    const points = isHopeless ? null : exactZerosIn(term, EVERYWHERE);
    if (points !== null) return { points, isPeriodic: false };
    const period = periodOf(term);
    if (period === null) return null;
    const isRepeating = [derivative, ...conditions.map((condition) => condition.term)].every(
        (part) => part.isConstant || hasPeriod(part, period),
    );
    if (!isRepeating) return null;
    const { value: length } = zeroAt(period);
    const inside = exactZerosIn(term, { from: 0, to: length });
    return inside === null
        ? null
        : {
              // Das Ende der Periode ist wieder ihr Anfang.
              points: inside.filter((point) => zeroAt(point).value < length * (1 - 1e-12)),
              isPeriodic: true,
          };
}

/** Dass sich eine Steigung nicht berechnen lässt, soll die Ableitung selbst nicht verhindern. */
function slopeIfKnown(derivative: Term, conditions: readonly Condition[], position: Term): Slope {
    try {
        return slopeAt(derivative, conditions, position);
    } catch (error) {
        if (error instanceof CalculatorError) return UNKNOWN;
        throw error;
    }
}

/** Untersucht die Stellen einer Bedingung, die nur von der Formel stammt. */
function examine(
    condition: Condition,
    derivative: Term,
    conditions: readonly Condition[],
): Restrictions {
    const nothing: Restrictions = { missing: [], open: [], continued: [] };
    const undecided: Restrictions = { ...nothing, open: [condition] };
    const places = placesOf(condition, derivative, conditions);
    if (places === null) return undecided;
    const { isPeriodic } = places;
    const examined = places.points.flatMap((point): { point: Term; slope: Slope }[] => {
        const isDefined = isDefinedAt(conditions, zeroAt(point));
        if (isDefined === false) return [];
        const slope = isDefined === null ? UNKNOWN : slopeIfKnown(derivative, conditions, point);
        return [{ point, slope }];
    });
    const values = examined.flatMap(({ point, slope }) =>
        slope.type === 'finite' ? [{ point, value: slope.value }] : [],
    );
    const without = (isMeant: (slope: Slope) => boolean): readonly Condition[] => {
        const meant = examined.filter(({ slope }) => isMeant(slope));
        // Trifft es alle Stellen, bleibt die Bedingung lesbarer, wie sie ist: x > 0 oder sin x ≠ 0.
        if (meant.length === examined.length && meant.length > 0) return [condition];
        return meant.map(({ point }) => ({ kind: 'nonzero', term: subtract(X, point) }));
    };
    const isUnknown = ({ type }: Slope): boolean => type === 'unknown';
    const isMissing = (slope: Slope): boolean => slope.type !== 'finite' && !isUnknown(slope);
    if (isPeriodic && values.length > 0 && values.length < examined.length) return undecided;
    return {
        missing: without(isMissing),
        open: without(isUnknown),
        continued: values.length === 0 ? [] : [{ condition, values, isPeriodic }],
    };
}

// --- Einzelne Punkte des Definitionsbereichs ------------------------------------------------------

/** Terme, an deren Nullstellen der Definitionsbereich enden kann, ohne sie auszuschließen */
const closedBordersOf = ({ kind, term }: Condition): readonly Term[] => {
    if (kind === 'unit') return [subtract(term, ONE), sum(term, ONE)];
    return kind === 'nonnegative' ? [term] : [];
};

/** Gemeinsame Periode aller Bedingungen; danach wiederholt sich auch der Definitionsbereich. */
function commonPeriodOf(conditions: readonly Condition[]): Term | null {
    const terms = conditions.map(({ term }) => term).filter((term) => !term.isConstant);
    const period = terms[0] === undefined ? null : periodOf(terms[0]);
    return period !== null && terms.every((term) => hasPeriod(term, period)) ? period : null;
}

const periodInterval = (period: Term): Interval => ({ from: 0, to: zeroAt(period).value });

const isIsolated = (conditions: readonly Condition[], point: Term): boolean =>
    isDefinedAt(conditions, zeroAt(point)) === true &&
    SIDES.every((side) => isDefinedBeside(conditions, point, side) === false);

/**
 * Bedingungen, die einzelne Punkte des Definitionsbereichs ausschließen: √((x − 1)²·(x − 2)) ist
 * auch bei 1 erklärt, hat dort aber keine Ableitung, selbst wenn deren Formel einen Wert liefert.
 */
function isolatedPointsOf(conditions: readonly Condition[]): readonly Condition[] {
    const borders = conditions.flatMap(closedBordersOf).filter((term) => !hasSpecialFunction(term));
    const isolatedIn = (term: Term, interval: Interval): readonly Term[] | null =>
        exactZerosIn(term, interval)?.filter((point) => isIsolated(conditions, point)) ?? null;
    const period = commonPeriodOf(conditions);
    return borders.flatMap((term): readonly Condition[] => {
        const points = isolatedIn(term, EVERYWHERE);
        if (points !== null) {
            return points.map((point) => ({ kind: 'nonzero', term: subtract(X, point) }));
        }
        if (period === null) return [];
        // Die Stellen wiederholen sich ohne Ende; nennen lassen sie sich nur durch einen Faktor.
        const interval = periodInterval(period);
        return factorsOf(term).flatMap((factor): readonly Condition[] => {
            const [base] = splitPower(factor);
            const zeros = base.isConstant ? [] : (exactZerosIn(base, interval) ?? []);
            const isMeant = zeros.length > 0 && zeros.every((at) => isIsolated(conditions, at));
            return isMeant ? [{ kind: 'nonzero', term: base }] : [];
        });
    });
}

const hasOnlyPoints = ({ parts }: Domain): boolean =>
    parts.length > 0 && parts.every(({ from, to }) => from === to);

/** Ob Bedingungen mit gemeinsamer Periode in dieser nur einzelne Stellen zulassen */
function isScatteredInPeriod(conditions: readonly Condition[]): boolean {
    const period = commonPeriodOf(conditions);
    if (period === null) return false;
    const inPeriod = withBudget(
        EXAMINATION_STEPS,
        () => searchQuietly(() => domainIn(conditions, periodInterval(period))),
        () => null,
    );
    return inPeriod?.isComplete === true && hasOnlyPoints(inPeriod);
}

/**
 * Ob f überhaupt nur an einzelnen Stellen erklärt ist wie √x + √(−x) oder √(cos(x) − 1). Bei
 * √(cos(x) − 1) + √x lässt schon die periodische Bedingung kein Intervall übrig.
 */
export function isScattered(conditions: readonly Condition[], domain: Domain | null): boolean {
    if (domain?.isComplete === true) return hasOnlyPoints(domain);
    if (domain?.parts.some(({ from, to }) => from < to) === true) return false;
    const periodic = conditions.filter(({ term }) => !term.isConstant && periodOf(term) !== null);
    return (
        isScatteredInPeriod(periodic) ||
        periodic.some((condition) => isScatteredInPeriod([condition]))
    );
}

/**
 * Ob die Bedingung überall gilt, wo die bekannten gelten: Aus (x − 1)²·(x − 3) ≥ 0 und x ≠ 1 folgt
 * x ≥ 3. Die Bereiche sind dann gleich.
 */
function isRedundant(condition: Condition, known: readonly Condition[]): boolean {
    if (condition.kind !== 'nonnegative' && condition.kind !== 'unit') return false;
    const [without, within] = [known, [...known, condition]].map((conditions) =>
        searchQuietly(() => domainIn(conditions, EVERYWHERE)),
    );
    if (without?.isComplete !== true || within?.isComplete !== true) return false;
    return (
        without.parts.length === within.parts.length &&
        without.parts.every(({ from, to }, index) => {
            const other = within.parts[index];
            return from === other?.from && to === other.to;
        })
    );
}

/**
 * Wo es die letzte der Ableitungen gibt. `derivatives` beginnt mit f; jede weitere kann nur dort
 * existieren, wo es die vorige tut: |x|″ ist deshalb bei 0 nicht erklärt, obwohl die Formel 0 lautet.
 */
export function restrictionsOf(
    derivatives: readonly Term[],
    conditions: readonly Condition[],
): Restrictions {
    const isolated = withBudget(
        EXAMINATION_STEPS,
        () => isolatedPointsOf(conditions),
        () => [],
    );
    let [missing, open, continued]: [
        readonly Condition[],
        readonly Condition[],
        readonly Continuation[],
    ] = [isolated, [], []];
    for (const derivative of derivatives.slice(1)) {
        const known = [...conditions, ...missing, ...open];
        const additional = newConditions(conditionsOf(derivative), known);
        const examined = withBudget(
            EXAMINATION_STEPS,
            () =>
                additional
                    .filter((condition) => !isRedundant(condition, known))
                    .map((condition) => examine(condition, derivative, conditions)),
            () =>
                additional.map((condition) => ({ missing: [], open: [condition], continued: [] })),
        );
        missing = [...missing, ...examined.flatMap((part) => part.missing)];
        open = [...open, ...examined.flatMap((part) => part.open)];
        continued = examined.flatMap((part) => part.continued);
    }
    return { missing, open, continued };
}
