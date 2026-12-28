import {
    isSameFormula,
    numeral,
    operator,
    row,
    superscript,
    text,
    toText,
    writeFormatted,
    writeTerm,
    type Notation,
} from '../calculus/notation.ts';
import { preciseDecimal } from '../calculus/precise.ts';
import { costOf } from '../calculus/simplify.ts';
import {
    isNumber,
    product,
    quotient,
    subtermsOf,
    type PowerTerm,
    type Term,
} from '../calculus/term.ts';
import { describeUnwritable } from '../calculus/value.ts';
import { decimalExponent, displayRational, formatRational, isExactWith } from '../exact/decimal.ts';
import { factorize, MAX_FACTORED } from '../exact/factorization.ts';
import {
    absolute,
    add,
    fromNumber,
    multiply,
    negate,
    rational,
    SMALLEST_NORMAL,
    type Rational,
} from '../exact/rational.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import type { Expression } from '../expression/parser.ts';
import { formatNumber } from '../number-format.ts';
import { expand } from '../radix/positional.ts';
import { writeInUnit } from './angles.ts';
import { floorOf, tidy } from './exact.ts';
import { productOf, UNIT_ANGLE, type Evaluation } from './formula.ts';
import { writeExpression } from './write.ts';

export interface Presentation {
    readonly main: Notation;
    /** Dezimalwert, wenn das Ergebnis exakt als Bruch oder Wurzel dasteht */
    readonly approximation: Notation | null;
    /** Zum Weiterrechnen in der Eingabezeile; leer, wenn `main` den Wert nur in Worten beschreibt */
    readonly plain: string;
}

export interface Detail {
    readonly label: string;
    readonly content: Notation;
}

const DIGITS = 12;
/** Ganze Zahlen bis zu dieser Länge stehen vollständig da. */
const MAX_WHOLE_LENGTH = 30;
const MAX_FRACTION_LENGTH = 18;
const MAX_EXACT_COST = 16;
/** Was länger ist, machte den Verlauf eingesetzt unlesbar. */
export const MAX_INSERTED_LENGTH = 40;
/** So viele Ziffern irrationaler Werte zeigen die Details. */
const IRRATIONAL_DIGITS = 15;

function isShortFraction({ n, d }: Rational): boolean {
    return `${absolute(n)}${d}`.length <= MAX_FRACTION_LENGTH;
}

const isAlgebraic = ({ type }: Term): boolean => type !== 'function';

/** 1.0001^10000 ist ein Bruch wie 1.01^100, nur zu lang; auch davon zählt der Dezimalwert. */
const isLongFraction = ({ base, exponent }: PowerTerm): boolean =>
    isNumber(base) && isNumber(exponent) && exponent.value.d === 1n;

/** Wurzeln, π, e und ln(5) sind lesbar, sin(0.3) bleibt besser eine Dezimalzahl. */
function isClosedForm(term: Term, maximum: number): boolean {
    return (
        costOf(term) <= maximum &&
        subtermsOf(term).every((part) => {
            if (part.type === 'power') {
                const isRoot = isNumber(part.exponent) && !isLongFraction(part);
                return isRoot && subtermsOf(part.base).every(isAlgebraic);
            }
            return part.type !== 'function' || (part.name === 'ln' && isNumber(part.argument));
        })
    );
}

function presentRational(value: Rational, count: number): Presentation {
    const isWhole = value.d === 1n && String(absolute(value.n)).length <= MAX_WHOLE_LENGTH;
    if (isWhole) {
        const digits = String(value.n);
        return { main: writeFormatted(digits), approximation: null, plain: digits };
    }
    const plain = formatRational(value, count);
    const decimal = writeFormatted(plain);
    if (isExactWith(value, count)) return { main: decimal, approximation: null, plain };
    if (value.d !== 1n && isShortFraction(value)) {
        return { main: writeTermOf(value), approximation: decimal, plain };
    }
    return { main: row(operator('≈ '), decimal), approximation: null, plain };
}

