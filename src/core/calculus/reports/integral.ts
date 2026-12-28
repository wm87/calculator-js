import { withBudget } from '../../budget.ts';
import { CalculatorError } from '../../errors.ts';
import { formatRational, roundToward } from '../../exact/decimal.ts';
import { fromDecimal, fromNumber } from '../../exact/rational.ts';
import { conditionsOf, newConditions } from '../conditions.ts';
import {
    integrateBetween,
    type Area,
    type DefiniteResult,
    type DefiniteValue,
    type ImproperPoint,
} from '../definite.ts';
import type { Step } from '../differentiate.ts';
import type { Range } from '../enclosure.ts';
import { findGap, isDefinedAt, isDefinedBeside } from '../existence.ts';
import { findAntiderivative, type Antiderivative } from '../integrate.ts';
import {
    operator,
    row,
    superscript,
    symbol,
    text,
    toText,
    writeAsFactor,
    writeFormatted,
    writeTerm,
    type Notation,
} from '../notation.ts';
import {
    parseBound,
    parseFunction,
    type Bound,
    type Condition,
    type ParsedFunction,
} from '../parse.ts';
import { certainSign } from '../precise.ts';
import { costOf } from '../simplify.ts';
import { number, subtract, X, type Term } from '../term.ts';
import { fromTerm, insert, type Value } from '../value.ts';
import type { Interval } from '../zeros.ts';
import {
    applied,
    DISPLAY_DIGITS,
    equals,
    isReadable,
    withinReport,
    writeApproach,
    writeDecimal,
    writeInfinity,
    writePlace,
    writeResult,
    writeValue,
    type CalculusReport,
    type Fact,
} from './report.ts';

/** Bestimmte Integrale: exakt, genähert, uneigentlich oder divergent */

const writeBound = (bound: Bound): Notation =>
    typeof bound === 'string' ? writeInfinity(bound === '∞' ? 1 : -1) : writeTerm(bound);

function writeBehaviour({ location, leading }: ImproperPoint): Notation {
    if (location.type === 'numeric') {
        return row(text('Pol bei '), writeTerm(X), operator(' ≈ '), writeDecimal(location.value));
    }
    return leading === null
        ? row(text('für '), writeApproach(location))
        : row(
              applied('f'),
              operator(' ~ '),
              writeTerm(leading),
              text(' für '),
              writeApproach(location),
          );
}

const ENCLOSURE_DIGITS = 16;

/** Schranke mit allen Ziffern, nach außen gerundet */
function writeOutward(bound: number, direction: -1 | 1): Notation {
    const rounded = roundToward(fromNumber(bound), ENCLOSURE_DIGITS, direction);
    return writeFormatted(formatRational(rounded, ENCLOSURE_DIGITS));
}

function enclosureFact({ low, high }: Range): Fact {
    const content = row(
        writeOutward(low, -1),
        operator(' ≤ '),
        symbol('I'),
        operator(' ≤ '),
        writeOutward(high, 1),
    );
    return { label: 'Bewiesene Einschließung', content, tone: 'proof' };
}

/** So viel weiter als der Wert groß ist darf seine Einschließung sein; danach sagt sie nichts mehr. */
const TELLING = 1000;

/** Neben 1,26 wäre 0 ≤ I ≤ 2·10¹²⁶ zwar bewiesen, aber ohne Aussage. Eine Null hat keinen Maßstab. */
const isTelling = ({ low, high }: Range, value: number): boolean =>
    low < high && (value === 0 || !(high - low > TELLING * Math.abs(value)));

/** ln|sin(x)| hat bis 600 fast vierhundert Ränder; so viele liest niemand. */
const MAX_IMPROPER_FACTS = 6;

function improperFacts(points: readonly ImproperPoint[]): Fact[] {
    const facts = points.slice(0, MAX_IMPROPER_FACTS).map((point): Fact => ({
        label: 'Uneigentlich, konvergiert',
        content: writeBehaviour(point),
        tone: point.leading === null ? 'neutral' : 'proof',
    }));
    const hidden = points.length - facts.length;
    if (hidden === 0) return facts;
    const others = hidden === 1 ? 'einem weiteren Rand' : `${hidden} weiteren Rändern`;
    const content = text(`ebenso an ${others} zwischen den Grenzen`);
    return [...facts, { label: 'Uneigentlich, konvergiert', content, tone: 'neutral' }];
}

const unconfirmed = (value: number): Notation =>
    text(
        `Diesen Wert belegt nur die Stammfunktion. ${
            Number.isFinite(value)
                ? 'Eine zweite, numerische Rechnung war hier nicht genau genug.'
                : 'Für eine zweite, numerische Rechnung ist er zu groß.'
        }`,
    );

