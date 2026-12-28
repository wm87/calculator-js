import { withBudget } from '../../budget.ts';
import { CalculatorError } from '../../errors.ts';
import { isExactWith } from '../../exact/decimal.ts';
import { mentionsAns } from '../../expression/ans.ts';
import { formatNumber } from '../../number-format.ts';
import type { Location } from '../asymptotics.ts';
import { writeConditions } from '../conditions.ts';
import type { Step } from '../differentiate.ts';
import { domainOf, type Domain } from '../existence.ts';
import {
    operator,
    parentheses,
    row,
    superscript,
    symbol,
    text,
    toText,
    writeAsFactor,
    writeFormatted,
    writeRational,
    writeTerm,
    type Notation,
} from '../notation.ts';
import type { Condition, ParsedFunction } from '../parse.ts';
import { preciseDecimal } from '../precise.ts';
import { withRoundedAns } from '../rounded-report.ts';
import { gatherHighPowers } from '../high-powers.ts';
import { costOf } from '../simplify.ts';
import { isNumber, subtermsOf, X, type Term } from '../term.ts';
import { describeUnwritable, fromTerm, type Value } from '../value.ts';

/** Aufbau eines Berichts und die Schreibweisen, die alle Aufgaben teilen */

/** Zusatzangabe unter dem Ergebnis */
export interface Fact {
    readonly label: string;
    readonly content: Notation;
    /** `proof` kennzeichnet bewiesene Aussagen, `warning` Einschränkungen. */
    readonly tone: 'neutral' | 'proof' | 'warning';
}

export interface Curve {
    readonly label: string;
    readonly term: Term;
    /** Bedingungen der Eingabe; nach dem Vereinfachen sieht man sie dem Term nicht mehr an. */
    readonly conditions: readonly Condition[];
    readonly role: 'main' | 'secondary';
}

/** Worum es in der Aufgabe geht; danach richtet sich der Ausschnitt des Graphen. */
export type Subject =
    /** Definitionsbereich von f; `null`, wenn er offen blieb */
    | { readonly type: 'function'; readonly domain: Domain | null }
    /** Fläche unter der ersten Kurve; die Grenzen dürfen unendlich sein. */
    | { readonly type: 'area'; readonly from: number; readonly to: number }
    | {
          readonly type: 'tangent';
          readonly x: number;
          readonly y: number;
          /** Senkrechte Tangente; sie ist kein Graph einer Funktion und steht nicht in `curves`. */
          readonly isVertical: boolean;
      };

export interface Graph {
    readonly curves: readonly Curve[];
    readonly subject: Subject;
}

export interface CalculusReport {
    /** Kurzbezeichnung für den Verlauf, etwa `f′` oder `∫` */
    readonly title: string;
    readonly result: Notation;
    /** Ergebnis ohne die Aufgabe davor, für den Verlauf; das Zeichen = oder ≈ gehört dazu. */
    readonly summary: Notation;
    readonly facts: readonly Fact[];
    readonly steps: readonly Step[];
    readonly graph: Graph;
    /** Zahlenwert zum Weiterrechnen */
    readonly value: Value | null;
}

export const PRIMES = ['', '′', '″', '‴'] as const;
export type DerivativeOrder = 1 | 2 | 3;

export const DISPLAY_DIGITS = 12;
/** Rechenschritte für alles, was in einem Bericht steht */
const REPORT_STEPS = 2_500_000;
/** Rechenschritte für alle Ableitungen eines Terms */
export const DERIVATIVE_STEPS = 500_000;
/** Aus einem noch längeren Term entsteht keine lesbare Ableitung mehr. */
export const MAX_DERIVED_COST = 3000;
/** So weit wird nach Sprungstellen der Stammfunktion gesucht. */
export const INSPECTED = { from: -10, to: 10 };
/** Knicke gibt es nur wenige, sie dürfen auch weit draußen liegen. */
export const WIDE = { from: -1e4, to: 1e4 };

export const equals = (left: Notation, ...right: readonly Notation[]): Notation =>
    row(left, operator(' = '), ...right);

/** `f′(x)` oder `f′(2)` */
export function applied(name: string, argument: Term = X): Notation {
    return row(symbol(name), parentheses(writeTerm(argument)));
}

export const writeDecimal = (value: number, digits = DISPLAY_DIGITS): Notation =>
    writeFormatted(formatNumber(value, digits));

/** Näherung eines exakten Werts, auch jenseits der Gleitkommazahlen; `null` ohne sichere Ziffern */
export function writeApproximation(exact: Term, digits = DISPLAY_DIGITS): Notation | null {
    const decimal = preciseDecimal(exact, digits);
    if (decimal !== null) return writeRational(decimal, digits);
    const { value } = fromTerm(exact);
    return Number.isFinite(value) ? writeDecimal(value, digits) : null;
}

/**
 * Brüche und ganze Zahlen mit Hunderten von Ziffern liest niemand; dann genügt die Näherung. Aus
 * 1,01^3650 wird beim Schreiben wieder eine Potenz.
 */