const writeTermOf = (value: Rational): Notation => {
    const fraction: Notation = {
        type: 'fraction',
        numerator: numeral(absolute(value.n)),
        denominator: numeral(value.d),
    };
    return value.n < 0n ? row(operator('−'), fraction) : fraction;
};

/**
 * So viele garantierte Ziffern, auch jenseits der Gleitkommazahlen. Aus der Gleitkommazahl selbst
 * wären sie zum zweiten Mal gerundet; `null`, wenn nur sie bekannt ist.
 */
function digitsOf({ exact, formula }: Evaluation, count: number): Rational | null {
    const source = exact ?? formula;
    return source === undefined ? null : preciseDecimal(source, count);
}

/** Ob schon die Gleitkommazahl zwölf Ziffern trägt; über mehr entscheidet nur die Formel. */
const carriesDigits = (value: number): boolean => value === 0 || Math.abs(value) >= SMALLEST_NORMAL;

/** Schreibweise für die Eingabezeile */
const toInput = (notation: Notation): string => toText(notation).replaceAll('−', '-');

/** Zu e^(e^20) gibt es keine Ziffern. Dann steht der Term selbst da oder, wenn er zu lang ist, warum. */
function presentWithoutDigits({ value, exact }: Evaluation): Presentation {
    const term = exact === null ? null : writeTerm(exact);
    if (term !== null && toText(term).length <= MAX_INSERTED_LENGTH) {
        return { main: term, approximation: null, plain: toInput(term) };
    }
    return { main: text(describeUnwritable({ value })), approximation: null, plain: '' };
}

/** Wie das Ergebnis gezeigt wird: endliche Dezimalzahl, sonst Bruch oder Wurzel mit Näherung */
export function present(
    result: Evaluation,
    maximumCost = MAX_EXACT_COST,
    count = DIGITS,
): Presentation {
    const { value, exact } = result;
    if (exact !== null && isNumber(exact)) return presentRational(exact.value, count);
    const isEnough = exact === null && count <= DIGITS && carriesDigits(value);
    const digits = isEnough ? null : digitsOf(result, count);
    if (digits === null && !Number.isFinite(value)) return presentWithoutDigits(result);
    const plain = digits === null ? formatNumber(value) : formatRational(digits, count);
    const decimal = writeFormatted(plain);
    if (exact !== null && isClosedForm(exact, maximumCost)) {
        return { main: writeTerm(exact), approximation: decimal, plain };
    }
    return { main: row(operator('≈ '), decimal), approximation: null, plain };
}

/** Entfernt ein führendes ≈, wenn das Zeichen schon als Verknüpfung dasteht. */
export function splitApproximation(
    part: Notation,
): readonly [isRounded: boolean, content: Notation] {
    if (part.type !== 'row') return [false, part];
    const [first, ...rest] = part.items;
    if (first === undefined) return [false, part];
    if (first.type === 'operator' && first.symbol === '≈ ') return [true, row(...rest)];
    const [isRounded, content] = splitApproximation(first);
    return [isRounded, isRounded ? row(content, ...rest) : part];
}

/** Ob nur gerundete Ziffern dastehen, auch wenn der Wert selbst genau bekannt ist */
export const isRounded = ({ main, approximation }: Presentation): boolean =>
    approximation === null && splitApproximation(main)[0];

/** Zum Einsetzen: `1/3` oder `3·√(2)` statt einer gerundeten Dezimalzahl */
export const insertionOf = ({ main, approximation, plain }: Presentation): string =>
    approximation === null ? plain : toInput(main);

/**
 * Genaue Schreibweise zum Einsetzen: `1/3`, `3·√(2)` oder alle Ziffern. `null`, wenn der Wert nur
 * gerundet bekannt ist oder sich nicht kurz genug hinschreiben lässt.
 */
