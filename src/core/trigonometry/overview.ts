import { text, type Notation } from '../calculus/notation.ts';
import { preciseDecimal } from '../calculus/precise.ts';
import { toRational, type Value } from '../calculus/value.ts';
import { decimalExponent, displayRational, isExactWith, toSuperscript } from '../exact/decimal.ts';
import { fromNumber, multiply, rational, type Rational } from '../exact/rational.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { present, splitApproximation } from '../standard/result.ts';
import { isWritable, presentFunction, UNIT_SIGNS, writeAngle, writeWithDecimal } from './angle.ts';

/**
 * Kurze Zahlen für die schmale Spalte neben dem Einheitskreis. Alle zwölf Ziffern stehen in der
 * Ergebniszeile und unter „Werte“.
 */

/** Geltende Ziffern, wenn der Platz dafür reicht; eine Zehnerpotenz braucht selbst schon welchen. */
const [PLAIN_DIGITS, MANTISSA_DIGITS] = [5, 3];
/** Außerhalb davon ist die Zehnerpotenz kürzer als die ausgeschriebene Zahl. */
const [MIN_PLAIN_EXPONENT, MAX_PLAIN_EXPONENT] = [-3, 6];
/** Breitere exakte Werte passen nicht in die Spalte; gezählt wird in Ziffern. */
const MAX_WIDTH = 11;
/** Breite von gewöhnlichem Text in Zehnteln einer Ziffer; Buchstaben und Rechenzeichen sind breiter. */
const TEXT_WIDTHS: readonly (readonly [characters: RegExp, width: number])[] = [
    [/[.·]/g, 4],
    [/ /g, 5],
    [/[°⁻⁰¹²³⁴-⁹]/g, 7],
    [/\d/g, 10],
    [/[a-z]/g, 11],
    [/[≈−]/g, 13],
];
/** So breit ist die Spalte; mehr bräche um. */
const MAX_TEXT_WIDTH = 118;

const widthOfText = (content: string): number =>
    TEXT_WIDTHS.reduce(
        (width, [characters, each]) => width + each * (content.match(characters)?.length ?? 0),
        0,
    );

function displayWithPower(value: Rational, digits: number): string {
    const exponent = decimalExponent(value, digits);
    const power = 10n ** BigInt(Math.abs(exponent));
    const mantissa = multiply(value, exponent < 0 ? rational(power) : rational(1n, power));
    return `${displayRational(mantissa, digits)}·10${toSuperscript(exponent)}`;
}

/**
 * Mit so vielen Ziffern, wie samt Einheit in die Spalte passen. Als gewöhnlicher Text, denn als Formel
 * gesetzt wäre dieselbe Zahl breiter.
 */
function round(value: Value, sign = ''): Notation {
    if (!isWritable(value)) return writeWithDecimal(value);
    const exact = toRational(value);
    /** Für jede Länge neu gerundet: Aus 1.7449996 darf nicht über 1.7450 erst 1.75 werden. */
    const decimalWith = (digits: number): Rational =>
        (value.exact === null ? null : preciseDecimal(value.exact, digits)) ??
        fromNumber(value.value);
    const exponent = decimalExponent(decimalWith(PLAIN_DIGITS), PLAIN_DIGITS);
    const isPlain = exponent >= MIN_PLAIN_EXPONENT && exponent <= MAX_PLAIN_EXPONENT;
    const write = (digits: number): string => {
        const display = isPlain ? displayRational : displayWithPower;
        const isExact = exact !== null && isExactWith(exact, digits);
        return `${isExact ? '' : '≈ '}${display(decimalWith(digits), digits)}${sign}`;
    };
    let digits = isPlain ? PLAIN_DIGITS : MANTISSA_DIGITS;
    while (digits > 1 && widthOfText(write(digits)) > MAX_TEXT_WIDTH) digits -= 1;
    return text(write(digits));
}

/** Ungefähre Breite einer gesetzten Formel in Ziffern */
function widthOf(notation: Notation): number {
    switch (notation.type) {
        case 'number':
        case 'text':
            return notation.text.length;
        case 'operator':
            return notation.symbol.length;
        case 'row':
            return notation.items.reduce((width, item) => width + widthOf(item), 0);
        case 'fraction':
            return Math.max(widthOf(notation.numerator), widthOf(notation.denominator));
        case 'root':
            return 1 + widthOf(notation.radicand);
        case 'fenced':
            return 2 + widthOf(notation.body);
        case 'script': {
            const { base, superscript, subscript } = notation;
            const raised = [superscript, subscript].flatMap((part) => part ?? []).map(widthOf);
            return widthOf(base) + 0.7 * Math.max(0, ...raised);
        }
        default:
            return 1;
    }
}

const isShort = (written: Notation): boolean =>
    !splitApproximation(written)[0] && widthOf(written) <= MAX_WIDTH;

/** Winkel, exakt oder auf fünf Ziffern gerundet: 30°, π/6, ≈ 19.471° */
export function shortenAngle(angle: Value, unit: AngleUnit): Notation {
    const written = writeAngle(angle, unit);
    // Brüche wie 2723/90° sagen niemandem etwas, Vielfache von π schon.
    const isReadable = unit === 'RAD' || present(angle).approximation === null;
    return isReadable && isShort(written) ? written : round(angle, UNIT_SIGNS[unit]);
}

export interface ShortValue {
    readonly main: Notation;
    /** Gerundeter Wert zu einer Wurzel oder einem Bruch */
    readonly approximation: Notation | null;
}

/** Funktionswert, exakt mit seiner Näherung oder auf fünf Ziffern gerundet */
export function shortenFunction(value: Value | null): ShortValue {
    if (value === null) return { main: text('nicht definiert'), approximation: null };
    const { main, approximation } = presentFunction(value);
    const isKnown = value.exact !== null || !Number.isNaN(value.value);
    if (isKnown && !isShort(main)) return { main: round(value), approximation: null };
    return { main, approximation: approximation === null ? null : round(value) };
}
