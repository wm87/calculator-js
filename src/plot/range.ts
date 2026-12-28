import { toText, writeTerm } from '../core/calculus/notation.ts';
import { isNumber, type Term } from '../core/calculus/term.ts';
import type { Value } from '../core/calculus/value.ts';
import type { Survey } from '../core/curve/sampling.ts';
import { shorten } from '../core/errors.ts';
import { fromDecimal, type Rational } from '../core/exact/rational.ts';
import { formatNumber } from '../core/number-format.ts';
import { writeNumber } from './ticks.ts';

/** Gewähltes Intervall; die Terme kennen auch −2π genau. */
export interface Range {
    readonly min: number;
    readonly max: number;
    readonly from: Term;
    readonly to: Term;
}

/** Längere Schreibweisen sind als Dezimalzahl besser lesbar. */
const MAX_LENGTH = 10;
const BOUND_DIGITS = 12;
/** So viele Ziffern übersteht jede Dezimalzahl als Gleitkommazahl. */
const DECIMAL_DIGITS = 15;

/** Zahl, wie sie angezeigt wird, und ob sie genau so dasteht */
interface WrittenNumber {
    readonly text: string;
    readonly isExact: boolean;
}

/** Schreibt eine Zahl gerundet; `exact` ist ihr genauer Wert, falls er bekannt ist. */
export function writeDecimal(value: number, digits: number, exact: Rational | null): WrittenNumber {
    const shown = exact === null ? null : fromDecimal(Number(formatNumber(value, digits)));
    const isExact = shown !== null && shown.n === exact?.n && shown.d === exact.d;
    return { text: writeNumber(value, digits), isExact };
}

/** Schreibt eine Stelle, wie man sie eingeben würde: 0.3, π/2, √2; nur lange gerundet. */
export function writeConstant({ value, exact }: Value, digits: number): WrittenNumber {
    const rounded = writeDecimal(value, digits, null);
    if (exact === null) return rounded;
    if (isNumber(exact)) {
        const decimal = writeDecimal(value, DECIMAL_DIGITS, exact.value);
        if (decimal.isExact) return decimal;
    }
    const text = toText(writeTerm(exact))
        .replaceAll('-', '−')
        .replaceAll(/√\((\d+)\)/g, '√$1');
    return text.length > MAX_LENGTH ? rounded : { text, isExact: true };
}

/** Grenze des Intervalls; nur gerundet mit ≈ */
function describeBound(exact: Term, value: number): string {
    const { text, isExact } = writeConstant({ value, exact }, BOUND_DIGITS);
    return isExact ? text : `≈ ${text}`;
}

export const describeRange = ({ min, max, from, to }: Range): string =>
    `Intervall [${describeBound(from, min)}; ${describeBound(to, max)}]`;

/** Ein Bereich mit höchstens diesem Anteil am Intervall ist zu schmal für das Bild. */
const NARROW_SHARE = 0.01;

/** Warum von einer Funktion im Intervall wenig oder nichts zu sehen ist */
interface Trouble {
    readonly message: string;
    /** Ohne einen einzigen Wert gibt es nichts zu zeichnen. */
    readonly isEmpty: boolean;
}

/** Ob fast überall offen blieb, was herauskommt; bei sin(200!·x) steht nur die Null fest. */
const isUndecided = ({ decided }: Survey): boolean => decided <= NARROW_SHARE;

/** Keine Werte zu haben ist etwas anderes, als dass sich keiner bestimmen ließ. */
function explainEmptiness(name: string, survey: Survey): string {
    if (survey.isNowhereReal) return `${name} hat im Intervall keine reellen Werte.`;
    return isUndecided(survey)
        ? `Die Werte von ${name} lassen sich im Intervall nicht genau genug berechnen.`
        : `Im Intervall wurden keine reellen Werte von ${name} gefunden.`;
}

export function findTrouble(source: string, survey: Survey): Trouble | null {
    const name = shorten(source);
    const isKnown = (y: number): boolean => !Number.isNaN(y);
    const [example] = survey.samples.filter(({ y }) => isKnown(y));
    if (example === undefined) return { message: explainEmptiness(name, survey), isEmpty: true };
    if (survey.highest === null) {
        const message = `${name} ist im ganzen Intervall zu groß für die Zeichnung.`;
        return { message, isEmpty: false };
    }
    if (isUndecided(survey)) {
        const message = `Die Werte von ${name} lassen sich im Intervall fast nirgends genau genug berechnen.`;
        return { message, isEmpty: false };
    }
    const { values } = survey;
    if (values.filter(isKnown).length > NARROW_SHARE * values.length) return null;
    const place = writeNumber(example.x, 4);
    return {
        message: `${name} ist nur in einem schmalen Teil des Intervalls reell, etwa bei x ≈ ${place}. Ein kleineres Intervall zeigt mehr.`,
        isEmpty: false,
    };
}
