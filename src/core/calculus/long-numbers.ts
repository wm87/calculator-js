import { decimalExponent, formatRational } from '../exact/decimal.ts';
import {
    absolute,
    bitLength,
    fromDecimal,
    multiply,
    ONE,
    rational,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import {
    factorsOf,
    isNumber,
    isOne,
    number,
    product,
    splitCoefficient,
    splitPower,
    type FunctionTerm,
    type SumTerm,
    type Term,
} from './term.ts';

/**
 * Ein gerundetes ANS geht mit allen seinen Stellen in die Rechnung ein. Danach stecken sie in
 * Brüchen und ganzen Zahlen mit sechzehn und mehr Ziffern, die als Dezimalzahl dastehen sollen.
 */

/** So viele Ziffern zeigt der Rechner von einem gerundeten Wert. */
const ROUNDED_DIGITS = 12;
/** Größere Potenzen einer Zahl mit sechzehn Ziffern werden nicht mehr exakt ausgerechnet. */
const MAX_EXPONENT = 64n;
/** So genau sind Wurzeln aus langen Zahlen; ohne die letzten Bits wird aus 0,999… wieder 1. */
const SAFE_DIGITS = 15;

const lengthOf = (value: bigint): number => String(absolute(value)).length;

/** Ob Zähler oder Nenner mehr Ziffern haben, als der Rechner von einer Dezimalzahl zeigt */
export const isLong = ({ n, d }: Rational): boolean =>
    lengthOf(n) > ROUNDED_DIGITS || lengthOf(d) > ROUNDED_DIGITS;

/** Ziffern ohne die Nullen am Ende: 25 bei 2 500 000 */
const significantLengthOf = ({ n }: Rational): number =>
    String(absolute(n)).replace(/0+$/, '').length;

/** Kleinere Zahlen vor dem x können eingegeben sein: 1000 in 1/(1000·x + ANS). */
const SMALLEST_SCALE = 10_000n;

/** Ob es der Nenner einer Dezimalzahl sein kann, also ein Teiler einer Zehnerpotenz */
function isDecimalScale({ n }: Rational): boolean {
    const size = absolute(n);
    return size >= SMALLEST_SCALE && 10n ** BigInt(bitLength(size)) % size === 0n;
}

/**
 * Aus 1/(x² + 1,5464…) wird im Kern 10¹⁶/(10¹⁶·x² + 15464…). Der Koeffizient mit den wenigsten
 * Ziffern verrät den Hauptnenner; geteilt durch ihn steht wieder die eingegebene Summe da. Bei einem
 * großen ANS ist er selbst nicht lang: 10¹¹ bei 123456,78….
 */
export function commonScaleOf(terms: readonly Term[]): Rational | null {
    const coefficients = terms.map((part) => splitCoefficient(part)[0]);
    const shortest = coefficients.reduce((a, b) =>
        significantLengthOf(b) < significantLengthOf(a) ? b : a,
    );
    const isCleared = coefficients.every(({ d }) => d === 1n) && coefficients.some(isLong);
    const isScale = isLong(shortest) || isDecimalScale(shortest);
    return isCleared && isScale ? rational(absolute(shortest.n)) : null;
}

const approximate = (value: number): Rational | null =>
    Number.isFinite(value) && value !== 0
        ? fromDecimal(Number(value.toPrecision(SAFE_DIGITS)))
        : null;

/** Zahlenwert einer Potenz: genau, solange der Exponent klein und ganz ist, sonst auf 15 Ziffern */
function valueOfPower(base: Rational, exponent: Rational): Rational | null {
    const { n, d } = exponent;
    if (d !== 1n || absolute(n) > MAX_EXPONENT) {
        return approximate(toNumber(base) ** toNumber(exponent));
    }
    const [above, below] = [base.n ** absolute(n), base.d ** absolute(n)];
    return n < 0n ? rational(below, above) : rational(above, below);
}

// --- Umbau für die Anzeige -----------------------------------------------------------------------
// Die Funktionen aus `term.ts` stellten die ganzzahligen Koeffizienten sofort wieder her. Diese
// Terme dienen deshalb nur dem Schreiben und werden von Hand zusammengesetzt.

const keyOf = (type: string, parts: readonly Term[]): string =>
    `${type}[${parts.map(({ key }) => key).join()}]`;

export const sumFrom = (terms: readonly Term[]): Term => ({
    type: 'sum',
    terms,
    key: keyOf('Summe', terms),
    isConstant: terms.every(({ isConstant }) => isConstant),
});

/** Potenz, wie sie dasteht; ihre Basis wird nicht umgeformt. */
export function powerFrom(base: Term, exponent: Term): Term {
    if (isOne(exponent)) return base;
    const key = keyOf('Potenz', [base, exponent]);
    const isConstant = base.isConstant && exponent.isConstant;
    return { type: 'power', base, exponent, key, isConstant };
}

/** Dieselbe Funktion mit einem anderen Argument, das nicht umgeformt wird */
export const callFrom = (term: FunctionTerm, argument: Term): FunctionTerm => ({
    ...term,
    argument,
    key: keyOf(term.name, [argument]),
    isConstant: argument.isConstant,
});

export function productFrom(factors: readonly Term[]): Term {
    const [only, ...others] = factors;
    if (only !== undefined && others.length === 0) return only;
    return {
        type: 'product',
        factors,
        key: keyOf('Produkt', factors),
        isConstant: factors.every(({ isConstant }) => isConstant),
    };
}

/** Hauptnenner und die Summe mit den Dezimalzahlen, wie sie eingegeben wurden */
function divideByScale({
    terms,
}: SumTerm): { readonly scale: Rational; readonly rest: Term } | null {
    const scale = commonScaleOf(terms);
    if (scale === null) return null;
    const share = number(rational(scale.d, scale.n));
    return { scale, rest: sumFrom(terms.map((part) => product(share, part))) };
}

/** Faktor eines Produkts; `value` lässt sich zum Zahlenfaktor schlagen. */
interface Part {
    readonly value: Rational;
    readonly rest: Term | null;
    /** Ob der Faktor eine lange Zahl enthielt */
    readonly isLong: boolean;
}

function takeApart(factor: Term): Part {
    const whole: Part = { value: ONE, rest: factor, isLong: false };
    const [base, exponent] = splitPower(factor);
    if (!isNumber(exponent)) return whole;
    if (isNumber(base)) {
        const value = valueOfPower(base.value, exponent.value);
        return value === null ? whole : { value, rest: null, isLong: isLong(base.value) };
    }
    const divided = base.type === 'sum' ? divideByScale(base) : null;
    const value = divided === null ? null : valueOfPower(divided.scale, exponent.value);
    return divided === null || value === null
        ? whole
        : { value, rest: powerFrom(divided.rest, exponent), isLong: true };
}

/**
 * Aus gerundeten Wurzeln wie √2·√(1/2) wird knapp 1. Auf zwölf Ziffern stünde das als überflüssiges
 * „1·“ vor den übrigen Faktoren.
 */
function snapToOne(value: Rational): Rational {
    const isOne = formatRational({ n: absolute(value.n), d: value.d }, ROUNDED_DIGITS) === '1';
    return isOne ? rational(value.n < 0n ? -1n : 1n) : value;
}

/** Zahlenfaktor und übrige Faktoren; kurze Wurzeln wie √2 bleiben neben kurzen Zahlen stehen. */
function gatherProduct(term: Term): Term {
    const [coefficient, rest] = splitCoefficient(term);
    const parts = factorsOf(rest).map(takeApart);
    const hasNumbers = parts.some((part) => part.rest === null);
    // √(1,5464…) ist lesbarer als sein Zahlenwert.
    const isRoot = hasNumbers && parts.length === 1 && coefficient.n === coefficient.d;
    const isAffected = isLong(coefficient) || parts.some((part) => part.isLong);
    if (isRoot || !isAffected) return term;
    const total = parts.reduce((value, part) => multiply(value, part.value), coefficient);
    const value = snapToOne(hasNumbers ? (approximate(toNumber(total)) ?? total) : total);
    const factors = parts.flatMap((part) => (part.rest === null ? [] : [part.rest]));
    const isPlain = value.n === value.d && factors.length > 0;
    return productFrom([...(isPlain ? [] : [number(value)]), ...factors]);
}

/**
 * Schreibweise mit so vielen Ziffern. Vor dem Komma aufgefüllte Nullen sähen wie bekannte Ziffern aus,
 * deshalb steht dort eine Zehnerpotenz.
 */
export function formatLong(value: Rational, digits = ROUNDED_DIGITS): string {
    const exponent = decimalExponent(value, digits);
    if (exponent < digits) return formatRational(value, digits);
    const mantissa = rational(value.n, value.d * 10n ** BigInt(exponent));
    return `${formatRational(mantissa, digits)}E+${exponent}`;
}

/**
 * Derselbe Term zum Schreiben: Lange Zahlen kommen nur noch als einzelne Koeffizienten vor. Seine
 * Teile sind danach selbst noch umzubauen.
 */
export function gatherLongNumbers(term: Term): Term {
    if (term.type === 'product' || (term.type === 'power' && isNumber(term.exponent))) {
        return gatherProduct(term);
    }
    const divided = term.type === 'sum' ? divideByScale(term) : null;
    return divided === null ? term : productFrom([number(divided.scale), divided.rest]);
}