export function writeExactly(value: Evaluation): string | null {
    const presentation = present(value);
    if (presentation.plain === '') return null;
    if (!isRounded(presentation)) return insertionOf(presentation);
    const { exact } = value;
    if (exact === null || !isNumber(exact)) return null;
    const { n, d } = exact.value;
    const isDecimal = isExactWith(exact.value, MAX_INSERTED_LENGTH);
    const decimal = isDecimal ? [formatRational(exact.value, MAX_INSERTED_LENGTH)] : [];
    const written = d === 1n ? [String(n), ...decimal] : [...decimal, `${n}/${d}`];
    return written.find(({ length }) => length <= MAX_INSERTED_LENGTH) ?? null;
}

/** Kennzeichnet einen Wert als gerundet; steht das Zeichen schon da, kommt kein zweites dazu. */
export const markRounded = (content: Notation): Notation =>
    row(operator('≈ '), splitApproximation(content)[1]);

const withoutParentheses = (content: Notation): string => toText(content).replace(/[()]/g, '');

/**
 * Ob ein Wert nur wiederholt, was schon dasteht. Klammern zählen nicht: Bei gleichem Wert und
 * gleichen Zeichen dazwischen, wie in (√2) = √2, waren sie überflüssig.
 */
export const isRepetition = (value: Notation, written: Notation): boolean =>
    isSameFormula(value, written) || withoutParentheses(value) === withoutParentheses(written);

/** Ergebnis neben seiner Rechnung: √2 = √2 sagt nichts, dann zählt nur der Dezimalwert. */
export function presentBeside(expression: Expression, result: Evaluation): Presentation {
    const presentation = present(result);
    const { main, approximation } = presentation;
    if (approximation === null || !isRepetition(main, writeExpression(expression))) {
        return presentation;
    }
    return { ...presentation, main: markRounded(approximation), approximation: null };
}

/** Gleichungskette; gerundete Glieder stehen hinter ≈ statt hinter =. */
export function chain(...parts: readonly Notation[]): Notation {
    return row(
        ...parts.flatMap((part, index) => {
            if (index === 0) return [part];
            const [isRounded, content] = splitApproximation(part);
            return [operator(isRounded ? ' ≈ ' : ' = '), content];
        }),
    );
}

/** `Ans = 1/2`, `Ans ≈ 1.41` oder, wenn sich keine Ziffer angeben lässt, `Ans: zu groß` */
export function writeNamed(name: Notation, value: Evaluation): Notation {
    const { main, plain } = present(value);
    return plain === '' ? row(name, text(': '), main) : chain(name, main);
}

/** Ergebnis in einer Zeile: `1/3 ≈ 0.333333333333` */
export function presentationText({ main, approximation }: Presentation): string {
    return approximation === null ? toText(main) : `${toText(main)} ≈ ${toText(approximation)}`;
}

function mixedNumber(value: Rational): Notation | null {
    const magnitude = { n: absolute(value.n), d: value.d };
    const whole = magnitude.n / magnitude.d;
    if (value.d === 1n || whole === 0n || !isShortFraction(value)) return null;
    const rest = rational(magnitude.n % magnitude.d, magnitude.d);
    return row(
        ...(value.n < 0n ? [operator('−')] : []),
        numeral(whole),
        text(' '),
        writeTermOf(rest),
    );
}

function primeFactors(n: bigint): Notation | null {
    const magnitude = absolute(n);
    if (magnitude < 4n || magnitude > MAX_FACTORED) return null;
    const factors = [...factorize({ n: magnitude, d: 1n })].sort(([a], [b]) => (a < b ? -1 : 1));
    const [first] = factors;
    if (factors.length === 1 && first?.[1] === 1n) return text('Primzahl');
    const written = factors.flatMap(([prime, count], index): Notation[] => {
        const factor = count === 1n ? numeral(prime) : superscript(numeral(prime), numeral(count));
        return index === 0 ? [factor] : [operator(' · '), factor];
    });
    return row(...(n < 0n ? [operator('−')] : []), ...written);
}