const MAX_WRITTEN_LENGTH = 60;
export const isReadable = (exact: Term): boolean =>
    subtermsOf(exact).every(
        (part) => !isNumber(part) || costOf(gatherHighPowers(part)) <= MAX_WRITTEN_LENGTH,
    );

/**
 * `= 1/3 ≈ 0.333333333333`, aber `= 1/2 = 0.5`; ganze Zahlen brauchen keine Dezimalzahl. Ist der
 * Term nicht lesbar und keine Ziffer sicher, sagt ein Wort, woran es liegt.
 */
export function writeResult(exact: Term): Notation[] {
    const isShown = isReadable(exact);
    const isWhole = isNumber(exact) && exact.value.d === 1n;
    const approximation = isWhole && isShown ? null : writeApproximation(exact);
    const isExact = isNumber(exact) && isExactWith(exact.value, DISPLAY_DIGITS);
    const written = isShown ? writeTerm(exact) : null;
    // Eine lange Zahl aus einem gerundeten ANS steht schon als Dezimalzahl da.
    const isRepeated =
        written !== null && approximation !== null && toText(written) === toText(approximation);
    if (isRepeated) return [operator(' ≈ '), written];
    if (written === null && approximation === null) {
        return [text(` ${describeUnwritable(fromTerm(exact))}`)];
    }
    return [
        ...(written === null ? [] : [operator(' = '), written]),
        ...(approximation === null ? [] : [operator(isExact ? ' = ' : ' ≈ '), approximation]),
    ];
}

/** Dasselbe für sich allein: `1/3 ≈ 0.333333333333`, `≈ 1.41421356237` oder `zu groß` */
export function writeValue(exact: Term): Notation {
    const [relation, ...value] = writeResult(exact);
    if (relation?.type === 'text') return text(relation.text.trim());
    const isEquality = relation?.type === 'operator' && relation.symbol === ' = ';
    return row(...(isEquality ? [] : [operator('≈ ')]), ...value);
}

export function domainFacts(conditions: readonly Condition[]): Fact[] {
    const content = writeConditions(conditions);
    return content === null ? [] : [{ label: 'Definiert für', content, tone: 'neutral' }];
}

/** Definitionsbereich von f; ohne ein einziges Stück gibt es nichts abzuleiten. */
export function requireDomain({ conditions }: ParsedFunction): Domain | null {
    const domain = domainOf(conditions);
    if (domain?.isComplete === true && domain.parts.length === 0) {
        throw new CalculatorError('domain', 'f ist für kein reelles x definiert');
    }
    return domain;
}

/**
 * In einem gemeinsamen Budget sucht kein Teil des Berichts noch einmal, was ein anderer schon fand.
 * `sources` sind die Eingaben; nennt eine davon ein gerundetes ANS, weist der Bericht darauf hin.
 */
export function withinReport(
    sources: readonly string[],
    ans: Value | null,
    compute: () => CalculusReport,
): CalculusReport {
    // Manche Schritte schreiben ihre Formel erst beim Lesen; das zählt noch zu diesem Bericht.
    const complete = (): CalculusReport => {
        const report = compute();
        return { ...report, steps: report.steps.map(({ rule, formula }) => ({ rule, formula })) };
    };
    const describe = (): CalculusReport =>
        withBudget(REPORT_STEPS, complete, () => {
            throw new CalculatorError('undecided', 'Diese Aufgabe braucht zu viele Rechenschritte');
        });
    const isRounded = ans?.exact === null && sources.some(mentionsAns);
    return isRounded ? withRoundedAns(ans.value, describe) : describe();
}

export const WHERE_CONTINUED = ' als Grenzwert, denn dort ist die Formel nicht definiert';

/** `x = 2` */
export const writePlace = (x0: Term): Notation => equals(writeTerm(X), writeTerm(x0));

export const writeInfinity = (sign: -1 | 1): Notation =>
    sign > 0 ? symbol('∞') : row(operator('−'), symbol('∞'));

export function writeApproach(location: Location): Notation {
    if (location.type === 'infinity') {
        return row(writeTerm(X), operator(' → '), writeInfinity(location.sign));
    }
    const { point, side } = location;
    return row(
        writeTerm(X),
        operator(' → '),
        superscript(writeAsFactor(point), operator(side === 'above' ? '+' : '−')),
    );
}

/** Ohne ein einziges Intervall im Definitionsbereich gibt es weder Ableitung noch Stammfunktion. */
export function describeScattered(
    title: string,
    outcome: string,
    { term, conditions }: ParsedFunction,
    domain: Domain | null,
): CalculusReport {
    return {
        title,
        result: text(outcome),
        summary: text(outcome),
        facts: [
            { label: 'Funktion', content: equals(applied('f'), writeTerm(term)), tone: 'neutral' },
            {
                label: 'Grund',
                content: text('f ist nur an einzelnen Stellen definiert, auf keinem Intervall'),
                tone: 'warning',
            },
            ...domainFacts(conditions),
        ],
        steps: [],
        graph: {
            curves: [{ label: 'f', term, conditions, role: 'main' }],
            subject: { type: 'function', domain },
        },
        value: null,
    };
}