/** Eine Summe über viele Abschnitte wird schnell länger, als sie nützt. */
const MAX_AREA_COST = 40;

const writeArea = ({ exact, value, error }: Area): Notation =>
    exact === null || costOf(exact) > MAX_AREA_COST
        ? row(operator('≈ '), writeDecimal(value, digitsWithin(value, error)))
        : writeValue(exact);

function valueFacts(result: DefiniteValue): Fact[] {
    const { exact, value, enclosure, error, improper, area, isConfirmed } = result;
    const facts: Fact[] = [];
    if (enclosure !== null && isTelling(enclosure, value)) facts.push(enclosureFact(enclosure));
    if (exact === null) {
        facts.push({
            label: 'Exakter Wert',
            content: text('keine geschlossene Form gefunden'),
            tone: 'neutral',
        });
    } else if (!isConfirmed) {
        facts.push({ label: 'Kontrolle', content: unconfirmed(value), tone: 'warning' });
    }
    if (error !== null) {
        facts.push({
            label: 'Geschätzter Fehler',
            content: row(operator('± '), writeDecimal(error, 2)),
            tone: 'neutral',
        });
    }
    facts.push(...improperFacts(improper));
    if (area !== null) {
        facts.push({
            label: 'Fläche zwischen Graph und x-Achse',
            content: writeArea(area),
            tone: 'neutral',
        });
    }
    return facts;
}

/** [F(x)] mit den Grenzen; an jeder Sprungstelle s von F geht es bei s⁻ zu Ende und bei s⁺ weiter. */
function writeEvaluation(
    antiderivative: Term,
    lower: Bound,
    upper: Bound,
    { jumps }: DefiniteValue,
): Notation {
    const isForward = numericBound(lower) < numericBound(upper);
    // Als Zeile gesetzt steht s⁻ auch in der Textform eindeutig unter der Klammer.
    const approach = (point: Term, isBelow: boolean): Notation =>
        row(superscript(writeAsFactor(point), operator(isBelow ? '−' : '+')));
    const stops = [
        { end: writeBound(lower), start: writeBound(lower) },
        ...jumps.map((jump) => ({
            end: approach(jump, isForward),
            start: approach(jump, !isForward),
        })),
        { end: writeBound(upper), start: writeBound(upper) },
    ];
    const base: Notation = { type: 'fenced', kind: 'square', body: writeTerm(antiderivative) };
    return row(
        ...stops.slice(1).flatMap(({ end }, index): Notation[] => {
            const start = stops[index]?.start ?? end;
            const part: Notation = { type: 'script', base, subscript: start, superscript: end };
            return index === 0 ? [part] : [operator(' + '), part];
        }),
    );
}

const isTerm = (bound: Bound): bound is Term => typeof bound !== 'string';

/** Rechenweg eines exakten Werts: die Stammfunktion und zum Schluss die Grenzen */
function evaluationSteps(
    integral: Notation,
    antiderivative: Antiderivative,
    [lower, upper]: readonly [Bound, Bound],
    result: DefiniteValue & { readonly exact: Term },
): readonly Step[] {
    const { exact } = result;
    const value = isReadable(exact) ? [operator(' = '), writeTerm(exact)] : writeResult(exact);
    if (isTerm(lower) && isTerm(upper) && certainSign(subtract(lower, upper)) === 0) {
        return [{ rule: 'Gleiche Grenzen', formula: row(integral, ...value) }];
    }
    const { term, steps } = antiderivative;
    const isLimit = [lower, upper].some((bound) => isTerm(bound) && insert(term, bound) === null);
    return [
        ...steps,
        {
            rule: `Hauptsatz: Grenzen einsetzen${isLimit ? ', wo F nicht definiert ist, als Grenzwert' : ''}`,
            formula: equals(integral, writeEvaluation(term, lower, upper, result), ...value),
        },
    ];
}

const numericBound = (bound: Bound): number =>
    bound === '∞' ? Infinity : bound === '-∞' ? -Infinity : fromTerm(bound).value;

/** Mit weniger Ziffern verschiebt schon das Runden den Wert spürbar. */
const FEW_DIGITS = 3;

/**
 * Es werden nur so viele Stellen gezeigt, wie Fehlerschätzung oder Einschließung zulassen. Bei
 * wenigen muss die gezeigte Zahl aber noch in diesem Bereich liegen: Aus 365 ± 5 darf nicht 400
 * werden.
 */
function digitsWithin(value: number, error: number): number {
    if (error === 0) return DISPLAY_DIGITS;
    let digits = Math.max(1, Math.floor(Math.log10(Math.abs(value) / error)));
    const isOutside = (): boolean => Math.abs(Number(value.toPrecision(digits)) - value) > error;
    while (digits < FEW_DIGITS && isOutside()) digits += 1;
    return Math.min(DISPLAY_DIGITS, digits);
}

