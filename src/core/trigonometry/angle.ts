import {
    numeral,
    operator,
    parentheses,
    row,
    symbol,
    text,
    toText,
    type Notation,
} from '../calculus/notation.ts';
import { areDistinct, certainFloor, preciseDecimal, undecidable } from '../calculus/precise.ts';
import {
    fraction,
    HALF,
    integer,
    isNumber,
    number,
    PI,
    product,
    quotient,
    subtract,
    sum,
    TWO,
    type Term,
} from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import {
    absolute,
    add,
    fromNumber,
    multiply,
    negate,
    rational,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { FULL_TURN, type AngleUnit } from '../expression/evaluator.ts';
import { fromRadians, toRadians } from '../expression/math-functions.ts';
import {
    evaluateExactly,
    floorOf,
    fromRadianTerm,
    tidy,
    toRadianTerm,
    withExact,
} from '../standard/exact.ts';
import {
    chain as equation,
    markRounded,
    present,
    splitApproximation,
    writeSexagesimal,
    type Presentation,
} from '../standard/result.ts';
import type { CalculationStep } from '../standard/steps.ts';
import { exactly, signOfAngle } from './quantity.ts';

export const ANGLE_FUNCTIONS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc'] as const;
export type AngleFunction = (typeof ANGLE_FUNCTIONS)[number];
export type Quadrant = 1 | 2 | 3 | 4;

export interface AngleReport {
    readonly unit: AngleUnit;
    readonly angle: Value;
    /** Ganze Umdrehungen, die im Winkel stecken; bei negativen Winkeln negativ */
    readonly turns: bigint;
    /** Derselbe Winkel zwischen null und einer vollen Umdrehung */
    readonly principal: Value;
    /** `null` auf den Achsen */
    readonly quadrant: Quadrant | null;
    /** Spitzer Winkel zur x-Achse; er bestimmt den Betrag aller Funktionswerte. */
    readonly reference: Value;
    /** `null` an Polstellen; `NaN` heißt, dass sich der Wert nicht bestimmen lässt. */
    readonly functions: Readonly<Record<AngleFunction, Value | null>>;
}

export const FULL_TERMS: Readonly<Record<AngleUnit, Term>> = {
    DEG: integer(360),
    RAD: product(TWO, PI),
    GON: integer(400),
};
const QUADRANT_NAMES = ['I', 'II', 'III', 'IV'] as const;
/** Vorzeichen von Sinus und Kosinus in den vier Quadranten */
const SIGNS = { sin: [1, 1, -1, -1], cos: [1, -1, -1, 1] } as const;

export const quadrantName = (quadrant: Quadrant): string => QUADRANT_NAMES[quadrant - 1] ?? '';

/** So genau ist der Abstand zur nächsten Achse bekannt. */
const DISTANCE_DIGITS = 17;

/**
 * Zahl der rechten Winkel, ganz nur auf einer Achse; exakt für alle rationalen Vielfachen von π. Von
 * der nächsten Achse aus gemessen stehen auch bei riesigen Winkeln und dicht neben einer Achse
 * genügend Ziffern fest.
 */
function quartersIn({ value, exact }: Value, unit: AngleUnit): Rational {
    const angle = exact ?? number(fromNumber(value));
    const quarters = tidy(quotient(product(integer(4), angle), FULL_TERMS[unit]));
    if (isNumber(quarters)) return quarters.value;
    // Liegt der Winkel mitten zwischen zwei Achsen, steht nur die kleinere fest.
    const nearest = certainFloor(sum(quarters, HALF)) ?? certainFloor(quarters);
    if (nearest === null) throw new CalculatorError('overflow', 'Winkel zu groß');
    const offset = subtract(quarters, integer(nearest));
    const distance = preciseDecimal(offset, DISTANCE_DIGITS);
    if (distance !== null) return add(rational(nearest), distance);
    const { sign, isProven } = signOfAngle(exactly(product(offset, HALF, PI)));
    if (sign !== 0 || !isProven) throw undecidable();
    return rational(nearest);
}

const PHI = 'φ';

/** Rechnet wie die Ergebniszeile, damit beide auch bei riesigen Winkeln übereinstimmen. */
function valueAt(name: AngleFunction, angle: Value, unit: AngleUnit): Value | null {
    try {
        return evaluateExactly(
            { type: 'call', name, values: [{ type: 'variable', name: PHI }] },
            { angleUnit: unit, ans: null, variables: new Map([[PHI, angle]]) },
        );
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
        return error.code === 'domain' ? null : { value: NaN, exact: null };
    }
}

export function convertAngle({ value, exact }: Value, from: AngleUnit, to: AngleUnit): Value {
    if (from === to) return { value, exact };
    const rounded = { value: fromRadians(toRadians(value, from), to), exact: null };
    if (exact === null) return rounded;
    const term = fromRadianTerm(toRadianTerm(exact, from), to);
    const short = tidy(term);
    return areDistinct(term, short) ? rounded : fromTerm(short);
}

export function describeAngle(angle: Value, unit: AngleUnit): AngleReport {
    const { exact } = angle;
    const quarters = quartersIn(angle, unit);
    const turns = floorOf(rational(quarters.n, quarters.d * 4n));
    const rest = add(quarters, rational(-4n * turns));
    const index = floorOf(rest);
    const isOnAxis = rest.d === 1n;
    /** Rechte Winkel als Zahl und, wenn der Winkel exakt bekannt ist, als Term */
    const measure = (count: Rational, build: () => Term): Value => {
        const value = (toNumber(count) / 4) * FULL_TURN[unit];
        return exact === null ? { value, exact } : withExact(value, build);
    };
    const axis = (count: bigint): Term => product(fraction(count, 4n), FULL_TERMS[unit]);
    const principal = measure(rest, () =>
        isOnAxis || exact === null ? axis(index) : subtract(exact, axis(4n * turns)),
    );
    const { exact: term } = principal;
    // Zur x-Achse führt in ungeraden Quadranten der Weg zurück, in geraden der Weg nach vorn.
    const isBehind = index % 2n === 0n;
    const start = isBehind ? index : index + 1n;
    const distance = add(rest, rational(-start));
    const reference = measure(isBehind ? distance : negate(distance), () => {
        const position = term ?? axis(index);
        return isBehind ? subtract(position, axis(start)) : subtract(axis(start), position);
    });
    // Auf den Achsen zeigt erst der gekürzte Winkel die Pole.
    const source = isOnAxis ? principal : angle;
    const functions = Object.fromEntries(
        ANGLE_FUNCTIONS.map((name) => [name, valueAt(name, source, unit)]),
    ) as Record<AngleFunction, Value | null>;
    return {
        unit,
        angle,
        turns,
        principal,
        quadrant: isOnAxis ? null : ((Number(index) + 1) as Quadrant),
        reference,
        functions,
    };
}

// --- Schreibweisen -------------------------------------------------------------------------------

/** Auch lange Wurzelausdrücke wie sin 36° sind hier als exakter Wert willkommen. */
const MAX_FUNCTION_COST = 34;

export function presentFunction(value: Value): Presentation {
    if (value.exact !== null || !Number.isNaN(value.value))
        return present(value, MAX_FUNCTION_COST);
    return { main: text('nicht bestimmbar'), approximation: null, plain: '' };
}

/** So viele Ziffern zeigt die Anzeige. */
const SHOWN_DIGITS = 12;

/** Beim Umrechnen entstehen Zahlen wie 10^36000·π/180, deren Ziffern sich nicht mehr angeben lassen. */
export const isWritable = ({ value, exact }: Value): boolean =>
    Number.isFinite(value) || (exact !== null && preciseDecimal(exact, SHOWN_DIGITS) !== null);

const TOO_LARGE = text('zu groß');

/** Hängt an ein exaktes Ergebnis die Näherung an, falls es eine braucht. */
export const withApproximation = (exact: Notation, { approximation }: Presentation): Notation =>
    approximation === null ? exact : row(exact, operator(' ≈ '), approximation);

/** Wert exakt, falls bekannt, mit seiner Dezimalzahl dahinter: 1/3 ≈ 0.333333333333 */
export function writeWithDecimal(value: Value): Notation {
    if (!isWritable(value)) return TOO_LARGE;
    const written = present(value);
    return withApproximation(written.main, written);
}

export const UNIT_SIGNS: Readonly<Record<AngleUnit, string>> = { DEG: '°', RAD: '', GON: ' gon' };

/** Ob auf oberster Ebene Summanden stehen, etwa in 180 − 100√3 */
const isSum = (notation: Notation): boolean =>
    notation.type === 'row' &&
    notation.items.some((item) =>
        item.type === 'operator' ? /^ [+−] $/.test(item.symbol) : isSum(item),
    );
const grouped = (notation: Notation): Notation =>
    isSum(notation) ? parentheses(notation) : notation;

/** Das Einheitenzeichen gehört zur ganzen Summe: (180 − 100√3)° */
function withSign(measure: Notation, unit: AngleUnit): Notation {
    if (unit === 'RAD') return measure;
    // Nur in einer Zahl stellt LaTeX das Gradzeichen hoch.
    const sign = unit === 'DEG' ? numeral(UNIT_SIGNS.DEG) : text(UNIT_SIGNS[unit]);
    return row(grouped(measure), sign);
}

/** Winkel mit seinem Einheitenzeichen: 30°, 50 gon; das Bogenmaß hat keines. */
export const writeAngle = (angle: Value, unit: AngleUnit): Notation =>
    withSign(present(angle).main, unit);

/** Exakter Winkel mit seiner Näherung, falls er eine braucht: (180/π)° ≈ 57.2957795131° */
export function writeAngleWithDecimal(angle: Value, unit: AngleUnit): Notation {
    if (!isWritable(angle)) return TOO_LARGE;
    const { approximation } = present(angle);
    const written = writeAngle(angle, unit);
    if (approximation === null) return written;
    return row(written, operator(' ≈ '), withSign(approximation, unit));
}

/** Darüber sagen Minuten und Sekunden nichts mehr aus. */
const MAX_SEXAGESIMAL = 1e12;
/** Zwölf Ziffern für ganze Grad und acht für Bruchteile bis zur Tausendstelsekunde */
const SEXAGESIMAL_DIGITS = 20;
const THOUSANDTHS_PER_DEGREE = rational(3_600_000n);

/** Winkel in Grad, Minuten und Sekunden, auf Tausendstelsekunden gerundet */
export function writeDegrees(angle: Value): Notation {
    const { value, exact } = angle;
    if (!isWritable(angle)) return TOO_LARGE;
    if (!(Math.abs(value) < MAX_SEXAGESIMAL)) return writeAngle(angle, 'DEG');
    const precise = exact === null ? null : preciseDecimal(exact, SEXAGESIMAL_DIGITS);
    const degrees = precise ?? fromNumber(value);
    const isWhole = multiply(degrees, THOUSANDTHS_PER_DEGREE).d === 1n;
    const isExact = exact !== null && isNumber(exact) && isWhole;
    const written = writeSexagesimal(degrees);
    return isExact ? written : row(operator('≈ '), written);
}

const named = (name: string, argument: Notation): Notation =>
    row({ type: 'function', name }, parentheses(argument));

/** Operand mitten in einer Formel: Dort steht kein ≈, dafür gilt die ganze Gleichung gerundet. */
interface Operand {
    readonly isRounded: boolean;
    readonly written: Notation;
}

function operandOf(notation: Notation): Operand {
    const [isRounded, written] = splitApproximation(notation);
    return { isRounded, written };
}

/**
 * So nah an einer Achse, gemessen in rechten Winkeln, bliebe vom Abstand in zwölf Ziffern nicht genug
 * übrig, um damit nachzurechnen. Bei mehreren Umdrehungen ist es entsprechend mehr.
 */
const NEAR_AXIS = 1e-8;
const QUARTERS_IN_TURN = 4;
/** Weiter außen geben Gleitkommazahlen den Abstand zur Achse nicht mehr genau genug her. */
const MAX_AXIS = 1e6;

/**
 * Winkel in einer Formel. Dicht neben einer Achse steht er als Achse und Abstand da:
 * 90° + 1·10^(−13)°. Gerundet hieße es tan(90°) ≈ −tan(90°) ≈ −572957795131000.
 */
function angleOperand(angle: Value, unit: AngleUnit): Operand {
    const plain = operandOf(writeAngle(angle, unit));
    const quarters = (angle.value / FULL_TURN[unit]) * QUARTERS_IN_TURN;
    const nearest = Math.round(quarters);
    const reach = Math.max(QUARTERS_IN_TURN, Math.abs(nearest));
    const isNear = Math.abs(quarters - nearest) < NEAR_AXIS * reach && reach <= MAX_AXIS;
    if (!plain.isRounded || nearest === 0 || !isNear) return plain;
    const axis = tidy(product(fraction(nearest, QUARTERS_IN_TURN), FULL_TERMS[unit]));
    const position = angle.exact ?? number(fromNumber(angle.value));
    const offset = preciseDecimal(tidy(subtract(position, axis)), DISTANCE_DIGITS);
    if (offset === null || offset.n === 0n) return plain;
    const size = { n: absolute(offset.n), d: offset.d };
    const { value, exact } = fromTerm(number(size));
    // Der Abstand eines gerundeten Winkels ist auch nur gerundet bekannt.
    const isKnown = angle.exact !== null;
    const distance = operandOf(writeAngle({ value, exact: isKnown ? exact : null }, unit));
    const sign = operator(offset.n < 0n ? ' − ' : ' + ');
    return {
        isRounded: distance.isRounded,
        written: row(writeAngle(fromTerm(axis), unit), sign, distance.written),
    };
}

/** Gleichungskette, in der nach gerundeten Operanden nur noch ≈ steht */
const relate = (isRounded: boolean, left: Notation, ...others: readonly Notation[]): Notation =>
    equation(
        left,
        ...others.map((part) => (isRounded ? row(operator('≈ '), operandOf(part).written) : part)),
    );

const writeFull = (unit: AngleUnit): Notation =>
    writeAngle({ value: FULL_TURN[unit], exact: FULL_TERMS[unit] }, unit);
const writeHalf = (unit: AngleUnit): Notation =>
    writeAngle({ value: FULL_TURN[unit] / 2, exact: tidy(quotient(FULL_TERMS[unit], TWO)) }, unit);

/** Von größeren Winkeln fehlen in zwölf Ziffern die Stellen, auf die es nach dem Abziehen ankommt. */
const MAX_ROUNDED_START = 1e6;

function explainTurns({ unit, angle, turns, principal }: AngleReport): CalculationStep {
    const start = angleOperand(angle, unit);
    const count = operandOf(present(fromTerm(integer(absolute(turns)))).main);
    const rest = angleOperand(principal, unit);
    // Mit gerundeten Zahlen stimmte die Rechnung nicht; dann stehen Namen da.
    const isNamed = start.isRounded && !(Math.abs(angle.value) < MAX_ROUNDED_START);
    const left = row(
        isNamed ? symbol(PHI) : start.written,
        operator(turns < 0n ? ' + ' : ' − '),
        count.isRounded ? symbol('k') : count.written,
        operator(' · '),
        writeFull(unit),
    );
    const formula = relate((start.isRounded && !isNamed) || rest.isRounded, left, rest.written);
    return {
        rule: 'Ganze Umdrehungen weglassen',
        formula: count.isRounded
            ? row(formula, text(' mit '), equation(symbol('k'), markRounded(count.written)))
            : formula,
    };
}

function explainReference(report: AngleReport, quadrant: 2 | 3 | 4): CalculationStep {
    const { unit, principal, reference } = report;
    const { isRounded, written } = angleOperand(principal, unit);
    const difference = {
        2: row(writeHalf(unit), operator(' − '), grouped(written)),
        3: row(written, operator(' − '), writeHalf(unit)),
        4: row(writeFull(unit), operator(' − '), grouped(written)),
    }[quadrant];
    const acute = angleOperand(reference, unit);
    const result = acute.isRounded ? markRounded(acute.written) : acute.written;
    const { approximation } = present(reference);
    // 2π − 5 = 2π − 5 sagt nichts; dann zählt nur der Dezimalwert.
    const isEcho = approximation !== null && toText(result) === toText(difference);
    const shown = isEcho ? row(operator('≈ '), withSign(approximation, unit)) : result;
    return {
        rule: `Bezugswinkel im ${quadrantName(quadrant)}. Quadranten`,
        formula: relate(isRounded, difference, shown),
    };
}

/** Führt einen Funktionswert auf den Bezugswinkel im ersten Quadranten zurück. */
export function explainFunction(report: AngleReport, name: AngleFunction): CalculationStep[] {
    const { unit, turns, principal, quadrant, reference, functions } = report;
    const start = turns === 0n ? [] : [explainTurns(report)];
    const { isRounded, written } = angleOperand(principal, unit);
    const value = functions[name];
    const result = value === null ? text('nicht definiert') : presentFunction(value).main;
    if (quadrant === null) {
        const formula = relate(isRounded, named(name, written), result);
        return [...start, { rule: 'Der Schenkel liegt auf einer Achse', formula }];
    }
    const sign = signOf(name, quadrant);
    const rule = `Im ${quadrantName(quadrant)}. Quadranten ist ${name} ${sign > 0 ? 'positiv' : 'negativ'}`;
    if (quadrant === 1) {
        // Hier ist der Winkel schon sein eigener Bezugswinkel.
        return [...start, { rule, formula: relate(isRounded, named(name, written), result) }];
    }
    const acute = angleOperand(reference, unit);
    const reduced = row(...(sign < 0 ? [operator('−')] : []), named(name, acute.written));
    return [
        ...start,
        explainReference(report, quadrant),
        {
            rule,
            formula: relate(isRounded || acute.isRounded, named(name, written), reduced, result),
        },
    ];
}

export function signOf(name: AngleFunction, quadrant: Quadrant): 1 | -1 {
    const sin = SIGNS.sin[quadrant - 1] ?? 1;
    const cos = SIGNS.cos[quadrant - 1] ?? 1;
    if (name === 'sin' || name === 'csc') return sin;
    if (name === 'cos' || name === 'sec') return cos;
    return sin * cos > 0 ? 1 : -1;
}
