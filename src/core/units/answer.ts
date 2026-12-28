import { preciseDecimal } from '../calculus/precise.ts';
import { integer, number, PI, power, product } from '../calculus/term.ts';
import { fromRounded, fromTerm, toRational, type Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { displayRational, formatRational, isExactWith } from '../exact/decimal.ts';
import type { Rational } from '../exact/rational.ts';
import { formatNumber } from '../number-format.ts';
import {
    convert,
    digitsAfterShift,
    isExactResult,
    writeResult,
    type Conversion,
} from './convert.ts';
import { writeExact } from './factor.ts';
import { parseRequest, type Quantity } from './parse.ts';
import { attachUnit, type Unit } from './unit.ts';

/** Geltende Ziffern des Ergebnisses; `input` richtet sich nach der Schreibweise der Eingabe. */
export type Precision = number | 'input';

/** Eine Umrechnung, wie sie auf dem Bildschirm steht */
export interface Answer {
    /** Umzurechnende Größe, wie sie über dem Ergebnis steht */
    readonly question: string;
    /** `≈`, sobald eine der beiden Seiten gerundet oder gemessen ist */
    readonly relation: '=' | '≈';
    readonly quantity: Quantity;
    readonly conversion: Conversion;
    readonly digits: number;
    /** Ergebnis mit Einheit */
    readonly text: string;
}

export const DEFAULT_DIGITS = 12;
const MIN_INPUT_DIGITS = 2;
const MAX_INPUT_DIGITS = 40;
/** So viele Ziffern nennt CODATA für die atomare Masseneinheit; weitere wären erfunden. */
const MEASURED_DIGITS = 12;
/** Ein gerundetes ANS ist auf so viele Ziffern sicher, auch wenn es als ≈2 im Feld steht. */
const CERTAIN_DIGITS = 15;

export function digitsFor(
    quantity: Quantity,
    conversion: Conversion,
    precision: Precision,
): number {
    const digits = precision === 'input' ? digitsOfInput(quantity, conversion) : precision;
    const { significantDigits, isRounded } = quantity;
    const written = Number.isFinite(significantDigits) ? significantDigits : 0;
    return Math.min(
        digits,
        ...(isRounded ? [Math.max(CERTAIN_DIGITS, written)] : []),
        ...(conversion.isMeasured ? [MEASURED_DIGITS] : []),
    );
}

function digitsOfInput({ significantDigits, lastPlace }: Quantity, conversion: Conversion): number {
    if (lastPlace === null) return DEFAULT_DIGITS;
    const { from, to } = conversion;
    const digits =
        from.offset === null && to.offset === null
            ? Math.max(significantDigits, MIN_INPUT_DIGITS)
            : digitsAfterShift(conversion, lastPlace);
    return Math.min(digits, MAX_INPUT_DIGITS);
}

/** Rechnet eine Angabe um. `source` ist ihre Einheit oder die gewählte, wenn sie keine nennt. */
export function answer(
    quantity: Quantity,
    source: Unit,
    target: Unit,
    precision: Precision,
): Answer {
    const { value, amount, mixedText, isRounded } = quantity;
    const conversion = convert(amount, source, target, isRounded);
    const digits = digitsFor(quantity, conversion, precision);
    const exact = writeExact(amount);
    const isWritten = exact !== null || mixedText !== null;
    const isExact = isWritten && isExactResult(conversion, digits);
    const question =
        mixedText?.replace(/^≈\s*/, '').replace(/^[-–]/, '−') ??
        attachUnit(exact ?? displayRational(value), source);
    return {
        question: `${isWritten && !isRounded ? '' : '≈ '}${question}`,
        relation: isExact ? '=' : '≈',
        quantity,
        conversion,
        digits,
        text: attachUnit(writeResult(conversion, digits, displayRational), target),
    };
}

/**
 * Ergebnis für die anderen Modi: mit π exakt, hinter einem Messwert oder einer gerundeten Angabe
 * dagegen nur gerundet. `null`, wenn es dann für eine Gleitkommazahl zu groß oder zu klein ist.
 */
export function toValue({ exact, result, isMeasured, isRounded }: Conversion): Value | null {
    // Hier ist nichts zu klein geworden: Die Null stand so da oder ergibt sich wie aus −273.15 °C.
    if (isRounded && result.n === 0n) return { value: 0, exact: null };
    if (isMeasured || isRounded) return fromRounded(result);
    return fromTerm(product(number(exact.ratio), power(PI, integer(exact.pi))));
}

const FIELD_DIGITS = 40;
/** So viele Ziffern bestimmen eine Gleitkommazahl eindeutig. */
const ROUNDED_DIGITS = 17;

/** Zahl für das Eingabefeld: ohne Rundung, notfalls als Bruch */
export function writePlain(value: Rational): string {
    if (isExactWith(value, FIELD_DIGITS)) return formatRational(value, FIELD_DIGITS);
    return value.d === 1n ? String(value.n) : `${value.n}/${value.d}`;
}

function isReadable(text: string): boolean {
    try {
        parseRequest(text);
        return true;
    } catch (error) {
        if (error instanceof CalculatorError) return false;
        throw error;
    }
}

function writeRounded({ value, exact }: Value): string | null {
    const rounded = exact === null ? null : preciseDecimal(exact, ROUNDED_DIGITS);
    if (rounded !== null) return formatRational(rounded, ROUNDED_DIGITS);
    return Number.isFinite(value) ? formatNumber(value, ROUNDED_DIGITS) : null;
}

/** Was nicht mit allen Ziffern dasteht, trägt ein ≈; sonst hielte das Feld √2 für einen Bruch. */
function writeValue(value: Value): string | null {
    const exact = toRational(value);
    if (exact !== null) return writePlain(exact);
    const rounded = writeRounded(value);
    return rounded === null ? null : `≈${rounded}`;
}

/**
 * Ergebnis eines anderen Modus für das Eingabefeld, auch jenseits der Gleitkommazahlen wie e^1000;
 * `null`, wenn es dort zu lang wäre.
 */
export function writeForField(value: Value): string | null {
    const text = writeValue(value);
    return text !== null && isReadable(text) ? text : null;
}