function reliableDigits({ value, error, enclosure }: DefiniteValue): number {
    const radius = enclosure === null ? 0 : 0.5 * (enclosure.high - enclosure.low);
    return digitsWithin(value, error ?? radius);
}

/** Übliche Integrale brauchen unter 50 000; mehr verlangen nur Schwingungen wie bei cos(e^x). */
const INTEGRAL_STEPS = 600_000;

/**
 * Stelle zwischen den Grenzen, an der nur die Eingabe nicht definiert ist: √x·√x ist zu x
 * vereinfacht, und der Integrand verrät nicht mehr, dass x ≥ 0 sein muss. Einzelne Stellen wie 0
 * bei x²/x ändern das Integral nicht.
 */
function findLostGap(
    { term, conditions }: ParsedFunction,
    lower: Bound,
    upper: Bound,
): number | null {
    const lost = newConditions(conditions, conditionsOf(term));
    const [a, b] = [numericBound(lower), numericBound(upper)];
    if (a !== b) return findGap(lost, { from: Math.min(a, b), to: Math.max(a, b) });
    const isOutside =
        isTerm(lower) &&
        (['below', 'above'] as const).every((side) => isDefinedBeside(lost, lower, side) === false);
    return isOutside ? a : null;
}

/** Die Stammfunktion und, falls der Hauptsatz das Intervall teilt, ihre Sprungstellen */
function antiderivativeInUse(antiderivative: Antiderivative, { jumps }: DefiniteValue): Fact[] {
    const facts: Fact[] = [
        {
            label: 'Stammfunktion',
            content: equals(applied('F'), writeTerm(antiderivative.term)),
            tone: 'neutral',
        },
    ];
    const [first, ...others] = jumps;
    if (first === undefined) return facts;
    const count = others.length;
    const rest = count === 1 ? 'einer weiteren Stelle' : `${count} weiteren Stellen`;
    const content = row(
        text('F springt bei '),
        writePlace(first),
        text(
            `${count === 0 ? '' : ` und an ${rest}`}. Der Hauptsatz gilt nur für jedes Teilintervall.`,
        ),
    );
    return [...facts, { label: 'Achtung', content, tone: 'warning' }];
}

export const reportIntegral = (
    source: string,
    from: string,
    to: string,
    ans: Value | null,
): CalculusReport =>
    withinReport([source, from, to], ans, () =>
        describeIntegral(
            parseFunction(source, ans),
            parseBound(from, 'Die untere Grenze', ans),
            parseBound(to, 'Die obere Grenze', ans),
        ),
    );

/**
 * Die Stelle mit so wenigen Ziffern wie möglich, solange f auch dort beweisbar nicht definiert ist;
 * `null`, wenn sich so keine nennen lässt, etwa weil die Lücke erst im Unendlichen auffiel
 */
function writeGap(
    conditions: readonly Condition[],
    at: number,
    { from, to }: Interval,
): Notation | null {
    for (let digits = 4; digits <= 17; digits += 1) {
        const value = Number(at.toPrecision(digits));
        if (!Number.isFinite(value)) continue;
        // Geprüft wird die Dezimalzahl, die dasteht: Als Gleitkommazahl liegt 1.1 knapp über 11/10.
        const exact = number(fromDecimal(value));
        const isInside = value >= from && value <= to;
        if (isInside && isDefinedAt(conditions, { value, exact }) === false) {
            return writeDecimal(value, digits);
        }
    }
    return null;
}

/**
 * Fehler für ein Integral über eine Lücke im Definitionsbereich. Die Einschließung meldet nur, dass
 * es zwischen den Grenzen eine gibt; ihre Lage verraten dann die Bedingungen.
 */
function undefinedBetween(
    { conditions }: ParsedFunction,
    interval: Interval,
    at: number,
): CalculatorError {
    const writeOther = (): Notation | null => {
        const gap = findGap(conditions, interval);
        return gap === null ? null : writeGap(conditions, gap, interval);
    };
    const written = writeGap(conditions, at, interval) ?? writeOther();
    const example = written === null ? '' : `, zum Beispiel nicht bei x = ${toText(written)}`;
    return new CalculatorError(
        'domain',
        `f ist zwischen den Grenzen nicht überall definiert${example}`,
    );
}

/** Aufgabe eines bestimmten Integrals, so wie sie in jedem Ergebnis steht */
interface Task {
    readonly integral: Notation;
    readonly lower: Bound;
    readonly upper: Bound;
    readonly antiderivative: Antiderivative | null;
}