/** Zehnerpotenz mit durch drei teilbarem Exponenten: 47·10³ */
function engineering(value: Rational): Notation | null {
    if (value.n === 0n) return null;
    const exponent = 3 * Math.floor(decimalExponent(value, DIGITS) / 3);
    if (exponent === 0) return null;
    const scale = 10n ** BigInt(Math.abs(exponent));
    const mantissa = multiply(value, exponent > 0 ? rational(1n, scale) : rational(scale));
    return writeFormatted(`${formatRational(mantissa, DIGITS)}E${exponent}`);
}

/** Zeichen hinter den drei Stellen eines Werts im Sechzigersystem */
type Sixtieths = readonly [whole: string, minutes: string, seconds: string];
const DEGREES: Sixtieths = ['°', '′', '″'];
const HOURS: Sixtieths = [' h', ' min', ' s'];

/** Winkel in Grad, Minuten und Sekunden oder Zeit in Stunden, Minuten und Sekunden */
export function writeSexagesimal(
    value: Rational,
    [whole, minute, second]: Sixtieths = DEGREES,
): Notation {
    const magnitude = { n: absolute(value.n), d: value.d };
    // Auf Tausendstelsekunden runden, damit 59.9999 nicht als 60 erscheint.
    const thousandths = floorOf(add(multiply(magnitude, rational(3_600_000n)), rational(1n, 2n)));
    const seconds = rational(thousandths % 60_000n, 1000n);
    const minutes = (thousandths / 60_000n) % 60n;
    const degrees = thousandths / 3_600_000n;
    const written = numeral(
        `${degrees}${whole} ${minutes}${minute} ${formatRational(seconds)}${second}`,
    );
    return value.n < 0n ? row(operator('−'), written) : written;
}

/** Darüber sagen Minuten und Sekunden nichts mehr aus. */
const MAX_SEXAGESIMAL = 1_000_000n;

/** Was eine Zahl neben dem Winkelmaß bedeutet; sin(30) hängt davon ab und ist doch kein Winkel. */
export type Meaning = 'angle' | 'number' | 'other';

/** Winkelmaß und Bedeutung eines Ergebnisses */
export interface Setting {
    readonly angleUnit: AngleUnit;
    readonly meaning: Meaning;
}

/** Bekannte Ziffern eines Ergebnisses; genau sind nur Brüche. */
interface Known {
    readonly digits: Rational;
    readonly isExact: boolean;
}

/** Winkel in Grad, auch aus einem anderen Maß: arctan(1) sind in RAD genau 45°. */
function toDegrees({ exact, formula }: Evaluation, unit: AngleUnit): Known | null {
    const factor = quotient(UNIT_ANGLE[unit], UNIT_ANGLE.DEG);
    const term = exact === null ? null : tidy(product(exact, factor));
    if (term !== null && isNumber(term)) return { digits: term.value, isExact: true };
    const source = term ?? (formula === undefined ? null : productOf(formula, factor));
    const digits = source === null ? null : preciseDecimal(source, IRRATIONAL_DIGITS);
    return digits === null ? null : { digits, isExact: false };
}

/** Stellen im Sechzigersystem: Eine bloße Zahl sind außerhalb von DEG höchstens Stunden. */
function sexagesimal(result: Evaluation, known: Known, { angleUnit, meaning }: Setting): Detail[] {
    const isDegrees = angleUnit === 'DEG';
    if (!isDegrees && meaning === 'other') return [];
    const isConverted = !isDegrees && meaning === 'angle';
    const shown = isConverted ? toDegrees(result, angleUnit) : known;
    if (shown === null) return [];
    const { digits, isExact } = shown;
    // Ganze Grad stehen schon als Ergebnis da, umgerechnete noch nicht.
    const isUseful = isConverted || digits.d !== 1n;
    if (!isUseful || absolute(digits.n) > MAX_SEXAGESIMAL * digits.d) return [];
    const isHours = !isDegrees && !isConverted;
    const written = writeSexagesimal(digits, isHours ? HOURS : DEGREES);
    const isWhole = (digits.n * 3_600_000n) % digits.d === 0n;
    return [
        {
            label: isHours ? 'Std./Min./Sek.' : 'Grad/Min./Sek.',
            content: isExact && isWhole ? written : markRounded(written),
        },
    ];
}

