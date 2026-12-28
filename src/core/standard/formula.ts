import {
    certainFloor,
    certainSign,
    isUndefined,
    isUnreachable,
    preciseDecimal,
    preciseValue,
    undecidable,
    type Formula,
    type FormulaFunction,
} from '../calculus/precise.ts';
import {
    E,
    fraction,
    HALF,
    integer,
    MINUS_ONE,
    number,
    numberAt,
    ONE,
    PI,
    power,
    product,
    quotient,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError, undefinedValue } from '../errors.ts';
import { decimalExponent, formatRational } from '../exact/decimal.ts';
import {
    add,
    bitLength,
    multiply,
    parseRational,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { UNDEFINED_RESULT, type AngleUnit } from '../expression/evaluator.ts';
import type { Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName, PostfixOperator } from '../expression/tokenizer.ts';
import { arrangements, commonMeasure, factorial, needsIntegers } from './counting.ts';

/**
 * Schreibt einen eingegebenen Ausdruck unverändert als Formel hin, ohne etwas zu kürzen. Ihr mit
 * Fehlerschranken berechneter Wert ist die Probe auf den exakten Term und ersetzt ihn, wo es keinen
 * gibt, etwa bei asinh(1).
 */

/** Für den Ausdruck gibt es keine exakte Rechnung. */
export class NotExact extends Error {}

/** Ergebnis einer Rechnung; ohne exakten Term kennt die Formel mehr Ziffern als die Gleitkommazahl. */
export interface Evaluation extends Value {
    readonly formula?: Formula;
}

/** Eine Einheit des Winkelmaßes im Bogenmaß */
export const UNIT_ANGLE: Readonly<Record<AngleUnit, Term>> = {
    DEG: product(fraction(1, 180), PI),
    RAD: ONE,
    GON: product(fraction(1, 200), PI),
};

const DECIMAL_BASE = integer(10);
const THIRD = fraction(1, 3);

export const sumOf = (...terms: readonly Formula[]): Formula => ({ type: 'sum', terms });
export const productOf = (...factors: readonly Formula[]): Formula => ({
    type: 'product',
    factors,
});
export const powerOf = (base: Formula, exponent: Formula): Formula => ({
    type: 'power',
    base,
    exponent,
});
export const callOf = (name: FormulaFunction, argument: Formula): Formula => ({
    type: 'function',
    name,
    argument,
});

/** Längere Zahlen bleiben getrennt stehen; schon das Kürzen dauerte bei ihnen. */
const MAX_COMBINED_BITS = 20_000;

/** Verknüpft bloße Zahlen sofort und ohne Fehlerschranke; bei allem anderen `null` */
function combine(
    parts: readonly Formula[],
    operation: (a: Rational, b: Rational) => Rational,
): Formula | null {
    const values = parts.flatMap((part) => (part.type === 'number' ? [part.value] : []));
    const bits = values.reduce((total, { n, d }) => total + bitLength(n) + bitLength(d), 0);
    const isPossible = values.length === parts.length && bits <= MAX_COMBINED_BITS;
    return isPossible ? number(values.reduce(operation)) : null;
}

// Mit gespeicherten Zahlen wird genau gerechnet, damit 7 ÷ 7 beim Abrunden nicht vielleicht 0 ist.
const plus = (...terms: readonly Formula[]): Formula => combine(terms, add) ?? sumOf(...terms);
const times = (...factors: readonly Formula[]): Formula =>
    combine(factors, multiply) ?? productOf(...factors);
const negated = (formula: Formula): Formula => times(MINUS_ONE, formula);
const reciprocalOf = (formula: Formula): Formula =>
    formula.type === 'number' && formula.value.n !== 0n
        ? number(rational(formula.value.d, formula.value.n))
        : powerOf(formula, MINUS_ONE);
const quotientOf = (a: Formula, b: Formula): Formula => times(a, reciprocalOf(b));

function raise(base: Formula, exponent: Formula): Formula {
    if (base.type !== 'number' || exponent.type !== 'number') return powerOf(base, exponent);
    const { n, d } = base.value;
    const { n: count, d: degree } = exponent.value;
    const bits = (bitLength(n) + bitLength(d)) * Math.abs(Number(count));
    const isPossible = n !== 0n && degree === 1n && bits <= MAX_COMBINED_BITS;
    return isPossible ? power(number(base.value), integer(count)) : powerOf(base, exponent);
}

// --- Runden --------------------------------------------------------------------------------------

export type Rounding = 'ceil' | 'floor' | 'round';

/** Größte ganze Zahl bis zum Wert der Formel; entschieden wird nur, was bewiesen ist. */
export function floorOfFormula(formula: Formula): bigint {
    const floor = certainFloor(formula);
    if (floor === null) throw openDecision(formula);
    return floor;
}

function roundFormula(name: Rounding, formula: Formula): Formula {
    if (name === 'floor') return integer(floorOfFormula(formula));
    if (name === 'ceil') return integer(-floorOfFormula(negated(formula)));
    // Kaufmännisch, also symmetrisch zur Null: −2,5 wird zu −3.
    return certainSign(formula) === -1
        ? integer(-floorOfFormula(plus(HALF, negated(formula))))
        : integer(floorOfFormula(plus(formula, HALF)));
}

/**
 * Ganze Zahl; was beweisbar keine passende ist, bekommt die Meldung. Die Gleitkommazahl sagt das
 * nicht: e^(−2000) ist dort null.
 */
export function wholeOf(formula: Formula, message: string, minimum: bigint | null = null): bigint {
    const floor = floorOfFormula(formula);
    const rest =
        formula.type === 'number'
            ? Number(formula.value.d !== 1n)
            : certainSign(plus(formula, integer(-floor)));
    if (rest === null) throw undecidable();
    if (rest !== 0 || (minimum !== null && floor < minimum)) {
        throw undefinedValue(message);
    }
    return floor;
}

// --- Rechenzeichen und Funktionen ----------------------------------------------------------------

/** Ob ein Teil größer ist als jede Gleitkommazahl, wie beide Seiten von 9^9^9 − 9^9^9 */
function hasHugePart(formula: Formula): boolean {
    if (Math.abs(preciseValue(formula).value) === Infinity) return true;
    if (formula.type === 'sum') return formula.terms.some(hasHugePart);
    return formula.type === 'product' && formula.factors.some(hasHugePart);
}

/** Warum über einen Wert nicht zu entscheiden ist; der letzte Rundungsfehler darf es nicht tun. */
function openDecision(formula: Formula): CalculatorError {
    if (isUndefined(formula)) return undefinedValue(UNDEFINED_RESULT);
    const isTooLarge = isUnreachable(formula) || hasHugePart(formula);
    return isTooLarge ? new CalculatorError('overflow', 'Zwischenergebnis zu groß') : undecidable();
}

function provenSign(formula: Formula): -1 | 0 | 1 {
    const sign = certainSign(formula);
    if (sign === null) throw openDecision(formula);
    return sign;
}

/** Ob a bewiesen größer ist. Was sich erst weit hinter den letzten Ziffern unterscheidet, ist gleich. */
function isGreater(a: Formula, b: Formula): boolean {
    const difference = plus(a, negated(b));
    if (certainSign(difference) === null && preciseValue(difference).value === 0) return false;
    return provenSign(difference) === 1;
}

/** Größter oder kleinster Wert; eine Reihenfolge gilt nur, wenn sie bewiesen ist. */
const extremeOf = (name: 'max' | 'min', values: readonly Formula[]): Formula =>
    values.reduce((best, value) =>
        (name === 'max' ? isGreater(value, best) : isGreater(best, value)) ? value : best,
    );

function formulaOfCall(
    name: Exclude<FunctionName, 'ggT' | 'kgV' | 'max' | 'min'>,
    value: Formula,
    base: Formula,
    unit: AngleUnit,
): Formula {
    const angle = times(value, UNIT_ANGLE[unit]);
    switch (name) {
        case 'sin':
        case 'cos':
        case 'tan':
            return callOf(name, angle);
        case 'cot':
            return quotientOf(callOf('cos', angle), callOf('sin', angle));
        case 'sec':
            return quotientOf(ONE, callOf('cos', angle));
        case 'csc':
            return quotientOf(ONE, callOf('sin', angle));
        case 'asin':
        case 'acos':
        case 'atan':
            return quotientOf(callOf(name, value), UNIT_ANGLE[unit]);
        case 'sinh':
        case 'cosh':
        case 'tanh':
        case 'asinh':
        case 'acosh':
        case 'atanh':
        case 'abs':
        case 'ln':
        case 'erf':
        case 'erfi':
        case 'Si':
        case 'Ci':
        case 'Ei':
        case 'S':
        case 'C':
            return callOf(name, value);
        case 'log':
            return quotientOf(callOf('ln', value), callOf('ln', base));
        case 'exp':
            return powerOf(E, value);
        case '√':
            return powerOf(value, HALF);
        case '∛':
            return certainSign(value) === -1
                ? negated(powerOf(negated(value), THIRD))
                : powerOf(value, THIRD);
        case 'floor':
        case 'ceil':
        case 'round':
            return roundFormula(name, value);
        case 'sign':
            return integer(provenSign(value));
    }
}

function formulaOfBinary(operator: BinaryOperator, left: Formula, right: Formula): Formula {
    switch (operator) {
        case '+':
            return plus(left, right);
        case '-':
            return plus(left, negated(right));
        case '×':
            return times(left, right);
        case '÷':
            return quotientOf(left, right);
        case '^':
            return raise(left, right);
        case 'mod': {
            const count = roundFormula('floor', quotientOf(left, right));
            return plus(left, negated(times(count, right)));
        }
        case 'nCr':
        case 'nPr':
            return integer(
                arrangements(
                    operator,
                    wholeOf(left, needsIntegers(operator), 0n),
                    wholeOf(right, needsIntegers(operator), 0n),
                ),
            );
    }
}

function formulaOfPostfix(operator: PostfixOperator, value: Formula, unit: AngleUnit): Formula {
    switch (operator) {
        case '%':
            return times(value, fraction(1, 100));
        case '°':
            return times(value, quotient(UNIT_ANGLE.DEG, UNIT_ANGLE[unit]));
        case '!':
            return integer(factorial(wholeOf(value, needsIntegers('Fakultät'), 0n)));
    }
}

/** Rund doppelt so viele Ziffern wie in einer Gleitkommazahl; mehr machten jedes Ans² langsamer. */
const STORED_DIGITS = 34;
/**
 * Dazu kommen bis zu so viele Stellen vor dem Komma: Vom Kosinus von 1,167… − 2^100 bestimmen erst die
 * dahinter das Ergebnis. Größeres hat keine Gleitkommazahl.
 */
const MAX_WHOLE_DIGITS = 308;
/** Dahinter sammeln sich die Rundungen früherer Werte. */
const RELIABLE_DIGITS = 32;
/** Folgen auf so viele Ziffern bis dorthin nur Nullen oder Neunen, ist der kürzere Wert gemeint. */
const SHORT_DIGITS = 28;

const roundTo = (value: Rational, digits: number): Rational =>
    parseRational(formatRational(value, digits)) ?? value;

/**
 * Dezimalzahl, mit der nach einem nur gerundet bekannten Wert weitergerechnet wird; `null`, wenn
 * weniger Ziffern feststehen. Aus r = arsinh 2, 7·r und Ans ÷ r wird 7 und nicht 6,99…: Sonst wäre
 * das Ergebnis abgerundet 6 und hätte keine Fakultät.
 */
export function roundForStorage(formula: Formula): Formula | null {
    const digits = preciseDecimal(formula, STORED_DIGITS);
    if (digits === null) return null;
    const short = roundTo(digits, SHORT_DIGITS);
    const { n, d } = roundTo(digits, RELIABLE_DIGITS);
    if (n === short.n && d === short.d) return number(short);
    const whole = Math.min(Math.max(decimalExponent(digits), 0), MAX_WHOLE_DIGITS);
    const count = STORED_DIGITS + whole;
    const longer = whole === 0 ? digits : preciseDecimal(formula, count);
    return number(longer === null ? roundTo(digits, STORED_DIGITS) : roundTo(longer, count));
}

/** Gespeicherter Wert; ohne exakten Term und weitere Ziffern zählt seine Gleitkommazahl. */
export function formulaOfValue({ value, exact, formula }: Evaluation): Formula {
    if (exact !== null) return exact;
    if (!Number.isFinite(value)) throw new NotExact();
    return formula ?? numberAt(value);
}

/** Zahlen, Konstanten und gespeicherte Werte sind keine Rechnung mehr. */
export type Operation = Extract<
    Expression,
    { readonly type: 'binary' | 'call' | 'group' | 'negate' | 'postfix' }
>;

/** Formel einer Rechnung, deren Teile `convert` übersetzt */
export function formulaOf(
    operation: Operation,
    unit: AngleUnit,
    convert: (part: Expression) => Formula,
): Formula {
    switch (operation.type) {
        case 'group':
            return convert(operation.body);
        case 'negate':
            return negated(convert(operation.operand));
        case 'binary': {
            const { operator, left, right } = operation;
            return formulaOfBinary(operator, convert(left), convert(right));
        }
        case 'postfix':
            return formulaOfPostfix(operation.operator, convert(operation.operand), unit);
        case 'call': {
            const { name, values } = operation;
            const formulas = values.map(convert);
            const [value, base = DECIMAL_BASE] = formulas;
            if (value === undefined) throw new NotExact();
            if (name === 'ggT' || name === 'kgV') {
                const message = needsIntegers(name, true);
                return integer(
                    commonMeasure(name, wholeOf(value, message), wholeOf(base, message)),
                );
            }
            if (name === 'max' || name === 'min') return extremeOf(name, formulas);
            return formulaOfCall(name, value, base, unit);
        }
    }
}