type Outcome = Omit<CalculusReport, 'graph' | 'title'>;
type ResultOf<T extends DefiniteResult['type']> = Extract<DefiniteResult, { readonly type: T }>;

function describeImprecise(
    { integral }: Task,
    { improper, enclosure }: ResultOf<'imprecise'>,
): Outcome {
    const outcome = improper.length > 0 ? 'konvergiert' : 'existiert';
    return {
        result: row(integral, text(` ${outcome}`)),
        summary: text(outcome),
        facts: [
            { label: 'Wert', content: text('nicht genau genug berechenbar'), tone: 'warning' },
            ...(enclosure === null ? [] : [enclosureFact(enclosure)]),
            ...improperFacts(improper),
        ],
        steps: [],
        value: null,
    };
}

function describeDivergence(
    { integral, antiderivative }: Task,
    { point, sign, principalValue }: ResultOf<'divergent'>,
): Outcome {
    const infinite =
        sign === null
            ? text('divergent')
            : row(operator(sign > 0 ? '+' : '−'), symbol('∞'), text('  (divergent)'));
    const principal: Fact[] =
        principalValue === null
            ? []
            : [
                  {
                      label: 'Cauchy-Hauptwert',
                      content: writeValue(principalValue),
                      tone: 'neutral',
                  },
              ];
    return {
        result: equals(integral, infinite),
        summary: row(operator(' = '), infinite),
        facts: [
            { label: 'Divergent, denn', content: writeBehaviour(point), tone: 'proof' },
            ...principal,
        ],
        steps: antiderivative?.steps ?? [],
        value: null,
    };
}

/** Exakter Wert mit Näherung; von S(394/√π) − S(391/√π) kennt die Quadratur mehr Ziffern. */
function writeOutcome(result: DefiniteValue): readonly Notation[] {
    const { exact, value } = result;
    // Auch bei cos(10^9000) steht beide Male NaN.
    if (exact !== null && Object.is(fromTerm(exact).value, value)) return writeResult(exact);
    const decimal = [operator(' ≈ '), writeDecimal(value, reliableDigits(result))];
    const isShown = exact !== null && isReadable(exact);
    return isShown ? [operator(' = '), writeTerm(exact), ...decimal] : decimal;
}

function describeValue(
    { integral, lower, upper, antiderivative }: Task,
    result: DefiniteValue,
): Outcome {
    const { exact, value } = result;
    const written = writeOutcome(result);
    return {
        result: row(integral, ...written),
        summary: row(...written),
        facts: [
            ...(antiderivative === null ? [] : antiderivativeInUse(antiderivative, result)),
            ...valueFacts(result),
        ],
        steps:
            exact === null || antiderivative === null
                ? []
                : evaluationSteps(integral, antiderivative, [lower, upper], { ...result, exact }),
        value: { value, exact },
    };
}

function describeOutcome(
    task: Task,
    result: Exclude<DefiniteResult, ResultOf<'undefined'>>,
): Outcome {
    switch (result.type) {
        case 'undecided':
            throw new CalculatorError(
                'domain',
                'Ob dieses Integral konvergiert, lässt sich mit den vorhandenen Verfahren nicht entscheiden',
            );
        case 'imprecise':
            return describeImprecise(task, result);
        case 'divergent':
            return describeDivergence(task, result);
        case 'value':
            return describeValue(task, result);
    }
}

function describeIntegral(parsed: ParsedFunction, lower: Bound, upper: Bound): CalculusReport {
    const { term, conditions } = parsed;
    const [a, b] = [numericBound(lower), numericBound(upper)];
    const interval = { from: Math.min(a, b), to: Math.max(a, b) };
    const gap = findLostGap(parsed, lower, upper);
    if (gap !== null) throw undefinedBetween(parsed, interval, gap);
    const found = findAntiderivative(term);
    const antiderivative = found.type === 'found' ? found.antiderivative : null;
    const result = withBudget(
        INTEGRAL_STEPS,
        () => integrateBetween(term, lower, upper, antiderivative?.term ?? null),
        () => {
            throw new CalculatorError(
                'undecided',
                'Dieses Integral braucht zu viele Rechenschritte',
            );
        },
    );
    if (result.type === 'undefined') throw undefinedBetween(parsed, interval, result.at);

    const integral = row(
        { type: 'integral', from: writeBound(lower), to: writeBound(upper) },
        writeAsFactor(term),
        operator(' d'),
        writeTerm(X),
    );
    return {
        title: '∫ₐᵇ',
        ...describeOutcome({ integral, lower, upper, antiderivative }, result),
        graph: {
            curves: [{ label: 'f', term, conditions, role: 'main' }],
            subject: { type: 'area', ...interval },
        },
    };
}