/** Bester Näherungsbruch mit kleinem Nenner aus der Kettenbruchentwicklung */
function nearbyFraction(value: Rational): Rational | null {
    let [n, d] = [absolute(value.n), value.d];
    let [previous, current] = [rational(0n), rational(1n)];
    let [h0, h1, k0, k1] = [0n, 1n, 1n, 0n];
    while (d !== 0n) {
        const part = n / d;
        const [h, k] = [part * h1 + h0, part * k1 + k0];
        if (k > 999n) break;
        [h0, h1, k0, k1] = [h1, h, k1, k];
        [previous, current] = [current, { n: h, d: k }];
        [n, d] = [d, n % d];
    }
    if (current.d === 1n && previous.d === 1n) return null;
    return value.n < 0n ? negate(current) : current;
}

/** Weitere Darstellungen des Ergebnisses */
export function describe(
    result: Evaluation,
    setting: Setting = { angleUnit: 'DEG', meaning: 'number' },
): Detail[] {
    const { value, exact } = result;
    const details: Detail[] = [];
    const push = (label: string, content: Notation | null): void => {
        if (content !== null) details.push({ label, content });
    };
    const isFraction = exact !== null && isNumber(exact);
    /** Nur Brüche sind hier genau bekannt; alles andere ist schon gerundet. */
    const mark = (content: Notation | null, isExact: boolean): Notation | null =>
        content === null || (isFraction && isExact) ? content : markRounded(content);
    const precise = digitsOf(result, IRRATIONAL_DIGITS);
    const known = precise ?? (Number.isFinite(value) ? fromNumber(value) : null);

    // Was schon als Ergebnis dasteht, braucht keine Wiederholung.
    const isShown = present(result).approximation !== null;
    if (exact !== null && !isShown && !(isFraction && exact.value.d === 1n)) {
        const isReadable = isFraction ? isShortFraction(exact.value) : costOf(exact) <= 40;
        const written = isReadable ? writeInUnit(exact, setting.angleUnit) : null;
        push(isFraction ? 'Als Bruch' : 'Exakt', written);
    }
    if (isFraction) {
        push('Gemischte Zahl', mixedNumber(exact.value));
        const digits = String(absolute(exact.value.n));
        if (exact.value.d === 1n && digits.length > MAX_WHOLE_LENGTH) {
            push('Stellen', numeral(digits.length));
            // Als Text gesetzt darf die lange Ziffernfolge umbrechen.
            push('Alle Ziffern', text(`${exact.value.n < 0n ? '−' : ''}${digits}`));
        }
        const { period } = expand(exact.value, 10);
        push('Periode', period === '' ? null : numeral(period));
        push('Primfaktoren', exact.value.d === 1n ? primeFactors(exact.value.n) : null);
    }
    if (known === null) return details;
    const digits = isFraction ? 40 : IRRATIONAL_DIGITS;
    // Zu Si(5000) stehen nur 14 Ziffern fest; mehr als die 12 des Ergebnisses gibt es dann nicht.
    if (!isExactWith(known, DIGITS) && precise !== null) {
        const written = text(displayRational(known, digits));
        push(`${digits} Ziffern`, mark(written, isExactWith(known, digits)));
    }
    push('Technisch', mark(engineering(known), isExactWith(known, DIGITS)));
    details.push(...sexagesimal(result, { digits: known, isExact: isFraction }, setting));
    const nearby = isFraction ? null : nearbyFraction(known);
    push('Näherungsbruch', nearby === null ? null : writeTermOf(nearby));
    if (known.n !== 0n && absolute(known.n) !== known.d) {
        const inverse = rational(known.d, known.n);
        const written = writeFormatted(formatRational(inverse, DIGITS));
        push('Kehrwert', mark(written, isExactWith(inverse, DIGITS)));
    }
    return details;
}
